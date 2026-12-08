import { describe, expect, it } from "@effect/vitest";
import { openDemoSqliteLayer } from "@pecunia/database/node-sqlite";
import { SqliteClient } from "@pecunia/database/sqlite-client";
import { Effect, Schema } from "effect";

import { autoMatchInvoicesInD1, planAutoMatches } from "../src/auto-match.js";
import type {
  AutoMatchCandidateDoc,
  AutoMatchCandidateTx,
} from "../src/auto-match.js";
import { demoProfileId } from "../src/demo.js";
import { DateOnlySchema } from "../src/model.js";
import type { DateOnly } from "../src/model.js";

const dateOf = (raw: string): DateOnly =>
  Schema.decodeSync(DateOnlySchema)(raw);

const LinkedRowSchema = Schema.Struct({
  id: Schema.String,
  transaction_id: Schema.NullOr(Schema.String),
});

describe("invoice auto-matcher", () => {
  it("matches an exact source amount and date within the window", () => {
    const docs: readonly AutoMatchCandidateDoc[] = [
      {
        amountCurrency: "USD",
        amountMinor: 3000,
        documentDate: dateOf("2025-05-10"),
        id: "doc-1",
        originalFilename: "receipt-2025-05.pdf",
        profileId: "profile-a",
      },
    ];

    const txs: readonly AutoMatchCandidateTx[] = [
      {
        baseCurrency: "GBP",
        baseMinor: 2350,
        id: "tx-1",
        merchant: "Cloud Vendor",
        profileId: "profile-a",
        sourceCurrency: "USD",
        sourceMinor: 3000,
        valueDate: dateOf("2025-05-12"),
      },
      {
        baseCurrency: "GBP",
        baseMinor: 2350,
        id: "tx-too-far",
        merchant: "Cloud Vendor",
        profileId: "profile-a",
        sourceCurrency: "USD",
        sourceMinor: 3000,
        valueDate: dateOf("2025-05-25"),
      },
    ];

    const plan = planAutoMatches(docs, txs, 10);

    expect(plan.skippedAmbiguous).toBe(0);
    expect(plan.matches).toEqual([
      {
        apart: 2,
        currencyScore: 1,
        documentId: "doc-1",
        profileId: "profile-a",
        transactionId: "tx-1",
        vendorScore: 0,
      },
    ]);
  });

  it(
    "uses filename tokens to break ties between same-amount transactions",
    () => {
    const docs: readonly AutoMatchCandidateDoc[] = [
      {
        amountCurrency: "USD",
        amountMinor: 3000,
        documentDate: dateOf("2025-06-02"),
        id: "doc-grok",
        originalFilename: "2025-06-grok-xai-invoice.pdf",
        profileId: "profile-a",
      },
      {
        amountCurrency: "USD",
        amountMinor: 3000,
        documentDate: dateOf("2025-06-02"),
        id: "doc-fireflies",
        originalFilename: "fireflies-receipt-8812.pdf",
        profileId: "profile-a",
      },
    ];

    const txs: readonly AutoMatchCandidateTx[] = [
      {
        baseCurrency: "GBP",
        baseMinor: 2310,
        id: "tx-fireflies",
        merchant: "Fireflies.ai",
        profileId: "profile-a",
        sourceCurrency: "USD",
        sourceMinor: 3000,
        valueDate: dateOf("2025-06-02"),
      },
      {
        baseCurrency: "GBP",
        baseMinor: 2310,
        id: "tx-grok",
        merchant: "XAI*GROK SUBSCRIPTION",
        profileId: "profile-a",
        sourceCurrency: "USD",
        sourceMinor: 3000,
        valueDate: dateOf("2025-06-02"),
      },
    ];

    const plan = planAutoMatches(docs, txs, 10);

    expect(plan.skippedAmbiguous).toBe(0);
    expect(plan.matches).toEqual([
      {
        apart: 0,
        currencyScore: 1,
        documentId: "doc-fireflies",
        profileId: "profile-a",
        transactionId: "tx-fireflies",
        vendorScore: 1,
      },
      {
        apart: 0,
        currencyScore: 1,
        documentId: "doc-grok",
        profileId: "profile-a",
        transactionId: "tx-grok",
        vendorScore: 1,
      },
    ]);
  });

  it("skips ambiguous documents when two candidates tie on every score", () => {
    const docs: readonly AutoMatchCandidateDoc[] = [
      {
        amountCurrency: "GBP",
        amountMinor: 1999,
        documentDate: dateOf("2025-07-05"),
        id: "doc-ambiguous",
        originalFilename: "invoice-2025.pdf",
        profileId: "profile-a",
      },
    ];

    const txs: readonly AutoMatchCandidateTx[] = [
      {
        baseCurrency: "GBP",
        baseMinor: 1999,
        id: "tx-a",
        merchant: "Alpha SaaS",
        profileId: "profile-a",
        sourceCurrency: "GBP",
        sourceMinor: 1999,
        valueDate: dateOf("2025-07-05"),
      },
      {
        baseCurrency: "GBP",
        baseMinor: 1999,
        id: "tx-b",
        merchant: "Beta SaaS",
        profileId: "profile-a",
        sourceCurrency: "GBP",
        sourceMinor: 1999,
        valueDate: dateOf("2025-07-05"),
      },
    ];

    const plan = planAutoMatches(docs, txs, 10);

    expect(plan.matches).toEqual([]);
    expect(plan.skippedAmbiguous).toBe(1);
  });

  it("falls back to base currency when source currency differs", () => {
    const docs: readonly AutoMatchCandidateDoc[] = [
      {
        amountCurrency: "EUR",
        amountMinor: 2765,
        documentDate: dateOf("2025-03-11"),
        id: "doc-base",
        originalFilename: "design-tool-march.pdf",
        profileId: "profile-a",
      },
    ];

    const txs: readonly AutoMatchCandidateTx[] = [
      {
        baseCurrency: "EUR",
        baseMinor: 2765,
        id: "tx-usd-settled-eur",
        merchant: "Demo Design Tool",
        profileId: "profile-a",
        sourceCurrency: "USD",
        sourceMinor: 2999,
        valueDate: dateOf("2025-03-11"),
      },
    ];

    const plan = planAutoMatches(docs, txs, 10);

    expect(plan.skippedAmbiguous).toBe(0);
    expect(plan.matches).toEqual([
      {
        apart: 0,
        currencyScore: 0,
        documentId: "doc-base",
        profileId: "profile-a",
        transactionId: "tx-usd-settled-eur",
        vendorScore: 1,
      },
    ]);
  });

  it.effect("attaches unlinked documents in D1 idempotently on rerun", () =>
    Effect.gen(function* testAutoMatchD1Idempotent() {
      const first = yield* autoMatchInvoicesInD1({ profileId: demoProfileId });

      expect(first).toEqual({
        matched: 1,
        remainingUnlinked: 0,
        skippedAmbiguous: 0,
      });

      const sql = yield* SqliteClient;

      const rows = yield* sql.query(
        "SELECT id, transaction_id FROM invoice_documents WHERE id = ?",
        ["0192f0c1-0038-7d36-85ce-5ceb83cb9775"],
        LinkedRowSchema
      );

      expect(rows.at(0)?.transaction_id).toBe(
        "0192f0c1-0029-768c-8adb-adbefc188d19"
      );

      const second = yield* autoMatchInvoicesInD1({ profileId: demoProfileId });

      expect(second).toEqual({
        matched: 0,
        remainingUnlinked: 0,
        skippedAmbiguous: 0,
      });
    }).pipe(Effect.provide(openDemoSqliteLayer()))
  );
});
