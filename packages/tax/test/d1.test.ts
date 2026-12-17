import { describe, expect, it } from "@effect/vitest";
import { openMigratedSqliteLayer } from "@pecunia/database/node-sqlite";
import { SqliteClient } from "@pecunia/database/sqlite-client";
import { Effect, Schema } from "effect";

import { syncFreeAgentToD1 } from "../src/d1.js";
import {
  balancingPayment,
  demoConfig,
  demoReturns,
  fakeFreeAgent,
  firstOnAccount,
  freeAgentAnswer,
  secondOnAccount,
  served,
  standardReturns,
} from "./freeagent-fake.js";
import type { FreeAgentScript } from "./freeagent-fake.js";

const personalId = "0192f0c1-0001-7363-8d10-2b3a5c4d6e7f";

const businessId = "0192f0c1-0003-7a11-9b22-3c4d5e6f7a8b";

const settledTransactionId = "0192f0c1-0005-7b44-8c55-6d7e8f9a0b1c";

const accountId = "0192f0c1-0004-7c33-9d44-5e6f7a8b9c0d";

const syncedAt = 1_800_000_000_000;

const isUuidV7 = Schema.is(Schema.String.check(Schema.isUUID(7)));

const TaxProfileRowSchema = Schema.Struct({
  id: Schema.String,
  jurisdiction: Schema.String,
  primary: Schema.Int,
  profile_id: Schema.String,
  year_start_day: Schema.Int,
  year_start_month: Schema.Int,
});

const ObligationRowSchema = Schema.Struct({
  amount_minor: Schema.Int,
  books_status: Schema.String,
  due_on: Schema.String,
  id: Schema.String,
  profile_id: Schema.String,
  settled_transaction_id: Schema.NullOr(Schema.String),
  status: Schema.String,
  write_off_reason: Schema.NullOr(Schema.String),
});

const CountRowSchema = Schema.Struct({ row_count: Schema.Int });

const withD1 = <A, E>(
  effect: Effect.Effect<A, E, SqliteClient>
): Effect.Effect<A, E> => Effect.provide(effect, openMigratedSqliteLayer());

const seedProfiles = Effect.gen(function* seedDemoProfiles() {
  const client = yield* SqliteClient;

  yield* client.execute(
    "INSERT INTO profiles (id, kind, name, base_currency, created_at) VALUES (?, 'personal', 'Demo Person', 'GBP', 1), (?, 'business', 'Example Ltd', 'GBP', 2)",
    [personalId, businessId]
  );
});

const syncWith = (script: FreeAgentScript) =>
  Effect.gen(function* syncFromFake() {
    const fake = yield* fakeFreeAgent(freeAgentAnswer(script));

    return yield* served(
      fake,
      syncFreeAgentToD1({ config: demoConfig, nowMs: syncedAt })
    );
  });

const taxProfilesOf = Effect.gen(function* readTaxProfiles() {
  const client = yield* SqliteClient;

  return yield* client.query(
    'SELECT id, profile_id, jurisdiction, "primary", year_start_month, year_start_day FROM tax_profiles',
    [],
    TaxProfileRowSchema
  );
});

const obligationsOf = Effect.gen(function* readObligations() {
  const client = yield* SqliteClient;

  return yield* client.query(
    "SELECT id, profile_id, due_on, amount_minor, status, books_status, write_off_reason, settled_transaction_id FROM tax_obligations ORDER BY due_on, label, id",
    [],
    ObligationRowSchema
  );
});

const countOf = (table: "tax_obligations" | "tax_profiles") =>
  Effect.gen(function* countRows() {
    const client = yield* SqliteClient;

    const [row] = yield* client.query(
      `SELECT COUNT(*) AS row_count FROM ${table}`,
      [],
      CountRowSchema
    );

    return row?.row_count;
  });

const settleBalancingPaymentLocally = Effect.gen(function* settleLocally() {
  const client = yield* SqliteClient;

  yield* client.execute(
    "INSERT INTO providers (id, kind, label, enabled) VALUES ('demo-bank', 'bank', 'Demo Bank', 1)",
    []
  );

  yield* client.execute(
    "INSERT INTO provider_accounts (id, profile_id, provider_id, external_id, kind, label, last_synced_at, created_at) VALUES (?, ?, 'demo-bank', 'demo-account', 'bank', 'Demo Bank', 1, 1)",
    [accountId, businessId]
  );

  yield* client.execute(
    `INSERT INTO transactions (
      id, profile_id, provider_account_id, external_id, status, direction,
      occurred_at, value_date, source_minor, source_currency,
      base_minor, base_currency, rate, rate_as_of, raw_merchant,
      raw_reference, raw_description, note, categorization, classification,
      created_at, updated_at
    ) VALUES (?, ?, ?, 'demo-tax-payment', 'posted', 'out', 1, '2028-01-30', 1000, 'GBP', 1000, 'GBP', NULL, NULL, 'Demo Tax Office', '', 'Demo tax payment', '', 'none', 'none', 1, 1)`,
    [settledTransactionId, businessId, accountId]
  );

  yield* client.execute(
    "UPDATE tax_obligations SET status = 'paid', settled_transaction_id = ? WHERE due_on = '2028-01-31'",
    [settledTransactionId]
  );
});

describe("@pecunia/tax/d1", () => {
  it.effect(
    "stores every FreeAgent due once on the business profile and changes nothing on a repeated sync",
    () =>
      withD1(
        Effect.gen(function* syncTwice() {
          yield* seedProfiles;

          const first = yield* syncWith({ returns: standardReturns });

          expect(first).toEqual({
            inserted: 4,
            profileKind: "business",
            removed: 0,
            returnsCount: 2,
            totalObligations: 4,
            unchanged: 0,
            updated: 0,
          });

          const second = yield* syncWith({ returns: standardReturns });

          expect(second).toMatchObject({
            inserted: 0,
            removed: 0,
            unchanged: 4,
            updated: 0,
          });

          const taxProfiles = yield* taxProfilesOf;

          expect(taxProfiles).toHaveLength(1);
          expect(taxProfiles[0]).toMatchObject({
            jurisdiction: "UK",
            primary: 1,
            profile_id: businessId,
            year_start_day: 6,
            year_start_month: 4,
          });

          const obligations = yield* obligationsOf;

          const ids = [
            ...taxProfiles.map((row) => row.id),
            ...obligations.map((row) => row.id),
          ];

          expect(ids.every((id) => isUuidV7(id))).toBe(true);
          expect(new Set(ids).size).toBe(ids.length);

          expect(
            obligations.map((row) => [
              row.profile_id,
              row.due_on,
              row.amount_minor,
              row.status,
              row.books_status,
              row.write_off_reason,
            ])
          ).toEqual([
            [businessId, "2027-01-31", 123_456, "estimated", "unpaid", null],
            [businessId, "2027-01-31", 25_010, "estimated", "estimated", null],
            [
              businessId,
              "2027-07-31",
              123_456,
              "written_off",
              "",
              "Marked as paid in FreeAgent",
            ],
            [businessId, "2028-01-31", 0, "estimated", "estimated", null],
          ]);
        })
      )
  );

  it.effect(
    "updates a changed due, removes a withdrawn one, and never touches a due settled by a bank payment",
    () =>
      withD1(
        Effect.gen(function* syncChanges() {
          yield* seedProfiles;

          yield* syncWith({ returns: standardReturns });

          yield* settleBalancingPaymentLocally;

          const third = yield* syncWith({
            returns: demoReturns(
              [
                { ...firstOnAccount, amount_due: "1300.00" },
                secondOnAccount,
                { ...balancingPayment, amount_due: "99.99", status: "unpaid" },
              ],
              []
            ),
          });

          expect(third).toEqual({
            inserted: 0,
            profileKind: "business",
            removed: 1,
            returnsCount: 2,
            totalObligations: 3,
            unchanged: 2,
            updated: 1,
          });

          const obligations = yield* obligationsOf;

          expect(
            obligations.map((row) => [
              row.due_on,
              row.amount_minor,
              row.status,
              row.settled_transaction_id,
            ])
          ).toEqual([
            ["2027-01-31", 130_000, "estimated", null],
            ["2027-07-31", 123_456, "written_off", null],
            ["2028-01-31", 0, "paid", settledTransactionId],
          ]);
        })
      )
  );

  it.effect(
    "never overwrites or deletes a manually created obligation",
    () =>
      withD1(
        Effect.gen(function* keepManualObligation() {
          yield* seedProfiles;

          yield* syncWith({ returns: standardReturns });

          const client = yield* SqliteClient;

          yield* client.execute(
            "UPDATE tax_obligations SET books_status = 'manual', amount_minor = 777 WHERE due_on = '2027-01-31' AND amount_minor = 123456",
            []
          );

          yield* client.execute(
            "INSERT INTO tax_obligations (id, profile_id, tax_profile_id, kind, period_ends_on, due_on, label, amount_minor, amount_currency, status, settled_transaction_id, books_status, write_off_reason, synced_at, created_at) SELECT 'manual-only', profile_id, tax_profile_id, 'SelfAssessment', '2026-04-05', '2026-12-31', 'Manual only', 5000, 'GBP', 'estimated', NULL, 'manual', NULL, 1, 1 FROM tax_obligations LIMIT 1",
            []
          );

          const summary = yield* syncWith({ returns: standardReturns });

          expect(summary.removed).toBe(0);
          expect(summary.updated).toBe(0);

          const obligations = yield* obligationsOf;

          expect(
            obligations.filter((row) => row.books_status === "manual")
          ).toHaveLength(2);
          expect(
            obligations.find((row) => row.id === "manual-only")
          ).toMatchObject({ amount_minor: 5000 });
          const amounts = obligations.map((row) => row.amount_minor);

          expect(amounts).toContain(777);
        })
      )
  );

  it.effect("writes nothing to D1 when FreeAgent refuses the sync", () =>
    withD1(
      Effect.gen(function* refusedSync() {
        yield* seedProfiles;

        const failure = yield* Effect.flip(
          syncWith({ returns: standardReturns, tokenStatus: 401 })
        );

        expect(failure._tag).toBe("FreeAgentLiveError");
        expect(yield* countOf("tax_profiles")).toBe(0);
        expect(yield* countOf("tax_obligations")).toBe(0);
      })
    )
  );
});
