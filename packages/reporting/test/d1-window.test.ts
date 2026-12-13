import { describe, expect, it } from "@effect/vitest";
import { CurrentPerson, PersonSchema } from "@pecunia/access";
import { openDemoSqliteLayer } from "@pecunia/database/node-sqlite";
import { Effect, Layer, Option, Ref, Schema } from "effect";

import {
  readIncome,
  readSpending,
  spendingSummary,
} from "../src/capabilities.js";
import { d1ReportSourceLayer } from "../src/d1.js";
import { wholeBook } from "../src/date.js";
import type { Bound, ProfileId } from "../src/model.js";
import {
  BoundSchema,
  DateOnlySchema,
  PeriodChoiceSchema,
  ProfileIdSchema,
  YearMonthSchema,
} from "../src/model.js";
import { ReportService } from "../src/service.js";
import { ReportSource } from "../src/source.js";

const seededProfileId = "0192f0c1-0001-702d-8484-48490b729601";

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

        return { ...source, transactions };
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

const readWith = (honourWindow: boolean) =>
  Effect.gen(function* readThroughRecordingBook() {
    const loaded = yield* Ref.make<readonly string[]>([]);

    const reports = yield* readBoundedReports.pipe(
      Effect.provide(recordingBookLayer(loaded, honourWindow))
    );

    return { loaded: yield* Ref.get(loaded), reports };
  });

describe("period-scoped reports read only the period's rows from D1", () => {
  it.effect(
    "gives the same Spending, Income and spending summary totals while loading only lines dated inside the period",
    () =>
      Effect.gen(function* compareWindowedReads() {
        const windowed = yield* readWith(true);
        const wholeBookRead = yield* readWith(false);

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
