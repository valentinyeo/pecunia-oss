import type { RateLookup, TaxObligation } from "@pecunia/core/model";
import { Effect, Option, Predicate, Schema } from "effect";

import { convertedOf, totalBalanceOf } from "./balance.js";
import type { BalanceFailure } from "./balance.js";
import { categoryRowsOf } from "./categories.js";
import type { CategoryTree } from "./categories.js";
import {
  addDays,
  boundOf,
  monthBound,
  monthLength,
  monthOfDate,
  ordinalOf,
  startOfMonth,
} from "./date.js";
import type { ReportOverflow } from "./errors.js";
import { flowsIn, totalsOf } from "./flows.js";
import type { Flow } from "./flows.js";
import type {
  AccountBalance,
  BankFeedsWatchdog,
  Bound,
  CancelledRebill,
  CategoryId,
  ChargeFrequency,
  ComplianceWatchdogs,
  ControlRoom,
  CurrencyCode,
  DateOnly,
  EntityCard,
  EntityProfile,
  HoldingPosition,
  InboxCounts,
  MinorUnits,
  MissingInvoicesWatchdog,
  Money,
  Period,
  ProfileId,
  RecurringCharge,
  RecurringDrain,
  SavingsRate,
  SpendMover,
  StaleFeedAccount,
  Totals,
  VatThresholdWatchdog,
  WatchdogSeverity,
  YearMonth,
} from "./model.js";
import { CurrencyCodeSchema } from "./model.js";
import {
  compareText,
  minorOrOverflow,
  moneyOf,
  roundHalfAwayFromZero,
} from "./money.js";
import type {
  ControlRoomLedgerSummary,
  EntityComplianceSnapshot,
} from "./source.js";

export const BASELINE_MONTHS = 3;

export const MOVER_LIMIT = 5;

const QUANTITY_SCALE = 1_000_000n;

const BASIS_POINTS = 10_000n;

const MONTHS_IN_YEAR = 12n;

const UK_VAT_THRESHOLD_MINOR = 9_000_000n;

const MAX_CANCELLED_REBILLS = 10;

const gbpCurrency = Schema.decodeSync(CurrencyCodeSchema)("GBP");

const emptyCompliance: EntityComplianceSnapshot = {
  cancelledRebills: [],
  missingInvoices90dCount: 0,
  missingInvoicesMonthCount: 0,
  staleAccounts: [],
};

const chargesPerYear: Readonly<Record<ChargeFrequency, bigint>> = {
  annual: 1n,
  monthly: 12n,
  quarterly: 4n,
  weekly: 52n,
};

export interface EntityBook {
  readonly accounts: readonly AccountBalance[];
  readonly charges: readonly RecurringCharge[];
  readonly compliance?: EntityComplianceSnapshot | undefined;
  readonly currency: CurrencyCode;
  readonly flows: readonly Flow[];
  readonly holdings: readonly HoldingPosition[];
  readonly obligations?: readonly TaxObligation[] | undefined;
  readonly profile: EntityProfile;
  readonly profileId: ProfileId;
  readonly rates: RateLookup;
  readonly summary?: ControlRoomLedgerSummary | undefined;
  readonly today: DateOnly;
  readonly tree: CategoryTree;
}

export interface EntitySummary {
  readonly baselineIncomeMinor: MinorUnits;
  readonly baselineSpendMinor: MinorUnits;
  readonly card: EntityCard;
  readonly compliance?: EntityComplianceSnapshot | undefined;
  readonly holdingCount: number;
  readonly inbox: InboxCounts;
  readonly monthSpendMinor: MinorUnits;
  readonly movers: readonly SpendMover[];
  readonly obligations?: readonly TaxObligation[] | undefined;
  readonly recurring: RecurringDrain;
  readonly rolling12mGbpMinor?: Option.Option<MinorUnits> | undefined;
  readonly rolling12mRoomMinor?: MinorUnits | undefined;
  readonly unpricedCount: number;
}

export interface Invested {
  readonly holdingCount: number;
  readonly investedMinor: MinorUnits;
  readonly unpricedCount: number;
}

export const savingsRateOf = (
  incomeMinor: bigint,
  spendMinor: bigint
): SavingsRate => {
  if (incomeMinor <= 0n) {
    return null;
  }

  const saved = (incomeMinor - spendMinor) * BASIS_POINTS;

  return Number(roundHalfAwayFromZero(saved, incomeMinor));
};

const previousMonth = (month: YearMonth): YearMonth =>
  monthOfDate(addDays(startOfMonth(month), -1));

export const baselineMonthsOf = (today: DateOnly): readonly YearMonth[] => {
  const months: YearMonth[] = [];
  let month = monthOfDate(today);

  for (let index = 0; index < BASELINE_MONTHS; index += 1) {
    month = previousMonth(month);
    months.push(month);
  }

  return months.toReversed();
};

const holdingValueOf = (
  holding: HoldingPosition
): Effect.Effect<Money | null, ReportOverflow> => {
  const price = holding.lastPrice;

  if (price === null) {
    return Effect.succeed(holding.costBasis);
  }

  const scaled = BigInt(holding.quantityMicros) * BigInt(price.minor);

  return minorOrOverflow(
    roundHalfAwayFromZero(scaled, QUANTITY_SCALE),
    "holding value"
  ).pipe(Effect.map((minor) => moneyOf(price.currency, minor)));
};

export const investedOf = (
  holdings: readonly HoldingPosition[],
  currency: CurrencyCode,
  rates: RateLookup
): Effect.Effect<Invested, BalanceFailure> =>
  Effect.gen(function* investedOfHoldings() {
    const open = holdings.filter((holding) => holding.state !== "closed");
    let total = 0n;
    let unpricedCount = 0;

    for (const holding of open) {
      const value = yield* holdingValueOf(holding);

      if (holding.lastPrice === null) {
        unpricedCount += 1;
      }

      if (value !== null) {
        const converted = yield* convertedOf(value, currency, rates);

        total += BigInt(converted.minor);
      }
    }

    return {
      holdingCount: open.length,
      investedMinor: yield* minorOrOverflow(total, "invested value"),
      unpricedCount,
    };
  });

const isActiveCharge = (charge: RecurringCharge): boolean =>
  charge.status === "confirmed" || charge.status === "detected";

export const recurringOf = (
  charges: readonly RecurringCharge[],
  currency: CurrencyCode,
  rates: RateLookup
): Effect.Effect<RecurringDrain, BalanceFailure> =>
  Effect.gen(function* recurringOfCharges() {
    const active = charges.filter(isActiveCharge);
    let annual = 0n;
    let monthly = 0n;

    for (const charge of active) {
      const typical = yield* convertedOf(charge.typicalBase, currency, rates);
      const perYear = BigInt(typical.minor) * chargesPerYear[charge.frequency];

      annual += perYear;
      monthly += perYear / MONTHS_IN_YEAR;
    }

    return {
      activeCount: active.length,
      annualMinor: yield* minorOrOverflow(annual, "recurring annual cost"),
      monthlyMinor: yield* minorOrOverflow(monthly, "recurring monthly cost"),
    };
  });

export const inboxOf = (flows: readonly Flow[]): InboxCounts => {
  let suggestedCount = 0;
  let uncategorizedCount = 0;

  for (const flow of flows) {
    const { categorization } = flow.transaction;

    if (flow.kind === "spend" && Predicate.isTagged(categorization, "None")) {
      uncategorizedCount += 1;
    }

    if (
      flow.kind === "spend" &&
      Predicate.isTagged(categorization, "Suggested")
    ) {
      suggestedCount += 1;
    }
  }

  return {
    suggestedCount,
    totalNeedsAction: suggestedCount + uncategorizedCount,
    uncategorizedCount,
  };
};

const inCurrency = (
  book: EntityBook,
  currency: CurrencyCode,
  minor: bigint,
  what: string
): Effect.Effect<MinorUnits, BalanceFailure> =>
  Effect.gen(function* inRoomCurrency() {
    const amount = moneyOf(book.currency, yield* minorOrOverflow(minor, what));
    const converted = yield* convertedOf(amount, currency, book.rates);

    return converted.minor;
  });

interface CategorySpendEntry {
  readonly name: string;
  readonly spendMinor: bigint;
}

const categorySpendOf = (
  tree: CategoryTree,
  flows: readonly Flow[]
): Effect.Effect<ReadonlyMap<CategoryId, CategorySpendEntry>, ReportOverflow> =>
  Effect.gen(function* categorySpend() {
    const rows = yield* categoryRowsOf(tree, flows);
    const spend = new Map<CategoryId, CategorySpendEntry>();

    for (const row of rows) {
      const { category } = row;

      if (Predicate.isTagged(category, "Categorised")) {
        spend.set(category.categoryId, {
          name: category.name,
          spendMinor: BigInt(row.spendMinor),
        });
      }
    }

    return spend;
  });

export const spendMoversOf = (
  book: EntityBook,
  currency: CurrencyCode
): Effect.Effect<readonly SpendMover[], BalanceFailure> =>
  Effect.gen(function* spendMovers() {
    const month = monthOfDate(book.today);

    const current = yield* categorySpendOf(
      book.tree,
      flowsIn(book.flows, monthBound(month))
    );

    const baseline = new Map<CategoryId, bigint>();

    for (const past of baselineMonthsOf(book.today)) {
      const rows = yield* categorySpendOf(
        book.tree,
        flowsIn(book.flows, monthBound(past))
      );

      for (const [categoryId, row] of rows) {
        const sum = (baseline.get(categoryId) ?? 0n) + row.spendMinor;

        baseline.set(categoryId, sum);
      }
    }

    const totalDays = BigInt(monthLength(month));

    const elapsedDays = BigInt(
      ordinalOf(book.today) - ordinalOf(startOfMonth(month)) + 1
    );

    const movers: SpendMover[] = [];

    for (const [categoryId, row] of current) {
      const average = roundHalfAwayFromZero(
        baseline.get(categoryId) ?? 0n,
        BigInt(BASELINE_MONTHS)
      );

      const expectedToDate = roundHalfAwayFromZero(
        average * elapsedDays,
        totalDays
      );

      const currentMinor = yield* inCurrency(
        book,
        currency,
        row.spendMinor,
        `spend in ${row.name} this month`
      );

      const baselineMinor = yield* inCurrency(
        book,
        currency,
        expectedToDate,
        `expected spend in ${row.name} by today`
      );

      const delta = BigInt(currentMinor) - BigInt(baselineMinor);

      if (delta > 0n) {
        movers.push({
          baselineMinor,
          categoryId,
          categoryName: row.name,
          currentMinor,
          deltaMinor: yield* minorOrOverflow(delta, "spend above pace"),
          profileId: book.profileId,
        });
      }
    }

    return movers;
  });

const incomeOf = (totals: Totals): bigint =>
  BigInt(totals.incomeMinor) + BigInt(totals.otherInMinor);

const periodRawOf = (
  book: EntityBook,
  bound: Bound
): Effect.Effect<
  { readonly incomeMinor: bigint; readonly spendMinor: bigint },
  ReportOverflow
> => {
  const { summary } = book;

  if (summary !== undefined) {
    return Effect.succeed({
      incomeMinor: summary.periodIncomeMinor,
      spendMinor: summary.periodSpendMinor,
    });
  }

  return totalsOf(flowsIn(book.flows, bound), book.currency).pipe(
    Effect.map((totals) => ({
      incomeMinor: incomeOf(totals),
      spendMinor: BigInt(totals.spendMinor),
    }))
  );
};

const rollingIncomeOf = (
  book: EntityBook
): Effect.Effect<bigint, ReportOverflow> => {
  const { summary } = book;

  if (summary !== undefined) {
    return Effect.succeed(summary.rolling12mIncomeMinor);
  }

  return totalsOf(
    flowsIn(book.flows, boundOf(addDays(book.today, -364), book.today)),
    book.currency
  ).pipe(Effect.map(incomeOf));
};

export const entityOf = (
  book: EntityBook,
  bound: Bound,
  currency: CurrencyCode
): Effect.Effect<EntitySummary, BalanceFailure> =>
  Effect.gen(function* entitySummary() {
    const period = yield* periodRawOf(book, bound);
    const month = monthOfDate(book.today);

    const monthTotals = yield* totalsOf(
      flowsIn(book.flows, monthBound(month)),
      book.currency
    );

    let pastIncome = 0n;
    let pastSpend = 0n;

    for (const past of baselineMonthsOf(book.today)) {
      const pastTotals = yield* totalsOf(
        flowsIn(book.flows, monthBound(past)),
        book.currency
      );

      pastIncome +=
        BigInt(pastTotals.incomeMinor) + BigInt(pastTotals.otherInMinor);
      pastSpend += BigInt(pastTotals.spendMinor);
    }

    const incomeMinor = yield* inCurrency(
      book,
      currency,
      period.incomeMinor,
      "income in the period"
    );

    const spendMinor = yield* inCurrency(
      book,
      currency,
      period.spendMinor,
      "spend in the period"
    );

    const balance = yield* totalBalanceOf(book.accounts, currency, book.rates);
    const invested = yield* investedOf(book.holdings, currency, book.rates);
    const recurring = yield* recurringOf(book.charges, currency, book.rates);

    const inbox =
      book.summary === undefined ? inboxOf(book.flows) : book.summary.inbox;

    const income = BigInt(incomeMinor);
    const spend = BigInt(spendMinor);

    const rollingRaw = yield* rollingIncomeOf(book);

    const rolling12mRoomMinor = yield* inCurrency(
      book,
      currency,
      rollingRaw,
      "rolling 12-month turnover"
    );

    const rollingBookMinor = yield* minorOrOverflow(
      rollingRaw,
      "rolling 12-month turnover"
    );

    const rolling12mGbpMinor = yield* convertedOf(
      moneyOf(book.currency, rollingBookMinor),
      gbpCurrency,
      book.rates
    ).pipe(
      Effect.map((converted) => converted.minor),
      Effect.option
    );

    return {
      baselineIncomeMinor: yield* inCurrency(
        book,
        currency,
        pastIncome,
        "baseline income"
      ),
      baselineSpendMinor: yield* inCurrency(
        book,
        currency,
        pastSpend,
        "baseline spend"
      ),
      card: {
        cashMinor: balance.totalMinor,
        inboxCount: inbox.totalNeedsAction,
        incomeMinor,
        investedMinor: invested.investedMinor,
        kind: book.profile.kind,
        name: book.profile.name,
        netSavedMinor: yield* minorOrOverflow(income - spend, "net saved"),
        profileId: book.profileId,
        recurringMonthlyMinor: recurring.monthlyMinor,
        savingsRateBps: savingsRateOf(income, spend),
        spendMinor,
      },
      compliance: book.compliance ?? emptyCompliance,
      holdingCount: invested.holdingCount,
      inbox,
      monthSpendMinor: yield* inCurrency(
        book,
        currency,
        BigInt(monthTotals.spendMinor),
        "spend this month"
      ),
      movers: yield* spendMoversOf(book, currency),
      obligations: book.obligations ?? [],
      recurring,
      rolling12mGbpMinor,
      rolling12mRoomMinor,
      unpricedCount: invested.unpricedCount,
    };
  });

const totalOf = (values: readonly number[]): bigint => {
  let total = 0n;

  for (const value of values) {
    total += BigInt(value);
  }

  return total;
};

const byDeltaDescending = (left: SpendMover, right: SpendMover): number => {
  if (left.deltaMinor !== right.deltaMinor) {
    return right.deltaMinor - left.deltaMinor;
  }

  return compareText(left.categoryName, right.categoryName);
};

const vatStatusOf = (percent: number): WatchdogSeverity => {
  if (percent >= 100) {
    return "alert";
  }

  if (percent >= 80) {
    return "warning";
  }

  return "ok";
};

const vatWatchdogOf = (
  entities: readonly EntitySummary[],
  currency: CurrencyCode
): Effect.Effect<VatThresholdWatchdog, ReportOverflow> =>
  Effect.gen(function* computeVatWatchdog() {
    const business = entities.filter(
      (entity) => entity.card.kind === "business"
    );

    const allHaveGbp = business.every((entity) =>
      Option.isSome(entity.rolling12mGbpMinor ?? Option.none())
    );

    let rolling = 0n;

    for (const entity of business) {
      if (allHaveGbp) {
        const gbpAmount = entity.rolling12mGbpMinor ?? Option.none();

        if (Option.isSome(gbpAmount)) {
          rolling += BigInt(gbpAmount.value);
        }
      } else {
        rolling += BigInt(entity.rolling12mRoomMinor ?? 0);
      }
    }

    const clamped = rolling < 0n ? 0n : rolling;

    const percentOfThreshold = Number(
      (clamped * 100n) / UK_VAT_THRESHOLD_MINOR
    );

    return {
      currency: allHaveGbp ? gbpCurrency : currency,
      percentOfThreshold,
      rolling12mIncomeMinor: yield* minorOrOverflow(
        clamped,
        "rolling 12-month turnover"
      ),
      status: vatStatusOf(percentOfThreshold),
      thresholdMinor: yield* minorOrOverflow(
        UK_VAT_THRESHOLD_MINOR,
        "UK VAT threshold"
      ),
    };
  });

const missingInvoicesWatchdogOf = (
  entities: readonly EntitySummary[]
): MissingInvoicesWatchdog => {
  const business = entities.filter((entity) => entity.card.kind === "business");
  const scope = business.length > 0 ? business : entities;

  let currentMonthCount = 0;
  let last90DaysCount = 0;

  for (const entity of scope) {
    const snapshot = entity.compliance ?? emptyCompliance;

    currentMonthCount += snapshot.missingInvoicesMonthCount;
    last90DaysCount += snapshot.missingInvoices90dCount;
  }

  return {
    currentMonthCount,
    last90DaysCount,
    status: currentMonthCount > 0 || last90DaysCount > 0 ? "warning" : "ok",
  };
};

const byRebillNewest = (
  left: CancelledRebill,
  right: CancelledRebill
): number => {
  if (left.occurredOn !== right.occurredOn) {
    return compareText(right.occurredOn, left.occurredOn);
  }

  return compareText(left.subscriptionId, right.subscriptionId);
};

const cancelledRebillsOf = (
  entities: readonly EntitySummary[]
): readonly CancelledRebill[] => {
  const rebills: CancelledRebill[] = [];

  for (const entity of entities) {
    const snapshot = entity.compliance ?? emptyCompliance;

    for (const item of snapshot.cancelledRebills) {
      rebills.push(item);
    }
  }

  return rebills.toSorted(byRebillNewest).slice(0, MAX_CANCELLED_REBILLS);
};

const byStaleAccount = (
  left: StaleFeedAccount,
  right: StaleFeedAccount
): number => {
  const labelOrder = compareText(left.label, right.label);

  return labelOrder === 0
    ? compareText(left.accountId, right.accountId)
    : labelOrder;
};

const bankFeedsWatchdogOf = (
  entities: readonly EntitySummary[]
): BankFeedsWatchdog => {
  const staleAccounts: StaleFeedAccount[] = [];
  let upcomingObligationsCount = 0;
  let nextObligationDueOn: DateOnly | null = null;

  for (const entity of entities) {
    const snapshot = entity.compliance ?? emptyCompliance;

    for (const account of snapshot.staleAccounts) {
      staleAccounts.push(account);
    }

    for (const obligation of entity.obligations ?? []) {
      if (Predicate.isTagged(obligation.status, "Estimated")) {
        upcomingObligationsCount += 1;

        if (
          nextObligationDueOn === null ||
          obligation.dueOn < nextObligationDueOn
        ) {
          nextObligationDueOn = obligation.dueOn;
        }
      }
    }
  }

  const sorted = staleAccounts.toSorted(byStaleAccount);

  return {
    nextObligationDueOn,
    staleAccounts: sorted,
    staleCount: sorted.length,
    status: sorted.length > 0 ? "warning" : "ok",
    upcomingObligationsCount,
  };
};

const watchdogsOf = (
  entities: readonly EntitySummary[],
  currency: CurrencyCode
): Effect.Effect<ComplianceWatchdogs, ReportOverflow> =>
  Effect.gen(function* buildWatchdogs() {
    return {
      bankFeeds: bankFeedsWatchdogOf(entities),
      cancelledRebills: cancelledRebillsOf(entities),
      missingInvoices: missingInvoicesWatchdogOf(entities),
      vatThreshold: yield* vatWatchdogOf(entities, currency),
    };
  });

export interface ControlRoomInput {
  readonly currency: CurrencyCode;
  readonly entities: readonly EntitySummary[];
  readonly period: Period;
  readonly today: DateOnly;
}

export const controlRoomOf = (
  input: ControlRoomInput
): Effect.Effect<ControlRoom, ReportOverflow> =>
  Effect.gen(function* controlRoom() {
    const { entities } = input;
    const cards = entities.map((entity) => entity.card);
    const cash = totalOf(cards.map((card) => card.cashMinor));
    const invested = totalOf(cards.map((card) => card.investedMinor));
    const income = totalOf(cards.map((card) => card.incomeMinor));
    const spend = totalOf(cards.map((card) => card.spendMinor));
    const months = BigInt(BASELINE_MONTHS);

    const pastIncome = totalOf(
      entities.map((entity) => entity.baselineIncomeMinor)
    );

    const pastSpend = totalOf(
      entities.map((entity) => entity.baselineSpendMinor)
    );

    const monthSpend = totalOf(
      entities.map((entity) => entity.monthSpendMinor)
    );

    const month = monthOfDate(input.today);
    const totalDays = monthLength(month);
    const elapsedDays = ordinalOf(input.today) - ordinalOf(startOfMonth(month));

    const projected = roundHalfAwayFromZero(
      monthSpend * BigInt(totalDays),
      BigInt(elapsedDays + 1)
    );

    const averageSpend = roundHalfAwayFromZero(pastSpend, months);

    const suggested = totalOf(
      entities.map((entity) => entity.inbox.suggestedCount)
    );

    const uncategorized = totalOf(
      entities.map((entity) => entity.inbox.uncategorizedCount)
    );

    const annual = totalOf(
      entities.map((entity) => entity.recurring.annualMinor)
    );

    const monthly = totalOf(
      entities.map((entity) => entity.recurring.monthlyMinor)
    );

    const movers = entities
      .flatMap((entity) => entity.movers)
      .toSorted(byDeltaDescending)
      .slice(0, MOVER_LIMIT);

    return {
      baseline: {
        incomeMinor: yield* minorOrOverflow(
          roundHalfAwayFromZero(pastIncome, months),
          "average monthly income"
        ),
        months: baselineMonthsOf(input.today),
        savingsRateBps: savingsRateOf(pastIncome, pastSpend),
        spendMinor: yield* minorOrOverflow(
          averageSpend,
          "average monthly spend"
        ),
      },
      cashMinor: yield* minorOrOverflow(cash, "cash"),
      currency: input.currency,
      entities: cards,
      holdingCount: Number(
        totalOf(entities.map((entity) => entity.holdingCount))
      ),
      inbox: {
        suggestedCount: Number(suggested),
        totalNeedsAction: Number(suggested + uncategorized),
        uncategorizedCount: Number(uncategorized),
      },
      incomeMinor: yield* minorOrOverflow(income, "income"),
      investedMinor: yield* minorOrOverflow(invested, "invested value"),
      netSavedMinor: yield* minorOrOverflow(income - spend, "net saved"),
      netWorthMinor: yield* minorOrOverflow(cash + invested, "net worth"),
      pace: {
        baselineSpendMinor: yield* minorOrOverflow(
          averageSpend,
          "average monthly spend"
        ),
        elapsedDays: elapsedDays + 1,
        month,
        paceDeltaMinor: yield* minorOrOverflow(
          projected - averageSpend,
          "pace against the average"
        ),
        projectedSpendMinor: yield* minorOrOverflow(
          projected,
          "projected spend this month"
        ),
        spendMinor: yield* minorOrOverflow(monthSpend, "spend this month"),
        totalDays,
      },
      period: input.period,
      recurring: {
        activeCount: Number(
          totalOf(entities.map((entity) => entity.recurring.activeCount))
        ),
        annualMinor: yield* minorOrOverflow(annual, "recurring annual cost"),
        monthlyMinor: yield* minorOrOverflow(monthly, "recurring monthly cost"),
      },
      savingsRateBps: savingsRateOf(income, spend),
      spendMinor: yield* minorOrOverflow(spend, "spend"),
      topSpendMovers: movers,
      unpricedCount: Number(
        totalOf(entities.map((entity) => entity.unpricedCount))
      ),
      watchdogs: yield* watchdogsOf(entities, input.currency),
    };
  });
