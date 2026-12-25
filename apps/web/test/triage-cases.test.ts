import { describe, expect, it } from "@effect/vitest";
import { openDemoSqliteLayer } from "@pecunia/database/node-sqlite";
import { SqliteClient } from "@pecunia/database/sqlite-client";
import type {
  D1DatabaseLike,
  D1PreparedLike,
} from "@pecunia/database/sqlite-client";
import { Effect, Schema } from "effect";
import { TestClock } from "effect/testing";

import { dismissTriageCase, readTriageCases } from "../src/live-triage.js";
import liveWorker from "../src/live-worker.js";

const emptyStatement: D1PreparedLike = {
  all: () => Promise.resolve({ results: [] }),
  bind: () => emptyStatement,
  run: () => Promise.resolve({ meta: { changes: 0 } }),
};

const emptyDatabase: D1DatabaseLike = {
  batch: () => Promise.resolve([]),
  prepare: () => emptyStatement,
};

const liveEnv = {
  ACCESS_AUDIENCE: "demo-pecunia-aud-tag",
  ACCESS_TEAM_DOMAIN: "https://example.cloudflareaccess.com/",
  ASSETS: {
    fetch: () => Promise.resolve(new Response("asset", { status: 200 })),
  },
  DB: emptyDatabase,
  OWNER_EMAILS: "owner@example.com",
  TRIAGE_TOKEN: "demo-triage-read-token",
};

const backgroundContext = { waitUntil: () => null };

const ProfileRowSchema = Schema.Struct({
  id: Schema.String,
});

const TaxProfileRowSchema = Schema.Struct({
  id: Schema.String,
});

const TxIdRowSchema = Schema.Struct({
  id: Schema.String,
});

describe("live triage cases", () => {
  it.effect("refuses anonymous GET /app/triage/cases with 401", () =>
    Effect.gen(function* rejectAnonymous() {
      const response = yield* Effect.promise(() =>
        liveWorker.fetch(
          new Request("https://pecunia.test/app/triage/cases"),
          liveEnv,
          backgroundContext
        )
      );

      expect(response.status).toBe(401);
    })
  );

  it.effect(
    "surfaces tax obligations, missed rent, needs-human invoices and suppresses dismissed IDs",
    () =>
      Effect.gen(function* verifyTriageCases() {
        const nowMs = Date.parse("2026-12-25T12:00:00Z");

        yield* TestClock.setTime(nowMs);

        const sql = yield* SqliteClient;

        const profiles = yield* sql.query(
          "SELECT id FROM profiles WHERE kind = 'business' ORDER BY id ASC LIMIT 1",
          [],
          ProfileRowSchema
        );

        const profileId = profiles[0]?.id ?? "";

        expect(profileId.length).toBeGreaterThan(0);

        yield* sql.execute(
          "UPDATE profiles SET tax_entity = 'sole_trader' WHERE id = ?",
          [profileId]
        );

        const taxProfiles = yield* sql.query(
          "SELECT id FROM tax_profiles WHERE profile_id = ? LIMIT 1",
          [profileId],
          TaxProfileRowSchema
        );

        const taxProfileId =
          taxProfiles[0]?.id ?? "018bcfe5-6800-7000-8000-000000000099";

        if (taxProfiles.length === 0) {
          yield* sql.execute(
            "INSERT INTO tax_profiles (id, profile_id, jurisdiction, year_start_month, year_start_day, `primary`, created_at) VALUES (?, ?, 'UK', 4, 6, 1, ?)",
            [taxProfileId, profileId, nowMs]
          );
        }

        const obligationId = "018bcfe5-6800-7111-8000-000000000001";

        yield* sql.execute(
          "INSERT INTO tax_obligations (id, profile_id, tax_profile_id, kind, label, period_ends_on, due_on, amount_minor, amount_currency, status, books_status, synced_at, created_at) VALUES (?, ?, ?, 'SelfAssessment', 'Balancing Payment', '2026-04-05', '2027-01-31', 1036423, 'GBP', 'estimated', 'due', ?, ?)",
          [obligationId, profileId, taxProfileId, nowMs, nowMs]
        );

        const txs = yield* sql.query(
          "SELECT id FROM transactions WHERE profile_id = ? LIMIT 1",
          [profileId],
          TxIdRowSchema
        );

        const txId = txs[0]?.id ?? "";

        if (txId.length > 0) {
          yield* sql.execute(
            "INSERT INTO invoice_needs_human (transaction_id, profile_id, blocker_kind, action_note, portal_url, flagged_at, updated_at) VALUES (?, ?, 'login_missing', 'Upload receipt from portal', 'https://portal.example.com', ?, ?)",
            [txId, profileId, nowMs, nowMs]
          );
        }

        const initial = yield* readTriageCases("https://pecunia.yeoux.net");

        const taxCase = initial.items.find(
          (item) => item.id === `pecunia:tax:${obligationId}`
        );

        expect(taxCase).toBeDefined();
        expect(taxCase?.tag).toBe("tax");
        expect(taxCase?.due).toBe("2027-01-31");
        expect(taxCase?.urgency).toBe("fyi");

        const rentCase = initial.items.find(
          (item) => item.id === "pecunia:rent:2026-12"
        );

        expect(rentCase).toBeDefined();
        expect(rentCase?.urgency).toBe("now");

        if (txId.length > 0) {
          const invoiceCase = initial.items.find(
            (item) => item.id === `pecunia:invoice-human:${txId}`
          );

          expect(invoiceCase).toBeDefined();
          expect(invoiceCase?.tag).toBe("invoice");
        }

        const firstDismiss = yield* dismissTriageCase(
          `pecunia:tax:${obligationId}`
        );

        const secondDismiss = yield* dismissTriageCase(
          `pecunia:tax:${obligationId}`
        );

        expect(firstDismiss).toEqual({
          dismissed: true,
          id: `pecunia:tax:${obligationId}`,
        });
        expect(secondDismiss).toEqual(firstDismiss);

        const afterDismiss = yield* readTriageCases(
          "https://pecunia.yeoux.net"
        );

        expect(
          afterDismiss.items.some(
            (item) => item.id === `pecunia:tax:${obligationId}`
          )
        ).toBe(false);
      }).pipe(Effect.provide(openDemoSqliteLayer()))
  );
});
