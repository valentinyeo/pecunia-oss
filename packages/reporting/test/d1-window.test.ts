import { describe, expect, it } from "@effect/vitest";
import { CurrentPerson, PersonSchema } from "@pecunia/access";
import { openDemoSqliteLayer } from "@pecunia/database/node-sqlite";
import { SqliteClient } from "@pecunia/database/sqlite-client";
import { Effect, Layer, Option, Ref, Schema } from "effect";

import {
  listMonths,
  readControlRoom,
  readFixedCosts,
  readIncome,
  readSpending,
  spendingSummary,
} from "../src/capabilities.js";
import { d1ReportSourceLayer } from "../src/d1.js";
import { wholeBook } from "../src/date.js";
import { MixedCurrency } from "../src/errors.js";
import type {
  Bound,
  FixedCostsWindow,
  PeriodChoice,
  ProfileId,
} from "../src/model.js";
import {
  BoundSchema,
  DateOnlySchema,
  FixedCostsWindowSchema,
  PeriodChoiceSchema,
  ProfileIdSchema,
  YearMonthSchema,
} from "../src/model.js";
import { ReportService } from "../src/service.js";
import { ReportSource } from "../src/source.js";

const seededProfileId = "0192f0c1-0001-702d-8484-48490b729601";

type Source = ReportSource["Service"];

const wholeBookSourceOf = (
  source: Source,
  transactions: Source["transactions"]
): Source => {
  const base: Source = {
    accounts: source.accounts,
    baseCurrency: source.baseCurrency,
    categories: source.categories,
    holdings: source.holdings,
    obligations: source.obligations,
    payees: source.payees,
    profile: source.profile,
    rates: source.rates,
    recurring: source.recurring,
    today: source.today,
    transactions,
  };

  const withCompliance: Source =
    source.compliance === undefined
      ? base
      : { ...base, compliance: source.compliance };

  return source.merchantAliases === undefined
    ? withCompliance
    : { ...withCompliance, merchantAliases: source.merchantAliases };
};

const recordingBookLayer = (
  loaded: Ref.Ref<readonly string[]>,
  honourWindow: boolean
) =>
  Effect.gen(function* buildRecordingBook() {
    const today = yield* Schema.decodeEffect(DateOnlySchema)("2025-12-15");

    const person = yield* Schema.decodeEffect(PersonSchema)({
      email: "demo@example.com",
      memberships: [{ profileId: seededProfileId, role: "owner" }],
      personId: "person-demo",
    });

    const recordingSource = Layer.effect(
      ReportSource,
      Effect.gen(function* recordLoadedRows() {
        const source = yield* ReportSource;

        const transactions = (profileId: ProfileId, bound: Bound) => {
          const read = honourWindow ? bound : wholeBook;

          return source
            .transactions(profileId, read)
            .pipe(
              Effect.tap((rows) =>
                Ref.update(loaded, (dates) => [
                  ...dates,
                  ...rows.map((row) => row.valueDate),
                ])
              )
            );
        };

        return honourWindow
          ? { ...source, transactions }
          : wholeBookSourceOf(source, transactions);
      })
    ).pipe(Layer.provide(d1ReportSourceLayer({ today })));

    return Layer.mergeAll(
      ReportService.layer.pipe(Layer.provide(recordingSource)),
      Layer.succeed(CurrentPerson, person)
    ).pipe(Layer.provideMerge(openDemoSqliteLayer()));
  }).pipe(Layer.unwrap);

const readBoundedReports = Effect.gen(function* readBoundedBook() {
  const profileId =
    yield* Schema.decodeEffect(ProfileIdSchema)(seededProfileId);

  const october = PeriodChoiceSchema.cases.NamedMonth.make({
    month: YearMonthSchema.make("2025-10"),
  });

  const autumn = BoundSchema.cases.Between.make({
    from: DateOnlySchema.make("2025-09-01"),
    to: DateOnlySchema.make("2025-11-30"),
  });

  return {
    income: yield* readIncome.handler({
      clientId: Option.none(),
      period: october,
      profileId,
    }),
    spending: yield* readSpending.handler({ period: october, profileId }),
    summary: yield* spendingSummary.handler({ bound: autumn, profileId }),
  };
});

const seededProfile = Schema.decodeEffect(ProfileIdSchema)(seededProfileId);

const heldMonths = seededProfile.pipe(
  Effect.flatMap((profileId) => listMonths.handler({ profileId }))
);

const fixedCostsFor = (window: FixedCostsWindow) =>
  seededProfile.pipe(
    Effect.flatMap((profileId) => readFixedCosts.handler({ profileId, window }))
  );

const lastMonth = FixedCostsWindowSchema.cases.LastMonth.make({});

const lastTwelveMonths = FixedCostsWindowSchema.cases.Months.make({
  count: 12,
});

const controlRoomFor = (period: PeriodChoice) =>
  seededProfile.pipe(
    Effect.flatMap((profileId) =>
      readControlRoom.handler({ period, profileIds: [profileId] })
    )
  );

const thisMonth = PeriodChoiceSchema.cases.Month.make({});

const wholeHistory = PeriodChoiceSchema.cases.All.make({});

const february = PeriodChoiceSchema.cases.NamedMonth.make({
  month: YearMonthSchema.make("2025-02"),
});

const withForeignBaseRow = <A, E, R>(read: Effect.Effect<A, E, R>) =>
  Effect.gen(function* storeForeignBaseRow() {
    const sqlite = yield* SqliteClient;

    yield* sqlite.execute("PRAGMA foreign_keys = OFF");

    yield* sqlite.execute(
      "UPDATE transactions SET source_currency = 'USD', base_currency = 'USD' WHERE external_id = 'transaction-demo-06'"
    );

    yield* sqlite.execute("PRAGMA foreign_keys = ON");

    return yield* read;
  });

const readWith = <A, E>(
  honourWindow: boolean,
  read: Effect.Effect<A, E, CurrentPerson | ReportService | SqliteClient>
) =>
  Effect.gen(function* readThroughRecordingBook() {
    const loaded = yield* Ref.make<readonly string[]>([]);

    const reports = yield* read.pipe(
      Effect.provide(recordingBookLayer(loaded, honourWindow))
    );

    return { loaded: yield* Ref.get(loaded), reports };
  });

describe("period-scoped reports read only the period's rows from D1", () => {
  it.effect(
    "gives the same Spending, Income and spending summary totals while loading only lines dated inside the period",
    () =>
      Effect.gen(function* compareWindowedReads() {
        const windowed = yield* readWith(true, readBoundedReports);
        const wholeBookRead = yield* readWith(false, readBoundedReports);

        expect(windowed.reports).toEqual(wholeBookRead.reports);
        expect(windowed.loaded.length).toBeGreaterThan(0);
        expect(windowed.loaded.length).toBeLessThan(
          wholeBookRead.loaded.length
        );

        const outside = windowed.loaded.filter(
          (date) => date < "2025-09-01" || date > "2025-11-30"
        );

        expect(outside).toEqual([]);
      })
  );
});

describe("month list and fixed costs skip the whole-book row read", () => {
  it.effect(
    "lists the months that hold counted lines without loading a single transaction row",
    () =>
      Effect.gen(function* compareMonthLists() {
        const fast = yield* readWith(true, heldMonths);
        const wholeBookRead = yield* readWith(false, heldMonths);

        expect(fast.reports).toEqual(wholeBookRead.reports);

        expect(fast.reports.months).toEqual([
          "2025-11",
          "2025-10",
          "2025-09",
          "2025-05",
          "2025-04",
          "2025-03",
          "2025-02",
          "2025-01",
        ]);

        expect(fast.loaded).toEqual([]);
        expect(wholeBookRead.loaded.length).toBeGreaterThan(0);
      })
  );

  it.effect(
    "gives the same fixed costs for last month and the last twelve months while last month loads only November's lines",
    () =>
      Effect.gen(function* compareFixedCosts() {
        const fastLastMonth = yield* readWith(true, fixedCostsFor(lastMonth));

        const wholeLastMonth = yield* readWith(false, fixedCostsFor(lastMonth));

        const fastLastYear = yield* readWith(
          true,
          fixedCostsFor(lastTwelveMonths)
        );

        const wholeLastYear = yield* readWith(
          false,
          fixedCostsFor(lastTwelveMonths)
        );

        expect(fastLastMonth.reports).toEqual(wholeLastMonth.reports);
        expect(fastLastYear.reports).toEqual(wholeLastYear.reports);

        const coffee = fastLastMonth.reports.categories
          .flatMap((category) => category.vendors)
          .filter((vendor) => vendor.vendor === "Demo Coffee");

        expect(coffee.map((vendor) => vendor.recurring)).toEqual([true]);

        const outside = fastLastMonth.loaded.filter(
          (date) => date < "2025-11-01" || date > "2025-11-30"
        );

        expect(fastLastMonth.loaded.length).toBeGreaterThan(0);
        expect(outside).toEqual([]);

        expect(wholeLastMonth.loaded.length).toBeGreaterThan(
          fastLastMonth.loaded.length
        );
      })
  );

  it.effect(
    "still refuses a book with a line in another base currency, even an ignored line outside the window",
    () =>
      Effect.gen(function* compareMixedCurrencyRefusals() {
        const fastMonths = yield* readWith(
          true,
          withForeignBaseRow(heldMonths).pipe(Effect.flip)
        );

        const wholeMonths = yield* readWith(
          false,
          withForeignBaseRow(heldMonths).pipe(Effect.flip)
        );

        const fastCosts = yield* readWith(
          true,
          withForeignBaseRow(fixedCostsFor(lastMonth)).pipe(Effect.flip)
        );

        const wholeCosts = yield* readWith(
          false,
          withForeignBaseRow(fixedCostsFor(lastMonth)).pipe(Effect.flip)
        );

        expect(fastMonths.reports).toBeInstanceOf(MixedCurrency);
        expect(fastMonths.reports).toEqual(wholeMonths.reports);
        expect(fastCosts.reports).toBeInstanceOf(MixedCurrency);
        expect(fastCosts.reports).toEqual(wholeCosts.reports);
      })
  );
});

describe("the control room reads only the pace window from D1", () => {
  it.effect(
    "gives the same control room for this month, all time and a month before the window while loading only September to December lines",
    () =>
      Effect.gen(function* compareControlRooms() {
        for (const period of [thisMonth, wholeHistory, february]) {
          const fast = yield* readWith(true, controlRoomFor(period));
          const wholeBookRead = yield* readWith(false, controlRoomFor(period));

          expect(fast.reports).toEqual(wholeBookRead.reports);
          expect(fast.loaded.length).toBeGreaterThan(0);
          expect(fast.loaded.length).toBeLessThan(wholeBookRead.loaded.length);

          const outside = fast.loaded.filter(
            (date) => date < "2025-09-01" || date > "2025-12-31"
          );

          expect(outside).toEqual([]);
        }
      })
  );

  it.effect(
    "still refuses a book with a line in another base currency, even outside the pace window",
    () =>
      Effect.gen(function* compareControlRoomRefusals() {
        const fast = yield* readWith(
          true,
          withForeignBaseRow(controlRoomFor(thisMonth)).pipe(Effect.flip)
        );

        const wholeBookRead = yield* readWith(
          false,
          withForeignBaseRow(controlRoomFor(thisMonth)).pipe(Effect.flip)
        );

        expect(fast.reports).toBeInstanceOf(MixedCurrency);
        expect(fast.reports).toEqual(wholeBookRead.reports);
      })
  );
});
