import type { RateLookup } from "@pecunia/core/model";
import { Effect, Predicate } from "effect";

import { convertedOf, totalBalanceOf } from "./balance.js";
import type { BalanceFailure } from "./balance.js";
import { categoryRowsOf } from "./categories.js";
import type { CategoryTree } from "./categories.js";
import {
  addDays,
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
  Bound,
  CategoryId,
  ChargeFrequency,
  ControlRoom,
  CurrencyCode,
  DateOnly,
  EntityCard,
  EntityProfile,
  HoldingPosition,
  InboxCounts,
  MinorUnits,
  Money,
  Period,
  ProfileId,
  RecurringCharge,
  RecurringDrain,
  SavingsRate,
  SpendMover,
  YearMonth,
} from "./model.js";
import {
  compareText,
  minorOrOverflow,
  moneyOf,
  roundHalfAwayFromZero,
} from "./money.js";

export const BASELINE_MONTHS = 3;

export const MOVER_LIMIT = 5;

const QUANTITY_SCALE = 1_000_000n;

const BASIS_POINTS = 10_000n;

const MONTHS_IN_YEAR = 12n;

const chargesPerYear: Readonly<Record<ChargeFrequency, bigint>> = {
  annual: 1n,
  monthly: 12n,
  quarterly: 4n,
  weekly: 52n,
};

export interface EntityBook {
  readonly accounts: readonly AccountBalance[];
  readonly charges: readonly RecurringCharge[];
  readonly currency: CurrencyCode;
  readonly flows: readonly Flow[];
  readonly holdings: readonly HoldingPosition[];
  readonly profile: EntityProfile;
  readonly profileId: ProfileId;
  readonly rates: RateLookup;
  readonly today: DateOnly;
  readonly tree: CategoryTree;
}

export interface EntitySummary {
  readonly baselineIncomeMinor: MinorUnits;
  readonly baselineSpendMinor: MinorUnits;
  readonly card: EntityCard;
  readonly holdingCount: number;
  readonly inbox: InboxCounts;
  readonly monthSpendMinor: MinorUnits;
  readonly movers: readonly SpendMover[];
  readonly recurring: RecurringDrain;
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
): Effect.Effect<
  ReadonlyMap<CategoryId, CategorySpendEntry>,
  ReportOverflow
> =>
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

export const entityOf = (
  book: EntityBook,
  bound: Bound,
  currency: CurrencyCode
): Effect.Effect<EntitySummary, BalanceFailure> =>
  Effect.gen(function* entitySummary() {
    const totals = yield* totalsOf(flowsIn(book.flows, bound), book.currency);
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
      BigInt(totals.incomeMinor) + BigInt(totals.otherInMinor),
      "income in the period"
    );

    const spendMinor = yield* inCurrency(
      book,
      currency,
      BigInt(totals.spendMinor),
      "spend in the period"
    );

    const balance = yield* totalBalanceOf(book.accounts, currency, book.rates);
    const invested = yield* investedOf(book.holdings, currency, book.rates);
    const recurring = yield* recurringOf(book.charges, currency, book.rates);
    const inbox = inboxOf(book.flows);
    const income = BigInt(incomeMinor);
    const spend = BigInt(spendMinor);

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
      holdingCount: invested.holdingCount,
      inbox,
      monthSpendMinor: yield* inCurrency(
        book,
        currency,
        BigInt(monthTotals.spendMinor),
        "spend this month"
      ),
      movers: yield* spendMoversOf(book, currency),
      recurring,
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
    };
  });
