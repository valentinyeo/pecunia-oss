import { describe, expect, it } from "@effect/vitest";
import { BankLineStore } from "@pecunia/bank-lines";
import type { BankLine } from "@pecunia/bank-lines";
import { d1BankLineStoreLayer } from "@pecunia/bank-lines/d1";
import { demoProfileId } from "@pecunia/bank-lines/demo";
import { openDemoSqliteLayer } from "@pecunia/database/node-sqlite";
import { SqliteClient } from "@pecunia/database/sqlite-client";
import type {
  D1DatabaseLike,
  D1PreparedLike,
} from "@pecunia/database/sqlite-client";
import { Clock, Effect, Layer, Result, Schema } from "effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { Base64, Base64Url } from "effect/encoding";
import { TestClock } from "effect/testing";
import { vi } from "vitest";

import {
  bulkHmrcClassify,
  BulkHmrcClassifyRequestSchema,
  flagResearch,
  listPendingResearch,
  NeedsHumanRequestSchema,
  resolveResearch,
  setSpendingOverride,
  upsertSubscription,
  writeNeedsHuman,
} from "../src/live-research.js";
import type { UpsertSubscriptionRequest } from "../src/live-research.js";
import {
  allocateTaxPayment,
  createManualTaxObligation,
  deleteManualTaxObligation,
  deleteTaxAllocation,
  readTaxOverview,
} from "../src/live-tax.js";
import type { TaxOverview } from "../src/live-tax.js";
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
  OWNER_EMAILS: "owner@example.com, partner@example.com",
  WISE_API_TOKEN: "demo-token-not-a-real-credential",
};

const origin = "https://pecunia-live.test";

const backgroundContext = { waitUntil: () => null };

const send = (request: Request, env = liveEnv) =>
  Effect.promise(() => liveWorker.fetch(request, env, backgroundContext));

const ErrorBodySchema = Schema.Struct({
  error: Schema.String,
  reason: Schema.optional(Schema.String),
});

const readErrorBody = (response: Response) =>
  Effect.promise(() => response.text()).pipe(
    Effect.flatMap(
      Schema.decodeUnknownEffect(Schema.fromJsonString(ErrorBodySchema))
    )
  );

const UUID_V7 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

const researchNow = 1_765_000_000_000;

const PaymentRowSchema = Schema.Struct({
  id: Schema.String,
  profile_id: Schema.String,
  raw_merchant: Schema.String,
});

const ResearchedRowSchema = Schema.Struct({
  merchant_url: Schema.NullOr(Schema.String),
  payee_id: Schema.NullOr(Schema.String),
  raw_merchant: Schema.String,
  research_status: Schema.String,
  research_summary: Schema.NullOr(Schema.String),
  researched_at: Schema.NullOr(Schema.Finite),
});

const PayeeRowSchema = Schema.Struct({
  name: Schema.String,
  website_url: Schema.NullOr(Schema.String),
});

const ProfileRowSchema = Schema.Struct({
  base_currency: Schema.String,
  id: Schema.String,
});

const SubscriptionRowSchema = Schema.Struct({
  frequency: Schema.String,
  id: Schema.String,
  next_expected_on: Schema.String,
  status: Schema.String,
  status_changed_at: Schema.Finite,
  typical_base_minor: Schema.Finite,
  typical_minor: Schema.Finite,
});

const ServiceSubscriptionRowSchema = Schema.Struct({
  id: Schema.String,
  service_key: Schema.String,
  typical_base_minor: Schema.Finite,
  typical_minor: Schema.Finite,
});

const NeedsHumanRowSchema = Schema.Struct({
  action_note: Schema.String,
  blocker_kind: Schema.String,
  flagged_at: Schema.Finite,
  portal_url: Schema.NullOr(Schema.String),
  profile_id: Schema.String,
  transaction_id: Schema.String,
  updated_at: Schema.Finite,
});

const SpendingOverrideRowSchema = Schema.Struct({
  spending_override: Schema.NullOr(Schema.String),
  updated_at: Schema.Finite,
});

const FlaggedPaymentRowSchema = Schema.Struct({
  transaction_id: Schema.String,
});

const decodeNeedsHumanRequest = Schema.decodeUnknownEffect(
  NeedsHumanRequestSchema
);

const withDemoBook = <A, E>(
  effect: Effect.Effect<A, E, SqliteClient | SecureRandom.SecureRandom>
): Effect.Effect<A, E> =>
  Effect.provide(
    effect,
    Layer.mergeAll(openDemoSqliteLayer(), SecureRandom.layerWebCrypto)
  );

const mealsCategoryId = "0192f0c1-0011-79f9-8c9a-c9af5a7eff0d";

const makeMealsBusiness = Effect.gen(function* markMealsBusiness() {
  const sql = yield* SqliteClient;

  yield* sql.execute(
    "UPDATE categories SET spending_type = 'business' WHERE id = ?",
    [mealsCategoryId]
  );
});

const withDemoBankLines = <A, E>(
  effect: Effect.Effect<A, E, BankLineStore | SqliteClient>
): Effect.Effect<A, E> =>
  Effect.provide(
    effect,
    d1BankLineStoreLayer.pipe(Layer.provideMerge(openDemoSqliteLayer()))
  );

const taxProfileId = "0192f0c1-0001-702d-8484-48490b729601";

const taxBankAccountId = "0192f0c1-0006-7b7b-8ffd-ffde623dd8df";

const seededVatObligationId = "0192f0c1-003a-78a8-88e1-8e1f6757d342";

const insertHmrcPayment = (id: string, minor: number) =>
  Effect.gen(function* insertHmrcTransaction() {
    const sql = yield* SqliteClient;

    yield* sql.execute(
      `INSERT INTO transactions (
        id, profile_id, provider_account_id, external_id, status, direction,
        occurred_at, value_date, source_minor, source_currency,
        base_minor, base_currency, rate, rate_as_of, raw_merchant,
        raw_reference, raw_description, note, categorization, classification,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'posted', 'out', 1, '2025-12-01', ?, 'EUR', ?, 'EUR', NULL, NULL, 'HMRC Shipley', '', 'HMRC payment', '', 'none', 'none', 1, 1)`,
      [id, taxProfileId, taxBankAccountId, `ext-${id}`, minor, minor]
    );
  });

const newManualObligation = createManualTaxObligation({
  amountCurrency: "EUR",
  amountMinor: 1_000_000,
  dueOn: "2027-01-31",
  kind: "SelfAssessment",
  label: "Test self assessment balance",
  periodEndsOn: "2026-04-05",
  profileId: taxProfileId,
});

const obligationOf = (overview: TaxOverview, id: string) =>
  overview.obligations.find((row) => row.id === id);

const hmrcPaymentOf = (overview: TaxOverview, id: string) =>
  overview.hmrcPayments.find((row) => row.id === id);

describe("live Worker tax tracking", () => {
  it.effect("keeps a new manual obligation fully owed until paid", () =>
    withDemoBook(
      Effect.gen(function* createManual() {
        const created = yield* newManualObligation;

        const overview = yield* readTaxOverview(taxProfileId);

        const obligation = obligationOf(overview, created.id);

        expect(obligation).toMatchObject({
          booksStatus: "manual",
          effectiveStatus: "estimated",
          grossMinor: 1_000_000,
          paidMinor: 0,
          remainingMinor: 1_000_000,
        });
      })
    )
  );

  it.effect(
    "tracks partial HMRC payments until the obligation is fully paid and restores the balance when an allocation is removed",
    () =>
      withDemoBook(
        Effect.gen(function* allocatePartialPayments() {
          const firstPayment = "0192f0c1-0fff-7000-8000-000000000001";
          const secondPayment = "0192f0c1-0fff-7000-8000-000000000002";

          yield* insertHmrcPayment(firstPayment, 300_000);
          yield* insertHmrcPayment(secondPayment, 900_000);

          const { id: obligationId } = yield* newManualObligation;

          const first = yield* allocateTaxPayment({
            allocatedMinor: 200_000,
            obligationId,
            profileId: taxProfileId,
            transactionId: firstPayment,
          });

          const partial = yield* readTaxOverview(taxProfileId);

          expect(obligationOf(partial, obligationId)).toMatchObject({
            effectiveStatus: "partial",
            paidMinor: 200_000,
            remainingMinor: 800_000,
          });
          expect(hmrcPaymentOf(partial, firstPayment)).toMatchObject({
            allocatedMinor: 200_000,
            unallocatedMinor: 100_000,
          });

          const tooMuch = yield* Effect.flip(
            allocateTaxPayment({
              allocatedMinor: 300_001,
              obligationId,
              profileId: taxProfileId,
              transactionId: firstPayment,
            })
          );

          expect(tooMuch).toMatchObject({
            error: "ExceedsPaymentAmount",
            status: 400,
          });

          yield* allocateTaxPayment({
            allocatedMinor: 800_000,
            obligationId,
            profileId: taxProfileId,
            transactionId: secondPayment,
          });

          const settled = yield* readTaxOverview(taxProfileId);

          expect(obligationOf(settled, obligationId)).toMatchObject({
            effectiveStatus: "paid",
            remainingMinor: 0,
          });

          yield* deleteTaxAllocation(taxProfileId, first.id);

          const restored = yield* readTaxOverview(taxProfileId);

          expect(obligationOf(restored, obligationId)).toMatchObject({
            effectiveStatus: "partial",
            paidMinor: 800_000,
            remainingMinor: 200_000,
          });
          expect(hmrcPaymentOf(restored, firstPayment)).toMatchObject({
            allocatedMinor: 0,
            unallocatedMinor: 300_000,
          });
        })
      )
  );

  it.effect(
    "deletes a manual obligation but refuses one synced from FreeAgent",
    () =>
      withDemoBook(
        Effect.gen(function* deleteObligations() {
          const { id } = yield* newManualObligation;

          yield* deleteManualTaxObligation(taxProfileId, id);

          const overview = yield* readTaxOverview(taxProfileId);

          expect(obligationOf(overview, id)).toBeUndefined();

          const refused = yield* Effect.flip(
            deleteManualTaxObligation(taxProfileId, seededVatObligationId)
          );

          expect(refused).toMatchObject({
            error: "ObligationNotManual",
            status: 400,
          });
        })
      )
  );

  it.effect("refuses an unknown profile", () =>
    withDemoBook(
      Effect.gen(function* refuseUnknownProfile() {
        const failure = yield* Effect.flip(readTaxOverview("no-such-profile"));

        expect(failure).toMatchObject({
          error: "ProfileNotFound",
          status: 404,
        });
      })
    )
  );

  it.effect("rejects unauthenticated tax requests", () =>
    Effect.gen(function* rejectTaxRoutes() {
      const requests = [
        new Request(`${origin}/app/tax/overview?profileId=${taxProfileId}`),
        new Request(`${origin}/app/tax/obligations`, {
          body: "{}",
          method: "POST",
        }),
        new Request(`${origin}/app/tax/allocations`, {
          body: "{}",
          method: "POST",
        }),
        new Request(
          `${origin}/app/tax/obligations/some-id?profileId=${taxProfileId}`,
          { method: "DELETE" }
        ),
        new Request(
          `${origin}/app/tax/allocations/some-id?profileId=${taxProfileId}`,
          { method: "DELETE" }
        ),
      ];

      for (const request of requests) {
        const response = yield* send(request);

        expect(response.status).toBe(401);
      }
    })
  );
});

describe("live Worker", () => {
  it.effect("sends the root to the private workspace at /app", () =>
    Effect.gen(function* redirectRoot() {
      const response = yield* send(new Request(`${origin}/`));

      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toBe(`${origin}/app`);
    })
  );

  it.effect(
    "rejects an RPC call without an Access token even when the caller claims a non-browser surface",
    () =>
      Effect.gen(function* rejectRpc() {
        const response = yield* send(
          new Request(`${origin}/app/rpc`, {
            body: "[]",
            headers: {
              "Content-Type": "application/json",
              "x-pecunia-surface": "cli",
            },
            method: "POST",
          })
        );

        expect(response.status).toBe(401);
        expect(yield* readErrorBody(response)).toMatchObject({
          error: "Unauthenticated",
          reason: "missing",
        });
      })
  );

  it.effect(
    "refuses to run a Wise sync for a caller without an Access token",
    () =>
      Effect.gen(function* rejectSync() {
        const response = yield* send(
          new Request(`${origin}/app/sync/wise`, { method: "POST" })
        );

        expect(response.status).toBe(401);
        expect(yield* readErrorBody(response)).toEqual({
          error: "Unauthenticated",
          reason: "missing",
        });
      })
  );

  it.effect(
    "refuses to run a FreeAgent sync for a caller without an Access token",
    () =>
      Effect.gen(function* rejectFreeAgentSync() {
        const response = yield* send(
          new Request(`${origin}/app/sync/freeagent`, { method: "POST" })
        );

        expect(response.status).toBe(401);
        expect(yield* readErrorBody(response)).toEqual({
          error: "Unauthenticated",
          reason: "missing",
        });
      })
  );

  it.effect(
    "checks the Access token before saying whether FreeAgent is configured",
    () =>
      Effect.gen(function* rejectForgedToken() {
        const response = yield* send(
          new Request(`${origin}/app/sync/freeagent`, {
            headers: { "cf-access-jwt-assertion": "not-a-signed-token" },
            method: "POST",
          })
        );

        expect(response.status).toBe(401);
        expect(yield* readErrorBody(response)).toEqual({
          error: "Unauthenticated",
          reason: "malformed",
        });
      })
  );

  it.effect(
    "checks the Access token before saying whether OpenRouter is configured",
    () =>
      Effect.gen(function* rejectCategorize() {
        const missing = yield* send(
          new Request(`${origin}/app/sync/categorize`, { method: "POST" })
        );

        expect(missing.status).toBe(401);
        expect(yield* readErrorBody(missing)).toEqual({
          error: "Unauthenticated",
          reason: "missing",
        });

        const forged = yield* send(
          new Request(`${origin}/app/sync/categorize`, {
            body: "{}",
            headers: { "cf-access-jwt-assertion": "not-a-signed-token" },
            method: "POST",
          })
        );

        expect(forged.status).toBe(401);
        expect(yield* readErrorBody(forged)).toEqual({
          error: "Unauthenticated",
          reason: "malformed",
        });
      })
  );

  it.effect("fails closed when the Access audience binding is missing", () =>
    Effect.gen(function* missingBindings() {
      const response = yield* send(new Request(`${origin}/app/rpc`), {
        ...liveEnv,
        ACCESS_AUDIENCE: "",
      });

      expect(response.status).toBe(500);
    })
  );

  it.effect(
    "refuses to stream or upload invoice PDFs without an Access token",
    () =>
      Effect.gen(function* rejectInvoiceFileRoutes() {
        const fileResponse = yield* send(
          new Request(`${origin}/app/invoices/doc-demo-1/file`)
        );

        expect(fileResponse.status).toBe(401);
        expect(yield* readErrorBody(fileResponse)).toEqual({
          error: "Unauthenticated",
          reason: "missing",
        });

        const uploadResponse = yield* send(
          new Request(`${origin}/app/invoices/upload`, {
            body: "{}",
            headers: { "Content-Type": "application/json" },
            method: "POST",
          })
        );

        expect(uploadResponse.status).toBe(401);
        expect(yield* readErrorBody(uploadResponse)).toEqual({
          error: "Unauthenticated",
          reason: "missing",
        });
      })
  );

  it.effect(
    "refuses to run Drive mirror or FreeAgent backfill without an Access token",
    () =>
      Effect.gen(function* rejectInvoiceSyncRoutes() {
        const driveResponse = yield* send(
          new Request(`${origin}/app/sync/invoices/drive`, { method: "POST" })
        );

        expect(driveResponse.status).toBe(401);
        expect(yield* readErrorBody(driveResponse)).toEqual({
          error: "Unauthenticated",
          reason: "missing",
        });

        const backfillResponse = yield* send(
          new Request(`${origin}/app/sync/invoices/freeagent-backfill`, {
            method: "POST",
          })
        );

        expect(backfillResponse.status).toBe(401);
        expect(yield* readErrorBody(backfillResponse)).toEqual({
          error: "Unauthenticated",
          reason: "missing",
        });

        const autoMatchResponse = yield* send(
          new Request(`${origin}/app/sync/invoices/auto-match`, {
            method: "POST",
          })
        );

        expect(autoMatchResponse.status).toBe(401);
        expect(yield* readErrorBody(autoMatchResponse)).toEqual({
          error: "Unauthenticated",
          reason: "missing",
        });
      })
  );

  it.effect(
    "refuses the research queue and subscription upsert without an Access token",
    () =>
      Effect.gen(function* rejectResearchRoutes() {
        const requests = [
          new Request(`${origin}/app/research/flag`, {
            body: "{}",
            method: "POST",
          }),
          new Request(`${origin}/app/research/pending`),
          new Request(`${origin}/app/research/resolve`, {
            body: "{}",
            method: "POST",
          }),
          new Request(`${origin}/app/subscriptions/upsert`, {
            body: "{}",
            method: "POST",
          }),
          new Request(`${origin}/app/invoices/needs-human`, {
            body: JSON.stringify({ clear: true, transactionIds: ["demo"] }),
            method: "POST",
          }),
          new Request(`${origin}/app/transactions/spending-override`, {
            body: JSON.stringify({
              spendingOverride: "personal",
              transactionId: "demo",
            }),
            method: "POST",
          }),
          new Request(`${origin}/app/transactions/hmrc-classify`, {
            body: JSON.stringify({
              items: [{ spendingOverride: "personal", transactionId: "demo" }],
            }),
            method: "POST",
          }),
        ];

        for (const request of requests) {
          const response = yield* send(request);

          expect(response.status).toBe(401);
          expect(yield* readErrorBody(response)).toEqual({
            error: "Unauthenticated",
            reason: "missing",
          });
        }
      })
  );
});

describe("research queue and subscription write-back", () => {
  it.effect(
    "queues a payment, hands it to the collector, and records its answer without losing the bank's merchant text",
    () =>
      withDemoBook(
        Effect.gen(function* researchRoundTrip() {
          yield* TestClock.setTime(researchNow);

          const sql = yield* SqliteClient;

          const payments = yield* sql.query(
            "SELECT id, profile_id, raw_merchant FROM transactions WHERE direction = 'out' ORDER BY occurred_at DESC, id DESC LIMIT 1",
            [],
            PaymentRowSchema
          );

          const payment = yield* Effect.fromNullishOr(payments.at(0));

          expect(yield* flagResearch({ transactionId: payment.id })).toEqual({
            ok: true,
            researchStatus: "requested",
            transactionId: payment.id,
          });

          const queued = yield* listPendingResearch({
            limit: 100,
            profileId: payment.profile_id,
          });

          expect(queued.items.map((item) => item.id)).toEqual([payment.id]);
          expect(queued.items.at(0)).toMatchObject({
            profileId: payment.profile_id,
            rawMerchant: payment.raw_merchant,
            researchStatus: "requested",
          });

          const resolved = yield* resolveResearch({
            merchantUrl: "https://billing.example.com/receipts/demo",
            serviceName: "Example Research Service",
            summary: "Yearly plan for a made-up research tool.",
            transactionId: payment.id,
            websiteUrl: "https://research.example.com",
          });

          expect(resolved.researchStatus).toBe("resolved");
          expect(resolved.payeeId).toMatch(UUID_V7);

          expect(
            yield* sql.query(
              "SELECT research_status, research_summary, researched_at, merchant_url, payee_id, raw_merchant FROM transactions WHERE id = ?",
              [payment.id],
              ResearchedRowSchema
            )
          ).toEqual([
            {
              merchant_url: "https://billing.example.com/receipts/demo",
              payee_id: resolved.payeeId,
              raw_merchant: payment.raw_merchant,
              research_status: "resolved",
              research_summary: "Yearly plan for a made-up research tool.",
              researched_at: researchNow,
            },
          ]);

          expect(
            yield* sql.query(
              "SELECT name, website_url FROM payees WHERE id = ?",
              [resolved.payeeId],
              PayeeRowSchema
            )
          ).toEqual([
            {
              name: "Example Research Service",
              website_url: "https://research.example.com",
            },
          ]);

          const remaining = yield* listPendingResearch({
            limit: 100,
            profileId: null,
          });

          expect(remaining.items.map((item) => item.id)).not.toContain(
            payment.id
          );

          const unknown = yield* Effect.flip(
            flagResearch({ transactionId: "no-such-transaction" })
          );

          expect(unknown).toMatchObject({
            error: "TransactionNotFound",
            status: 404,
          });
        })
      )
  );

  it.effect(
    "creates a subscription once and updates the same row when the collector reports it again",
    () =>
      withDemoBook(
        Effect.gen(function* upsertRoundTrip() {
          yield* TestClock.setTime(researchNow);

          const sql = yield* SqliteClient;

          const profiles = yield* sql.query(
            "SELECT id, base_currency FROM profiles ORDER BY id LIMIT 1",
            [],
            ProfileRowSchema
          );

          const profile = yield* Effect.fromNullishOr(profiles.at(0));

          const reported = {
            baseCurrency: profile.base_currency,
            frequency: "yearly",
            lastChargedOn: "2026-11-01",
            payeeName: "Example Research Tool",
            profileId: profile.id,
            typicalBaseMinor: 1200,
            typicalCurrency: profile.base_currency,
            typicalMinor: 1200,
            websiteUrl: "https://tool.example.com",
          } satisfies UpsertSubscriptionRequest;

          const created = yield* upsertSubscription(reported);

          expect(created.action).toBe("created");
          expect(created.subscriptionId).toMatch(UUID_V7);
          expect(created.payeeId).toMatch(UUID_V7);

          yield* TestClock.setTime(researchNow + 60_000);

          const confirmed = {
            ...reported,
            status: "confirmed",
            typicalBaseMinor: 1500,
            typicalMinor: 1500,
          } satisfies UpsertSubscriptionRequest;

          expect(yield* upsertSubscription(confirmed)).toEqual({
            action: "updated",
            ok: true,
            payeeId: created.payeeId,
            subscriptionId: created.subscriptionId,
          });

          yield* TestClock.setTime(researchNow + 120_000);

          expect((yield* upsertSubscription(confirmed)).action).toBe("updated");

          expect(
            yield* sql.query(
              "SELECT id, frequency, status, status_changed_at, typical_minor, typical_base_minor, next_expected_on FROM subscriptions WHERE profile_id = ? AND payee_id = ?",
              [profile.id, created.payeeId],
              SubscriptionRowSchema
            )
          ).toEqual([
            {
              frequency: "annual",
              id: created.subscriptionId,
              next_expected_on: "2027-11-01",
              status: "confirmed",
              status_changed_at: researchNow + 60_000,
              typical_base_minor: 1500,
              typical_minor: 1500,
            },
          ]);

          const otherCurrency = profile.base_currency === "EUR" ? "GBP" : "EUR";

          const mismatch = yield* Effect.flip(
            upsertSubscription({
              ...reported,
              baseCurrency: otherCurrency,
              typicalCurrency: otherCurrency,
            })
          );

          expect(mismatch).toMatchObject({
            error: "BaseCurrencyMismatch",
            status: 400,
          });
        })
      )
  );

  it.effect(
    "keeps one row per service when a vendor bills several services, and updates only the service reported",
    () =>
      withDemoBook(
        Effect.gen(function* upsertTwoServices() {
          yield* TestClock.setTime(researchNow);

          const sql = yield* SqliteClient;

          const profiles = yield* sql.query(
            "SELECT id, base_currency FROM profiles ORDER BY id LIMIT 1",
            [],
            ProfileRowSchema
          );

          const profile = yield* Effect.fromNullishOr(profiles.at(0));

          const drive = {
            baseCurrency: profile.base_currency,
            frequency: "monthly",
            lastChargedOn: "2026-11-01",
            payeeName: "Demo Cloud",
            profileId: profile.id,
            serviceKey: "drive",
            typicalBaseMinor: 199,
            typicalCurrency: profile.base_currency,
            typicalMinor: 199,
          } satisfies UpsertSubscriptionRequest;

          const aiPro = {
            ...drive,
            serviceKey: " AI-Pro ",
            typicalBaseMinor: 27_499,
            typicalMinor: 27_499,
          } satisfies UpsertSubscriptionRequest;

          const createdDrive = yield* upsertSubscription(drive);
          const createdAiPro = yield* upsertSubscription(aiPro);

          expect(createdDrive.action).toBe("created");
          expect(createdAiPro.action).toBe("created");
          expect(createdAiPro.payeeId).toBe(createdDrive.payeeId);
          expect(createdAiPro.subscriptionId).not.toBe(
            createdDrive.subscriptionId
          );

          yield* TestClock.setTime(researchNow + 60_000);

          const updatedDrive = yield* upsertSubscription({
            ...drive,
            typicalBaseMinor: 249,
            typicalMinor: 249,
          });

          expect(updatedDrive).toEqual({
            action: "updated",
            ok: true,
            payeeId: createdDrive.payeeId,
            subscriptionId: createdDrive.subscriptionId,
          });

          expect(
            yield* sql.query(
              "SELECT id, service_key, typical_minor, typical_base_minor FROM subscriptions WHERE profile_id = ? AND payee_id = ? ORDER BY service_key ASC",
              [profile.id, createdDrive.payeeId],
              ServiceSubscriptionRowSchema
            )
          ).toEqual([
            {
              id: createdAiPro.subscriptionId,
              service_key: "ai-pro",
              typical_base_minor: 27_499,
              typical_minor: 27_499,
            },
            {
              id: createdDrive.subscriptionId,
              service_key: "drive",
              typical_base_minor: 249,
              typical_minor: 249,
            },
          ]);
        })
      )
  );

  it.effect(
    "flags payments for a human in one call, keeps the first flag time on a repeat, refuses unknown payments, and clears flags on request",
    () =>
      withDemoBook(
        Effect.gen(function* needsHumanRoundTrip() {
          yield* TestClock.setTime(researchNow);

          const sql = yield* SqliteClient;

          const payments = yield* sql.query(
            "SELECT id, profile_id, raw_merchant FROM transactions WHERE direction = 'out' AND id NOT IN (SELECT transaction_id FROM invoice_needs_human) ORDER BY id LIMIT 2",
            [],
            PaymentRowSchema
          );

          const ids = payments.map((payment) => payment.id);

          expect(ids).toHaveLength(2);

          expect(
            yield* writeNeedsHuman({
              actionNote: "  Solve the CAPTCHA on the billing page.  ",
              blockerKind: "captcha_gate",
              portalUrl: "https://billing.example.com/login",
              transactionIds: [...ids, ...ids],
            })
          ).toEqual({ count: 2, ok: true });

          yield* TestClock.setTime(researchNow + 60_000);

          expect(
            yield* writeNeedsHuman({
              actionNote: "Accept the new terms, then download the receipt.",
              blockerKind: "tos_accept",
              transactionIds: ids,
            })
          ).toEqual({ count: 2, ok: true });

          expect(
            yield* sql.query(
              "SELECT transaction_id, profile_id, blocker_kind, action_note, portal_url, flagged_at, updated_at FROM invoice_needs_human WHERE transaction_id IN (?, ?) ORDER BY transaction_id",
              ids,
              NeedsHumanRowSchema
            )
          ).toEqual(
            payments.map((payment) => ({
              action_note: "Accept the new terms, then download the receipt.",
              blocker_kind: "tos_accept",
              flagged_at: researchNow,
              portal_url: null,
              profile_id: payment.profile_id,
              transaction_id: payment.id,
              updated_at: researchNow + 60_000,
            }))
          );

          const unknown = yield* Effect.flip(
            writeNeedsHuman({
              actionNote: "Ask the vendor for the receipt.",
              blockerKind: "ask_contractor",
              transactionIds: [...ids, "no-such-transaction"],
            })
          );

          expect(unknown).toMatchObject({
            error: "TransactionNotFound",
            status: 404,
          });

          const blank = yield* Effect.flip(
            writeNeedsHuman({
              actionNote: "   ",
              blockerKind: "login_missing",
              transactionIds: ids,
            })
          );

          expect(blank).toMatchObject({ error: "InvalidRequest", status: 400 });

          const tooManyIds = Array.from({ length: 201 }, () => "demo-payment");

          const tooMany = yield* Effect.flip(
            writeNeedsHuman({ clear: true, transactionIds: tooManyIds })
          );

          expect(tooMany).toMatchObject({
            error: "InvalidRequest",
            status: 400,
          });

          const unnamedBlocker = yield* decodeNeedsHumanRequest({
            actionNote: "Phone the vendor.",
            blockerKind: "phone_call",
            transactionIds: ids,
          }).pipe(Effect.result);

          expect(Result.isFailure(unnamedBlocker)).toBe(true);

          const clearRequest = yield* decodeNeedsHumanRequest({
            clear: true,
            transactionIds: ids,
          });

          expect(yield* writeNeedsHuman(clearRequest)).toEqual({
            cleared: true,
            count: 2,
            ok: true,
          });

          expect(
            yield* sql.query(
              "SELECT transaction_id, profile_id, blocker_kind, action_note, portal_url, flagged_at, updated_at FROM invoice_needs_human WHERE transaction_id IN (?, ?)",
              ids,
              NeedsHumanRowSchema
            )
          ).toEqual([]);
        })
      )
  );
});

describe("per-payment business or private override", () => {
  const counterPaymentId = "0192f0c1-0031-7ab6-8c3b-c3bb339364f8";

  const invoiceStatusOf = (lines: readonly BankLine[]) =>
    lines.find((line) => line.id === counterPaymentId)?.invoiceStatus ?? null;

  it.effect(
    "marking a business payment private drops its Missing invoice badge and its needs-human flag, and Reset asks for the invoice again",
    () =>
      withDemoBankLines(
        Effect.gen(function* spendingOverrideRoundTrip() {
          yield* makeMealsBusiness;
          yield* TestClock.setTime(researchNow);

          const sql = yield* SqliteClient;
          const store = yield* BankLineStore;

          const invoiceStatusOfPayment = Effect.map(
            store.lines(demoProfileId),
            invoiceStatusOf
          );

          const flaggedPayments = sql.query(
            "SELECT transaction_id FROM invoice_needs_human WHERE transaction_id = ?",
            [counterPaymentId],
            FlaggedPaymentRowSchema
          );

          expect(yield* invoiceStatusOfPayment).toBe("missing");
          expect(yield* flaggedPayments).toHaveLength(1);

          expect(
            yield* setSpendingOverride({
              spendingOverride: "personal",
              transactionId: counterPaymentId,
            })
          ).toEqual({
            ok: true,
            spendingOverride: "personal",
            transactionId: counterPaymentId,
          });

          expect(yield* invoiceStatusOfPayment).toBeNull();
          expect(yield* flaggedPayments).toEqual([]);
          expect(
            yield* sql.query(
              "SELECT spending_override, updated_at FROM transactions WHERE id = ?",
              [counterPaymentId],
              SpendingOverrideRowSchema
            )
          ).toEqual([
            { spending_override: "personal", updated_at: researchNow },
          ]);

          expect(
            yield* setSpendingOverride({
              spendingOverride: null,
              transactionId: counterPaymentId,
            })
          ).toEqual({
            ok: true,
            spendingOverride: null,
            transactionId: counterPaymentId,
          });

          expect(yield* invoiceStatusOfPayment).toBe("missing");

          const unknown = yield* Effect.flip(
            setSpendingOverride({
              spendingOverride: "business",
              transactionId: "no-such-transaction",
            })
          );

          expect(unknown).toMatchObject({
            error: "TransactionNotFound",
            status: 404,
          });
        })
      )
  );
});

describe("bulk HMRC classification", () => {
  const counterPaymentId = "0192f0c1-0031-7ab6-8c3b-c3bb339364f8";
  const mixedCategoryId = "0192f0c1-00a0-7000-8000-000000000001";

  const invoiceStatusOfPayment = Effect.fn("invoiceStatusOfPayment")(
    function* readInvoiceStatus() {
      const store = yield* BankLineStore;
      const lines = yield* store.lines(demoProfileId);

      return (
        lines.find((line) => line.id === counterPaymentId)?.invoiceStatus ??
        null
      );
    }
  );

  it.effect(
    "stores the override and category on every row and clears Needs Human for personal rows",
    () =>
      withDemoBankLines(
        Effect.gen(function* bulkPersonalClearsNeedsHuman() {
          yield* makeMealsBusiness;
          yield* TestClock.setTime(researchNow);

          const sql = yield* SqliteClient;

          const flagged = sql.query(
            "SELECT transaction_id FROM invoice_needs_human WHERE transaction_id = ?",
            [counterPaymentId],
            FlaggedPaymentRowSchema
          );

          expect(yield* invoiceStatusOfPayment()).toBe("missing");
          expect(yield* flagged).toHaveLength(1);

          expect(
            yield* bulkHmrcClassify({
              items: [
                {
                  spendingOverride: "personal",
                  transactionId: counterPaymentId,
                },
              ],
            })
          ).toEqual({ clearedNeedsHuman: 1, ok: true, updated: 1 });

          expect(yield* flagged).toEqual([]);
          expect(yield* invoiceStatusOfPayment()).toBeNull();
          expect(
            yield* sql.query(
              "SELECT spending_override, updated_at FROM transactions WHERE id = ?",
              [counterPaymentId],
              SpendingOverrideRowSchema
            )
          ).toEqual([
            { spending_override: "personal", updated_at: researchNow },
          ]);
        })
      )
  );

  it.effect(
    "treats a mixed category as not needing an invoice, so the row is no longer missing and leaves Needs Human",
    () =>
      withDemoBankLines(
        Effect.gen(function* mixedRowsAreNotChased() {
          yield* makeMealsBusiness;

          const sql = yield* SqliteClient;

          yield* sql.execute(
            "INSERT INTO categories (id, profile_id, name, parent_id, color, spending_type, created_at, archived_at) VALUES (?, ?, 'Use of Home', NULL, 'ink', 'mixed', 1735722000000, NULL)",
            [mixedCategoryId, demoProfileId]
          );

          expect(yield* invoiceStatusOfPayment()).toBe("missing");

          const result = yield* bulkHmrcClassify({
            items: [
              {
                categoryId: mixedCategoryId,
                spendingOverride: null,
                transactionId: counterPaymentId,
              },
            ],
          });

          expect(result).toEqual({
            clearedNeedsHuman: 1,
            ok: true,
            updated: 1,
          });
          expect(yield* invoiceStatusOfPayment()).toBeNull();
        })
      )
  );

  it.effect(
    "rejects an unknown transaction and an unknown or foreign category without writing anything",
    () =>
      withDemoBankLines(
        Effect.gen(function* bulkRejectsUnknownRows() {
          const sql = yield* SqliteClient;

          const unknown = yield* Effect.flip(
            bulkHmrcClassify({
              items: [
                {
                  spendingOverride: "personal",
                  transactionId: counterPaymentId,
                },
                { spendingOverride: "personal", transactionId: "no-such-row" },
              ],
            })
          );

          expect(unknown).toMatchObject({
            error: "TransactionNotFound",
            status: 404,
          });

          const foreign = yield* Effect.flip(
            bulkHmrcClassify({
              items: [
                {
                  categoryId: "no-such-category",
                  spendingOverride: "business",
                  transactionId: counterPaymentId,
                },
              ],
            })
          );

          expect(foreign).toMatchObject({
            error: "CategoryNotFound",
            status: 404,
          });

          const rows = yield* sql.query(
            "SELECT spending_override, updated_at FROM transactions WHERE id = ?",
            [counterPaymentId],
            SpendingOverrideRowSchema
          );

          expect(rows).toHaveLength(1);
          expect(rows[0]?.spending_override).toBeNull();
          expect(rows[0]?.updated_at).toBeGreaterThan(0);
        })
      )
  );

  it.effect("caps a batch at 200 items and refuses an empty batch", () =>
    Effect.gen(function* bulkSchemaBounds() {
      const decode = Schema.decodeUnknownEffect(BulkHmrcClassifyRequestSchema);

      const item = { spendingOverride: "personal", transactionId: "txn" };

      expect(
        Result.isFailure(yield* Effect.result(decode({ items: [] })))
      ).toBe(true);
      expect(
        Result.isFailure(
          yield* Effect.result(
            decode({ items: Array.from({ length: 201 }, () => item) })
          )
        )
      ).toBe(true);
      expect(
        Result.isSuccess(
          yield* Effect.result(
            decode({ items: Array.from({ length: 200 }, () => item) })
          )
        )
      ).toBe(true);
    })
  );
});

const ACCESS_KEY_ID = "live-worker-test-key";

const ACCESS_ISSUER = "https://example.cloudflareaccess.com";

const ACCESS_CERTS_URL = `${ACCESS_ISSUER}/cdn-cgi/access/certs`;

const accessKeys = crypto.subtle.generateKey(
  {
    hash: "SHA-256",
    modulusLength: 2048,
    name: "RSASSA-PKCS1-v1_5",
    publicExponent: new Uint8Array([1, 0, 1]),
  },
  true,
  ["sign", "verify"]
);

const accessCertsResponse = () =>
  accessKeys
    .then((keys) => crypto.subtle.exportKey("jwk", keys.publicKey))
    .then((jwk) =>
      Response.json({
        keys: [
          {
            alg: "RS256",
            e: jwk.e,
            kid: ACCESS_KEY_ID,
            kty: "RSA",
            n: jwk.n,
            use: "sig",
          },
        ],
      })
    );

const requestUrlOf = (input: Request | URL | string): string =>
  input instanceof Request ? input.url : input.toString();

vi.stubGlobal("fetch", (input: Request | URL | string) =>
  requestUrlOf(input) === ACCESS_CERTS_URL
    ? accessCertsResponse()
    : Promise.resolve(new Response("Not found", { status: 404 }))
);

const mintAccessToken = (identity: Readonly<Record<string, string>>) =>
  Effect.gen(function* signLiveAccessToken() {
    const keys = yield* Effect.promise(() => accessKeys);
    const nowSeconds = Math.floor((yield* Clock.currentTimeMillis) / 1000);

    const header = Base64Url.encode(
      JSON.stringify({ alg: "RS256", kid: ACCESS_KEY_ID, typ: "JWT" })
    );

    const claims = Base64Url.encode(
      JSON.stringify({
        ...identity,
        aud: [liveEnv.ACCESS_AUDIENCE],
        exp: nowSeconds + 600,
        iat: nowSeconds - 10,
        iss: ACCESS_ISSUER,
      })
    );

    const signingInput = `${header}.${claims}`;

    const signature = yield* Effect.promise(() =>
      crypto.subtle.sign(
        "RSASSA-PKCS1-v1_5",
        keys.privateKey,
        new TextEncoder().encode(signingInput)
      )
    );

    return `${signingInput}.${Base64Url.encode(new Uint8Array(signature))}`;
  });

const OWN_PROFILE = "profile-own";

const OTHER_PROFILE = "profile-other";

interface DemoBook {
  readonly invoiceContentType: string;
  readonly memberRows: readonly object[];
}

const scriptedDatabase = (book: DemoBook): D1DatabaseLike => {
  const rowsFor = (sql: string): readonly object[] => {
    if (sql.includes("WHERE lower(email)")) {
      return book.memberRows;
    }

    if (sql.includes("FROM members LIMIT 1")) {
      return [{ id: "member-demo-owner" }];
    }

    if (sql.includes("FROM invoice_documents WHERE id")) {
      return [
        {
          content_type: book.invoiceContentType,
          id: "doc-demo-1",
          original_filename: "invoice-demo",
          profile_id: OTHER_PROFILE,
          r2_key: `archive/${OTHER_PROFILE}/invoice-demo`,
        },
      ];
    }

    if (sql.includes("SELECT DISTINCT profile_id FROM transactions")) {
      return [{ profile_id: OTHER_PROFILE }];
    }

    return [];
  };

  const statement = (sql: string): D1PreparedLike => ({
    all: () => Promise.resolve({ results: rowsFor(sql) }),
    bind: () => statement(sql),
    run: () => Promise.resolve({ meta: { changes: 1 } }),
  });

  return {
    batch: () => Promise.resolve([]),
    prepare: statement,
  };
};

const recordingBucket = (storedTypes: string[]) => ({
  get: () =>
    Promise.resolve({
      body: new Blob(["<script>alert(1)</script>"]).stream(),
      size: 25,
    }),
  put: (
    _key: string,
    _value: ArrayBuffer | ArrayBufferView | string,
    options?: { readonly httpMetadata?: { readonly contentType?: string } }
  ) => {
    storedTypes.push(options?.httpMetadata?.contentType ?? "");

    return Promise.resolve(null);
  },
});

type WorkerEnv = Parameters<typeof liveWorker.fetch>[1];

const envWith = (book: DemoBook, storedTypes: string[]): WorkerEnv => ({
  ...liveEnv,
  DB: scriptedDatabase(book),
  INVOICES_BUCKET: recordingBucket(storedTypes),
});

const sendTo = (request: Request, env: WorkerEnv) =>
  Effect.promise(() => liveWorker.fetch(request, env, backgroundContext));

const authorized = (token: string, init: RequestInit = {}): RequestInit => ({
  ...init,
  headers: { "cf-access-jwt-assertion": token },
});

describe("sandboxed invoice files", () => {
  it.live(
    "serves a stored HTML invoice as a sandboxed download, so it can never run script on the app origin",
    () =>
      Effect.gen(function* serveHtmlAsDownload() {
        const token = yield* mintAccessToken({
          common_name: "pecunia-invoice-collector",
          sub: "",
        });

        const env = envWith(
          { invoiceContentType: "text/html", memberRows: [] },
          []
        );

        const response = yield* sendTo(
          new Request(
            `${origin}/app/invoices/doc-demo-1/file`,
            authorized(token)
          ),
          env
        );

        expect(response.status).toBe(200);
        expect(response.headers.get("Content-Type")).toBe(
          "application/octet-stream"
        );
        expect(
          response.headers.get("Content-Disposition")?.startsWith("attachment")
        ).toBe(true);
        expect(response.headers.get("Content-Security-Policy")).toContain(
          "sandbox"
        );
        expect(response.headers.get("Content-Security-Policy")).toContain(
          "default-src 'none'"
        );
        expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
      })
  );

  it.live("keeps a stored PDF previewable inline", () =>
    Effect.gen(function* servePdfInline() {
      const token = yield* mintAccessToken({
        common_name: "pecunia-invoice-collector",
        sub: "",
      });

      const env = envWith(
        {
          invoiceContentType: "application/pdf; charset=binary",
          memberRows: [],
        },
        []
      );

      const response = yield* sendTo(
        new Request(
          `${origin}/app/invoices/doc-demo-1/file`,
          authorized(token)
        ),
        env
      );

      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Type")).toBe("application/pdf");
      expect(
        response.headers.get("Content-Disposition")?.startsWith("inline")
      ).toBe(true);
    })
  );

  it.live(
    "stores an uploaded SVG or HTML file as opaque bytes instead of a renderable type",
    () =>
      Effect.gen(function* storeUploadOpaque() {
        const token = yield* mintAccessToken({
          common_name: "pecunia-invoice-collector",
          sub: "",
        });

        const storedTypes: string[] = [];

        const env = envWith(
          { invoiceContentType: "application/pdf", memberRows: [] },
          storedTypes
        );

        for (const contentType of ["image/svg+xml", "text/html"]) {
          const response = yield* sendTo(
            new Request(
              `${origin}/app/invoices/upload`,
              authorized(token, {
                body: JSON.stringify({
                  contentType,
                  dataBase64: Base64.encode(`<svg>${contentType}</svg>`),
                  documentDate: "2025-11-18",
                  filename: "invoice-demo.svg",
                  profileId: OWN_PROFILE,
                }),
                method: "POST",
              })
            ),
            env
          );

          expect(response.status).toBe(200);
        }

        expect(storedTypes).toEqual([
          "application/octet-stream",
          "application/octet-stream",
        ]);
      })
  );
});

describe("member scope on the private REST routes", () => {
  it.live(
    "refuses a signed-in person with no membership on every route and RPC write",
    () =>
      Effect.gen(function* refuseStranger() {
        const token = yield* mintAccessToken({
          email: "outsider@example.com",
          sub: "person-outsider",
        });

        const env = envWith(
          { invoiceContentType: "application/pdf", memberRows: [] },
          []
        );

        const requests = [
          new Request(`${origin}/app/research/pending`, authorized(token)),
          new Request(
            `${origin}/app/invoices/doc-demo-1/file`,
            authorized(token)
          ),
          new Request(
            `${origin}/app/transactions/spending-override`,
            authorized(token, {
              body: JSON.stringify({
                spendingOverride: "personal",
                transactionId: "txn-demo-1",
              }),
              method: "POST",
            })
          ),
          new Request(
            `${origin}/app/transactions/hmrc-classify`,
            authorized(token, {
              body: JSON.stringify({
                items: [
                  { spendingOverride: "personal", transactionId: "txn-demo-1" },
                ],
              }),
              method: "POST",
            })
          ),
          new Request(
            `${origin}/app/sync/wise`,
            authorized(token, { method: "POST" })
          ),
          new Request(
            `${origin}/app/rpc`,
            authorized(token, {
              body: JSON.stringify({
                id: "1",
                payload: {},
                tag: "importBankFile",
              }),
              method: "POST",
            })
          ),
        ];

        for (const request of requests) {
          const response = yield* sendTo(request, env);

          expect(response.status).toBe(403);
          expect(yield* readErrorBody(response)).toEqual({
            error: "Forbidden",
          });
        }
      })
  );

  it.live(
    "lets an owner of one profile read their own queue but not another profile's file, queue, or payment",
    () =>
      Effect.gen(function* refuseOtherProfile() {
        const token = yield* mintAccessToken({
          email: "owner@example.com",
          sub: "person-owner",
        });

        const env = envWith(
          {
            invoiceContentType: "application/pdf",
            memberRows: [{ profile_id: OWN_PROFILE, role: "owner" }],
          },
          []
        );

        const ownQueue = yield* sendTo(
          new Request(`${origin}/app/research/pending`, authorized(token)),
          env
        );

        expect(ownQueue.status).toBe(200);

        const refused = [
          new Request(
            `${origin}/app/research/pending?profileId=${OTHER_PROFILE}`,
            authorized(token)
          ),
          new Request(
            `${origin}/app/invoices/doc-demo-1/file`,
            authorized(token)
          ),
          new Request(
            `${origin}/app/transactions/spending-override`,
            authorized(token, {
              body: JSON.stringify({
                spendingOverride: "personal",
                transactionId: "txn-demo-1",
              }),
              method: "POST",
            })
          ),
          new Request(
            `${origin}/app/transactions/hmrc-classify`,
            authorized(token, {
              body: JSON.stringify({
                items: [
                  { spendingOverride: "personal", transactionId: "txn-demo-1" },
                ],
              }),
              method: "POST",
            })
          ),
        ];

        for (const request of refused) {
          const response = yield* sendTo(request, env);

          expect(response.status).toBe(403);
          expect(yield* readErrorBody(response)).toEqual({
            error: "Forbidden",
          });
        }
      })
  );

  it.live("still answers a service token on the research queue", () =>
    Effect.gen(function* serviceTokenStillWorks() {
      const token = yield* mintAccessToken({
        common_name: "pecunia-invoice-collector",
        sub: "",
      });

      const env = envWith(
        { invoiceContentType: "application/pdf", memberRows: [] },
        []
      );

      const response = yield* sendTo(
        new Request(`${origin}/app/research/pending`, authorized(token)),
        env
      );

      expect(response.status).toBe(200);
    })
  );
});

describe("read cache invalidation", () => {
  it.effect(
    "keeps cached reads when an unauthenticated write reaches /app/rpc",
    () =>
      Effect.gen(function* keepCacheOnRejectedWrite() {
        const edgeWrites: string[] = [];

        vi.stubGlobal("caches", {
          default: {
            match: () => Promise.resolve(),
            put: (url: string) => {
              edgeWrites.push(url);

              return Promise.resolve();
            },
          },
        });

        const response = yield* send(
          new Request(`${origin}/app/rpc`, {
            body: "[]",
            headers: { "Content-Type": "application/json" },
            method: "POST",
          })
        ).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              // oxlint-disable-next-line unicorn/no-useless-undefined -- stubGlobal needs the explicit undefined value to clear the cache stub.
              vi.stubGlobal("caches", undefined);
            })
          )
        );

        expect(response.status).toBe(401);
        expect(edgeWrites).toEqual([]);
      })
  );
});
