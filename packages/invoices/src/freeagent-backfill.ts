import { SqliteClient } from "@pecunia/database/sqlite-client";
import type { SqliteClientError } from "@pecunia/database/sqlite-client";
import { Clock, DateTime, Effect, Redacted, Result, Schema } from "effect";
import { Hex } from "effect/encoding";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

export const freeAgentApiBaseUrl = "https://api.freeagent.com";

export class FreeAgentBackfillError extends Schema.TaggedError<
  FreeAgentBackfillError,
  { readonly brand: unique symbol }
>()("FreeAgentBackfillError", {
  message: Schema.String,
  reason: Schema.String,
}) {}

export interface FreeAgentBackfillConfig {
  readonly baseUrl?: string | undefined;
  readonly clientId: Redacted.Redacted;
  readonly clientSecret: Redacted.Redacted;
  readonly refreshToken: Redacted.Redacted;
}

export interface FreeAgentBackfillOptions {
  readonly config: FreeAgentBackfillConfig;
  readonly fromDate?: string | undefined;
  readonly limit?: number | undefined;
  readonly profileId?: string | undefined;
  readonly writeObject: (
    r2Key: string,
    bytes: Uint8Array,
    contentType: string
  ) => Effect.Effect<void, FreeAgentBackfillError>;
}

export interface FreeAgentBackfillSummary {
  readonly downloaded: number;
  readonly errors: number;
  readonly existing: number;
  readonly linked: number;
  readonly remaining: number;
  readonly scanned: number;
  readonly skippedNoAttachment: number;
}

export interface ParsedPositiveAmount {
  readonly currency: string;
  readonly minor: number;
}

const DEFAULT_FROM_DATE = "2020-01-01";

const DEFAULT_LIMIT = 40;

const MAX_LIMIT = 200;

const PAGE_SIZE = 100;

const MAX_PAGES = 50;

const USER_AGENT = "pecunia-oss/1.0";

const TRAILING_SLASHES = /\/+$/u;

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;

const CURRENCY_PATTERN = /^[A-Z]{3}$/u;

const DECIMAL_PATTERN = /^[+-]?(?<whole>\d+)(?:\.(?<fraction>\d+))?$/u;

const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

const minorUnitExponents: ReadonlyMap<string, number> = new Map([
  ["BHD", 3],
  ["BIF", 0],
  ["CLF", 4],
  ["CLP", 0],
  ["DJF", 0],
  ["GNF", 0],
  ["IQD", 3],
  ["ISK", 0],
  ["JOD", 3],
  ["JPY", 0],
  ["KMF", 0],
  ["KRW", 0],
  ["KWD", 3],
  ["LYD", 3],
  ["OMR", 3],
  ["PYG", 0],
  ["RWF", 0],
  ["TND", 3],
  ["UGX", 0],
  ["UYI", 0],
  ["UYW", 4],
  ["VND", 0],
  ["VUV", 0],
  ["XAF", 0],
  ["XOF", 0],
  ["XPF", 0],
]);

const OptionalTextSchema = Schema.optional(Schema.NullOr(Schema.String));

const AttachmentSchema = Schema.optional(
  Schema.NullOr(
    Schema.Struct({
      content_src: OptionalTextSchema,
      content_type: OptionalTextSchema,
      file_name: OptionalTextSchema,
    })
  )
);

const TokenResponseSchema = Schema.Struct({
  access_token: Schema.NonEmptyString,
});

const BillItemSchema = Schema.Struct({
  attachment: AttachmentSchema,
  currency: OptionalTextSchema,
  dated_on: OptionalTextSchema,
  total_value: OptionalTextSchema,
  url: OptionalTextSchema,
});

const BillsResponseSchema = Schema.Struct({
  bills: Schema.Array(BillItemSchema),
});

const BankAccountsResponseSchema = Schema.Struct({
  bank_accounts: Schema.Array(
    Schema.Struct({
      currency: OptionalTextSchema,
      url: Schema.NonEmptyString,
    })
  ),
});

const ExplanationItemSchema = Schema.Struct({
  attachment: AttachmentSchema,
  currency: OptionalTextSchema,
  dated_on: OptionalTextSchema,
  gross_value: OptionalTextSchema,
  url: OptionalTextSchema,
});

const ExplanationsResponseSchema = Schema.Struct({
  bank_transaction_explanations: Schema.Array(ExplanationItemSchema),
});

const ProfileIdRowSchema = Schema.Struct({
  id: Schema.String,
});

const ExistingDocRowSchema = Schema.Struct({
  sha256: Schema.String,
  source_ref: Schema.NullOr(Schema.String),
});

const MatchTransactionRowSchema = Schema.Struct({
  id: Schema.String,
});

const decodeTokenResponse =
  HttpClientResponse.schemaBodyJson(TokenResponseSchema);

const decodeBills = HttpClientResponse.schemaBodyJson(BillsResponseSchema);

const decodeBankAccounts = HttpClientResponse.schemaBodyJson(
  BankAccountsResponseSchema
);

const decodeExplanations = HttpClientResponse.schemaBodyJson(
  ExplanationsResponseSchema
);

const jsonHeaders = {
  Accept: "application/json",
  "User-Agent": USER_AGENT,
};

const backfillError = (
  reason: string,
  message: string
): FreeAgentBackfillError => new FreeAgentBackfillError({ message, reason });

const sqlError =
  (action: string) =>
  (cause: SqliteClientError): FreeAgentBackfillError =>
    backfillError(
      "StoreUnavailable",
      `FreeAgent backfill could not ${action}: ${cause.message}`
    );

const baseUrlOf = (config: FreeAgentBackfillConfig): string =>
  (config.baseUrl ?? freeAgentApiBaseUrl).replace(TRAILING_SLASHES, "");

const resourceIdFromUrl = (url: string | null | undefined): string =>
  (url ?? "").replace(TRAILING_SLASHES, "").split("/").at(-1)?.trim() ?? "";

const trimmedOrNull = (value: string | null | undefined): string | null => {
  if (value === undefined || value === null) {
    return null;
  }

  const trimmed = value.trim();

  return trimmed.length > 0 ? trimmed : null;
};

const safeStorageFilename = (filename: string | null | undefined): string => {
  const cleaned = (filename ?? "")
    .replaceAll(/[^A-Za-z0-9._-]+/gu, "_")
    .replace(/^\.+/u, "")
    .slice(0, 120);

  return cleaned.length > 0 ? cleaned : "invoice.pdf";
};

const clampLimit = (raw: number | undefined): number => {
  if (raw === undefined || !Number.isFinite(raw)) {
    return DEFAULT_LIMIT;
  }

  return Math.max(1, Math.min(MAX_LIMIT, Math.trunc(raw)));
};

const sameHostname = (leftUrl: string, rightUrl: string): boolean => {
  try {
    return new URL(leftUrl).hostname === new URL(rightUrl).hostname;
  } catch {
    return false;
  }
};

export const parsePositiveMinorUnits = (
  rawAmount: string | null | undefined,
  rawCurrency: string | null | undefined
): ParsedPositiveAmount | null => {
  const currency = trimmedOrNull(rawCurrency)?.toUpperCase() ?? null;
  const text = trimmedOrNull(rawAmount);

  if (currency === null || text === null || !CURRENCY_PATTERN.test(currency)) {
    return null;
  }

  const match = DECIMAL_PATTERN.exec(text);
  const whole = match?.groups?.whole;

  if (whole === undefined) {
    return null;
  }

  const fraction = match?.groups?.fraction ?? "";
  const exponent = minorUnitExponents.get(currency) ?? 2;

  if (fraction.length > exponent) {
    const extra = fraction.slice(exponent);

    if (/[^0]/u.test(extra)) {
      return null;
    }
  }

  const scaledFraction = fraction.slice(0, exponent).padEnd(exponent, "0");
  const combined = BigInt(`${whole}${scaledFraction}`);

  if (combined <= 0n || combined > MAX_SAFE_BIGINT) {
    return null;
  }

  return { currency, minor: Number(combined) };
};

const sha256Of = (bytes: Uint8Array): Effect.Effect<string> =>
  Effect.promise(() =>
    globalThis.crypto.subtle.digest("SHA-256", new Uint8Array(bytes))
  ).pipe(Effect.map((buffer) => Hex.encode(new Uint8Array(buffer))));

const sendFreeAgent = <A, E>(
  step: string,
  request: HttpClientRequest.HttpClientRequest,
  decode: (
    response: HttpClientResponse.HttpClientResponse
  ) => Effect.Effect<A, E>
): Effect.Effect<A, FreeAgentBackfillError, HttpClient.HttpClient> =>
  Effect.gen(function* executeFreeAgentRequest() {
    const http = yield* HttpClient.HttpClient;

    const response = yield* http
      .execute(request)
      .pipe(
        Effect.mapError(() =>
          backfillError(
            "Unreachable",
            `FreeAgent ${step} failed: network error.`
          )
        )
      );

    if (response.status < 200 || response.status > 299) {
      return yield* backfillError(
        `HTTP${response.status}`,
        `FreeAgent ${step} answered HTTP ${response.status}.`
      );
    }

    return yield* decode(response).pipe(
      Effect.mapError(() =>
        backfillError(
          "UnexpectedBody",
          `FreeAgent ${step} returned an unexpected response shape.`
        )
      )
    );
  });

const refreshAccessToken = (
  config: FreeAgentBackfillConfig
): Effect.Effect<string, FreeAgentBackfillError, HttpClient.HttpClient> =>
  Effect.gen(function* fetchAccessToken() {
    const form = new URLSearchParams({
      client_id: Redacted.value(config.clientId),
      client_secret: Redacted.value(config.clientSecret),
      grant_type: "refresh_token",
      refresh_token: Redacted.value(config.refreshToken),
    }).toString();

    const request = HttpClientRequest.post(
      `${baseUrlOf(config)}/v2/token_endpoint`
    ).pipe(
      HttpClientRequest.setHeaders(jsonHeaders),
      HttpClientRequest.bodyText(form, "application/x-www-form-urlencoded")
    );

    const token = yield* sendFreeAgent(
      "token refresh",
      request,
      decodeTokenResponse
    );

    return token.access_token;
  });

const getFreeAgentJson = <A, E>(
  config: FreeAgentBackfillConfig,
  accessToken: string,
  step: string,
  path: string,
  decode: (
    response: HttpClientResponse.HttpClientResponse
  ) => Effect.Effect<A, E>
): Effect.Effect<A, FreeAgentBackfillError, HttpClient.HttpClient> =>
  sendFreeAgent(
    step,
    HttpClientRequest.get(`${baseUrlOf(config)}${path}`).pipe(
      HttpClientRequest.setHeaders(jsonHeaders),
      HttpClientRequest.bearerToken(accessToken)
    ),
    decode
  );

const downloadAttachment = (
  baseUrl: string,
  accessToken: string,
  contentSrc: string
): Effect.Effect<Uint8Array, FreeAgentBackfillError, HttpClient.HttpClient> =>
  Effect.gen(function* fetchAttachmentBytes() {
    const baseRequest = HttpClientRequest.get(contentSrc).pipe(
      HttpClientRequest.setHeader("User-Agent", USER_AGENT)
    );

    const request = sameHostname(contentSrc, baseUrl)
      ? baseRequest.pipe(HttpClientRequest.bearerToken(accessToken))
      : baseRequest;

    const buffer = yield* sendFreeAgent(
      "attachment download",
      request,
      (response) => response.arrayBuffer
    );

    return new Uint8Array(buffer);
  });

interface AttachmentCandidate {
  readonly amount: ParsedPositiveAmount | null;
  readonly contentSrc: string;
  readonly contentType: string;
  readonly datedOn: string | null;
  readonly fileName: string;
  readonly sourceRef: string;
}

interface ScanAccumulator {
  readonly candidates: AttachmentCandidate[];
  existing: number;
  hasMore: boolean;
  scanned: number;
  readonly seenRefs: Set<string>;
  skippedNoAttachment: number;
}

const collectCandidate = (
  acc: ScanAccumulator,
  knownRefs: ReadonlySet<string>,
  input: {
    readonly amountText: string | null | undefined;
    readonly attachment:
      | {
          readonly content_src?: string | null | undefined;
          readonly content_type?: string | null | undefined;
          readonly file_name?: string | null | undefined;
        }
      | null
      | undefined;
    readonly currency: string | null | undefined;
    readonly datedOn: string | null | undefined;
    readonly prefix: "bill" | "explanation";
    readonly url: string | null | undefined;
  }
): void => {
  acc.scanned += 1;

  const contentSrc = trimmedOrNull(input.attachment?.content_src);
  const resourceId = resourceIdFromUrl(input.url);

  if (contentSrc === null || resourceId.length === 0) {
    acc.skippedNoAttachment += 1;

    return;
  }

  const sourceRef = `freeagent:${input.prefix}:${resourceId}`;

  if (knownRefs.has(sourceRef) || acc.seenRefs.has(sourceRef)) {
    acc.existing += 1;

    return;
  }

  acc.seenRefs.add(sourceRef);
  acc.candidates.push({
    amount: parsePositiveMinorUnits(input.amountText, input.currency),
    contentSrc,
    contentType:
      trimmedOrNull(input.attachment?.content_type) ?? "application/pdf",
    datedOn: trimmedOrNull(input.datedOn),
    fileName: safeStorageFilename(input.attachment?.file_name),
    sourceRef,
  });
};

const scanBills = (
  config: FreeAgentBackfillConfig,
  accessToken: string,
  fromDate: string,
  knownRefs: ReadonlySet<string>,
  acc: ScanAccumulator,
  targetCandidates: number
): Effect.Effect<void, FreeAgentBackfillError, HttpClient.HttpClient> =>
  Effect.gen(function* scanBillPages() {
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const path = `/v2/bills?nested_bill_items=false&from_date=${encodeURIComponent(fromDate)}&per_page=${PAGE_SIZE}&page=${page}`;

      const result = yield* getFreeAgentJson(
        config,
        accessToken,
        "bills read",
        path,
        decodeBills
      );

      for (const bill of result.bills) {
        collectCandidate(acc, knownRefs, {
          amountText: bill.total_value,
          attachment: bill.attachment,
          currency: bill.currency,
          datedOn: bill.dated_on,
          prefix: "bill",
          url: bill.url,
        });
      }

      if (acc.candidates.length >= targetCandidates) {
        acc.hasMore = true;
        break;
      }

      if (result.bills.length < PAGE_SIZE) {
        break;
      }
    }
  });

const scanBankExplanations = (
  config: FreeAgentBackfillConfig,
  accessToken: string,
  fromDate: string,
  knownRefs: ReadonlySet<string>,
  acc: ScanAccumulator,
  targetCandidates: number
): Effect.Effect<void, FreeAgentBackfillError, HttpClient.HttpClient> =>
  Effect.gen(function* scanAccountExplanations() {
    if (acc.candidates.length >= targetCandidates) {
      acc.hasMore = true;

      return;
    }

    const accountsResult = yield* getFreeAgentJson(
      config,
      accessToken,
      "bank accounts read",
      "/v2/bank_accounts",
      decodeBankAccounts
    );

    for (const account of accountsResult.bank_accounts) {
      for (let page = 1; page <= MAX_PAGES; page += 1) {
        const path = `/v2/bank_transaction_explanations?bank_account=${encodeURIComponent(account.url)}&from_date=${encodeURIComponent(fromDate)}&per_page=${PAGE_SIZE}&page=${page}`;

        const result = yield* getFreeAgentJson(
          config,
          accessToken,
          "bank transaction explanations read",
          path,
          decodeExplanations
        );

        for (const explanation of result.bank_transaction_explanations) {
          collectCandidate(acc, knownRefs, {
            amountText: explanation.gross_value,
            attachment: explanation.attachment,
            currency: explanation.currency ?? account.currency,
            datedOn: explanation.dated_on,
            prefix: "explanation",
            url: explanation.url,
          });
        }

        if (acc.candidates.length >= targetCandidates) {
          acc.hasMore = true;

          return;
        }

        if (result.bank_transaction_explanations.length < PAGE_SIZE) {
          break;
        }
      }
    }
  });

const resolveTargetProfileId = (
  profileId: string | undefined
): Effect.Effect<string, FreeAgentBackfillError, SqliteClient> =>
  Effect.gen(function* findProfile() {
    const sql = yield* SqliteClient;

    if (profileId !== undefined) {
      const rows = yield* sql
        .query(
          "SELECT id FROM profiles WHERE id = ? LIMIT 1",
          [profileId],
          ProfileIdRowSchema
        )
        .pipe(Effect.mapError(sqlError("verify profile")));

      const found = rows.at(0);

      if (found === undefined) {
        return yield* backfillError(
          "ProfileNotFound",
          "The requested profile does not exist in D1."
        );
      }

      return found.id;
    }

    const rows = yield* sql
      .query(
        "SELECT id FROM profiles WHERE archived_at IS NULL AND kind = 'business' ORDER BY created_at ASC, id ASC LIMIT 1",
        [],
        ProfileIdRowSchema
      )
      .pipe(Effect.mapError(sqlError("find business profile")));

    const first = rows.at(0);

    if (first === undefined) {
      return yield* backfillError(
        "NoBusinessProfile",
        "No active business profile exists in D1 for FreeAgent backfill."
      );
    }

    return first.id;
  });

const findUniqueMatchingTransaction = (
  profileId: string,
  documentDate: string,
  amount: ParsedPositiveAmount | null
): Effect.Effect<string | null, FreeAgentBackfillError, SqliteClient> =>
  Effect.gen(function* matchTransaction() {
    if (amount === null) {
      return null;
    }

    const sql = yield* SqliteClient;

    const matches = yield* sql
      .query(
        "SELECT id FROM transactions WHERE profile_id = ? AND direction = 'out' AND status != 'reversed' AND id NOT IN (SELECT transaction_id FROM invoice_documents WHERE profile_id = ? AND transaction_id IS NOT NULL) AND abs(julianday(value_date) - julianday(?)) <= 5 AND ((source_currency = ? AND source_minor = ?) OR (base_currency = ? AND base_minor = ?)) LIMIT 2",
        [
          profileId,
          profileId,
          documentDate,
          amount.currency,
          amount.minor,
          amount.currency,
          amount.minor,
        ],
        MatchTransactionRowSchema
      )
      .pipe(Effect.mapError(sqlError("search matching transaction")));

    if (matches.length !== 1) {
      return null;
    }

    return matches.at(0)?.id ?? null;
  });

type CandidateOutcome =
  | "downloaded"
  | "downloadedLinked"
  | "error"
  | "existing";

const storeCandidate = (
  baseUrl: string,
  accessToken: string,
  profileId: string,
  knownSha256: Set<string>,
  candidate: AttachmentCandidate,
  writeObject: FreeAgentBackfillOptions["writeObject"]
): Effect.Effect<
  CandidateOutcome,
  never,
  HttpClient.HttpClient | SqliteClient
> =>
  Effect.gen(function* processCandidate() {
    const bytesResult = yield* downloadAttachment(
      baseUrl,
      accessToken,
      candidate.contentSrc
    ).pipe(Effect.result);

    if (Result.isFailure(bytesResult)) {
      return "error";
    }

    const bytes = bytesResult.success;
    const sha256 = yield* sha256Of(bytes);

    if (knownSha256.has(sha256)) {
      return "existing";
    }

    const now = yield* Clock.currentTimeMillis;

    const documentDate =
      candidate.datedOn !== null && DATE_ONLY_PATTERN.test(candidate.datedOn)
        ? candidate.datedOn
        : DateTime.formatIso(DateTime.makeUnsafe(now)).slice(0, 10);

    const r2Key = `archive/${profileId}/${documentDate.slice(0, 7)}/${sha256.slice(0, 12)}-${candidate.fileName}`;

    const putResult = yield* writeObject(
      r2Key,
      bytes,
      candidate.contentType
    ).pipe(Effect.result);

    if (Result.isFailure(putResult)) {
      return "error";
    }

    const txResult = yield* findUniqueMatchingTransaction(
      profileId,
      documentDate,
      candidate.amount
    ).pipe(Effect.result);

    if (Result.isFailure(txResult)) {
      return "error";
    }

    const transactionId = txResult.success;
    const documentId = `doc-${profileId.slice(0, 12)}-${sha256.slice(0, 24)}`;
    const sql = yield* SqliteClient;

    const insertResult = yield* sql
      .execute(
        "INSERT INTO invoice_documents (id, profile_id, transaction_id, vendor_payee_id, document_type, document_date, amount_minor, amount_currency, original_filename, content_type, size_bytes, sha256, r2_key, source, source_ref, archive_state, archive_target_id, archive_file_id, archived_at, archive_failure_reason, created_at) VALUES (?, ?, ?, NULL, 'invoice', ?, ?, ?, ?, ?, ?, ?, ?, 'agent', ?, 'unarchived', NULL, NULL, NULL, NULL, ?)",
        [
          documentId,
          profileId,
          transactionId,
          documentDate,
          candidate.amount?.minor ?? null,
          candidate.amount?.currency ?? null,
          candidate.fileName,
          candidate.contentType,
          bytes.byteLength,
          sha256,
          r2Key,
          candidate.sourceRef,
          now,
        ]
      )
      .pipe(Effect.result);

    if (Result.isFailure(insertResult)) {
      return "error";
    }

    if (transactionId !== null) {
      const cleared = yield* sql
        .execute(
          "DELETE FROM invoice_needs_human WHERE profile_id = ? AND transaction_id = ?",
          [profileId, transactionId]
        )
        .pipe(Effect.result);

      if (Result.isFailure(cleared)) {
        return "error";
      }
    }

    knownSha256.add(sha256);

    return transactionId === null ? "downloaded" : "downloadedLinked";
  });

export const backfillFreeAgentAttachmentsToD1 = (
  options: FreeAgentBackfillOptions
): Effect.Effect<
  FreeAgentBackfillSummary,
  FreeAgentBackfillError,
  HttpClient.HttpClient | SqliteClient
> =>
  Effect.gen(function* runFreeAgentBackfill() {
    const profileId = yield* resolveTargetProfileId(options.profileId);
    const sql = yield* SqliteClient;

    const existingRows = yield* sql
      .query(
        "SELECT sha256, source_ref FROM invoice_documents WHERE profile_id = ?",
        [profileId],
        ExistingDocRowSchema
      )
      .pipe(Effect.mapError(sqlError("read existing invoice documents")));

    const knownSha256 = new Set<string>();
    const knownRefs = new Set<string>();

    for (const row of existingRows) {
      knownSha256.add(row.sha256);

      if (row.source_ref !== null && row.source_ref.length > 0) {
        knownRefs.add(row.source_ref);
      }
    }

    const fromDate =
      options.fromDate !== undefined &&
      DATE_ONLY_PATTERN.test(options.fromDate.trim())
        ? options.fromDate.trim()
        : DEFAULT_FROM_DATE;

    const limit = clampLimit(options.limit);
    const targetCandidates = limit + 1;
    const accessToken = yield* refreshAccessToken(options.config);

    const acc: ScanAccumulator = {
      candidates: [],
      existing: 0,
      hasMore: false,
      scanned: 0,
      seenRefs: new Set<string>(),
      skippedNoAttachment: 0,
    };

    yield* scanBills(
      options.config,
      accessToken,
      fromDate,
      knownRefs,
      acc,
      targetCandidates
    );
    yield* scanBankExplanations(
      options.config,
      accessToken,
      fromDate,
      knownRefs,
      acc,
      targetCandidates
    );

    const toProcess = acc.candidates.slice(0, limit);

    const remaining = Math.max(
      acc.hasMore ? 1 : 0,
      acc.candidates.length - toProcess.length
    );

    const baseUrl = baseUrlOf(options.config);

    let downloaded = 0;
    let errors = 0;
    let { existing } = acc;
    let linked = 0;

    for (const candidate of toProcess) {
      const outcome = yield* storeCandidate(
        baseUrl,
        accessToken,
        profileId,
        knownSha256,
        candidate,
        options.writeObject
      );

      if (outcome === "downloadedLinked") {
        downloaded += 1;
        linked += 1;
      } else if (outcome === "downloaded") {
        downloaded += 1;
      } else if (outcome === "existing") {
        existing += 1;
      } else {
        errors += 1;
      }
    }

    return {
      downloaded,
      errors,
      existing,
      linked,
      remaining,
      scanned: acc.scanned,
      skippedNoAttachment: acc.skippedNoAttachment,
    };
  });
