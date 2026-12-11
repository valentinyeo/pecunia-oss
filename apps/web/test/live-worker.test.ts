import { describe, expect, it } from "@effect/vitest";
import type {
  D1DatabaseLike,
  D1PreparedLike,
} from "@pecunia/database/sqlite-client";
import { Effect, Schema } from "effect";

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

const send = (request: Request, env = liveEnv) =>
  Effect.promise(() => liveWorker.fetch(request, env));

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
});
