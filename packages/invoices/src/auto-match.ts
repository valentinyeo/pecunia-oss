import { SqliteClient } from "@pecunia/database/sqlite-client";
import type { SqliteClientError } from "@pecunia/database/sqlite-client";
import { Effect, Schema } from "effect";

import { daysApart } from "./dates.js";
import { DateOnlySchema } from "./model.js";
import type { DateOnly } from "./model.js";

export class AutoMatchError extends Schema.TaggedError<
  AutoMatchError,
  { readonly brand: unique symbol }
>()("AutoMatchError", {
  message: Schema.String,
  reason: Schema.String,
}) {}

export interface AutoMatchOptions {
  readonly profileId?: string | undefined;
  readonly windowDays?: number | undefined;
}

export interface AutoMatchSummary {
  readonly matched: number;
  readonly remainingUnlinked: number;
  readonly skippedAmbiguous: number;
}

export interface AutoMatchCandidateDoc {
  readonly amountCurrency: string | null;
  readonly amountMinor: number | null;
  readonly documentDate: DateOnly;
  readonly id: string;
  readonly originalFilename: string;
  readonly profileId: string;
}

export interface AutoMatchCandidateTx {
  readonly baseCurrency: string;
  readonly baseMinor: number;
  readonly id: string;
  readonly merchant: string;
  readonly profileId: string;
  readonly sourceCurrency: string;
  readonly sourceMinor: number;
  readonly valueDate: DateOnly;
}

export interface PlannedAutoMatch {
  readonly apart: number;
  readonly currencyScore: number;
  readonly documentId: string;
  readonly profileId: string;
  readonly transactionId: string;
  readonly vendorScore: number;
}

export interface AutoMatchPlan {
  readonly matches: readonly PlannedAutoMatch[];
  readonly skippedAmbiguous: number;
}

export const DEFAULT_AUTO_MATCH_WINDOW_DAYS = 10;

const MIN_WINDOW_DAYS = 1;

const MAX_WINDOW_DAYS = 30;

const PDF_SUFFIX = /\.pdf$/iu;

const NON_ALNUM = /[^a-z0-9]+/u;

const STOP_WORDS: ReadonlySet<string> = new Set([
  "2024",
  "2025",
  "2026",
  "2027",
  "billing",
  "business",
  "confirmation",
  "freeagent",
  "from",
  "gmail",
  "invoice",
  "order",
  "payment",
  "receipt",
  "statement",
  "stripe",
  "your",
]);

const UnlinkedDocRowSchema = Schema.Struct({
  amount_currency: Schema.NullOr(Schema.String),
  amount_minor: Schema.NullOr(Schema.Int),
  document_date: DateOnlySchema,
  id: Schema.String,
  original_filename: Schema.String,
  profile_id: Schema.String,
});

type UnlinkedDocRow = typeof UnlinkedDocRowSchema.Type;

const UninvoicedTxRowSchema = Schema.Struct({
  base_currency: Schema.String,
  base_minor: Schema.Int,
  id: Schema.String,
  merchant: Schema.String,
  profile_id: Schema.String,
  source_currency: Schema.String,
  source_minor: Schema.Int,
  value_date: DateOnlySchema,
});

type UninvoicedTxRow = typeof UninvoicedTxRowSchema.Type;

const sqlError =
  (action: string) =>
  (cause: SqliteClientError): AutoMatchError =>
    new AutoMatchError({
      message: `Auto-match could not ${action}: ${cause.message}`,
      reason: "StoreUnavailable",
    });

const clampWindowDays = (raw: number | undefined): number => {
  if (raw === undefined || !Number.isFinite(raw)) {
    return DEFAULT_AUTO_MATCH_WINDOW_DAYS;
  }

  return Math.max(MIN_WINDOW_DAYS, Math.min(MAX_WINDOW_DAYS, Math.trunc(raw)));
};

const stripPdfSuffix = (filename: string): string =>
  filename.toLowerCase().replace(PDF_SUFFIX, "");

const tokensOf = (text: string): readonly string[] =>
  text
    .split(NON_ALNUM)
    .filter((token) => token.length >= 4 && !STOP_WORDS.has(token));

const hasVendorOverlap = (filename: string, merchant: string): boolean => {
  const normalizedFilename = stripPdfSuffix(filename);
  const normalizedMerchant = merchant.toLowerCase();

  if (normalizedFilename.length === 0 || normalizedMerchant.length === 0) {
    return false;
  }

  const filenameTokens = tokensOf(normalizedFilename);

  if (filenameTokens.some((token) => normalizedMerchant.includes(token))) {
    return true;
  }

  const merchantTokens = tokensOf(normalizedMerchant);

  return merchantTokens.some((token) => normalizedFilename.includes(token));
};

const compareCandidateRank = (
  left: PlannedAutoMatch,
  right: PlannedAutoMatch
): number => {
  if (left.vendorScore !== right.vendorScore) {
    return right.vendorScore - left.vendorScore;
  }

  if (left.currencyScore !== right.currencyScore) {
    return right.currencyScore - left.currencyScore;
  }

  if (left.apart !== right.apart) {
    return left.apart - right.apart;
  }

  return 0;
};

const compareDocCandidates = (
  left: PlannedAutoMatch,
  right: PlannedAutoMatch
): number => {
  const rank = compareCandidateRank(left, right);

  if (rank !== 0) {
    return rank;
  }

  if (left.transactionId === right.transactionId) {
    return 0;
  }

  return left.transactionId < right.transactionId ? -1 : 1;
};

const compareWinningPairs = (
  left: PlannedAutoMatch,
  right: PlannedAutoMatch
): number => {
  const rank = compareCandidateRank(left, right);

  if (rank !== 0) {
    return rank;
  }

  if (left.documentId !== right.documentId) {
    return left.documentId < right.documentId ? -1 : 1;
  }

  if (left.transactionId === right.transactionId) {
    return 0;
  }

  return left.transactionId < right.transactionId ? -1 : 1;
};

const candidatesForDocument = (
  doc: AutoMatchCandidateDoc,
  transactions: readonly AutoMatchCandidateTx[],
  windowDays: number
): readonly PlannedAutoMatch[] => {
  if (doc.amountMinor === null || doc.amountCurrency === null) {
    return [];
  }

  const candidates: PlannedAutoMatch[] = [];

  for (const tx of transactions) {
    if (tx.profileId !== doc.profileId) {
      continue;
    }

    const apart = daysApart(doc.documentDate, tx.valueDate);

    if (apart > windowDays) {
      continue;
    }

    const sourceMatch =
      tx.sourceMinor === doc.amountMinor &&
      tx.sourceCurrency === doc.amountCurrency;

    const baseMatch =
      tx.baseMinor === doc.amountMinor &&
      tx.baseCurrency === doc.amountCurrency;

    if (!sourceMatch && !baseMatch) {
      continue;
    }

    candidates.push({
      apart,
      currencyScore: sourceMatch ? 1 : 0,
      documentId: doc.id,
      profileId: doc.profileId,
      transactionId: tx.id,
      vendorScore: hasVendorOverlap(doc.originalFilename, tx.merchant) ? 1 : 0,
    });
  }

  return candidates.toSorted(compareDocCandidates);
};

export const planAutoMatches = (
  documents: readonly AutoMatchCandidateDoc[],
  transactions: readonly AutoMatchCandidateTx[],
  windowDays = DEFAULT_AUTO_MATCH_WINDOW_DAYS
): AutoMatchPlan => {
  const clampedWindow = clampWindowDays(windowDays);
  const winners: PlannedAutoMatch[] = [];
  let skippedAmbiguous = 0;

  for (const doc of documents) {
    const sorted = candidatesForDocument(doc, transactions, clampedWindow);
    const first = sorted.at(0);
    const second = sorted.at(1);

    if (first === undefined) {
      continue;
    }

    if (second !== undefined && compareCandidateRank(first, second) === 0) {
      skippedAmbiguous += 1;
      continue;
    }

    winners.push(first);
  }

  const claimedDocs = new Set<string>();
  const claimedTxs = new Set<string>();
  const matches: PlannedAutoMatch[] = [];

  for (const pair of winners.toSorted(compareWinningPairs)) {
    if (
      claimedDocs.has(pair.documentId) ||
      claimedTxs.has(pair.transactionId)
    ) {
      continue;
    }

    claimedDocs.add(pair.documentId);
    claimedTxs.add(pair.transactionId);
    matches.push(pair);
  }

  return { matches, skippedAmbiguous };
};

const toCandidateDoc = (row: UnlinkedDocRow): AutoMatchCandidateDoc => ({
  amountCurrency: row.amount_currency,
  amountMinor: row.amount_minor,
  documentDate: row.document_date,
  id: row.id,
  originalFilename: row.original_filename,
  profileId: row.profile_id,
});

const toCandidateTx = (row: UninvoicedTxRow): AutoMatchCandidateTx => ({
  baseCurrency: row.base_currency,
  baseMinor: row.base_minor,
  id: row.id,
  merchant: row.merchant,
  profileId: row.profile_id,
  sourceCurrency: row.source_currency,
  sourceMinor: row.source_minor,
  valueDate: row.value_date,
});

const loadUnlinkedDocuments = (
  profileId: string | undefined
): Effect.Effect<
  readonly AutoMatchCandidateDoc[],
  AutoMatchError,
  SqliteClient
> =>
  Effect.gen(function* queryUnlinkedDocs() {
    const sql = yield* SqliteClient;

    const rows =
      profileId === undefined
        ? yield* sql
            .query(
              "SELECT id, profile_id, document_date, amount_minor, amount_currency, original_filename FROM invoice_documents WHERE transaction_id IS NULL ORDER BY document_date DESC, id ASC",
              [],
              UnlinkedDocRowSchema
            )
            .pipe(Effect.mapError(sqlError("read unlinked invoice documents")))
        : yield* sql
            .query(
              "SELECT id, profile_id, document_date, amount_minor, amount_currency, original_filename FROM invoice_documents WHERE transaction_id IS NULL AND profile_id = ? ORDER BY document_date DESC, id ASC",
              [profileId],
              UnlinkedDocRowSchema
            )
            .pipe(Effect.mapError(sqlError("read unlinked invoice documents")));

    return rows.map(toCandidateDoc);
  });

const SELECT_UNINVOICED_TX_BASE =
  "SELECT t.id, t.profile_id, t.value_date, t.source_minor, t.source_currency, t.base_minor, t.base_currency, COALESCE(p.name, t.raw_merchant, '') AS merchant FROM transactions t LEFT JOIN payees p ON p.id = t.payee_id AND p.profile_id = t.profile_id WHERE t.direction = 'out' AND t.status = 'posted' AND t.source_minor > 0 AND COALESCE(t.classification, 'none') NOT IN ('self_transfer', 'internal_transfer', 'excluded', 'tax_payment') AND NOT EXISTS (SELECT 1 FROM invoice_documents d WHERE d.profile_id = t.profile_id AND d.transaction_id = t.id)";

const loadUninvoicedTransactions = (
  profileId: string | undefined
): Effect.Effect<
  readonly AutoMatchCandidateTx[],
  AutoMatchError,
  SqliteClient
> =>
  Effect.gen(function* queryUninvoicedTxs() {
    const sql = yield* SqliteClient;

    const rows =
      profileId === undefined
        ? yield* sql
            .query(
              `${SELECT_UNINVOICED_TX_BASE} ORDER BY t.value_date DESC, t.id ASC`,
              [],
              UninvoicedTxRowSchema
            )
            .pipe(Effect.mapError(sqlError("read uninvoiced transactions")))
        : yield* sql
            .query(
              `${SELECT_UNINVOICED_TX_BASE} AND t.profile_id = ? ORDER BY t.value_date DESC, t.id ASC`,
              [profileId],
              UninvoicedTxRowSchema
            )
            .pipe(Effect.mapError(sqlError("read uninvoiced transactions")));

    return rows.map(toCandidateTx);
  });

export const autoMatchInvoicesInD1 = (
  options: AutoMatchOptions = {}
): Effect.Effect<AutoMatchSummary, AutoMatchError, SqliteClient> =>
  Effect.gen(function* runAutoMatchInvoices() {
    const documents = yield* loadUnlinkedDocuments(options.profileId);
    const totalUnlinked = documents.length;

    if (totalUnlinked === 0) {
      return {
        matched: 0,
        remainingUnlinked: 0,
        skippedAmbiguous: 0,
      };
    }

    const transactions = yield* loadUninvoicedTransactions(options.profileId);

    const plan = planAutoMatches(
      documents,
      transactions,
      clampWindowDays(options.windowDays)
    );

    const sql = yield* SqliteClient;
    let matched = 0;

    for (const pair of plan.matches) {
      const updated = yield* sql
        .execute(
          "UPDATE invoice_documents SET transaction_id = ? WHERE profile_id = ? AND id = ? AND transaction_id IS NULL",
          [pair.transactionId, pair.profileId, pair.documentId]
        )
        .pipe(Effect.mapError(sqlError("attach matched invoice document")));

      if (updated.changes > 0) {
        yield* sql
          .execute(
            "DELETE FROM invoice_needs_human WHERE profile_id = ? AND transaction_id = ?",
            [pair.profileId, pair.transactionId]
          )
          .pipe(Effect.mapError(sqlError("clear the needs human flag")));

        matched += 1;
      }
    }

    return {
      matched,
      remainingUnlinked: Math.max(0, totalUnlinked - matched),
      skippedAmbiguous: plan.skippedAmbiguous,
    };
  });
