import {
  JsonWebKeySetSchema,
  JwksCache,
  Unauthenticated,
  verifyAccess,
} from "@pecunia/access";
import type { AccessClaims, JsonWebKey } from "@pecunia/access";
import { JEV_MODEL } from "@pecunia/ai-sorting";
import type { OpenRouterConfig } from "@pecunia/ai-sorting";
import { pecuniaRpcWebHandler } from "@pecunia/api/rpc-handler";
import { syncWiseToD1 } from "@pecunia/bank-sync/d1";
import type { WiseD1SyncSummary } from "@pecunia/bank-sync/d1";
import { eventFlags, Flags } from "@pecunia/core/flags";
import {
  d1SqliteClientLayer,
  SqliteClient,
} from "@pecunia/database/sqlite-client";
import type { D1DatabaseLike } from "@pecunia/database/sqlite-client";
import { refreshLivePricesInD1 } from "@pecunia/investments/d1";
import type { LivePriceRefreshSummary } from "@pecunia/investments/d1";
import { autoMatchInvoicesInD1 } from "@pecunia/invoices/auto-match";
import type {
  AutoMatchError,
  AutoMatchSummary,
} from "@pecunia/invoices/auto-match";
import {
  DriveMirrorError,
  mirrorInvoicesToDrive,
} from "@pecunia/invoices/drive-mirror";
import type { DriveMirrorSummary } from "@pecunia/invoices/drive-mirror";
import {
  backfillFreeAgentAttachmentsToD1,
  FreeAgentBackfillError,
} from "@pecunia/invoices/freeagent-backfill";
import type { FreeAgentBackfillSummary } from "@pecunia/invoices/freeagent-backfill";
import { syncFreeAgentToD1 } from "@pecunia/tax/d1";
import type { FreeAgentD1SyncSummary } from "@pecunia/tax/d1";
import {
  Clock,
  Effect,
  Layer,
  Match,
  Option,
  Predicate,
  Redacted,
  Result,
  Schema,
} from "effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { Base64, Hex } from "effect/encoding";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  HttpClientResponse,
} from "effect/http";

import { categorizePendingInD1 } from "./live-categorize.js";
import type { CategorizeD1Summary } from "./live-categorize.js";
import {
  bulkHmrcClassify,
  BulkHmrcClassifyRequestSchema,
  flagResearch,
  FlagResearchRequestSchema,
  listPendingResearch,
  NeedsHumanRequestSchema,
  pendingLimitOf,
  ResearchFailure,
  resolveResearch,
  ResolveResearchRequestSchema,
  setSpendingOverride,
  SpendingOverrideRequestSchema,
  transactionProfileIdsOf,
  upsertSubscription,
  UpsertSubscriptionRequestSchema,
  writeNeedsHuman,
} from "./live-research.js";
import type {
  BulkHmrcClassifyRequest,
  BulkHmrcClassifyResult,
  FlagResearchResult,
  NeedsHumanRequest,
  NeedsHumanResult,
  PendingResearchQuery,
  PendingResearchResult,
  ResolveResearchResult,
  SpendingOverrideResult,
  UpsertSubscriptionRequest,
  UpsertSubscriptionResult,
} from "./live-research.js";
import {
  allocateTaxPayment,
  AllocateTaxPaymentRequestSchema,
  createManualTaxObligation,
  CreateManualTaxObligationRequestSchema,
  deleteManualTaxObligation,
  deleteTaxAllocation,
  readTaxOverview,
} from "./live-tax.js";
import type {
  AllocateTaxPaymentRequest,
  CreateManualTaxObligationRequest,
  TaxAllocationDeleted,
  TaxObligationCreated,
  TaxObligationDeleted,
  TaxOverview,
  TaxPaymentAllocated,
} from "./live-tax.js";
import { dismissTriageCase, readTriageCases } from "./live-triage.js";
import type {
  TriageCasesResponse,
  TriageDismissResult,
} from "./live-triage.js";
import { readRpcTags } from "./rpc-read-tags.js";

interface FetcherLike {
  readonly fetch: (request: Request) => Promise<Response>;
}

interface R2ObjectBodyLike {
  readonly body: ReadableStream<Uint8Array>;
  readonly size: number;
}

interface R2BucketLike {
  readonly get: (key: string) => Promise<R2ObjectBodyLike | null>;
  readonly put: (
    key: string,
    value: ArrayBuffer | ArrayBufferView | string,
    options?: { readonly httpMetadata?: { readonly contentType?: string } }
  ) => Promise<object | null>;
}

interface LiveEnv {
  readonly ACCESS_AUDIENCE: string;
  readonly ACCESS_TEAM_DOMAIN: string;
  readonly ASSETS: FetcherLike;
  readonly DB: D1DatabaseLike;
  readonly FREEAGENT_CLIENT_ID?: string;
  readonly FREEAGENT_CLIENT_SECRET?: string;
  readonly FREEAGENT_REFRESH_TOKEN?: string;
  readonly GOOGLE_DRIVE_CLIENT_ID?: string;
  readonly GOOGLE_DRIVE_CLIENT_SECRET?: string;
  readonly GOOGLE_DRIVE_REFRESH_TOKEN?: string;
  readonly INVOICES_BUCKET?: R2BucketLike;
  readonly OPENROUTER_API_KEY?: string;
  readonly OWNER_EMAILS?: string;
  readonly TRIAGE_TOKEN?: string;
  readonly WISE_API_TOKEN?: string;
}

interface ScheduledControllerLike {
  readonly cron: string;
  readonly scheduledTime: number;
}

interface ExecutionContextLike {
  readonly waitUntil: (promise: Promise<unknown>) => void;
}

const isFetcher = (input: unknown): input is FetcherLike =>
  Predicate.isObject(input) &&
  Predicate.hasProperty(input, "fetch") &&
  Predicate.isFunction(input.fetch);

const isD1Database = (input: unknown): input is D1DatabaseLike =>
  Predicate.isObject(input) &&
  Predicate.hasProperty(input, "prepare") &&
  Predicate.isFunction(input.prepare) &&
  Predicate.hasProperty(input, "batch") &&
  Predicate.isFunction(input.batch);

const isR2Bucket = (input: unknown): input is R2BucketLike =>
  Predicate.isObject(input) &&
  Predicate.hasProperty(input, "get") &&
  Predicate.isFunction(input.get) &&
  Predicate.hasProperty(input, "put") &&
  Predicate.isFunction(input.put);

const LiveBindingsSchema = Schema.Struct({
  ACCESS_AUDIENCE: Schema.NonEmptyString,
  ACCESS_TEAM_DOMAIN: Schema.NonEmptyString,
  ASSETS: Schema.declare<FetcherLike>(isFetcher),
  DB: Schema.declare<D1DatabaseLike>(isD1Database),
  FREEAGENT_CLIENT_ID: Schema.optional(Schema.String),
  FREEAGENT_CLIENT_SECRET: Schema.optional(Schema.String),
  FREEAGENT_REFRESH_TOKEN: Schema.optional(Schema.String),
  GOOGLE_DRIVE_CLIENT_ID: Schema.optional(Schema.String),
  GOOGLE_DRIVE_CLIENT_SECRET: Schema.optional(Schema.String),
  GOOGLE_DRIVE_REFRESH_TOKEN: Schema.optional(Schema.String),
  INVOICES_BUCKET: Schema.optional(Schema.declare<R2BucketLike>(isR2Bucket)),
  OPENROUTER_API_KEY: Schema.optional(Schema.String),
  OWNER_EMAILS: Schema.optional(Schema.String),
  TRIAGE_TOKEN: Schema.optional(Schema.String),
  WISE_API_TOKEN: Schema.optional(Schema.String),
});

type LiveBindings = typeof LiveBindingsSchema.Type;

const decodeLiveEnv = Schema.decodeUnknownOption(LiveBindingsSchema);

const parseOwnerEmails = (raw: string | undefined): readonly string[] =>
  (raw ?? "")
    .split(",")
    .map((email) => email.trim())
    .filter((email) => email.length > 0);

const cookieValue = (
  cookieHeader: string | null,
  name: string
): string | undefined => {
  if (cookieHeader === null) {
    return undefined;
  }

  const prefix = `${name}=`;

  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();

    if (trimmed.startsWith(prefix)) {
      const value = trimmed.slice(prefix.length).trim();

      return value.length > 0 ? value : undefined;
    }
  }

  return undefined;
};

const extractAccessToken = (request: Request): string | undefined => {
  const headerToken = request.headers.get("cf-access-jwt-assertion")?.trim();

  if (headerToken !== undefined && headerToken.length > 0) {
    return headerToken;
  }

  return cookieValue(request.headers.get("cookie"), "CF_Authorization");
};

const normalizeTeamDomain = (domain: string): string =>
  domain
    .trim()
    .replace(/^https?:\/\//iu, "")
    .replace(/\/+$/u, "");

const accessSettingsOf = (bindings: LiveBindings) => ({
  audience: bindings.ACCESS_AUDIENCE,
  teamDomain: normalizeTeamDomain(bindings.ACCESS_TEAM_DOMAIN),
});

const rewriteBrowserRpc = (request: Request): Request => {
  const url = new URL(request.url);

  url.pathname = url.pathname.replace(/^\/app\/rpc(?=\/|$)/u, "/rpc");

  const headers = new Headers(request.headers);

  headers.set("x-pecunia-surface", "browser");

  return new Request(new Request(url, request), { headers });
};

const JWKS_LIFETIME_MILLIS = 60 * 60 * 1000;

const JWKS_REFRESH_INTERVAL_MILLIS = 60 * 1000;

interface CachedJwksEntry {
  readonly fetchedAt: number;
  readonly keys: readonly JsonWebKey[];
}

const jwksStore = new Map<string, CachedJwksEntry>();

const jwksReusable = (
  entry: CachedJwksEntry,
  now: number,
  forceRefresh: boolean
): boolean => {
  const age = now - entry.fetchedAt;

  return (
    age < JWKS_LIFETIME_MILLIS &&
    (!forceRefresh || age < JWKS_REFRESH_INTERVAL_MILLIS)
  );
};

const keyFetchFailed = (message: string) =>
  new Unauthenticated({ message, reason: "key" });

const sharedJwksCacheLayer = Layer.effect(
  JwksCache,
  Effect.gen(function* makeSharedJwksCache() {
    const client = yield* HttpClient.HttpClient;

    const fetchKeys = Effect.fn("JwksCache.fetchKeys")(function* fetchKeys(
      url: string
    ) {
      const keySet = yield* client.execute(HttpClientRequest.get(url)).pipe(
        Effect.flatMap(HttpClientResponse.filterStatusOk),
        Effect.flatMap(HttpClientResponse.schemaBodyJson(JsonWebKeySetSchema)),
        Effect.mapError(() =>
          keyFetchFailed("The Access signing keys could not be read")
        )
      );

      if (keySet.keys.length === 0) {
        return yield* keyFetchFailed("The Access signing key set is empty");
      }

      return keySet.keys;
    });

    const keysFor = Effect.fn("JwksCache.keysFor")(function* keysFor(
      url: string,
      forceRefresh: boolean
    ) {
      const now = yield* Clock.currentTimeMillis;
      const current = jwksStore.get(url);

      if (current !== undefined && jwksReusable(current, now, forceRefresh)) {
        return current.keys;
      }

      const keys = yield* fetchKeys(url);

      jwksStore.set(url, { fetchedAt: now, keys });

      return keys;
    });

    return { keysFor } as const;
  })
).pipe(Layer.provide(FetchHttpClient.layer));

const READ_RPC_CACHE_TTL_MILLIS = 300_000;

const READ_RPC_CACHE_LIMIT = 128;

interface CachedRpcResponse {
  readonly contentType: string;
  readonly storedAt: number;
  readonly tail: string;
}

const readRpcCache = new Map<string, CachedRpcResponse>();

const readRpcWrites = { count: 0 };

const invalidateReadRpcCache = (): void => {
  readRpcWrites.count += 1;
  readRpcCache.clear();
};

const EDGE_EPOCH_PATH = "/__pecunia-rpc-cache/v1/epoch";

const EDGE_RPC_PATH_PREFIX = "/__pecunia-rpc-cache/v1/rpc/";

const edgeOriginState = { origin: "" };

const rememberEdgeOrigin = (origin: string): void => {
  if (origin.startsWith("https://")) {
    edgeOriginState.origin = origin;
  }
};

const EDGE_EPOCH_CACHE_CONTROL = "public, max-age=86400";

const EDGE_RPC_CACHE_CONTROL = "public, max-age=3600";

interface EdgeCacheLike {
  readonly match: (url: string) => Promise<Response | undefined>;
  readonly put: (url: string, response: Response) => Promise<void>;
}

interface EdgeStorageLike {
  readonly default: EdgeCacheLike;
}

interface EdgeHit {
  readonly contentType: string;
  readonly text: string;
}

interface EdgeSlot {
  readonly edge: EdgeCacheLike;
  readonly url: string;
}

const isEdgeCache = (input: unknown): input is EdgeCacheLike =>
  Predicate.isObject(input) &&
  Predicate.hasProperty(input, "match") &&
  Predicate.isFunction(input.match) &&
  Predicate.hasProperty(input, "put") &&
  Predicate.isFunction(input.put);

const isEdgeStorage = (input: unknown): input is EdgeStorageLike =>
  Predicate.isObject(input) &&
  Predicate.hasProperty(input, "default") &&
  isEdgeCache(input.default);

const edgeCacheOf = (): Option.Option<EdgeCacheLike> => {
  const storage = globalThis.caches;

  return isEdgeStorage(storage) ? Option.some(storage.default) : Option.none();
};

const matchEdge = (
  edge: EdgeCacheLike,
  url: string
): Effect.Effect<Option.Option<EdgeHit>> =>
  Effect.gen(function* matchEdgeCache() {
    const matched = yield* Effect.tryPromise(() => edge.match(url));

    if (matched === undefined) {
      return Option.none();
    }

    const text = yield* Effect.tryPromise(() => matched.text());

    return Option.some({
      contentType: matched.headers.get("content-type") ?? "application/json",
      text,
    });
  }).pipe(
    Effect.result,
    Effect.map((result) =>
      Result.isFailure(result) ? Option.none() : result.success
    )
  );

const putEdge = (
  edge: EdgeCacheLike,
  url: string,
  response: Response
): Effect.Effect<void> =>
  Effect.tryPromise(() => edge.put(url, response)).pipe(Effect.ignore);

const readEdgeEpoch = (
  edge: EdgeCacheLike,
  origin: string
): Effect.Effect<string> =>
  origin.length === 0
    ? Effect.succeed("0")
    : matchEdge(edge, `${origin}${EDGE_EPOCH_PATH}`).pipe(
        Effect.map((hit) =>
          Option.match(hit, {
            onNone: () => "0",
            onSome: (stored) => stored.text,
          })
        )
      );

const epochOf = (
  edge: Option.Option<EdgeCacheLike>,
  origin: string
): Effect.Effect<string> =>
  Option.match(edge, {
    onNone: () => Effect.succeed("0"),
    onSome: (found) => readEdgeEpoch(found, origin),
  });

const nextEdgeEpoch = Effect.sync(() =>
  // @effect-diagnostics-next-line cryptoRandomUUIDInEffect:off -- Web Crypto is available in the Worker and in the Node test runtime.
  crypto.randomUUID()
);

const hashCacheKey = (input: string): Effect.Effect<string> =>
  Effect.promise(() =>
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(input))
  ).pipe(Effect.map((digest) => Hex.encode(new Uint8Array(digest))));

const edgeSlotOf = (
  edge: Option.Option<EdgeCacheLike>,
  origin: string,
  key: string
): Effect.Effect<Option.Option<EdgeSlot>> =>
  Effect.gen(function* findEdgeSlot() {
    if (Option.isNone(edge) || origin.length === 0) {
      return Option.none();
    }

    const hash = yield* hashCacheKey(key);

    return Option.some({
      edge: edge.value,
      url: `${origin}${EDGE_RPC_PATH_PREFIX}${hash}`,
    });
  });

const matchEdgeSlot = (
  slot: Option.Option<EdgeSlot>
): Effect.Effect<Option.Option<EdgeHit>> =>
  Option.match(slot, {
    onNone: () => Effect.succeed(Option.none()),
    onSome: (found) => matchEdge(found.edge, found.url),
  });

const clearReadRpcCache = Effect.gen(function* clearReadRpcCaches() {
  yield* Effect.sync(invalidateReadRpcCache);

  const edge = edgeCacheOf();
  const { origin } = edgeOriginState;

  if (Option.isSome(edge) && origin.length > 0) {
    const epoch = yield* nextEdgeEpoch;

    yield* putEdge(
      edge.value,
      `${origin}${EDGE_EPOCH_PATH}`,
      new Response(epoch, {
        headers: { "cache-control": EDGE_EPOCH_CACHE_CONTROL },
      })
    );
  }
});

const RpcEnvelopeSchema = Schema.Struct({
  _tag: Schema.Literal("Request"),
  id: Schema.String,
  payload: Schema.Unknown,
  tag: Schema.String,
});

type RpcEnvelope = typeof RpcEnvelopeSchema.Type;

const decodeRpcBatch = Schema.decodeOption(
  Schema.fromJsonString(Schema.Array(RpcEnvelopeSchema))
);

const decodeRpcSingle = Schema.decodeOption(
  Schema.fromJsonString(RpcEnvelopeSchema)
);

interface ParsedReadRequest {
  readonly cachePayload: string;
  readonly requestId: string;
  readonly tag: string;
}

const readRequestFrom = (
  envelope: RpcEnvelope
): Option.Option<ParsedReadRequest> => {
  if (!readRpcTags.has(envelope.tag)) {
    return Option.none();
  }

  return Option.some({
    cachePayload: JSON.stringify(envelope.payload) ?? "null",
    requestId: envelope.id,
    tag: envelope.tag,
  });
};

const parseReadRequest = (bodyText: string): Option.Option<ParsedReadRequest> =>
  Option.match(decodeRpcBatch(bodyText), {
    onNone: () => Option.flatMap(decodeRpcSingle(bodyText), readRequestFrom),
    onSome: (messages) => {
      if (messages.length !== 1) {
        return Option.none();
      }

      const [first] = messages;

      return first === undefined ? Option.none() : readRequestFrom(first);
    },
  });

const rpcResponsePrefix = (requestId: string): string =>
  `[{"_tag":"Exit","requestId":${JSON.stringify(requestId)},`;

const extractSuccessTail = (
  responseText: string,
  requestId: string
): Option.Option<string> => {
  const prefix = rpcResponsePrefix(requestId);

  if (
    !responseText.startsWith(prefix) ||
    !responseText.includes(',"exit":{"_tag":"Success",') ||
    responseText.includes('"_tag":"Failure"')
  ) {
    return Option.none();
  }

  return Option.some(responseText.slice(prefix.length));
};

const isFresh = (entry: CachedRpcResponse, now: number): boolean =>
  now - entry.storedAt < READ_RPC_CACHE_TTL_MILLIS;

const storeRpcResponse = (cacheKey: string, entry: CachedRpcResponse): void => {
  readRpcCache.delete(cacheKey);

  if (readRpcCache.size >= READ_RPC_CACHE_LIMIT) {
    const oldest = readRpcCache.keys().next();

    if (oldest.done !== true) {
      readRpcCache.delete(oldest.value);
    }
  }

  readRpcCache.set(cacheKey, entry);
};

const rpcCacheResponse = (
  entry: CachedRpcResponse,
  requestId: string,
  outcome: "HIT" | "HIT-EDGE" | "MISS"
): Response =>
  new Response(`${rpcResponsePrefix(requestId)}${entry.tail}`, {
    headers: { "Content-Type": entry.contentType, "X-Pecunia-Cache": outcome },
    status: 200,
  });

const identityKeyOf = (claims: AccessClaims): string =>
  Match.value(claims).pipe(
    Match.tag("Person", (person) => `person:${person.email}`),
    Match.tag("ServiceToken", (service) => `service:${service.clientId}`),
    Match.exhaustive
  );

const wiseTokenOf = (bindings: LiveBindings): string | undefined => {
  const token = bindings.WISE_API_TOKEN?.trim() ?? "";

  return token.length > 0 ? token : undefined;
};

interface OAuthSecrets {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly refreshToken: string;
}

const secretOf = (value: string | undefined): string => value?.trim() ?? "";

const freeAgentSecretsOf = (
  bindings: LiveBindings
): OAuthSecrets | undefined => {
  const secrets = {
    clientId: secretOf(bindings.FREEAGENT_CLIENT_ID),
    clientSecret: secretOf(bindings.FREEAGENT_CLIENT_SECRET),
    refreshToken: secretOf(bindings.FREEAGENT_REFRESH_TOKEN),
  };

  return Object.values(secrets).every((secret) => secret.length > 0)
    ? secrets
    : undefined;
};

const driveSecretsOf = (bindings: LiveBindings): OAuthSecrets | undefined => {
  const secrets = {
    clientId: secretOf(bindings.GOOGLE_DRIVE_CLIENT_ID),
    clientSecret: secretOf(bindings.GOOGLE_DRIVE_CLIENT_SECRET),
    refreshToken: secretOf(bindings.GOOGLE_DRIVE_REFRESH_TOKEN),
  };

  return Object.values(secrets).every((secret) => secret.length > 0)
    ? secrets
    : undefined;
};

const openRouterConfigOf = (
  bindings: LiveBindings
): OpenRouterConfig | undefined => {
  const apiKey = secretOf(bindings.OPENROUTER_API_KEY);

  if (apiKey.length === 0) {
    return undefined;
  }

  return {
    apiKey: Redacted.make(apiKey),
    model: JEV_MODEL,
  };
};

const sanitizedSummaryOf = (summary: WiseD1SyncSummary) => ({
  profileCount: summary.profiles.length,
  profiles: summary.profiles.map((profile) => ({
    accountsSynced: profile.accountsSynced,
    duplicates: profile.duplicates,
    inserted: profile.inserted,
    kind: profile.kind,
    pagesFetched: profile.pagesFetched,
    skipped: profile.skipped,
  })),
  totalAccounts: summary.totalAccounts,
  totalDuplicates: summary.totalDuplicates,
  totalInserted: summary.totalInserted,
  totalSkipped: summary.totalSkipped,
});

type SanitizedWiseSyncSummary = ReturnType<typeof sanitizedSummaryOf>;

interface LiveErrorBody {
  readonly error: string;
  readonly reason?: string;
}

const sanitizedFreeAgentSummaryOf = (
  summary: FreeAgentD1SyncSummary
): FreeAgentD1SyncSummary => ({
  inserted: summary.inserted,
  profileKind: summary.profileKind,
  removed: summary.removed,
  returnsCount: summary.returnsCount,
  totalObligations: summary.totalObligations,
  unchanged: summary.unchanged,
  updated: summary.updated,
});

interface InvoiceUploadBody {
  readonly documentId: string;
  readonly r2Key: string;
  readonly sha256: string;
  readonly status: "existing" | "stored";
}

type LiveJsonBody =
  | AutoMatchSummary
  | CategorizeD1Summary
  | DriveMirrorSummary
  | BulkHmrcClassifyResult
  | FlagResearchResult
  | FreeAgentBackfillSummary
  | FreeAgentD1SyncSummary
  | InvoiceUploadBody
  | LiveErrorBody
  | LivePriceRefreshSummary
  | NeedsHumanResult
  | PendingResearchResult
  | ResolveResearchResult
  | SanitizedWiseSyncSummary
  | SpendingOverrideResult
  | TaxAllocationDeleted
  | TaxObligationCreated
  | TaxObligationDeleted
  | TaxOverview
  | TaxPaymentAllocated
  | TriageCasesResponse
  | TriageDismissResult
  | UpsertSubscriptionResult;

const AutoMatchRequestSchema = Schema.Struct({
  profileId: Schema.optional(Schema.NonEmptyString),
  windowDays: Schema.optional(Schema.Int),
});

type AutoMatchRequest = typeof AutoMatchRequestSchema.Type;

const CategorizeRequestSchema = Schema.Struct({
  autoConfirmConfidence: Schema.optional(Schema.Finite),
  limitPerProfile: Schema.optional(Schema.Int),
  minConfidence: Schema.optional(Schema.Finite),
  profileId: Schema.optional(Schema.NonEmptyString),
  sinceDate: Schema.optional(
    Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u))
  ),
});

type CategorizeRequest = typeof CategorizeRequestSchema.Type;

const DriveMirrorRequestSchema = Schema.Struct({
  limit: Schema.optional(Schema.Int),
  profileId: Schema.optional(Schema.NonEmptyString),
});

type DriveMirrorRequest = typeof DriveMirrorRequestSchema.Type;

const FreeAgentBackfillRequestSchema = Schema.Struct({
  fromDate: Schema.optional(
    Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u))
  ),
  limit: Schema.optional(Schema.Int),
  profileId: Schema.optional(Schema.NonEmptyString),
});

type FreeAgentBackfillRequest = typeof FreeAgentBackfillRequestSchema.Type;

const MAX_INVOICE_UPLOAD_BYTES = 15_000_000;

const InvoiceFileRowSchema = Schema.Struct({
  content_type: Schema.String,
  id: Schema.String,
  original_filename: Schema.String,
  profile_id: Schema.String,
  r2_key: Schema.String,
});

const ExistingUploadRowSchema = Schema.Struct({
  id: Schema.String,
  r2_key: Schema.String,
  transaction_id: Schema.NullOr(Schema.String),
});

type ExistingUploadRow = typeof ExistingUploadRowSchema.Type;

const UploadInvoiceRequestSchema = Schema.Struct({
  amountCurrency: Schema.optional(Schema.NullOr(Schema.String)),
  amountMinor: Schema.optional(Schema.NullOr(Schema.Int)),
  contentType: Schema.optional(Schema.String),
  dataBase64: Schema.NonEmptyString,
  documentDate: Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u)),
  documentType: Schema.optional(
    Schema.Literals(["credit_note", "invoice", "other", "receipt", "statement"])
  ),
  filename: Schema.NonEmptyString,
  profileId: Schema.NonEmptyString,
  source: Schema.optional(Schema.Literals(["agent", "email", "upload"])),
  sourceRef: Schema.optional(Schema.NullOr(Schema.String)),
  transactionId: Schema.optional(Schema.NullOr(Schema.String)),
});

type UploadInvoiceRequest = typeof UploadInvoiceRequestSchema.Type;

const invoiceFileIdFrom = (pathname: string): string | null => {
  const match = /^\/app\/invoices\/(?<id>[^/]+)\/file$/u.exec(pathname);

  return match?.groups?.id ?? null;
};

const decodeInvoiceId = (raw: string): string | null => {
  try {
    const decoded = decodeURIComponent(raw).trim();

    return decoded.length > 0 && decoded.length <= 64 ? decoded : null;
  } catch {
    return null;
  }
};

const safeHeaderFilename = (filename: string): string => {
  const cleaned = filename.replaceAll(/["\\\r\n/]+/gu, "_").trim();

  return cleaned.length > 0 ? cleaned : "invoice.pdf";
};

const safeStorageFilename = (filename: string): string => {
  const cleaned = filename.replaceAll(/[^A-Za-z0-9._-]+/gu, "_").slice(0, 120);

  return cleaned.length > 0 ? cleaned : "invoice.pdf";
};

const runWiseSync = (bindings: LiveBindings, wiseToken: string) =>
  syncWiseToD1({
    config: { token: Redacted.make(wiseToken) },
    ownerEmails: parseOwnerEmails(bindings.OWNER_EMAILS),
  }).pipe(
    Effect.map(sanitizedSummaryOf),
    Effect.provide(
      Layer.mergeAll(d1SqliteClientLayer(bindings.DB), FetchHttpClient.layer)
    )
  );

const runPriceSync = (bindings: LiveBindings) =>
  refreshLivePricesInD1().pipe(
    Effect.provide(
      Layer.mergeAll(d1SqliteClientLayer(bindings.DB), FetchHttpClient.layer)
    )
  );

const runFreeAgentSync = (bindings: LiveBindings, secrets: OAuthSecrets) =>
  syncFreeAgentToD1({
    config: {
      clientId: Redacted.make(secrets.clientId),
      clientSecret: Redacted.make(secrets.clientSecret),
      refreshToken: Redacted.make(secrets.refreshToken),
    },
  }).pipe(
    Effect.map(sanitizedFreeAgentSummaryOf),
    Effect.provide(
      Layer.mergeAll(d1SqliteClientLayer(bindings.DB), FetchHttpClient.layer)
    )
  );

const readR2ObjectBytes = (
  bucket: R2BucketLike,
  r2Key: string
): Effect.Effect<Uint8Array | null, DriveMirrorError> =>
  Effect.tryPromise({
    catch: () =>
      new DriveMirrorError({
        message: "Could not read invoice object from R2.",
        reason: "BucketReadFailed",
      }),
    try: () => bucket.get(r2Key),
  }).pipe(
    Effect.flatMap((object) =>
      object === null
        ? Effect.succeed(null)
        : Effect.tryPromise({
            catch: () =>
              new DriveMirrorError({
                message: "Could not buffer invoice object bytes from R2.",
                reason: "BucketStreamFailed",
              }),
            try: () => new Response(object.body).arrayBuffer(),
          }).pipe(Effect.map((buffer) => new Uint8Array(buffer)))
    )
  );

const writeR2ObjectBytes = (
  bucket: R2BucketLike,
  r2Key: string,
  bytes: Uint8Array,
  contentType: string
): Effect.Effect<void, FreeAgentBackfillError> =>
  Effect.tryPromise({
    catch: () =>
      new FreeAgentBackfillError({
        message: "Could not store invoice object in R2.",
        reason: "BucketPutFailed",
      }),
    try: () =>
      bucket.put(r2Key, bytes, {
        httpMetadata: { contentType },
      }),
  }).pipe(Effect.asVoid);

const runAutoMatch = (
  bindings: LiveBindings,
  options: AutoMatchRequest = {}
): Effect.Effect<AutoMatchSummary, AutoMatchError> =>
  autoMatchInvoicesInD1({
    profileId: options.profileId,
    windowDays: options.windowDays,
  }).pipe(Effect.provide(d1SqliteClientLayer(bindings.DB)));

const runDriveMirror = (
  bindings: LiveBindings,
  bucket: R2BucketLike,
  secrets: OAuthSecrets,
  options: DriveMirrorRequest = {}
) =>
  mirrorInvoicesToDrive({
    config: {
      clientId: Redacted.make(secrets.clientId),
      clientSecret: Redacted.make(secrets.clientSecret),
      refreshToken: Redacted.make(secrets.refreshToken),
    },
    limit: options.limit,
    profileId: options.profileId,
    readObject: (r2Key) => readR2ObjectBytes(bucket, r2Key),
  }).pipe(
    Effect.provide(
      Layer.mergeAll(d1SqliteClientLayer(bindings.DB), FetchHttpClient.layer)
    )
  );

const runFreeAgentBackfill = (
  bindings: LiveBindings,
  bucket: R2BucketLike,
  secrets: OAuthSecrets,
  options: FreeAgentBackfillRequest = {}
) =>
  backfillFreeAgentAttachmentsToD1({
    config: {
      clientId: Redacted.make(secrets.clientId),
      clientSecret: Redacted.make(secrets.clientSecret),
      refreshToken: Redacted.make(secrets.refreshToken),
    },
    fromDate: options.fromDate,
    limit: options.limit,
    profileId: options.profileId,
    writeObject: (r2Key, bytes, contentType) =>
      writeR2ObjectBytes(bucket, r2Key, bytes, contentType),
  }).pipe(
    Effect.provide(
      Layer.mergeAll(d1SqliteClientLayer(bindings.DB), FetchHttpClient.layer)
    )
  );

const runCategorize = (
  bindings: LiveBindings,
  config: OpenRouterConfig,
  options: CategorizeRequest = {}
) =>
  categorizePendingInD1({
    autoConfirmConfidence: options.autoConfirmConfidence,
    config,
    limitPerProfile: options.limitPerProfile,
    minConfidence: options.minConfidence,
    profileId: options.profileId,
    sinceDate: options.sinceDate,
  }).pipe(
    Effect.provide(
      Layer.mergeAll(d1SqliteClientLayer(bindings.DB), FetchHttpClient.layer)
    )
  );

const jsonResponse = (body: LiveJsonBody, status: number): Response =>
  Response.json(body, { status });

const forbiddenResponse = (): Response =>
  jsonResponse({ error: "Forbidden" }, 403);

const MemberScopeRowSchema = Schema.Struct({
  profile_id: Schema.String,
  role: Schema.String,
});

type MemberScopeRow = typeof MemberScopeRowSchema.Type;

const AnyMemberRowSchema = Schema.Struct({ id: Schema.String });

type RestCallerScope =
  | { readonly kind: "ownerAll" }
  | {
      readonly kind: "member";
      readonly readable: ReadonlySet<string>;
      readonly writable: ReadonlySet<string>;
    };

const ownerAllScope: RestCallerScope = { kind: "ownerAll" };

const memberScopeOf = (rows: readonly MemberScopeRow[]): RestCallerScope => ({
  kind: "member",
  readable: new Set(rows.map((row) => row.profile_id)),
  writable: new Set(
    rows.flatMap((row) => (row.role === "owner" ? [row.profile_id] : []))
  ),
});

const canReadProfile = (scope: RestCallerScope, profileId: string): boolean =>
  scope.kind === "ownerAll" || scope.readable.has(profileId);

const canWriteProfile = (scope: RestCallerScope, profileId: string): boolean =>
  scope.kind === "ownerAll" || scope.writable.has(profileId);

const canWriteAnyProfile = (scope: RestCallerScope): boolean =>
  scope.kind === "ownerAll" || scope.writable.size > 0;

const verifiedClaimsOf = (
  request: Request,
  bindings: LiveBindings
): Effect.Effect<AccessClaims, Response> =>
  Effect.gen(function* verifyCaller() {
    const accessToken = extractAccessToken(request);

    if (accessToken === undefined) {
      return yield* Effect.fail(
        jsonResponse({ error: "Unauthenticated", reason: "missing" }, 401)
      );
    }

    const settings = accessSettingsOf(bindings);

    const verified = yield* verifyAccess(accessToken, settings).pipe(
      Effect.provide(sharedJwksCacheLayer),
      Effect.result
    );

    if (Result.isFailure(verified)) {
      return yield* Effect.fail(
        jsonResponse(
          { error: "Unauthenticated", reason: verified.failure.reason },
          401
        )
      );
    }

    return verified.success;
  });

const membershipScopeOf = (bindings: LiveBindings, email: string) =>
  Effect.gen(function* loadMemberships() {
    const sql = yield* SqliteClient;

    const rows = yield* sql.query(
      "SELECT profile_id, role FROM members WHERE lower(email) = lower(?)",
      [email],
      MemberScopeRowSchema
    );

    if (rows.length > 0) {
      return Option.some(memberScopeOf(rows));
    }

    const anyMember = yield* sql.query(
      "SELECT id FROM members LIMIT 1",
      [],
      AnyMemberRowSchema
    );

    return anyMember.length === 0 ? Option.some(ownerAllScope) : Option.none();
  }).pipe(Effect.provide(d1SqliteClientLayer(bindings.DB)), Effect.result);

const restCallerScopeOf = (
  request: Request,
  bindings: LiveBindings
): Effect.Effect<RestCallerScope, Response> =>
  Effect.gen(function* resolveRestCallerScope() {
    const claims = yield* verifiedClaimsOf(request, bindings);

    if (!Predicate.isTagged(claims, "Person")) {
      return ownerAllScope;
    }

    const loaded = yield* membershipScopeOf(bindings, claims.email);

    if (Result.isFailure(loaded)) {
      return yield* Effect.fail(
        jsonResponse({ error: "AccessStoreUnavailable" }, 502)
      );
    }

    if (Option.isNone(loaded.success)) {
      return yield* Effect.fail(forbiddenResponse());
    }

    return loaded.success.value;
  });

const canWriteRequestedProfile = (
  scope: RestCallerScope,
  options: { readonly profileId?: string | undefined }
): boolean =>
  options.profileId === undefined
    ? canWriteAnyProfile(scope)
    : canWriteProfile(scope, options.profileId);

const syncRefusal = (
  request: Request,
  bindings: LiveBindings
): Effect.Effect<Option.Option<Response>> =>
  restCallerScopeOf(request, bindings).pipe(
    Effect.match({
      onFailure: (response) => Option.some(response),
      onSuccess: (scope) =>
        canWriteAnyProfile(scope)
          ? Option.none()
          : Option.some(forbiddenResponse()),
    })
  );

const callerIdentityOf = (
  request: Request,
  bindings: LiveBindings
): Effect.Effect<Option.Option<string>> =>
  Effect.gen(function* identifyCaller() {
    const accessToken = extractAccessToken(request);

    if (accessToken === undefined) {
      return Option.none();
    }

    const settings = accessSettingsOf(bindings);

    const verified = yield* verifyAccess(accessToken, settings).pipe(
      Effect.provide(sharedJwksCacheLayer),
      Effect.result
    );

    if (Result.isFailure(verified)) {
      return Option.none();
    }

    return Option.some(identityKeyOf(verified.success));
  });

const runRpcRequest = (
  request: Request,
  bindings: LiveBindings
): Effect.Effect<Response> =>
  Effect.acquireUseRelease(
    Effect.sync(() =>
      pecuniaRpcWebHandler(
        d1SqliteClientLayer(bindings.DB),
        Flags.defaults(eventFlags),
        {
          access: accessSettingsOf(bindings),
          jwksCacheLayer: sharedJwksCacheLayer,
        }
      )
    ),
    (rpc) => Effect.promise(() => rpc.handler(rewriteBrowserRpc(request))),
    (rpc) => Effect.promise(() => rpc.dispose())
  );

const answerRpc = (
  request: Request,
  bindings: LiveBindings
): Effect.Effect<Response> =>
  Effect.gen(function* answerBrowserRpc() {
    const bodyText = yield* Effect.promise(() => request.clone().text());
    const parsedRead = parseReadRequest(bodyText);
    const identity = yield* callerIdentityOf(request, bindings);

    if (Option.isNone(identity)) {
      return yield* runRpcRequest(request, bindings);
    }

    if (Option.isNone(parsedRead)) {
      const scope = yield* restCallerScopeOf(request, bindings).pipe(
        Effect.result
      );

      if (Result.isFailure(scope)) {
        return scope.failure;
      }

      yield* clearReadRpcCache;

      return yield* runRpcRequest(request, bindings).pipe(
        Effect.ensuring(clearReadRpcCache)
      );
    }

    const readRequest = parsedRead.value;
    const edge = edgeCacheOf();
    const { origin } = new URL(request.url);
    const epoch = yield* epochOf(edge, origin);

    const cacheKey = `${epoch}\0${identity.value}\0${readRequest.tag}\0${readRequest.cachePayload}`;

    const now = yield* Clock.currentTimeMillis;
    const cached = readRpcCache.get(cacheKey);

    if (cached !== undefined && isFresh(cached, now)) {
      return rpcCacheResponse(cached, readRequest.requestId, "HIT");
    }

    const slot = yield* edgeSlotOf(edge, origin, cacheKey);

    const edgeHit = yield* matchEdgeSlot(slot);

    if (Option.isSome(edgeHit)) {
      const warmed = {
        contentType: edgeHit.value.contentType,
        storedAt: now,
        tail: edgeHit.value.text,
      };

      yield* Effect.sync(() => {
        storeRpcResponse(cacheKey, warmed);
      });

      return rpcCacheResponse(warmed, readRequest.requestId, "HIT-EDGE");
    }

    const writesBefore = readRpcWrites.count;
    const response = yield* runRpcRequest(request, bindings);
    const responseText = yield* Effect.promise(() => response.clone().text());

    if (response.status !== 200) {
      return response;
    }

    const tail = extractSuccessTail(responseText, readRequest.requestId);

    if (Option.isNone(tail)) {
      return response;
    }

    const entry = {
      contentType: response.headers.get("content-type") ?? "application/json",
      storedAt: now,
      tail: tail.value,
    };

    if (readRpcWrites.count === writesBefore) {
      yield* Effect.sync(() => {
        storeRpcResponse(cacheKey, entry);
      });

      if (Option.isSome(slot)) {
        yield* putEdge(
          slot.value.edge,
          slot.value.url,
          new Response(entry.tail, {
            headers: {
              "cache-control": EDGE_RPC_CACHE_CONTROL,
              "content-type": entry.contentType,
            },
          })
        );
      }
    }

    return rpcCacheResponse(entry, readRequest.requestId, "MISS");
  });

const syncWiseResponse = (
  request: Request,
  bindings: LiveBindings
): Effect.Effect<Response> =>
  Effect.gen(function* handleWiseSync() {
    const refused = yield* syncRefusal(request, bindings);

    if (Option.isSome(refused)) {
      return refused.value;
    }

    const wiseToken = wiseTokenOf(bindings);

    if (wiseToken === undefined) {
      return jsonResponse({ error: "WiseNotConfigured" }, 503);
    }

    const synced = yield* runWiseSync(bindings, wiseToken).pipe(Effect.result);

    if (Result.isFailure(synced)) {
      return jsonResponse(
        { error: synced.failure._tag, reason: synced.failure.reason },
        502
      );
    }

    return jsonResponse(synced.success, 200);
  });

const syncPricesResponse = (
  request: Request,
  bindings: LiveBindings
): Effect.Effect<Response> =>
  Effect.gen(function* handlePriceSync() {
    const refused = yield* syncRefusal(request, bindings);

    if (Option.isSome(refused)) {
      return refused.value;
    }

    const refreshed = yield* runPriceSync(bindings).pipe(Effect.result);

    if (Result.isFailure(refreshed)) {
      return jsonResponse({ error: refreshed.failure._tag }, 502);
    }

    return jsonResponse(refreshed.success, 200);
  });

const syncFreeAgentResponse = (
  request: Request,
  bindings: LiveBindings
): Effect.Effect<Response> =>
  Effect.gen(function* handleFreeAgentSync() {
    const refused = yield* syncRefusal(request, bindings);

    if (Option.isSome(refused)) {
      return refused.value;
    }

    const secrets = freeAgentSecretsOf(bindings);

    if (secrets === undefined) {
      return jsonResponse({ error: "FreeAgentNotConfigured" }, 503);
    }

    const synced = yield* runFreeAgentSync(bindings, secrets).pipe(
      Effect.result
    );

    if (Result.isFailure(synced)) {
      return jsonResponse(
        {
          error: synced.failure._tag,
          reason: Match.value(synced.failure).pipe(
            Match.tag("FreeAgentLiveError", (failure) => failure.reason),
            Match.orElse(() => "StoreUnavailable")
          ),
        },
        502
      );
    }

    return jsonResponse(synced.success, 200);
  });

const parseOptionalDriveRequest = (
  request: Request
): Effect.Effect<DriveMirrorRequest, Response> =>
  Effect.gen(function* readDriveRequest() {
    const textResult = yield* Effect.tryPromise({
      catch: () => "BodyReadFailed" as const,
      try: () => request.text(),
    }).pipe(Effect.result);

    if (Result.isFailure(textResult)) {
      return yield* Effect.fail(jsonResponse({ error: "InvalidRequest" }, 400));
    }

    const trimmed = textResult.success.trim();

    if (trimmed.length === 0) {
      return {};
    }

    const parsed = yield* Schema.decodeEffect(
      Schema.fromJsonString(DriveMirrorRequestSchema)
    )(trimmed).pipe(Effect.result);

    if (Result.isFailure(parsed)) {
      return yield* Effect.fail(jsonResponse({ error: "InvalidRequest" }, 400));
    }

    return parsed.success;
  });

const parseOptionalBackfillRequest = (
  request: Request
): Effect.Effect<FreeAgentBackfillRequest, Response> =>
  Effect.gen(function* readBackfillRequest() {
    const textResult = yield* Effect.tryPromise({
      catch: () => "BodyReadFailed" as const,
      try: () => request.text(),
    }).pipe(Effect.result);

    if (Result.isFailure(textResult)) {
      return yield* Effect.fail(jsonResponse({ error: "InvalidRequest" }, 400));
    }

    const trimmed = textResult.success.trim();

    if (trimmed.length === 0) {
      return {};
    }

    const parsed = yield* Schema.decodeEffect(
      Schema.fromJsonString(FreeAgentBackfillRequestSchema)
    )(trimmed).pipe(Effect.result);

    if (Result.isFailure(parsed)) {
      return yield* Effect.fail(jsonResponse({ error: "InvalidRequest" }, 400));
    }

    return parsed.success;
  });

const parseOptionalAutoMatchRequest = (
  request: Request
): Effect.Effect<AutoMatchRequest, Response> =>
  Effect.gen(function* readAutoMatchRequest() {
    const textResult = yield* Effect.tryPromise({
      catch: () => "BodyReadFailed" as const,
      try: () => request.text(),
    }).pipe(Effect.result);

    if (Result.isFailure(textResult)) {
      return yield* Effect.fail(jsonResponse({ error: "InvalidRequest" }, 400));
    }

    const trimmed = textResult.success.trim();

    if (trimmed.length === 0) {
      return {};
    }

    const parsed = yield* Schema.decodeEffect(
      Schema.fromJsonString(AutoMatchRequestSchema)
    )(trimmed).pipe(Effect.result);

    if (Result.isFailure(parsed)) {
      return yield* Effect.fail(jsonResponse({ error: "InvalidRequest" }, 400));
    }

    return parsed.success;
  });

const syncAutoMatchResponse = (
  request: Request,
  bindings: LiveBindings
): Effect.Effect<Response> =>
  Effect.gen(function* handleAutoMatch() {
    const scope = yield* restCallerScopeOf(request, bindings).pipe(
      Effect.result
    );

    if (Result.isFailure(scope)) {
      return scope.failure;
    }

    const optionsResult = yield* parseOptionalAutoMatchRequest(request).pipe(
      Effect.result
    );

    if (Result.isFailure(optionsResult)) {
      return optionsResult.failure;
    }

    if (!canWriteRequestedProfile(scope.success, optionsResult.success)) {
      return forbiddenResponse();
    }

    const matched = yield* runAutoMatch(bindings, optionsResult.success).pipe(
      Effect.result
    );

    if (Result.isFailure(matched)) {
      return jsonResponse(
        { error: matched.failure._tag, reason: matched.failure.reason },
        502
      );
    }

    return jsonResponse(matched.success, 200);
  });

const syncDriveResponse = (
  request: Request,
  bindings: LiveBindings
): Effect.Effect<Response> =>
  Effect.gen(function* handleDriveSync() {
    const refused = yield* syncRefusal(request, bindings);

    if (Option.isSome(refused)) {
      return refused.value;
    }

    const bucket = bindings.INVOICES_BUCKET;

    if (bucket === undefined) {
      return jsonResponse({ error: "InvoicesBucketNotConfigured" }, 503);
    }

    const secrets = driveSecretsOf(bindings);

    if (secrets === undefined) {
      return jsonResponse({ error: "DriveNotConfigured" }, 503);
    }

    const optionsResult = yield* parseOptionalDriveRequest(request).pipe(
      Effect.result
    );

    if (Result.isFailure(optionsResult)) {
      return optionsResult.failure;
    }

    const mirrored = yield* runDriveMirror(
      bindings,
      bucket,
      secrets,
      optionsResult.success
    ).pipe(Effect.result);

    if (Result.isFailure(mirrored)) {
      return jsonResponse(
        { error: mirrored.failure._tag, reason: mirrored.failure.reason },
        502
      );
    }

    return jsonResponse(mirrored.success, 200);
  });

const parseOptionalCategorizeRequest = (
  request: Request
): Effect.Effect<CategorizeRequest, Response> =>
  Effect.gen(function* readCategorizeRequest() {
    const textResult = yield* Effect.tryPromise({
      catch: () => "BodyReadFailed" as const,
      try: () => request.text(),
    }).pipe(Effect.result);

    if (Result.isFailure(textResult)) {
      return yield* Effect.fail(jsonResponse({ error: "InvalidRequest" }, 400));
    }

    const trimmed = textResult.success.trim();

    if (trimmed.length === 0) {
      return {};
    }

    const parsed = yield* Schema.decodeEffect(
      Schema.fromJsonString(CategorizeRequestSchema)
    )(trimmed).pipe(Effect.result);

    if (Result.isFailure(parsed)) {
      return yield* Effect.fail(jsonResponse({ error: "InvalidRequest" }, 400));
    }

    return parsed.success;
  });

const syncCategorizeResponse = (
  request: Request,
  bindings: LiveBindings
): Effect.Effect<Response> =>
  Effect.gen(function* handleCategorize() {
    const scope = yield* restCallerScopeOf(request, bindings).pipe(
      Effect.result
    );

    if (Result.isFailure(scope)) {
      return scope.failure;
    }

    const config = openRouterConfigOf(bindings);

    if (config === undefined) {
      return jsonResponse({ error: "OpenRouterNotConfigured" }, 503);
    }

    const optionsResult = yield* parseOptionalCategorizeRequest(request).pipe(
      Effect.result
    );

    if (Result.isFailure(optionsResult)) {
      return optionsResult.failure;
    }

    if (!canWriteRequestedProfile(scope.success, optionsResult.success)) {
      return forbiddenResponse();
    }

    const categorized = yield* runCategorize(
      bindings,
      config,
      optionsResult.success
    ).pipe(Effect.result);

    if (Result.isFailure(categorized)) {
      return jsonResponse(
        { error: categorized.failure._tag, reason: categorized.failure.reason },
        502
      );
    }

    return jsonResponse(categorized.success, 200);
  });

const syncFreeAgentBackfillResponse = (
  request: Request,
  bindings: LiveBindings
): Effect.Effect<Response> =>
  Effect.gen(function* handleFreeAgentBackfill() {
    const refused = yield* syncRefusal(request, bindings);

    if (Option.isSome(refused)) {
      return refused.value;
    }

    const bucket = bindings.INVOICES_BUCKET;

    if (bucket === undefined) {
      return jsonResponse({ error: "InvoicesBucketNotConfigured" }, 503);
    }

    const secrets = freeAgentSecretsOf(bindings);

    if (secrets === undefined) {
      return jsonResponse({ error: "FreeAgentNotConfigured" }, 503);
    }

    const optionsResult = yield* parseOptionalBackfillRequest(request).pipe(
      Effect.result
    );

    if (Result.isFailure(optionsResult)) {
      return optionsResult.failure;
    }

    const backfilled = yield* runFreeAgentBackfill(
      bindings,
      bucket,
      secrets,
      optionsResult.success
    ).pipe(Effect.result);

    if (Result.isFailure(backfilled)) {
      return jsonResponse(
        { error: backfilled.failure._tag, reason: backfilled.failure.reason },
        502
      );
    }

    return jsonResponse(backfilled.success, 200);
  });

const SAFE_INLINE_CONTENT_TYPES: ReadonlySet<string> = new Set([
  "application/pdf",
  "image/heic",
  "image/jpeg",
  "image/png",
  "image/webp",
]);

const OPAQUE_CONTENT_TYPE = "application/octet-stream";

const INVOICE_FILE_CSP = "default-src 'none'; sandbox";

const INVOICE_PDF_CSP =
  "default-src 'none'; object-src 'self'; frame-ancestors 'self'";

const safeInlineContentTypeOf = (raw: string): Option.Option<string> => {
  const essence = (raw.split(";").at(0) ?? "").trim().toLowerCase();

  return SAFE_INLINE_CONTENT_TYPES.has(essence)
    ? Option.some(essence)
    : Option.none();
};

const storedContentTypeOf = (raw: string): string =>
  Option.getOrElse(safeInlineContentTypeOf(raw), () => OPAQUE_CONTENT_TYPE);

const invoiceFileResponse = (
  request: Request,
  bindings: LiveBindings,
  rawId: string
): Effect.Effect<Response> =>
  Effect.gen(function* handleInvoiceFile() {
    const scope = yield* restCallerScopeOf(request, bindings).pipe(
      Effect.result
    );

    if (Result.isFailure(scope)) {
      return scope.failure;
    }

    const documentId = decodeInvoiceId(rawId);

    if (documentId === null) {
      return jsonResponse({ error: "InvalidInvoiceId" }, 400);
    }

    const bucket = bindings.INVOICES_BUCKET;

    if (bucket === undefined) {
      return jsonResponse({ error: "InvoicesBucketNotConfigured" }, 503);
    }

    const rowsResult = yield* Effect.gen(function* loadInvoiceMeta() {
      const sql = yield* SqliteClient;

      return yield* sql.query(
        "SELECT id, profile_id, r2_key, content_type, original_filename FROM invoice_documents WHERE id = ?",
        [documentId],
        InvoiceFileRowSchema
      );
    }).pipe(Effect.provide(d1SqliteClientLayer(bindings.DB)), Effect.result);

    if (Result.isFailure(rowsResult)) {
      return jsonResponse({ error: "InvoiceStoreUnavailable" }, 502);
    }

    const row = rowsResult.success.at(0);

    if (row === undefined) {
      return jsonResponse({ error: "InvoiceNotFound" }, 404);
    }

    if (!canReadProfile(scope.success, row.profile_id)) {
      return forbiddenResponse();
    }

    const objectResult = yield* Effect.tryPromise({
      catch: () => "BucketUnavailable" as const,
      try: () => bucket.get(row.r2_key),
    }).pipe(Effect.result);

    if (Result.isFailure(objectResult)) {
      return jsonResponse({ error: "InvoiceStorageUnavailable" }, 502);
    }

    const object = objectResult.success;

    if (object === null) {
      return jsonResponse({ error: "InvoiceFileMissing" }, 404);
    }

    const url = new URL(request.url);
    const safeName = safeHeaderFilename(row.original_filename);

    const storedType =
      row.content_type.length > 0 ? row.content_type : "application/pdf";

    const inlineType =
      url.searchParams.get("download") === "1"
        ? Option.none<string>()
        : safeInlineContentTypeOf(storedType);

    const disposition = Option.isSome(inlineType)
      ? `inline; filename="${safeName}"`
      : `attachment; filename="${safeName}"`;

    const contentType = Option.getOrElse(inlineType, () => OPAQUE_CONTENT_TYPE);

    const contentSecurityPolicy =
      contentType === "application/pdf" ? INVOICE_PDF_CSP : INVOICE_FILE_CSP;

    return new Response(object.body, {
      headers: {
        "Cache-Control": "private, max-age=300",
        "Content-Disposition": disposition,
        "Content-Security-Policy": contentSecurityPolicy,
        "Content-Type": contentType,
        "X-Content-Type-Options": "nosniff",
      },
      status: 200,
    });
  });

interface OptionalAmount {
  readonly amountCurrency: string | null;
  readonly amountMinor: number | null;
}

interface PreparedUpload {
  readonly amountCurrency: string | null;
  readonly amountMinor: number | null;
  readonly bytes: Uint8Array;
  readonly contentType: string;
  readonly documentDate: string;
  readonly documentType: string;
  readonly profileId: string;
  readonly r2Key: string;
  readonly safeName: string;
  readonly sha256: string;
  readonly source: "agent" | "email" | "upload";
  readonly sourceRef: string | null;
  readonly transactionId: string | null;
}

const optionalTrimmed = (value: string | null | undefined): string | null => {
  if (value === undefined || value === null) {
    return null;
  }

  const trimmed = value.trim();

  return trimmed.length > 0 ? trimmed : null;
};

const optionalAmountOf = (body: UploadInvoiceRequest): OptionalAmount => {
  const { amountCurrency, amountMinor } = body;

  if (
    amountMinor === undefined ||
    amountMinor === null ||
    amountCurrency === undefined ||
    amountCurrency === null ||
    !/^[A-Z]{3}$/u.test(amountCurrency)
  ) {
    return { amountCurrency: null, amountMinor: null };
  }

  return { amountCurrency, amountMinor };
};

const prepareInvoiceUpload = (
  request: Request
): Effect.Effect<PreparedUpload, Response> =>
  Effect.gen(function* parseUploadRequest() {
    const bodyTextResult = yield* Effect.tryPromise({
      catch: () => "BodyReadFailed" as const,
      try: () => request.text(),
    }).pipe(Effect.result);

    if (Result.isFailure(bodyTextResult)) {
      return yield* Effect.fail(
        jsonResponse({ error: "InvalidUploadRequest" }, 400)
      );
    }

    const parsedBody = yield* Schema.decodeEffect(
      Schema.fromJsonString(UploadInvoiceRequestSchema)
    )(bodyTextResult.success).pipe(Effect.result);

    if (Result.isFailure(parsedBody)) {
      return yield* Effect.fail(
        jsonResponse({ error: "InvalidUploadRequest" }, 400)
      );
    }

    const body = parsedBody.success;
    const decodedBytes = Base64.decode(body.dataBase64.replaceAll(/\s+/gu, ""));

    if (Result.isFailure(decodedBytes)) {
      return yield* Effect.fail(jsonResponse({ error: "InvalidBase64" }, 400));
    }

    const bytes = new Uint8Array(decodedBytes.success);

    if (bytes.byteLength > MAX_INVOICE_UPLOAD_BYTES) {
      return yield* Effect.fail(jsonResponse({ error: "FileTooLarge" }, 413));
    }

    const digestBuffer = yield* Effect.promise(() =>
      crypto.subtle.digest("SHA-256", bytes)
    );

    const sha256 = Hex.encode(new Uint8Array(digestBuffer));
    const safeName = safeStorageFilename(body.filename);

    const r2Key = `archive/${body.profileId}/${body.documentDate.slice(0, 7)}/${sha256.slice(0, 12)}-${safeName}`;

    const contentType = storedContentTypeOf(
      optionalTrimmed(body.contentType) ?? "application/pdf"
    );

    const rawSourceRef = optionalTrimmed(body.sourceRef);

    const sourceRef =
      rawSourceRef === null ? null : rawSourceRef.slice(0, 1024);

    const transactionId = optionalTrimmed(body.transactionId);
    const amount = optionalAmountOf(body);

    return {
      amountCurrency: amount.amountCurrency,
      amountMinor: amount.amountMinor,
      bytes,
      contentType,
      documentDate: body.documentDate,
      documentType: body.documentType ?? "invoice",
      profileId: body.profileId,
      r2Key,
      safeName,
      sha256,
      source: body.source ?? "upload",
      sourceRef,
      transactionId,
    };
  });

const CLEAR_NEEDS_HUMAN_SQL =
  "DELETE FROM invoice_needs_human WHERE profile_id = ? AND transaction_id = ?";

const attachExistingUpload = (
  bindings: LiveBindings,
  upload: PreparedUpload,
  existing: ExistingUploadRow
): Effect.Effect<Response> =>
  Effect.gen(function* attachExisting() {
    if (upload.transactionId !== null && existing.transaction_id === null) {
      const attachResult = yield* Effect.gen(function* updateExistingUpload() {
        const sql = yield* SqliteClient;

        yield* sql.execute(
          "UPDATE invoice_documents SET transaction_id = ? WHERE profile_id = ? AND id = ? AND transaction_id IS NULL",
          [upload.transactionId, upload.profileId, existing.id]
        );

        return yield* sql.execute(CLEAR_NEEDS_HUMAN_SQL, [
          upload.profileId,
          upload.transactionId,
        ]);
      }).pipe(Effect.provide(d1SqliteClientLayer(bindings.DB)), Effect.result);

      if (Result.isFailure(attachResult)) {
        return jsonResponse({ error: "InvoiceAttachFailed" }, 502);
      }
    }

    return jsonResponse(
      {
        documentId: existing.id,
        r2Key: existing.r2_key,
        sha256: upload.sha256,
        status: "existing",
      },
      200
    );
  });

const persistNewUpload = (
  bindings: LiveBindings,
  bucket: R2BucketLike,
  upload: PreparedUpload
): Effect.Effect<Response> =>
  Effect.gen(function* storeNewUpload() {
    const putResult = yield* Effect.tryPromise({
      catch: () => "BucketPutFailed" as const,
      try: () =>
        bucket.put(upload.r2Key, upload.bytes, {
          httpMetadata: { contentType: upload.contentType },
        }),
    }).pipe(Effect.result);

    if (Result.isFailure(putResult)) {
      return jsonResponse({ error: "InvoiceStorageUnavailable" }, 502);
    }

    const documentId = `doc-${upload.profileId.slice(-12)}-${upload.sha256.slice(0, 24)}`;
    const now = yield* Clock.currentTimeMillis;

    const insertResult = yield* Effect.gen(function* storeUploadedInvoice() {
      const sql = yield* SqliteClient;

      yield* sql.execute(
        "INSERT INTO invoice_documents (id, profile_id, transaction_id, vendor_payee_id, document_type, document_date, amount_minor, amount_currency, original_filename, content_type, size_bytes, sha256, r2_key, source, source_ref, archive_state, archive_target_id, archive_file_id, archived_at, archive_failure_reason, created_at) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unarchived', NULL, NULL, NULL, NULL, ?)",
        [
          documentId,
          upload.profileId,
          upload.transactionId,
          upload.documentType,
          upload.documentDate,
          upload.amountMinor,
          upload.amountCurrency,
          upload.safeName,
          upload.contentType,
          upload.bytes.byteLength,
          upload.sha256,
          upload.r2Key,
          upload.source,
          upload.sourceRef,
          now,
        ]
      );

      return yield* sql.execute(CLEAR_NEEDS_HUMAN_SQL, [
        upload.profileId,
        upload.transactionId,
      ]);
    }).pipe(Effect.provide(d1SqliteClientLayer(bindings.DB)), Effect.result);

    if (Result.isFailure(insertResult)) {
      return jsonResponse({ error: "InvoiceStoreUnavailable" }, 502);
    }

    return jsonResponse(
      {
        documentId,
        r2Key: upload.r2Key,
        sha256: upload.sha256,
        status: "stored",
      },
      200
    );
  });

const invoiceUploadResponse = (
  request: Request,
  bindings: LiveBindings
): Effect.Effect<Response> =>
  Effect.gen(function* handleInvoiceUpload() {
    const scope = yield* restCallerScopeOf(request, bindings).pipe(
      Effect.result
    );

    if (Result.isFailure(scope)) {
      return scope.failure;
    }

    const bucket = bindings.INVOICES_BUCKET;

    if (bucket === undefined) {
      return jsonResponse({ error: "InvoicesBucketNotConfigured" }, 503);
    }

    const prepared = yield* prepareInvoiceUpload(request).pipe(Effect.result);

    if (Result.isFailure(prepared)) {
      return prepared.failure;
    }

    const upload = prepared.success;

    if (!canWriteProfile(scope.success, upload.profileId)) {
      return forbiddenResponse();
    }

    const existingResult = yield* Effect.gen(function* checkExistingUpload() {
      const sql = yield* SqliteClient;

      return yield* sql.query(
        "SELECT id, r2_key, transaction_id FROM invoice_documents WHERE profile_id = ? AND sha256 = ?",
        [upload.profileId, upload.sha256],
        ExistingUploadRowSchema
      );
    }).pipe(Effect.provide(d1SqliteClientLayer(bindings.DB)), Effect.result);

    if (Result.isFailure(existingResult)) {
      return jsonResponse({ error: "InvoiceStoreUnavailable" }, 502);
    }

    const existing = existingResult.success.at(0);

    if (existing !== undefined) {
      return yield* attachExistingUpload(bindings, upload, existing);
    }

    return yield* persistNewUpload(bindings, bucket, upload);
  });

const decodeFlagResearch = Schema.decodeEffect(
  Schema.fromJsonString(FlagResearchRequestSchema)
);

const decodeResolveResearch = Schema.decodeEffect(
  Schema.fromJsonString(ResolveResearchRequestSchema)
);

const decodeUpsertSubscription = Schema.decodeEffect(
  Schema.fromJsonString(UpsertSubscriptionRequestSchema)
);

const decodeNeedsHuman = Schema.decodeEffect(
  Schema.fromJsonString(NeedsHumanRequestSchema)
);

const decodeCreateTaxObligation = Schema.decodeEffect(
  Schema.fromJsonString(CreateManualTaxObligationRequestSchema)
);

const decodeAllocateTaxPayment = Schema.decodeEffect(
  Schema.fromJsonString(AllocateTaxPaymentRequestSchema)
);

const decodeSpendingOverride = Schema.decodeEffect(
  Schema.fromJsonString(SpendingOverrideRequestSchema)
);

const decodeBulkHmrcClassify = Schema.decodeEffect(
  Schema.fromJsonString(BulkHmrcClassifyRequestSchema)
);

type ResearchWork<Body> = Effect.Effect<
  Body,
  ResearchFailure,
  SqliteClient | SecureRandom.SecureRandom
>;

const researchBodyOf = <Body, DecodeError>(
  request: Request,
  decode: (text: string) => Effect.Effect<Body, DecodeError>
): Effect.Effect<Option.Option<Body>> =>
  Effect.gen(function* readResearchBody() {
    const bodyText = yield* Effect.tryPromise({
      catch: () => "BodyReadFailed" as const,
      try: () => request.text(),
    }).pipe(Effect.result);

    if (Result.isFailure(bodyText)) {
      return Option.none();
    }

    const decoded = yield* decode(bodyText.success).pipe(Effect.result);

    return Result.isFailure(decoded)
      ? Option.none()
      : Option.some(decoded.success);
  });

const researchResponse = <Body extends LiveJsonBody>(
  bindings: LiveBindings,
  work: ResearchWork<Body>
): Effect.Effect<Response> =>
  work.pipe(
    Effect.provide(
      Layer.mergeAll(
        d1SqliteClientLayer(bindings.DB),
        SecureRandom.layerWebCrypto
      )
    ),
    Effect.match({
      onFailure: (failure) =>
        jsonResponse({ error: failure.error }, failure.status),
      onSuccess: (body) => jsonResponse(body, 200),
    })
  );

const scopedResearchWork = <Body>(
  scope: RestCallerScope,
  touchedProfiles: ResearchWork<readonly string[]>,
  work: ResearchWork<Body>
): ResearchWork<Body> =>
  Effect.gen(function* checkResearchScope() {
    if (scope.kind === "member") {
      const profileIds = yield* touchedProfiles;

      if (!profileIds.every((id) => canWriteProfile(scope, id))) {
        return yield* Effect.fail(
          new ResearchFailure({ error: "Forbidden", status: 403 })
        );
      }
    }

    return yield* work;
  });

interface TransactionScopedRequest {
  readonly transactionId: string;
}

const touchedTransactionProfiles = (
  input: TransactionScopedRequest
): ResearchWork<readonly string[]> =>
  transactionProfileIdsOf([input.transactionId]);

const touchedNeedsHumanProfiles = (
  input: NeedsHumanRequest
): ResearchWork<readonly string[]> =>
  transactionProfileIdsOf(input.transactionIds);

const touchedBulkHmrcProfiles = (
  input: BulkHmrcClassifyRequest
): ResearchWork<readonly string[]> =>
  transactionProfileIdsOf(input.items.map((item) => item.transactionId));

const touchedSubscriptionProfiles = (
  input: UpsertSubscriptionRequest
): ResearchWork<readonly string[]> => Effect.succeed([input.profileId]);

const touchedTaxProfiles = (
  input: AllocateTaxPaymentRequest | CreateManualTaxObligationRequest
): ResearchWork<readonly string[]> => Effect.succeed([input.profileId]);

const researchPostResponse = <Input, DecodeError, Body extends LiveJsonBody>(
  request: Request,
  bindings: LiveBindings,
  decode: (text: string) => Effect.Effect<Input, DecodeError>,
  touchedProfilesOf: (input: Input) => ResearchWork<readonly string[]>,
  run: (input: Input) => ResearchWork<Body>
): Effect.Effect<Response> =>
  Effect.gen(function* handleResearchPost() {
    const scope = yield* restCallerScopeOf(request, bindings).pipe(
      Effect.result
    );

    if (Result.isFailure(scope)) {
      return scope.failure;
    }

    const body = yield* researchBodyOf(request, decode);

    if (Option.isNone(body)) {
      return jsonResponse({ error: "InvalidRequest" }, 400);
    }

    return yield* researchResponse(
      bindings,
      scopedResearchWork(
        scope.success,
        touchedProfilesOf(body.value),
        run(body.value)
      )
    );
  });

const pendingQueryOf = (
  scope: RestCallerScope,
  limit: number,
  profileId: string
): PendingResearchQuery => {
  const query = { limit, profileId: profileId.length === 0 ? null : profileId };

  return scope.kind === "ownerAll"
    ? query
    : { ...query, profileIds: [...scope.readable] };
};

const pendingResearchResponse = (
  request: Request,
  bindings: LiveBindings,
  url: URL
): Effect.Effect<Response> =>
  Effect.gen(function* handlePendingResearch() {
    const scope = yield* restCallerScopeOf(request, bindings).pipe(
      Effect.result
    );

    if (Result.isFailure(scope)) {
      return scope.failure;
    }

    const limit = pendingLimitOf(url.searchParams.get("limit"));

    if (Option.isNone(limit)) {
      return jsonResponse({ error: "InvalidRequest" }, 400);
    }

    const profileId = url.searchParams.get("profileId") ?? "";

    if (profileId.length > 0 && !canReadProfile(scope.success, profileId)) {
      return forbiddenResponse();
    }

    return yield* researchResponse(
      bindings,
      listPendingResearch(pendingQueryOf(scope.success, limit.value, profileId))
    );
  });

const taxProfileScopedResponse = <Body extends LiveJsonBody>(
  request: Request,
  bindings: LiveBindings,
  profileId: string,
  access: "read" | "write",
  work: ResearchWork<Body>
): Effect.Effect<Response> =>
  Effect.gen(function* handleTaxProfileRequest() {
    const scope = yield* restCallerScopeOf(request, bindings).pipe(
      Effect.result
    );

    if (Result.isFailure(scope)) {
      return scope.failure;
    }

    if (profileId.length === 0) {
      return jsonResponse({ error: "InvalidRequest" }, 400);
    }

    const allowed =
      access === "read"
        ? canReadProfile(scope.success, profileId)
        : canWriteProfile(scope.success, profileId);

    if (!allowed) {
      return forbiddenResponse();
    }

    return yield* researchResponse(bindings, work);
  });

const taxDeletePathPattern =
  /^\/app\/tax\/(?<target>obligations|allocations)\/(?<id>[^/]+)$/u;

const routeTaxDelete = (
  url: URL,
  request: Request,
  bindings: LiveBindings
): Effect.Effect<Response> | null => {
  const match = taxDeletePathPattern.exec(url.pathname);
  const target = match?.groups?.target;
  const id = match?.groups?.id;

  if (target === undefined || id === undefined) {
    return null;
  }

  const profileId = url.searchParams.get("profileId") ?? "";

  return taxProfileScopedResponse(
    request,
    bindings,
    profileId,
    "write",
    target === "obligations"
      ? deleteManualTaxObligation(profileId, id)
      : deleteTaxAllocation(profileId, id)
  ).pipe(Effect.ensuring(clearReadRpcCache));
};

const triageDismissPathPattern =
  /^\/app\/triage\/cases\/(?<id>[^/]+)\/dismiss$/u;

const tokensMatchConstantTime = (
  actual: string,
  expected: string
): boolean => {
  const encoder = new TextEncoder();
  const actualBytes = encoder.encode(actual);
  const expectedBytes = encoder.encode(expected);
  const length = Math.max(actualBytes.length, expectedBytes.length);
  let mismatch = actualBytes.length === expectedBytes.length ? 0 : 1;

  for (let index = 0; index < length; index += 1) {
    if (actualBytes[index] !== expectedBytes[index]) {
      mismatch += 1;
    }
  }

  return mismatch === 0;
};

const verifyTriageToken = (
  request: Request,
  bindings: LiveBindings
): Response | null => {
  const configured = bindings.TRIAGE_TOKEN?.trim() ?? "";

  if (configured.length === 0) {
    return jsonResponse({ error: "TriageTokenNotConfigured" }, 503);
  }

  const header = request.headers.get("authorization") ?? "";
  const prefix = "Bearer ";

  if (!header.startsWith(prefix)) {
    return jsonResponse({ error: "Unauthenticated" }, 401);
  }

  const provided = header.slice(prefix.length).trim();

  if (provided.length === 0 || !tokensMatchConstantTime(provided, configured)) {
    return jsonResponse({ error: "Unauthenticated" }, 401);
  }

  return null;
};

const triageScopedResponse = <Body extends LiveJsonBody>(
  request: Request,
  bindings: LiveBindings,
  work: ResearchWork<Body>
): Effect.Effect<Response> =>
  Effect.gen(function* handleTriageRequest() {
    const scope = yield* restCallerScopeOf(request, bindings).pipe(
      Effect.result
    );

    if (Result.isFailure(scope)) {
      return scope.failure;
    }

    const tokenError = verifyTriageToken(request, bindings);

    if (tokenError !== null) {
      return tokenError;
    }

    return yield* researchResponse(bindings, work);
  });

const decodePathSegment = (raw: string): string | null => {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
};

const routeTriageRequest = (
  url: URL,
  request: Request,
  bindings: LiveBindings
): Effect.Effect<Response> | null => {
  if (url.pathname === "/app/triage/cases" && request.method === "GET") {
    return triageScopedResponse(request, bindings, readTriageCases(url.origin));
  }

  if (request.method === "POST") {
    const match = triageDismissPathPattern.exec(url.pathname);
    const rawId = match?.groups?.id;

    if (rawId !== undefined) {
      const decoded = decodePathSegment(rawId);

      if (decoded === null) {
        return Effect.succeed(jsonResponse({ error: "InvalidCaseId" }, 400));
      }

      return triageScopedResponse(
        request,
        bindings,
        dismissTriageCase(decoded)
      ).pipe(Effect.ensuring(clearReadRpcCache));
    }
  }

  return null;
};

const routeTaxRequest = (
  url: URL,
  request: Request,
  bindings: LiveBindings
): Effect.Effect<Response> | null => {
  if (url.pathname === "/app/tax/overview" && request.method === "GET") {
    const profileId = url.searchParams.get("profileId") ?? "";

    return taxProfileScopedResponse(
      request,
      bindings,
      profileId,
      "read",
      readTaxOverview(profileId)
    );
  }

  if (request.method === "DELETE") {
    return routeTaxDelete(url, request, bindings);
  }

  return null;
};

const scheduledFreeAgentSync = (
  bindings: LiveBindings,
  secrets: OAuthSecrets
) =>
  runFreeAgentSync(bindings, secrets).pipe(
    Effect.matchEffect({
      onFailure: (failure) =>
        Effect.logWarning("Scheduled FreeAgent sync failed", failure._tag),
      onSuccess: (summary) =>
        Effect.logInfo(
          "Scheduled FreeAgent sync finished",
          summary.inserted + summary.updated + summary.removed
        ),
    }),
    Effect.exit,
    Effect.asVoid,
    Effect.ensuring(clearReadRpcCache)
  );

const scheduledWiseSync = (bindings: LiveBindings, wiseToken: string) =>
  runWiseSync(bindings, wiseToken).pipe(
    Effect.matchEffect({
      onFailure: (failure) =>
        Effect.logWarning("Scheduled Wise sync failed", failure._tag),
      onSuccess: (summary) =>
        Effect.logInfo("Scheduled Wise sync finished", summary.totalInserted),
    }),
    Effect.exit,
    Effect.asVoid,
    Effect.ensuring(clearReadRpcCache)
  );

const scheduledPriceSync = (bindings: LiveBindings) =>
  runPriceSync(bindings).pipe(
    Effect.matchEffect({
      onFailure: (failure) =>
        Effect.logWarning("Scheduled price refresh failed", failure._tag),
      onSuccess: (summary) =>
        Effect.logInfo("Scheduled price refresh finished", summary.updated),
    }),
    Effect.exit,
    Effect.asVoid,
    Effect.ensuring(clearReadRpcCache)
  );

const scheduledDriveMirror = (
  bindings: LiveBindings,
  bucket: R2BucketLike,
  secrets: OAuthSecrets
) =>
  runDriveMirror(bindings, bucket, secrets).pipe(
    Effect.matchEffect({
      onFailure: (failure) =>
        Effect.logWarning("Scheduled Drive mirror failed", failure._tag),
      onSuccess: (summary) =>
        Effect.logInfo("Scheduled Drive mirror finished", summary.archived),
    }),
    Effect.exit,
    Effect.asVoid,
    Effect.ensuring(clearReadRpcCache)
  );

const logJevSummary = (summary: CategorizeD1Summary): Effect.Effect<void> => {
  if (summary.totalFailures === 0) {
    return Effect.logInfo(
      "Scheduled Jev sort finished",
      summary.totalCategorized
    );
  }

  const failedProfiles = summary.profiles.filter(
    (profile) => profile.failures > 0
  );

  return Effect.logWarning("Scheduled Jev sort had failed batches", {
    categorized: summary.totalCategorized,
    failedBatches: summary.totalFailures,
    failedProfiles: failedProfiles.length,
    profiles: summary.profiles.length,
  });
};

const scheduledCategorize = (
  bindings: LiveBindings,
  config: OpenRouterConfig
) =>
  runCategorize(bindings, config, { limitPerProfile: 50 }).pipe(
    Effect.matchEffect({
      onFailure: (failure) =>
        Effect.logWarning("Scheduled Jev sort failed", failure._tag),
      onSuccess: logJevSummary,
    }),
    Effect.exit,
    Effect.asVoid,
    Effect.ensuring(clearReadRpcCache)
  );

const categorizeAfterWiseSync = (
  pathname: string,
  response: Response,
  bindings: LiveBindings,
  ctx: ExecutionContextLike
): void => {
  if (pathname !== "/app/sync/wise" || response.status !== 200) {
    return;
  }

  const openRouterConfig = openRouterConfigOf(bindings);

  if (openRouterConfig !== undefined) {
    ctx.waitUntil(
      Effect.runPromise(scheduledCategorize(bindings, openRouterConfig))
    );
  }
};

const scheduledBankWork = (bindings: LiveBindings): Effect.Effect<void> =>
  Effect.gen(function* runScheduledBankWork() {
    const wiseToken = wiseTokenOf(bindings);

    if (wiseToken !== undefined) {
      yield* scheduledWiseSync(bindings, wiseToken);
    }

    const freeAgentSecrets = freeAgentSecretsOf(bindings);

    if (freeAgentSecrets !== undefined) {
      yield* scheduledFreeAgentSync(bindings, freeAgentSecrets);
    }

    const openRouterConfig = openRouterConfigOf(bindings);

    if (openRouterConfig !== undefined) {
      yield* scheduledCategorize(bindings, openRouterConfig);
    }
  });

const routePostSync = (
  pathname: string,
  request: Request,
  bindings: LiveBindings
): Effect.Effect<Response> | null => {
  if (pathname === "/app/sync/wise") {
    return syncWiseResponse(request, bindings);
  }

  if (pathname === "/app/sync/prices") {
    return syncPricesResponse(request, bindings);
  }

  if (pathname === "/app/sync/freeagent") {
    return syncFreeAgentResponse(request, bindings);
  }

  if (pathname === "/app/sync/categorize") {
    return syncCategorizeResponse(request, bindings);
  }

  if (pathname === "/app/sync/invoices/auto-match") {
    return syncAutoMatchResponse(request, bindings);
  }

  if (pathname === "/app/sync/invoices/drive") {
    return syncDriveResponse(request, bindings);
  }

  if (pathname === "/app/sync/invoices/freeagent-backfill") {
    return syncFreeAgentBackfillResponse(request, bindings);
  }

  return null;
};

const routePostResearch = (
  pathname: string,
  request: Request,
  bindings: LiveBindings
): Effect.Effect<Response> | null => {
  if (pathname === "/app/research/flag") {
    return researchPostResponse(
      request,
      bindings,
      decodeFlagResearch,
      touchedTransactionProfiles,
      flagResearch
    );
  }

  if (pathname === "/app/research/resolve") {
    return researchPostResponse(
      request,
      bindings,
      decodeResolveResearch,
      touchedTransactionProfiles,
      resolveResearch
    );
  }

  if (pathname === "/app/subscriptions/upsert") {
    return researchPostResponse(
      request,
      bindings,
      decodeUpsertSubscription,
      touchedSubscriptionProfiles,
      upsertSubscription
    );
  }

  if (pathname === "/app/invoices/needs-human") {
    return researchPostResponse(
      request,
      bindings,
      decodeNeedsHuman,
      touchedNeedsHumanProfiles,
      writeNeedsHuman
    );
  }

  if (pathname === "/app/transactions/spending-override") {
    return researchPostResponse(
      request,
      bindings,
      decodeSpendingOverride,
      touchedTransactionProfiles,
      setSpendingOverride
    );
  }

  if (pathname === "/app/tax/obligations") {
    return researchPostResponse(
      request,
      bindings,
      decodeCreateTaxObligation,
      touchedTaxProfiles,
      createManualTaxObligation
    );
  }

  if (pathname === "/app/tax/allocations") {
    return researchPostResponse(
      request,
      bindings,
      decodeAllocateTaxPayment,
      touchedTaxProfiles,
      allocateTaxPayment
    );
  }

  if (pathname === "/app/transactions/hmrc-classify") {
    return researchPostResponse(
      request,
      bindings,
      decodeBulkHmrcClassify,
      touchedBulkHmrcProfiles,
      bulkHmrcClassify
    );
  }

  return null;
};

export default {
  // @effect-diagnostics-next-line asyncFunction:off -- Cloudflare Worker fetch boundary returns a Promise.
  async fetch(
    request: Request,
    env: LiveEnv,
    ctx: ExecutionContextLike
  ): Promise<Response> {
    const decoded = decodeLiveEnv(env);

    if (Option.isNone(decoded)) {
      return new Response("Live Worker bindings missing", { status: 500 });
    }

    const bindings = decoded.value;
    const url = new URL(request.url);

    rememberEdgeOrigin(url.origin);

    if (url.pathname.startsWith("/__pecunia-rpc-cache/")) {
      return new Response("Not found", { status: 404 });
    }

    if (url.pathname === "/") {
      return Response.redirect(new URL("/app", url), 302);
    }

    if (url.pathname === "/app/rpc" || url.pathname.startsWith("/app/rpc/")) {
      return await Effect.runPromise(answerRpc(request, bindings));
    }

    if (request.method === "POST") {
      const syncEffect =
        routePostSync(url.pathname, request, bindings) ??
        routePostResearch(url.pathname, request, bindings);

      if (syncEffect !== null) {
        const response = await Effect.runPromise(
          syncEffect.pipe(Effect.ensuring(clearReadRpcCache))
        );

        categorizeAfterWiseSync(url.pathname, response, bindings, ctx);

        return response;
      }

      if (url.pathname === "/app/invoices/upload") {
        return await Effect.runPromise(
          invoiceUploadResponse(request, bindings).pipe(
            Effect.ensuring(clearReadRpcCache)
          )
        );
      }
    }

    if (url.pathname === "/app/research/pending" && request.method === "GET") {
      return await Effect.runPromise(
        pendingResearchResponse(request, bindings, url)
      );
    }

    const taxEffect = routeTaxRequest(url, request, bindings);

    if (taxEffect !== null) {
      return await Effect.runPromise(taxEffect);
    }

    const triageEffect = routeTriageRequest(url, request, bindings);

    if (triageEffect !== null) {
      return await Effect.runPromise(triageEffect);
    }

    const invoiceFileId = invoiceFileIdFrom(url.pathname);

    if (invoiceFileId !== null && request.method === "GET") {
      return await Effect.runPromise(
        invoiceFileResponse(request, bindings, invoiceFileId)
      );
    }

    const assetResponse = await bindings.ASSETS.fetch(request);

    if (url.pathname.startsWith("/assets/") && assetResponse.status === 200) {
      const headers = new Headers(assetResponse.headers);

      headers.set("Cache-Control", "public, max-age=31536000, immutable");

      return new Response(assetResponse.body, {
        headers,
        status: assetResponse.status,
        statusText: assetResponse.statusText,
      });
    }

    return assetResponse;
  },

  scheduled(
    _controller: ScheduledControllerLike,
    env: LiveEnv,
    ctx: ExecutionContextLike
  ): void {
    const decoded = decodeLiveEnv(env);

    if (Option.isNone(decoded)) {
      return;
    }

    const bindings = decoded.value;

    ctx.waitUntil(Effect.runPromise(scheduledPriceSync(bindings)));

    ctx.waitUntil(Effect.runPromise(scheduledBankWork(bindings)));

    const bucket = bindings.INVOICES_BUCKET;
    const driveSecrets = driveSecretsOf(bindings);

    if (bucket !== undefined && driveSecrets !== undefined) {
      ctx.waitUntil(
        Effect.runPromise(scheduledDriveMirror(bindings, bucket, driveSecrets))
      );
    }
  },
};
