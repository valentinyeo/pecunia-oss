import type { Payee, RateLookup } from "@pecunia/core/model";
import { Context, Effect, Layer, Match, Option, Predicate } from "effect";

import { taxOwedOf, totalBalanceOf } from "./balance.js";
import {
  categorisedIdOf,
  categoryCountOf,
  categoryRowsOf,
  categoryTreeOf,
  descendantsOf,
  namesOf,
  spendSplitOf,
  stackedMonthsOf,
  uncategorisedOf,
} from "./categories.js";
import { baselineMonthsOf, controlRoomOf, entityOf } from "./control-room.js";
import type { EntitySummary } from "./control-room.js";
import {
  boundOf,
  endOfMonth,
  monthBound,
  monthOfDate,
  monthsOfBound,
  resolveFixedCostsWindow,
  resolvePeriod,
  startOfMonth,
  wholeBook,
} from "./date.js";
import { ReportSourceError, unknownCategoryOf } from "./errors.js";
import type { ReportContractFailure } from "./errors.js";
import { fixedCostsOf, recurringVendorKeysFromMonths } from "./fixed-costs.js";
import {
  dailySpend,
  flowsIn,
  flowsOf,
  monthTotalsOf,
  monthsHeld,
  paymentsOf,
  spanOf,
  spendByCurrency,
  spendFlows,
  totalsOf,
} from "./flows.js";
import type { Flow } from "./flows.js";
import { forecastOf } from "./forecast.js";
import { incomeRowsOf } from "./income.js";
import {
  merchantRowsOf,
  repeatPaymentsOf,
  TOP_MERCHANT_LIMIT,
} from "./merchants.js";
import type {
  Bound,
  CategoryId,
  CategoryPayments,
  CategoryReport,
  ControlRoom,
  Dashboard,
  DateOnly,
  FixedCostsReport,
  FixedCostsWindow,
  IncomeReport,
  IncomeSummary,
  MonthList,
  MonthStatement,
  MonthlyTotals,
  PayeeId,
  Period,
  PeriodChoice,
  SpendingReport,
  SpendingSummary,
  YearMonth,
} from "./model.js";
import { CategoryReferenceSchema } from "./model.js";
import { minorOrOverflow } from "./money.js";
import type { ReadScope } from "./scope.js";
import { ReportSource } from "./source.js";
import type { EntityComplianceSnapshot } from "./source.js";
import type { MerchantAliasRule } from "./vendor-canonical.js";

export const RECENT_PAYMENT_LIMIT = 5;

const REPEAT_PAYMENT_LIMIT = 5;

type ComplianceRead = Effect.Effect<
  Option.Option<EntityComplianceSnapshot>,
  ReportSourceError
>;

const periodOf = (choice: PeriodChoice, today: DateOnly): Period => ({
  bound: resolvePeriod(choice, today),
  choice,
});

const unionBound = (left: Bound, right: Bound): Bound =>
  Match.value(left).pipe(
    Match.tag("All", () => wholeBook),
    Match.tag("Between", (first) =>
      Match.value(right).pipe(
        Match.tag("All", () => wholeBook),
        Match.tag("Between", (second) =>
          boundOf(
            first.from < second.from ? first.from : second.from,
            first.to > second.to ? first.to : second.to
          )
        ),
        Match.exhaustive
      )
    ),
    Match.exhaustive
  );

const spanOfBound = (
  bound: Bound,
  flows: readonly Flow[]
): Option.Option<{ readonly from: DateOnly; readonly to: DateOnly }> =>
  Match.value(bound).pipe(
    Match.tag("All", () => spanOf(flows)),
    Match.tag("Between", ({ from, to }) => Option.some({ from, to })),
    Match.exhaustive
  );

const monthsOfPeriod = (
  bound: Bound,
  flows: readonly Flow[]
): readonly YearMonth[] =>
  Match.value(bound).pipe(
    Match.tag("All", () => [...monthsHeld(flows)].toReversed()),
    Match.tag("Between", () => monthsOfBound(bound)),
    Match.exhaustive
  );

const summaryMonthsOf = (bound: Bound): readonly YearMonth[] =>
  Match.value(bound).pipe(
    Match.tag("All", () => []),
    Match.tag("Between", () => monthsOfBound(bound)),
    Match.exhaustive
  );

const paceBoundOf = (today: DateOnly): Bound => {
  const baseline = baselineMonthsOf(today);
  const firstMonth = baseline.at(0) ?? monthOfDate(today);

  return boundOf(startOfMonth(firstMonth), endOfMonth(monthOfDate(today)));
};

const byMonth = (flows: readonly Flow[], month: YearMonth): readonly Flow[] =>
  flows.filter((flow) => monthOfDate(flow.transaction.valueDate) === month);

const payeeNamesOf = (payees: readonly Payee[]) =>
  new Map<string, string>(payees.map((payee: Payee) => [payee.id, payee.name]));

export class ReportService extends Context.Service<
  ReportService,
  {
    readonly categoryPayments: (
      scope: ReadScope,
      choice: PeriodChoice,
      categoryId: CategoryId
    ) => Effect.Effect<CategoryPayments, ReportContractFailure>;
    readonly categoryReport: (
      scope: ReadScope,
      choice: PeriodChoice
    ) => Effect.Effect<CategoryReport, ReportContractFailure>;
    readonly controlRoom: (
      scopes: readonly ReadScope[],
      choice: PeriodChoice
    ) => Effect.Effect<ControlRoom, ReportContractFailure>;
    readonly dashboard: (
      scope: ReadScope,
      choice: PeriodChoice
    ) => Effect.Effect<Dashboard, ReportContractFailure>;
    readonly fixedCosts: (
      scope: ReadScope,
      window: FixedCostsWindow
    ) => Effect.Effect<FixedCostsReport, ReportContractFailure>;
    readonly income: (
      scope: ReadScope,
      choice: PeriodChoice,
      client: Option.Option<PayeeId>
    ) => Effect.Effect<IncomeReport, ReportContractFailure>;
    readonly incomeSummary: (
      scope: ReadScope,
      bound: Bound
    ) => Effect.Effect<IncomeSummary, ReportContractFailure>;
    readonly monthReport: (
      scope: ReadScope,
      month: YearMonth
    ) => Effect.Effect<MonthStatement, ReportContractFailure>;
    readonly monthlyTotals: (
      scope: ReadScope,
      bound: Bound
    ) => Effect.Effect<MonthlyTotals, ReportContractFailure>;
    readonly months: (
      scope: ReadScope
    ) => Effect.Effect<MonthList, ReportContractFailure>;
    readonly spending: (
      scope: ReadScope,
      choice: PeriodChoice
    ) => Effect.Effect<SpendingReport, ReportContractFailure>;
    readonly spendingSummary: (
      scope: ReadScope,
      bound: Bound
    ) => Effect.Effect<SpendingSummary, ReportContractFailure>;
  }
>()("@pecunia/reporting/ReportService", {
  make: Effect.gen(function* makeReportService() {
    const source = yield* ReportSource;

    const ledgerOf = Effect.fn("ReportService.ledger")(function* ledgerOf(
      scope: ReadScope,
      bound: Bound = wholeBook
    ) {
      const tables = yield* Effect.all(
        {
          currency: source.baseCurrency(scope.profileId),
          transactions: source.transactions(scope.profileId, bound),
        },
        { concurrency: "unbounded" }
      );

      const flows = yield* flowsOf(tables.transactions, tables.currency);

      return { currency: tables.currency, flows };
    });

    const categorisedOf = Effect.fn("ReportService.categorised")(
      function* categorisedOf(scope: ReadScope, bound: Bound) {
        const tables = yield* Effect.all(
          {
            categories: source.categories(scope.profileId),
            currency: source.baseCurrency(scope.profileId),
            transactions: source.transactions(scope.profileId, bound),
          },
          { concurrency: "unbounded" }
        );

        const flows = yield* flowsOf(tables.transactions, tables.currency);
        const tree = yield* categoryTreeOf(tables.categories);

        return {
          categories: tables.categories,
          currency: tables.currency,
          flows,
          tree,
        };
      }
    );

    const clientsOf = Effect.fn("ReportService.clients")(function* clientsOf(
      scope: ReadScope,
      bound: Bound
    ) {
      const tables = yield* Effect.all(
        {
          currency: source.baseCurrency(scope.profileId),
          payees: source.payees(scope.profileId),
          transactions: source.transactions(scope.profileId, bound),
        },
        { concurrency: "unbounded" }
      );

      const flows = yield* flowsOf(tables.transactions, tables.currency);

      return {
        currency: tables.currency,
        flows,
        payees: payeeNamesOf(tables.payees),
      };
    });

    const bookOf = Effect.fn("ReportService.book")(function* bookOf(
      scope: ReadScope,
      bound: Bound
    ) {
      const tables = yield* Effect.all(
        {
          categories: source.categories(scope.profileId),
          currency: source.baseCurrency(scope.profileId),
          payees: source.payees(scope.profileId),
          today: source.today(scope.profileId),
          transactions: source.transactions(scope.profileId, bound),
        },
        { concurrency: "unbounded" }
      );

      const flows = yield* flowsOf(tables.transactions, tables.currency);
      const tree = yield* categoryTreeOf(tables.categories);

      return {
        currency: tables.currency,
        flows,
        names: namesOf(tables.categories),
        payees: payeeNamesOf(tables.payees),
        today: tables.today,
        tree,
      };
    });

    const ratesOf = (scope: ReadScope): RateLookup =>
      source.rates(scope.profileId);

    const complianceOf = (scope: ReadScope): ComplianceRead =>
      source.compliance === undefined
        ? Effect.succeed(Option.none())
        : source.compliance(scope.profileId).pipe(Effect.map(Option.some));

    const dashboard = Effect.fn("ReportService.dashboard")(function* dashboard(
      scope: ReadScope,
      choice: PeriodChoice
    ) {
      const today = yield* source.today(scope.profileId);
      const period = periodOf(choice, today);
      const month = monthOfDate(today);
      const window = unionBound(period.bound, monthBound(month));

      const [book, accountBalances, obligations] = yield* Effect.all(
        [
          bookOf(scope, window),
          source.accounts(scope.profileId),
          source.obligations(scope.profileId),
        ],
        { concurrency: "unbounded" }
      );

      const flows = flowsIn(book.flows, period.bound);
      const totals = yield* totalsOf(flows, book.currency);
      const span = spanOfBound(period.bound, flows);

      const monthSpend = yield* totalsOf(
        byMonth(book.flows, month),
        book.currency
      );

      const daily = Option.isNone(span)
        ? []
        : yield* dailySpend(flows, span.value.from, span.value.to);

      return {
        balance: yield* totalBalanceOf(
          accountBalances,
          book.currency,
          ratesOf(scope)
        ),
        dailySpend: daily,
        forecast: yield* forecastOf(month, book.today, monthSpend.spendMinor),
        period,
        recentPayments: paymentsOf(flows, book.names, book.payees).slice(
          0,
          RECENT_PAYMENT_LIMIT
        ),
        spendByCurrency: yield* spendByCurrency(flows),
        taxOwed: yield* taxOwedOf(obligations, book.currency, ratesOf(scope)),
        totals,
      };
    });

    const entityBookOf = Effect.fn("ReportService.entityBook")(
      function* entityBookOf(scope: ReadScope, choice: PeriodChoice) {
        const { controlRoomSummary, mixesBaseCurrency } = source;

        const entityTables = Effect.gen(function* readEntityTables() {
          const tables = yield* Effect.all(
            {
              accounts: source.accounts(scope.profileId),
              charges: source.recurring(scope.profileId),
              compliance: complianceOf(scope),
              holdings: source.holdings(scope.profileId),
              obligations: source.obligations(scope.profileId),
              profile: source.profile(scope.profileId),
            },
            { concurrency: "unbounded" }
          );

          return {
            ...tables,
            compliance: Option.getOrUndefined(tables.compliance),
            profileId: scope.profileId,
            rates: ratesOf(scope),
          };
        });

        if (
          controlRoomSummary === undefined ||
          mixesBaseCurrency === undefined
        ) {
          const read = yield* Effect.all(
            {
              book: categorisedOf(scope, wholeBook),
              entity: entityTables,
              today: source.today(scope.profileId),
            },
            { concurrency: "unbounded" }
          );

          return {
            ...read.entity,
            currency: read.book.currency,
            flows: read.book.flows,
            today: read.today,
            tree: read.book.tree,
          };
        }

        const today = yield* source.today(scope.profileId);
        const bound = resolvePeriod(choice, today);

        const tables = yield* Effect.all(
          {
            book: Effect.result(categorisedOf(scope, paceBoundOf(today))),
            entity: entityTables,
            mixed: mixesBaseCurrency(scope.profileId),
            summary: controlRoomSummary(scope.profileId, today, bound),
          },
          { concurrency: "unbounded" }
        );

        if (!tables.mixed && Option.isSome(tables.summary)) {
          const book = yield* Effect.fromResult(tables.book);

          return {
            ...tables.entity,
            currency: book.currency,
            flows: book.flows,
            summary: tables.summary.value,
            today,
            tree: book.tree,
          };
        }

        const whole = yield* categorisedOf(scope, wholeBook);

        return {
          ...tables.entity,
          currency: whole.currency,
          flows: whole.flows,
          today,
          tree: whole.tree,
        };
      }
    );

    const controlRoom = Effect.fn("ReportService.controlRoom")(
      function* controlRoom(
        scopes: readonly ReadScope[],
        choice: PeriodChoice
      ) {
        const books = yield* Effect.forEach(
          scopes,
          (scope) => entityBookOf(scope, choice),
          { concurrency: "unbounded" }
        );

        const [first] = books;

        if (first === undefined) {
          return yield* Effect.fail(
            new ReportSourceError({
              message: "The control room was asked for no profile.",
              repair:
                "Pass at least one profile id that `readSetup` returned in `profileIds`.",
            })
          );
        }

        const entities: EntitySummary[] = [];

        for (const book of books) {
          const bound = resolvePeriod(choice, book.today);

          entities.push(yield* entityOf(book, bound, first.currency));
        }

        return yield* controlRoomOf({
          currency: first.currency,
          entities,
          period: periodOf(choice, first.today),
          today: first.today,
        });
      }
    );

    const categoryReport = Effect.fn("ReportService.categoryReport")(
      function* categoryReport(scope: ReadScope, choice: PeriodChoice) {
        const today = yield* source.today(scope.profileId);
        const period = periodOf(choice, today);
        const book = yield* categorisedOf(scope, period.bound);
        const flows = flowsIn(book.flows, period.bound);

        return {
          categories: yield* categoryRowsOf(book.tree, flows),
          categoryCount: categoryCountOf(book.categories),
          period,
          totals: yield* totalsOf(flows, book.currency),
          uncategorisedMinor: yield* minorOrOverflow(
            uncategorisedOf(flows),
            "uncategorised spend"
          ),
        };
      }
    );

    const spending = Effect.fn("ReportService.spending")(function* spending(
      scope: ReadScope,
      choice: PeriodChoice
    ) {
      const today = yield* source.today(scope.profileId);
      const period = periodOf(choice, today);
      const book = yield* categorisedOf(scope, period.bound);
      const flows = flowsIn(book.flows, period.bound);
      const months = monthsOfPeriod(period.bound, flows);

      return {
        categories: yield* categoryRowsOf(book.tree, flows),
        period,
        split: yield* spendSplitOf(book.tree, flows),
        stackedMonths: yield* stackedMonthsOf(book.tree, flows, months),
        totals: yield* totalsOf(flows, book.currency),
      };
    });

    const income = Effect.fn("ReportService.income")(function* income(
      scope: ReadScope,
      choice: PeriodChoice,
      client: Option.Option<PayeeId>
    ) {
      const today = yield* source.today(scope.profileId);
      const period = periodOf(choice, today);
      const book = yield* clientsOf(scope, period.bound);
      const flows = flowsIn(book.flows, period.bound);
      const months = monthsOfPeriod(period.bound, flows);
      const totals = yield* totalsOf(flows, book.currency);

      return {
        clients: yield* incomeRowsOf(flows, book.payees, months, client),
        period,
        refundMinor: totals.refundMinor,
        totals,
      };
    });

    const categoryPayments = Effect.fn("ReportService.categoryPayments")(
      function* categoryPayments(
        scope: ReadScope,
        choice: PeriodChoice,
        categoryId: CategoryId
      ) {
        const today = yield* source.today(scope.profileId);
        const period = periodOf(choice, today);
        const book = yield* bookOf(scope, period.bound);
        const category = book.tree.byId.get(categoryId);

        if (category === undefined) {
          return yield* unknownCategoryOf(categoryId);
        }

        const ids = new Set(descendantsOf(book.tree, categoryId));

        const flows = flowsIn(book.flows, period.bound).filter(
          (flow) =>
            flow.kind === "spend" &&
            Option.exists(
              categorisedIdOf(flow.transaction.categorization),
              (id) => ids.has(id)
            )
        );

        let spend = 0n;

        for (const flow of spendFlows(flows)) {
          spend += BigInt(flow.amount.minor);
        }

        return {
          category: CategoryReferenceSchema.cases.Categorised.make({
            categoryId,
            name: category.name,
          }),
          period,
          payments: paymentsOf(flows, book.names, book.payees),
          spendMinor: yield* minorOrOverflow(spend, "spend in the category"),
        };
      }
    );

    const monthReport = Effect.fn("ReportService.monthReport")(
      function* monthReport(scope: ReadScope, month: YearMonth) {
        const bound = monthBound(month);
        const book = yield* bookOf(scope, bound);
        const flows = flowsIn(book.flows, bound);

        return {
          dailySpend: yield* dailySpend(
            flows,
            startOfMonth(month),
            endOfMonth(month)
          ),
          merchants: yield* merchantRowsOf(flows, TOP_MERCHANT_LIMIT),
          month,
          payments: paymentsOf(flows, book.names, book.payees),
          repeatPayments: yield* repeatPaymentsOf(flows, REPEAT_PAYMENT_LIMIT),
          spendByCategory: yield* categoryRowsOf(book.tree, flows),
          totals: yield* totalsOf(flows, book.currency),
        };
      }
    );

    const months = Effect.fn("ReportService.months")(function* months(
      scope: ReadScope
    ) {
      const heldMonths = source.months;
      const { mixesBaseCurrency } = source;

      if (heldMonths !== undefined && mixesBaseCurrency !== undefined) {
        const [, mixed, held] = yield* Effect.all(
          [
            source.baseCurrency(scope.profileId),
            mixesBaseCurrency(scope.profileId),
            heldMonths(scope.profileId),
          ],
          { concurrency: "unbounded" }
        );

        if (!mixed) {
          return { months: held };
        }
      }

      const book = yield* ledgerOf(scope);

      return { months: monthsHeld(book.flows) };
    });

    const spendingSummary = Effect.fn("ReportService.spendingSummary")(
      function* spendingSummary(scope: ReadScope, bound: Bound) {
        const book = yield* categorisedOf(scope, bound);
        const flows = flowsIn(book.flows, bound);
        const totals = yield* totalsOf(flows, book.currency);

        return {
          bound,
          categories: yield* categoryRowsOf(book.tree, flows),
          currency: book.currency,
          spendMinor: totals.spendMinor,
        };
      }
    );

    const incomeSummary = Effect.fn("ReportService.incomeSummary")(
      function* incomeSummary(scope: ReadScope, bound: Bound) {
        const book = yield* clientsOf(scope, bound);
        const flows = flowsIn(book.flows, bound);
        const totals = yield* totalsOf(flows, book.currency);

        return {
          bound,
          clients: yield* incomeRowsOf(
            flows,
            book.payees,
            summaryMonthsOf(bound),
            Option.none()
          ),
          currency: book.currency,
          incomeMinor: totals.incomeMinor,
          refundMinor: totals.refundMinor,
        };
      }
    );

    const fixedCosts = Effect.fn("ReportService.fixedCosts")(
      function* fixedCosts(scope: ReadScope, window: FixedCostsWindow) {
        const aliasesOf =
          source.merchantAliases === undefined
            ? Effect.succeed<readonly MerchantAliasRule[]>([])
            : source.merchantAliases(scope.profileId);

        const vendorMonthsOf = source.spendVendorMonths;
        const { mixesBaseCurrency } = source;
        const today = yield* source.today(scope.profileId);
        const bound = resolveFixedCostsWindow(window, today);

        if (
          vendorMonthsOf !== undefined &&
          mixesBaseCurrency !== undefined &&
          Predicate.isTagged(bound, "Between")
        ) {
          const [windowRead, recurring, aliases, vendorMonths, mixed] =
            yield* Effect.all(
              [
                Effect.result(bookOf(scope, bound)),
                source.recurring(scope.profileId),
                aliasesOf,
                vendorMonthsOf(scope.profileId),
                mixesBaseCurrency(scope.profileId),
              ],
              { concurrency: "unbounded" }
            );

          if (!mixed) {
            const windowBook = yield* Effect.fromResult(windowRead);

            return yield* fixedCostsOf({
              allFlows: windowBook.flows,
              bound,
              currency: windowBook.currency,
              merchantAliases: aliases,
              payees: windowBook.payees,
              recurringCharges: recurring,
              recurringVendorKeys: recurringVendorKeysFromMonths(
                vendorMonths,
                windowBook.payees,
                recurring,
                aliases
              ),
              today,
              tree: windowBook.tree,
            });
          }
        }

        const [book, charges, merchantAliases] = yield* Effect.all(
          [
            bookOf(scope, wholeBook),
            source.recurring(scope.profileId),
            aliasesOf,
          ],
          { concurrency: "unbounded" }
        );

        return yield* fixedCostsOf({
          allFlows: book.flows,
          bound: resolveFixedCostsWindow(window, book.today),
          currency: book.currency,
          merchantAliases,
          payees: book.payees,
          recurringCharges: charges,
          today: book.today,
          tree: book.tree,
        });
      }
    );

    const monthlyTotals = Effect.fn("ReportService.monthlyTotals")(
      function* monthlyTotals(scope: ReadScope, bound: Bound) {
        const book = yield* ledgerOf(scope, bound);
        const flows = flowsIn(book.flows, bound);
        const periodMonths = monthsOfPeriod(bound, flows);

        return {
          currency: book.currency,
          months: yield* monthTotalsOf(flows, book.currency, periodMonths),
        };
      }
    );

    return {
      categoryPayments,
      categoryReport,
      controlRoom,
      dashboard,
      fixedCosts,
      income,
      incomeSummary,
      monthReport,
      monthlyTotals,
      months,
      spending,
      spendingSummary,
    } as const;
  }),
}) {
  static readonly layer = Layer.effect(this, this.make);
}
