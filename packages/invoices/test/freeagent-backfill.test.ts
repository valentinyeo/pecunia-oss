import { describe, expect, it } from "@effect/vitest";
import { openDemoSqliteLayer } from "@pecunia/database/node-sqlite";
import { SqliteClient } from "@pecunia/database/sqlite-client";
import { Effect, Layer, Redacted, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";

import { demoProfileId } from "../src/demo.js";
import {
  backfillFreeAgentAttachmentsToD1,
  parsePositiveMinorUnits,
} from "../src/freeagent-backfill.js";
import type { FreeAgentBackfillConfig } from "../src/freeagent-backfill.js";

const demoConfig: FreeAgentBackfillConfig = {
  clientId: Redacted.make("demo-fa-client-id"),
  clientSecret: Redacted.make("demo-fa-client-secret"),
  refreshToken: Redacted.make("demo-fa-refresh-token"),
};

const billPdfBytes = new TextEncoder().encode("%PDF-1.4\n%demo-rail-bill\n");

const explanationPdfBytes = new TextEncoder().encode(
  "%PDF-1.4\n%demo-coffee-explanation\n"
);

const StoredDocRowSchema = Schema.Struct({
  amount_currency: Schema.NullOr(Schema.String),
  amount_minor: Schema.NullOr(Schema.Int),
  archive_state: Schema.String,
  r2_key: Schema.String,
  source: Schema.String,
  source_ref: Schema.NullOr(Schema.String),
  transaction_id: Schema.NullOr(Schema.String),
});

interface RecordedRequest {
  readonly authorization: string | undefined;
  readonly method: string;
  readonly url: string;
}

const makeMockFreeAgent = () => {
  const requests: RecordedRequest[] = [];

  const clientLayer = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) => {
      requests.push({
        authorization: request.headers.authorization,
        method: request.method,
        url: request.url,
      });

      const url = new URL(request.url);

      if (
        request.method === "POST" &&
        url.hostname === "api.freeagent.com" &&
        url.pathname === "/v2/token_endpoint"
      ) {
        return Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            Response.json({ access_token: "demo-fa-access-token" })
          )
        );
      }

      if (
        request.method === "GET" &&
        url.hostname === "api.freeagent.com" &&
        url.pathname === "/v2/bills"
      ) {
        return Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            Response.json({
              bills: [
                {
                  attachment: {
                    content_src: "https://s3.example.test/attachments/rail.pdf",
                    content_type: "application/pdf",
                    file_name: "demo-rail-2025-05.pdf",
                  },
                  currency: "GBP",
                  dated_on: "2025-05-10",
                  total_value: "120.00",
                  url: "https://api.freeagent.com/v2/bills/101",
                },
                {
                  attachment: null,
                  currency: "EUR",
                  dated_on: "2025-05-11",
                  total_value: "15.00",
                  url: "https://api.freeagent.com/v2/bills/102",
                },
              ],
            })
          )
        );
      }

      if (
        request.method === "GET" &&
        url.hostname === "api.freeagent.com" &&
        url.pathname === "/v2/bank_accounts"
      ) {
        return Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            Response.json({
              bank_accounts: [
                {
                  currency: "EUR",
                  url: "https://api.freeagent.com/v2/bank_accounts/55",
                },
              ],
            })
          )
        );
      }

      if (
        request.method === "GET" &&
        url.hostname === "api.freeagent.com" &&
        url.pathname === "/v2/bank_transaction_explanations"
      ) {
        return Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            Response.json({
              bank_transaction_explanations: [
                {
                  attachment: {
                    content_src:
                      "https://s3.example.test/attachments/ambiguous.pdf",
                    content_type: "application/pdf",
                    file_name: "demo-ambiguous-2025-11.pdf",
                  },
                  currency: "EUR",
                  dated_on: "2025-11-03",
                  gross_value: "-89.00",
                  url: "https://api.freeagent.com/v2/bank_transaction_explanations/201",
                },
              ],
            })
          )
        );
      }

      if (
        request.method === "GET" &&
        url.href === "https://s3.example.test/attachments/rail.pdf"
      ) {
        return Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            new Response(billPdfBytes, {
              headers: { "Content-Type": "application/pdf" },
              status: 200,
            })
          )
        );
      }

      if (
        request.method === "GET" &&
        url.href === "https://s3.example.test/attachments/ambiguous.pdf"
      ) {
        return Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            new Response(explanationPdfBytes, {
              headers: { "Content-Type": "application/pdf" },
              status: 200,
            })
          )
        );
      }

      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          new Response("Not found", { status: 404 })
        )
      );
    })
  );

  return { clientLayer, requests };
};

describe("FreeAgent read-only attachment backfill", () => {
  it(
    "parses decimal strings into exact positive integer minor units without float math",
    () => {
      expect(parsePositiveMinorUnits("-42.50", "GBP")).toEqual({
        currency: "GBP",
        minor: 4250,
      });
      expect(parsePositiveMinorUnits("120.00", "gbp")).toEqual({
        currency: "GBP",
        minor: 12_000,
      });
      expect(parsePositiveMinorUnits("1000", "JPY")).toEqual({
        currency: "JPY",
        minor: 1000,
      });
      expect(parsePositiveMinorUnits("12.345", "GBP")).toBeNull();
      expect(parsePositiveMinorUnits("0.00", "GBP")).toBeNull();
    }
  );

  it.effect(
    "stays strictly read-only on FreeAgent, links unique matches, leaves ambiguous ones unlinked, and is idempotent",
    () =>
      Effect.gen(function* testBackfillEndToEnd() {
        const sql = yield* SqliteClient;

        yield* sql.execute(
          "INSERT INTO transactions (id, profile_id, provider_account_id, external_id, status, direction, occurred_at, value_date, source_minor, source_currency, fee_minor, fee_currency, base_minor, base_currency, rate, rate_as_of, raw_merchant, raw_reference, raw_description, note, payee_id, category_id, categorization, suggestion_model, suggested_at, applied_rule_id, classification, classification_rule_id, client_payee_id, counterpart_profile_id, import_run_id, created_at, updated_at) VALUES (?, ?, ?, ?, 'posted', 'out', 1762246800000, '2025-11-04', 8900, 'EUR', NULL, NULL, 8900, 'EUR', NULL, NULL, 'Demo Coffee', '', 'Duplicate amount coffee', '', NULL, NULL, 'none', NULL, NULL, NULL, 'none', NULL, NULL, NULL, NULL, 1762246800000, 1762246800000)",
          [
            "0192f0c1-0091-7ab6-8c3b-c3bb339364f8",
            demoProfileId,
            "0192f0c1-0006-7b7b-8ffd-ffde623dd8df",
            "transaction-demo-ambiguous-8900",
          ]
        );

        const storedObjects = new Map<string, Uint8Array>();
        const freeAgent = makeMockFreeAgent();

        const first = yield* backfillFreeAgentAttachmentsToD1({
          config: demoConfig,
          fromDate: "2025-01-01",
          writeObject: (r2Key, bytes) =>
            Effect.sync(() => {
              storedObjects.set(r2Key, bytes);
            }),
        }).pipe(Effect.provide(freeAgent.clientLayer));

        expect(first).toEqual({
          downloaded: 2,
          errors: 0,
          existing: 0,
          linked: 1,
          remaining: 0,
          scanned: 3,
          skippedNoAttachment: 1,
        });
        expect(storedObjects.size).toBe(2);

        const nonGetApiCalls = freeAgent.requests.filter(
          (req) =>
            req.url.startsWith("https://api.freeagent.com/v2/") &&
            !req.url.endsWith("/v2/token_endpoint") &&
            req.method !== "GET"
        );

        expect(nonGetApiCalls).toHaveLength(0);

        const s3CallsWithAuth = freeAgent.requests.filter(
          (req) =>
            req.url.startsWith("https://s3.example.test/") &&
            req.authorization !== undefined
        );

        expect(s3CallsWithAuth).toHaveLength(0);

        const docs = yield* sql.query(
          "SELECT source_ref, transaction_id, amount_minor, amount_currency, source, archive_state, r2_key FROM invoice_documents WHERE profile_id = ? AND source = 'agent' ORDER BY source_ref ASC",
          [demoProfileId],
          StoredDocRowSchema
        );

        expect(docs).toHaveLength(2);
        expect(docs.at(0)?.source_ref).toBe("freeagent:bill:101");
        expect(docs.at(0)?.transaction_id).toBe(
          "0192f0c1-002b-79a6-8b1a-b1ab7e790030"
        );
        expect(docs.at(0)?.amount_minor).toBe(12_000);
        expect(docs.at(0)?.amount_currency).toBe("GBP");
        expect(docs.at(0)?.archive_state).toBe("unarchived");

        expect(docs.at(1)?.source_ref).toBe("freeagent:explanation:201");
        expect(docs.at(1)?.transaction_id).toBeNull();
        expect(docs.at(1)?.amount_minor).toBe(8900);
        expect(docs.at(1)?.amount_currency).toBe("EUR");

        const second = yield* backfillFreeAgentAttachmentsToD1({
          config: demoConfig,
          fromDate: "2025-01-01",
          writeObject: (r2Key, bytes) =>
            Effect.sync(() => {
              storedObjects.set(r2Key, bytes);
            }),
        }).pipe(Effect.provide(freeAgent.clientLayer));

        expect(second).toEqual({
          downloaded: 0,
          errors: 0,
          existing: 2,
          linked: 0,
          remaining: 0,
          scanned: 3,
          skippedNoAttachment: 1,
        });
      }).pipe(Effect.provide(openDemoSqliteLayer()))
  );
});
