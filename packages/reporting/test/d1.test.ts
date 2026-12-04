import { describe, expect, it } from "@effect/vitest";
import { CurrentPerson, PersonSchema } from "@pecunia/access";
import { openDemoSqliteLayer } from "@pecunia/database/node-sqlite";
import { SqliteClient } from "@pecunia/database/sqlite-client";
import { Effect, Layer, Option, Schema } from "effect";

import {
  listMonths,
  readCategories,
  readDashboard,
  readIncome,
  spendingSummary,
} from "../src/capabilities.js";
import { d1ReportSourceLayer } from "../src/d1.js";
import {
  BoundSchema,
  DateOnlySchema,
  PeriodChoiceSchema,
  ProfileIdSchema,
} from "../src/model.js";
import { ReportService } from "../src/service.js";

const seededProfileId = "0192f0c1-0001-702d-8484-48490b729601";

const demoD1Layer = () =>
  Effect.gen(function* buildLayer() {
    const today = yield* Schema.decodeEffect(DateOnlySchema)("2025-12-15");

    const person = yield* Schema.decodeEffect(PersonSchema)({
      email: "demo@example.com",
      memberships: [{ profileId: seededProfileId, role: "owner" }],
      personId: "person-demo",
    });

    return Layer.mergeAll(
      ReportService.layer.pipe(Layer.provide(d1ReportSourceLayer({ today }))),
      Layer.succeed(CurrentPerson, person)
    ).pipe(Layer.provideMerge(openDemoSqliteLayer()));
  }).pipe(Layer.unwrap);

const seededBankAccountId = "0192f0c1-0006-7b7b-8ffd-ffde623dd8df";

const travelAccountId = "0192f0c1-0099-7abc-8def-0123456789ab";

describe("d1ReportSourceLayer against migrated demo D1 schema", () => {
  it.effect(
    "computes dashboard totals, categories, income, months, and tax owed from seeded D1 rows",
    () =>
      Effect.gen(function* testReportingD1() {
        const profileId =
          yield* Schema.decodeEffect(ProfileIdSchema)(seededProfileId);

        const dashboard = yield* readDashboard.handler({
          period: PeriodChoiceSchema.cases.All.make({}),
          profileId,
        });

        expect(dashboard.totals.currency).toBe("EUR");
        expect(dashboard.totals.incomeMinor).toBe(480_000);
        expect(dashboard.totals.refundMinor).toBe(3500);
        expect(dashboard.totals.taxMinor).toBe(250_000);
        expect(dashboard.totals.spendMinor).toBe(328_955);
        expect(dashboard.taxOwed.minor).toBe(312_500);
        expect(dashboard.balance.accounts).toHaveLength(2);

        const categories = yield* readCategories.handler({
          period: PeriodChoiceSchema.cases.All.make({}),
          profileId,
        });

        expect(categories.categoryCount).toBe(7);
        expect(categories.categories.length).toBeGreaterThan(0);

        const income = yield* readIncome.handler({
          clientId: Option.none(),
          period: PeriodChoiceSchema.cases.All.make({}),
          profileId,
        });

        expect(income.clients).toHaveLength(1);
        expect(income.clients[0]?.client.name).toBe("Example Ltd");
        expect(income.clients[0]?.incomeMinor).toBe(480_000);

        const months = yield* listMonths.handler({ profileId });

        expect(months.months.length).toBeGreaterThan(0);

        const summary = yield* spendingSummary.handler({
          bound: BoundSchema.cases.All.make({}),
          profileId,
        });

        expect(summary.spendMinor).toBe(dashboard.totals.spendMinor);
      }).pipe(Effect.provide(demoD1Layer()))
  );

  it.effect(
    "shows the balance the bank reported for a synced account and keeps summing posted lines for an account without one",
    () =>
      Effect.gen(function* testStoredBalances() {
        const profileId =
          yield* Schema.decodeEffect(ProfileIdSchema)(seededProfileId);

        const request = {
          period: PeriodChoiceSchema.cases.All.make({}),
          profileId,
        };

        const before = yield* readDashboard.handler(request);

        const minorOf = (
          accounts: typeof before.balance.accounts,
          name: string
        ): number | undefined =>
          accounts.find((account) => account.name === name)?.amount.minor;

        const brokerBefore = minorOf(before.balance.accounts, "Demo Broker");

        expect(brokerBefore).toBeDefined();
        expect(minorOf(before.balance.accounts, "Demo Bank")).not.toBe(250_000);

        const client = yield* SqliteClient;

        yield* client.execute(
          "UPDATE provider_accounts SET balance_minor = ?, balance_currency = ?, balance_updated_at = ? WHERE id = ?",
          [250_000, "EUR", 1_767_603_600_000, seededBankAccountId]
        );

        yield* client.execute(
          "INSERT INTO provider_accounts (id, profile_id, provider_id, external_id, label, kind, balance_minor, balance_currency, balance_updated_at, created_at) VALUES (?, ?, 'wise', ?, ?, 'bank', ?, ?, ?, ?)",
          [
            travelAccountId,
            seededProfileId,
            "account-demo-travel",
            "Demo Travel",
            8000,
            "GBP",
            1_767_603_600_000,
            1_767_603_600_000,
          ]
        );

        yield* client.execute(
          "INSERT INTO exchange_rates (base_currency, quote_currency, as_of, rate, fetched_at) VALUES ('GBP', 'EUR', '2099-01-01', 1.2, 1767603600000)"
        );

        const after = yield* readDashboard.handler(request);

        const rows = after.balance.accounts.map((account) => [
          account.name,
          account.amount.currency,
          account.amount.minor,
        ]);

        expect(rows).toEqual([
          ["Demo Bank", "EUR", 250_000],
          ["Demo Broker", "EUR", brokerBefore],
          ["Demo Travel", "EUR", 9600],
        ]);
        expect(after.balance.totalMinor).toBe(
          250_000 + 9600 + (brokerBefore ?? 0)
        );
      }).pipe(Effect.provide(demoD1Layer()))
  );
});
