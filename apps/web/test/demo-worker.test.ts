import { describe, expect, it } from "@effect/vitest";
import type {
  D1DatabaseLike,
  D1PreparedLike,
} from "@pecunia/database/sqlite-client";
import { Effect, Schema } from "effect";

import demoWorker from "../src/demo-worker.js";
import { isReadOnlyRpcBody, readRpcTags } from "../src/rpc-read-tags.js";

const writeTagsTheAppSends = [
  "acceptAllSuggestions",
  "addHolding",
  "attachInvoice",
  "categorizeAndRemember",
  "changeSubscriptionStatus",
  "createProfile",
  "deleteAlias",
  "deleteHolding",
  "deleteRule",
  "editBankLine",
  "importBankFile",
  "reapplyRules",
  "reassignVendorCategory",
  "recordInvoiceException",
  "removeInvoiceDocument",
  "reviewBankLine",
  "saveAlias",
  "saveArchivePlace",
  "saveCategory",
  "saveRule",
  "saveSettings",
];

const RpcRequest = Schema.TaggedStruct("Request", {
  headers: Schema.Array(Schema.String),
  id: Schema.String,
  payload: Schema.Struct({}),
  tag: Schema.String,
});

const rpcRequest = (id: string, tag: string) =>
  RpcRequest.make({ headers: [], id, payload: {}, tag });

const requestBody = (tag: string) => JSON.stringify([rpcRequest("1", tag)]);

const touchedSql: string[] = [];

const recordingStatement: D1PreparedLike = {
  all: () => Promise.resolve({ results: [] }),
  bind: () => recordingStatement,
  run: () => Promise.resolve({ meta: { changes: 0 } }),
};

const recordingDatabase: D1DatabaseLike = {
  batch: () => Promise.resolve([]),
  prepare: (sql) => {
    touchedSql.push(sql);

    return recordingStatement;
  },
};

const demoEnv = {
  ASSETS: {
    fetch: () => Promise.resolve(new Response("asset", { status: 200 })),
  },
  DB: recordingDatabase,
};

const decodeErrorBody = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      error: Schema.String,
      reason: Schema.String,
    })
  )
);

const mixedBatch = JSON.stringify([
  rpcRequest("1", "readSetup"),
  rpcRequest("2", "editBankLine"),
]);

describe("public demo Worker", () => {
  it("lets every read the app makes through so the demo screens still load", () => {
    for (const tag of readRpcTags) {
      expect(isReadOnlyRpcBody(requestBody(tag))).toBe(true);
    }
  });

  it("refuses every write the app can send, and any body it cannot read as RPC", () => {
    for (const tag of writeTagsTheAppSends) {
      expect(isReadOnlyRpcBody(requestBody(tag))).toBe(false);
    }

    expect(isReadOnlyRpcBody("not json")).toBe(false);
    expect(isReadOnlyRpcBody("[]")).toBe(false);
    expect(isReadOnlyRpcBody(mixedBatch)).toBe(false);
  });

  it.effect(
    "answers a write with 403 DemoReadOnly before it reaches the shared demo database",
    () =>
      Effect.gen(function* refuseDemoWrite() {
        const response = yield* Effect.promise(() =>
          demoWorker.fetch(
            new Request("https://pecunia-demo.test/app/rpc", {
              body: requestBody("editBankLine"),
              method: "POST",
            }),
            demoEnv
          )
        );

        expect(response.status).toBe(403);

        const text = yield* Effect.promise(() => response.text());
        const body = yield* decodeErrorBody(text);

        expect(body.error).toBe("DemoReadOnly");
        expect(touchedSql).toEqual([]);
      })
  );
});
