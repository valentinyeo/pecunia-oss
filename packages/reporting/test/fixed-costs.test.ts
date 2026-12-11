import { expect, it } from "@effect/vitest";
import { CurrentPerson } from "@pecunia/access";
import { Effect, Layer, Predicate, Schema } from "effect";

import { readFixedCosts } from "../src/capabilities.js";
import {
  addDays,
  boundOf,
  monthOfDate,
  monthsBetween,
  resolveFixedCostsWindow,
} from "../src/date.js";
import {
  demoBook,
  demoPerson,
  demoProfileId,
  demoReportSeed,
} from "../src/demo.js";
import { ReportSourceError } from "../src/errors.js";
import { memoryReportSourceLayer } from "../src/memory.js";
import type {
  FixedCostsReport,
  FixedCostsWindow,
  RecurringCharge,
} from "../src/model.js";
import {
  BoundSchema,
  FixedCostsWindowSchema,
  RecurringChargeSchema,
} from "../src/model.js";
import { ReportService } from "../src/service.js";
import { ReportSource } from "../src/source.js";
import { CASES, dateOf, seeded } from "./fixtures.js";
import { demoCapabilityLayer } from "./service-layer.js";

const windows = FixedCostsWindowSchema.cases;

const draw = seeded(20_261_211);

const randomToday = () => addDays(dateOf("1990-01-01"), draw(30_000));

const readWindow = (
  window: FixedCostsWindow,
  layer: Layer.Layer<CurrentPerson | ReportService> = demoCapabilityLayer
) =>
  Effect.provide(
    readFixedCosts.handler({ profileId: demoProfileId, window }),
    layer
  );

const labelsOf = (report: FixedCostsReport): readonly string[] =>
  report.categories.map((row) =>
    Predicate.isTagged(row.category, "Categorised")
      ? row.category.name
      : "Uncategorised"
  );

const shareTotal = (rows: readonly { readonly shareBasisPoints: number }[]) =>
  rows.reduce((total, row) => total + row.shareBasisPoints, 0);

const expectWholeReport = (report: FixedCostsReport) => {
  expect(
    report.categories.reduce((total, row) => total + row.spendMinor, 0)
  ).toBe(report.spendMinor);

  if (report.spendMinor > 0) {
    expect(shareTotal(report.categories)).toBe(10_000);
  }

  for (const category of report.categories) {
    expect(
      category.vendors.reduce((total, vendor) => total + vendor.spendMinor, 0)
    ).toBe(category.spendMinor);

    if (category.spendMinor > 0) {
      expect(shareTotal(category.vendors)).toBe(10_000);
    }

    const vendorSpends = category.vendors.map((vendor) => vendor.spendMinor);

    expect(vendorSpends).toStrictEqual(
      vendorSpends.toSorted((left, right) => right - left)
    );
  }

  const categorySpends = report.categories.map((row) => row.spendMinor);

  expect(categorySpends).toStrictEqual(
    categorySpends.toSorted((left, right) => right - left)
  );
};

it("a fixed preset resolves to the window it names against today", () => {
  const today = dateOf("2026-12-11");

  expect(resolveFixedCostsWindow(windows.All.make({}), today)).toStrictEqual(
    BoundSchema.cases.All.make({})
  );

  expect(
    resolveFixedCostsWindow(windows.ThisMonth.make({}), today)
  ).toStrictEqual(boundOf(dateOf("2026-12-01"), dateOf("2026-12-31")));

  expect(
    resolveFixedCostsWindow(windows.LastMonth.make({}), today)
  ).toStrictEqual(boundOf(dateOf("2026-11-01"), dateOf("2026-11-30")));

  expect(
    resolveFixedCostsWindow(windows.LastMonth.make({}), dateOf("2026-01-15"))
  ).toStrictEqual(boundOf(dateOf("2025-12-01"), dateOf("2025-12-31")));

  expect(
    resolveFixedCostsWindow(windows.Months.make({ count: 3 }), today)
  ).toStrictEqual(boundOf(dateOf("2026-10-01"), today));

  expect(
    resolveFixedCostsWindow(windows.Months.make({ count: 6 }), today)
  ).toStrictEqual(boundOf(dateOf("2026-07-01"), today));

  expect(
    resolveFixedCostsWindow(windows.Months.make({ count: 12 }), today)
  ).toStrictEqual(boundOf(dateOf("2026-01-01"), today));

  expect(
    resolveFixedCostsWindow(windows.UkTaxYear.make({}), today)
  ).toStrictEqual(boundOf(dateOf("2026-04-06"), today));

  expect(
    resolveFixedCostsWindow(windows.UkTaxYear.make({}), dateOf("2026-04-05"))
  ).toStrictEqual(boundOf(dateOf("2025-04-06"), dateOf("2026-04-05")));

  expect(
    resolveFixedCostsWindow(windows.UkTaxYear.make({}), dateOf("2026-04-06"))
  ).toStrictEqual(boundOf(dateOf("2026-04-06"), dateOf("2026-04-06")));

  expect(
    resolveFixedCostsWindow(
      windows.Between.make({
        from: dateOf("2025-02-01"),
        to: dateOf("2025-02-28"),
      }),
      today
    )
  ).toStrictEqual(boundOf(dateOf("2025-02-01"), dateOf("2025-02-28")));
});

it("the last N months start on a first and span N months to today", () => {
  for (let index = 0; index < CASES; index += 1) {
    const today = randomToday();
    const count = draw(60) + 1;

    const bound = resolveFixedCostsWindow(
      windows.Months.make({ count }),
      today
    );

    expect(Predicate.isTagged(bound, "Between")).toBe(true);

    if (Predicate.isTagged(bound, "Between")) {
      expect(bound.to).toBe(today);
      expect(bound.from.endsWith("-01")).toBe(true);
      expect(
        monthsBetween(monthOfDate(bound.from), monthOfDate(today))
      ).toHaveLength(count);
    }
  }
});

it("the UK tax year starts on the last 6 April on or before today", () => {
  for (let index = 0; index < CASES; index += 1) {
    const today = randomToday();
    const bound = resolveFixedCostsWindow(windows.UkTaxYear.make({}), today);

    expect(Predicate.isTagged(bound, "Between")).toBe(true);

    if (Predicate.isTagged(bound, "Between")) {
      const nextStart = `${Number(bound.from.slice(0, 4)) + 1}-04-06`;

      expect(bound.from.slice(5)).toBe("04-06");
      expect(bound.from <= today).toBe(true);
      expect(today < nextStart).toBe(true);
      expect(bound.to).toBe(today);
    }
  }
});

it.effect(
  "this month's fixed costs roll children into their root and group vendors inside it",
  () =>
    Effect.gen(function* thisMonth() {
      const report = yield* readWindow(windows.ThisMonth.make({}));

      expectWholeReport(report);
      expect(report.spendMinor).toBe(90_945);
      expect(report.transactionCount).toBe(7);
      expect(report.vendorCount).toBe(5);
      expect(labelsOf(report)).toStrictEqual([
        "Rent",
        "Living",
        "Software",
        "Transport",
      ]);

      const [, living] = report.categories;

      expect(living?.spendMinor).toBe(29_945);
      expect(living?.spendBucket).toBe("personal");
      expect(
        living?.vendors.map((vendor) => [
          vendor.vendor,
          vendor.spendMinor,
          vendor.transactionCount,
          vendor.recurring,
        ])
      ).toStrictEqual([
        ["Demo Market", 25_345, 3, true],
        ["Demo Ferry", 4600, 1, false],
      ]);

      expect(report.categories[2]?.spendBucket).toBe("business");
      expect(report.categories[0]?.vendors[0]?.recurring).toBe(true);
    })
);

it.effect("the last three months stop at today and leave later lines out", () =>
  Effect.gen(function* lastThreeMonths() {
    const report = yield* readWindow(windows.Months.make({ count: 3 }));

    expectWholeReport(report);
    expect(report.bound).toStrictEqual(
      boundOf(dateOf("2024-01-01"), dateOf("2024-03-15"))
    );
    expect(report.spendMinor).toBe(98_345);
  })
);

it.effect("an empty custom range has no categories and no spend", () =>
  Effect.gen(function* emptyRange() {
    const report = yield* readWindow(
      windows.Between.make({
        from: dateOf("2023-01-01"),
        to: dateOf("2023-01-31"),
      })
    );

    expect(report.categories).toStrictEqual([]);
    expect(report.spendMinor).toBe(0);
    expect(report.transactionCount).toBe(0);
    expect(report.vendorCount).toBe(0);
  })
);

const chargeOf = (status: RecurringCharge["status"]): RecurringCharge =>
  Schema.decodeSync(RecurringChargeSchema)({
    frequency: "monthly",
    payeeName: "Example SaaS",
    status,
    typicalBase: { currency: "EUR", minor: 12_000 },
  });

const layerWithCharges = (charges: readonly RecurringCharge[]) =>
  Layer.mergeAll(
    ReportService.layer.pipe(
      Layer.provide(
        memoryReportSourceLayer({
          ...demoReportSeed,
          books: [{ ...demoBook, recurring: charges }],
        })
      )
    ),
    Layer.succeed(CurrentPerson, demoPerson)
  );

const saasRecurring = (report: FixedCostsReport) =>
  report.categories
    .flatMap((category) => category.vendors)
    .find((vendor) => vendor.vendor === "Example SaaS")?.recurring;

it.effect(
  "a vendor paid in one month is recurring only while its subscription is live",
  () =>
    Effect.gen(function* subscriptionRecurring() {
      const window = windows.All.make({});

      const confirmed = yield* readWindow(
        window,
        layerWithCharges([chargeOf("confirmed")])
      );

      const dismissed = yield* readWindow(
        window,
        layerWithCharges([chargeOf("dismissed")])
      );

      expect(saasRecurring(confirmed)).toBe(true);
      expect(saasRecurring(dismissed)).toBe(false);
    })
);

const unreachable = (table: string) => () =>
  Effect.fail(
    new ReportSourceError({
      message: `The ${table} table cannot be read in this test.`,
      repair: "Read fixed costs without touching this table.",
    })
  );

const withoutBalancesOrDues = Layer.mergeAll(
  ReportService.layer.pipe(
    Layer.provide(
      Layer.effect(
        ReportSource,
        Effect.gen(function* brokenBalancesAndDues() {
          const source = yield* ReportSource;

          return {
            ...source,
            accounts: unreachable("account balances"),
            obligations: unreachable("tax dues"),
          };
        })
      ).pipe(Layer.provide(memoryReportSourceLayer(demoReportSeed)))
    )
  ),
  Layer.succeed(CurrentPerson, demoPerson)
);

it.effect(
  "fixed costs never wait on account balances or tax dues, so a broken balance feed cannot block the page",
  () =>
    Effect.gen(function* fixedCostsSkipBalances() {
      const window = windows.ThisMonth.make({});
      const isolated = yield* readWindow(window, withoutBalancesOrDues);

      expect(isolated).toStrictEqual(yield* readWindow(window));
    })
);
