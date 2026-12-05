import { expect, it } from "@effect/vitest";
import { CurrentPerson, PersonSchema } from "@pecunia/access";
import type { Person } from "@pecunia/access";
import type { Transaction } from "@pecunia/core/model";
import { codecs, parse } from "@pecunia/core/model";
import { Effect, Layer, Predicate, Schema } from "effect";

import { readControlRoom } from "../src/capabilities.js";
import { savingsRateOf } from "../src/control-room.js";
import { memoryReportSourceLayer } from "../src/memory.js";
import type { MemoryReportBook } from "../src/memory.js";
import type {
  AccountBalance,
  ChargeFrequency,
  ChargeStatus,
  HoldingPosition,
  HoldingState,
  ProfileId,
  RecurringCharge,
} from "../src/model.js";
import {
  AccountBalanceSchema,
  HoldingPositionSchema,
  PeriodChoiceSchema,
  RecurringChargeSchema,
} from "../src/model.js";
import { ReportService } from "../src/service.js";
import {
  categoryOf,
  currencyOf,
  dateOf,
  rateOf,
  transactionOf,
  uuidOf,
} from "./fixtures.js";

const personalId: ProfileId = parse(codecs.profileId, uuidOf(7001));

const businessId: ProfileId = parse(codecs.profileId, uuidOf(7002));

const studioId: ProfileId = parse(codecs.profileId, uuidOf(7003));

const today = dateOf("2024-04-15");

const eur = currencyOf("EUR");

const gbp = currencyOf("GBP");

const usd = currencyOf("USD");

const april = PeriodChoiceSchema.cases.Month.make({});

const categoryIds = {
  dining: uuidOf(7102),
  groceries: uuidOf(7101),
  hosting: uuidOf(7104),
  software: uuidOf(7103),
  transport: uuidOf(7105),
};

const pastDates = ["2024-01-10", "2024-02-10", "2024-03-10"] as const;

const accountOf = (
  index: number,
  currency: string,
  minor: number
): AccountBalance =>
  Schema.decodeSync(AccountBalanceSchema)({
    accountId: uuidOf(index),
    balance: { currency, minor },
    kind: "current",
    name: `Demo Bank ${index}`,
  });

interface MoneySeed {
  readonly currency: string;
  readonly minor: number;
}

interface HoldingSeed {
  readonly costBasis: MoneySeed | null;
  readonly lastPrice: MoneySeed | null;
  readonly quantityMicros: number;
  readonly state: HoldingState;
}

const holdingOf = (seed: HoldingSeed): HoldingPosition =>
  Schema.decodeSync(HoldingPositionSchema)(seed);

const chargeOf = (
  frequency: ChargeFrequency,
  status: ChargeStatus,
  currency: string,
  minor: number
): RecurringCharge =>
  Schema.decodeSync(RecurringChargeSchema)({
    frequency,
    status,
    typicalBase: { currency, minor },
  });

const spendIn =
  (currency: string) =>
  (
    id: number,
    valueDate: string,
    minor: number,
    categoryId: string
  ): Transaction =>
    transactionOf({ categoryId, currency, id, minor, valueDate });

const eurSpend = spendIn("EUR");

const gbpSpend = spendIn("GBP");

const incomeOf = (id: number, valueDate: string, minor: number) =>
  transactionOf({
    classification: "Income",
    direction: "in",
    id,
    minor,
    valueDate,
  });

const personalBook: MemoryReportBook = {
  accounts: [accountOf(7401, "EUR", 500_000)],
  baseCurrency: eur,
  categories: [
    categoryOf(categoryIds.groceries, "Groceries", "personal", null),
    categoryOf(categoryIds.dining, "Dining", "personal", null),
    categoryOf(categoryIds.transport, "Transport", "personal", null),
  ],
  holdings: [
    holdingOf({
      costBasis: null,
      lastPrice: { currency: "USD", minor: 15_000 },
      quantityMicros: 2_500_000,
      state: "active",
    }),
    holdingOf({
      costBasis: { currency: "EUR", minor: 20_000 },
      lastPrice: null,
      quantityMicros: 1_000_000,
      state: "pending",
    }),
    holdingOf({
      costBasis: null,
      lastPrice: null,
      quantityMicros: 3_000_000,
      state: "active",
    }),
    holdingOf({
      costBasis: null,
      lastPrice: { currency: "EUR", minor: 999_999 },
      quantityMicros: 1_000_000,
      state: "closed",
    }),
  ],
  obligations: [],
  payees: [],
  profileId: personalId,
  profileKind: "personal",
  profileName: "Personal",
  rates: [{ from: usd, rate: rateOf("0.92"), to: eur }],
  recurring: [
    chargeOf("monthly", "confirmed", "EUR", 1000),
    chargeOf("weekly", "detected", "EUR", 500),
    chargeOf("annual", "cancelled", "EUR", 12_000),
    chargeOf("quarterly", "dismissed", "EUR", 3000),
  ],
  today,
  transactions: [
    ...pastDates.flatMap((date, index) => [
      incomeOf(7500 + index, date, 300_000),
      eurSpend(7510 + index, date, 30_000, categoryIds.groceries),
      eurSpend(7520 + index, date, 10_000, categoryIds.dining),
      eurSpend(7530 + index, date, 5000, categoryIds.transport),
    ]),
    incomeOf(7540, "2024-04-01", 300_000),
    eurSpend(7541, "2024-04-02", 40_000, categoryIds.groceries),
    eurSpend(7542, "2024-04-03", 30_000, categoryIds.dining),
    eurSpend(7543, "2024-04-04", 1000, categoryIds.transport),
    transactionOf({ id: 7544, minor: 5000, valueDate: "2024-04-05" }),
    transactionOf({
      categoryId: categoryIds.dining,
      id: 7545,
      minor: 2000,
      suggested: true,
      valueDate: "2024-04-06",
    }),
    transactionOf({
      direction: "in",
      id: 7546,
      minor: 20_000,
      valueDate: "2024-04-08",
    }),
    transactionOf({
      direction: "in",
      id: 7547,
      minor: 30_000,
      valueDate: "2024-03-20",
    }),
  ],
};

const businessBook: MemoryReportBook = {
  accounts: [accountOf(7402, "EUR", 1_000_000)],
  baseCurrency: eur,
  categories: [categoryOf(categoryIds.software, "Software", "business", null)],
  obligations: [],
  payees: [],
  profileId: businessId,
  profileKind: "business",
  profileName: "Business",
  rates: [],
  today,
  transactions: [
    ...pastDates.flatMap((date, index) => [
      incomeOf(7600 + index, date, 400_000),
      eurSpend(7610 + index, date, 60_000, categoryIds.software),
    ]),
    incomeOf(7620, "2024-04-01", 500_000),
    eurSpend(7621, "2024-04-02", 100_000, categoryIds.software),
  ],
};

const studioBook: MemoryReportBook = {
  accounts: [accountOf(7403, "GBP", 100_000)],
  baseCurrency: gbp,
  categories: [categoryOf(categoryIds.hosting, "Hosting", "business", null)],
  obligations: [],
  payees: [],
  profileId: studioId,
  profileKind: "business",
  profileName: "Example Studio",
  rates: [{ from: gbp, rate: rateOf("1.17"), to: eur }],
  recurring: [chargeOf("monthly", "confirmed", "GBP", 1000)],
  today,
  transactions: [
    ...pastDates.map((date, index) =>
      gbpSpend(7700 + index, date, 3000, categoryIds.hosting)
    ),
    gbpSpend(7710, "2024-04-02", 10_000, categoryIds.hosting),
  ],
};

const sourceLayer = memoryReportSourceLayer({
  books: [personalBook, businessBook, studioBook],
  emptyBaseCurrency: eur,
  emptyToday: today,
});

const serviceLayer = ReportService.layer.pipe(Layer.provide(sourceLayer));

const personWith = (profileIds: readonly ProfileId[]): Person =>
  Schema.decodeSync(PersonSchema)({
    email: "owner@example.com",
    memberships: profileIds.map((profileId) => ({ profileId, role: "viewer" })),
    personId: "person-owner",
  });

const owner = personWith([personalId, businessId, studioId]);

const layerFor = (person: Person) =>
  Layer.mergeAll(serviceLayer, Layer.succeed(CurrentPerson, person));

const everyEntity = [personalId, businessId, studioId];

const readAll = Effect.provide(
  readControlRoom.handler({ period: april, profileIds: everyEntity }),
  layerFor(owner)
);

it.effect(
  "net worth is every account balance plus open holdings, in the first profile's currency",
  () =>
    Effect.gen(function* netWorth() {
      const room = yield* readAll;

      expect(room.currency).toBe("EUR");
      expect(room.cashMinor).toBe(500_000 + 1_000_000 + 117_000);
      expect(room.investedMinor).toBe(34_500 + 20_000);
      expect(room.netWorthMinor).toBe(1_671_500);
      expect(room.holdingCount).toBe(3);
      expect(room.unpricedCount).toBe(2);

      const names = room.entities.map((entity) => entity.name);
      const cash = room.entities.map((entity) => entity.cashMinor);
      const invested = room.entities.map((entity) => entity.investedMinor);

      expect(names).toStrictEqual(["Personal", "Business", "Example Studio"]);
      expect(cash).toStrictEqual([500_000, 1_000_000, 117_000]);
      expect(invested).toStrictEqual([54_500, 0, 0]);
    })
);

it.effect(
  "the savings rate counts every unignored inflow, not only classified income, and is null with no inflow",
  () =>
    Effect.gen(function* savingsRate() {
      const room = yield* readAll;

      expect(room.incomeMinor).toBe(820_000);
      expect(room.spendMinor).toBe(78_000 + 100_000 + 11_700);
      expect(room.netSavedMinor).toBe(room.incomeMinor - room.spendMinor);
      expect(room.savingsRateBps).toBe(7687);

      const rates = room.entities.map((entity) => entity.savingsRateBps);

      expect(rates).toStrictEqual([7563, 8000, null]);

      expect(room.entities[2]?.netSavedMinor).toBe(-11_700);
    })
);

it("the savings rate rounds half away from zero and can go negative", () => {
  expect(savingsRateOf(3n, 1n)).toBe(6667);
  expect(savingsRateOf(100n, 150n)).toBe(-5000);
  expect(savingsRateOf(100n, 100n)).toBe(0);
  expect(savingsRateOf(0n, 10n)).toBeNull();
});

it.effect(
  "the baseline averages the three months before today and the pace projects this month",
  () =>
    Effect.gen(function* baseline() {
      const room = yield* readAll;

      expect(room.baseline.months).toStrictEqual([
        "2024-01",
        "2024-02",
        "2024-03",
      ]);

      expect(room.baseline.spendMinor).toBe(108_510);
      expect(room.baseline.incomeMinor).toBe(710_000);
      expect(room.baseline.savingsRateBps).toBe(8472);
      expect(room.pace.month).toBe("2024-04");
      expect(room.pace.elapsedDays).toBe(15);
      expect(room.pace.totalDays).toBe(30);
      expect(room.pace.spendMinor).toBe(189_700);
      expect(room.pace.projectedSpendMinor).toBe(379_400);
      expect(room.pace.paceDeltaMinor).toBe(379_400 - 108_510);
    })
);

it.effect(
  "spend movers compare month-to-date spend with the prorated 3-month average, largest gap first",
  () =>
    Effect.gen(function* movers() {
      const room = yield* readAll;

      const rows = room.topSpendMovers.map((mover) => [
        mover.categoryName,
        mover.currentMinor,
        mover.baselineMinor,
        mover.deltaMinor,
      ]);

      expect(rows).toStrictEqual([
        ["Software", 100_000, 30_000, 70_000],
        ["Dining", 32_000, 5000, 27_000],
        ["Groceries", 40_000, 15_000, 25_000],
        ["Hosting", 11_700, 1755, 9945],
      ]);

      for (const mover of room.topSpendMovers) {
        expect(mover.deltaMinor).toBe(mover.currentMinor - mover.baselineMinor);
      }

      expect(room.topSpendMovers[0]?.profileId).toBe(businessId);
    })
);

it.effect(
  "recurring cost counts confirmed and detected subscriptions only",
  () =>
    Effect.gen(function* recurring() {
      const room = yield* readAll;

      expect(room.recurring.activeCount).toBe(3);
      expect(room.recurring.annualMinor).toBe(12_000 + 26_000 + 14_040);
      expect(room.recurring.monthlyMinor).toBe(1000 + 2166 + 1170);

      const monthly = room.entities.map((card) => card.recurringMonthlyMinor);

      expect(monthly).toStrictEqual([3166, 0, 1170]);
    })
);

it.effect(
  "the inbox counts posted spend with no category or only a suggestion",
  () =>
    Effect.gen(function* inbox() {
      const room = yield* readAll;

      expect(room.inbox).toStrictEqual({
        suggestedCount: 1,
        totalNeedsAction: 2,
        uncategorizedCount: 1,
      });

      const counts = room.entities.map((entity) => entity.inboxCount);

      expect(counts).toStrictEqual([2, 0, 0]);
    })
);

it.effect(
  "one profile reads in its own currency and a repeated id counts once",
  () =>
    Effect.gen(function* singleProfile() {
      const room = yield* Effect.provide(
        readControlRoom.handler({
          period: april,
          profileIds: [studioId, studioId],
        }),
        layerFor(owner)
      );

      expect(room.currency).toBe("GBP");
      expect(room.entities).toHaveLength(1);
      expect(room.cashMinor).toBe(100_000);
      expect(room.spendMinor).toBe(10_000);
      expect(room.savingsRateBps).toBeNull();
      expect(room.recurring.annualMinor).toBe(12_000);
    })
);

it.effect(
  "a reader missing any one requested profile is refused before any sum",
  () =>
    Effect.gen(function* forbidden() {
      const failure = yield* Effect.provide(
        readControlRoom.handler({ period: april, profileIds: everyEntity }),
        layerFor(personWith([personalId, businessId]))
      ).pipe(Effect.flip);

      expect(Predicate.isTagged(failure, "Forbidden")).toBe(true);

      if (Predicate.isTagged(failure, "Forbidden")) {
        expect(failure.reason).toBe("notMember");
      }
    })
);
