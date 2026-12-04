import { JwksCache, verifyAccess } from "@pecunia/access";
import { pecuniaRpcWebHandler } from "@pecunia/api/rpc-handler";
import { syncWiseToD1 } from "@pecunia/bank-sync/d1";
import type { WiseD1SyncSummary } from "@pecunia/bank-sync/d1";
import { eventFlags, Flags } from "@pecunia/core/flags";
import { d1SqliteClientLayer } from "@pecunia/database/sqlite-client";
import type { D1DatabaseLike } from "@pecunia/database/sqlite-client";
import {
  Effect,
  Layer,
  Option,
  Predicate,
  Redacted,
  Result,
  Schema,
} from "effect";
import { FetchHttpClient } from "effect/http";

interface FetcherLike {
  readonly fetch: (request: Request) => Promise<Response>;
}

interface LiveEnv {
  readonly ACCESS_AUDIENCE: string;
  readonly ACCESS_TEAM_DOMAIN: string;
  readonly ASSETS: FetcherLike;
  readonly DB: D1DatabaseLike;
  readonly OWNER_EMAILS?: string;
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

const LiveBindingsSchema = Schema.Struct({
  ACCESS_AUDIENCE: Schema.NonEmptyString,
  ACCESS_TEAM_DOMAIN: Schema.NonEmptyString,
  ASSETS: Schema.declare<FetcherLike>(isFetcher),
  DB: Schema.declare<D1DatabaseLike>(isD1Database),
  OWNER_EMAILS: Schema.optional(Schema.String),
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

const wiseTokenOf = (bindings: LiveBindings): string | undefined => {
  const token = bindings.WISE_API_TOKEN?.trim() ?? "";

  return token.length > 0 ? token : undefined;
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

type LiveJsonBody = LiveErrorBody | SanitizedWiseSyncSummary;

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

const jsonResponse = (body: LiveJsonBody, status: number): Response =>
  Response.json(body, { status });

const syncWiseResponse = (
  request: Request,
  bindings: LiveBindings
): Effect.Effect<Response> =>
  Effect.gen(function* handleWiseSync() {
    const accessToken = extractAccessToken(request);

    if (accessToken === undefined) {
      return jsonResponse({ error: "Unauthenticated", reason: "missing" }, 401);
    }

    const settings = accessSettingsOf(bindings);

    const jwksLayer = JwksCache.layer.pipe(
      Layer.provide(FetchHttpClient.layer)
    );

    const verified = yield* verifyAccess(accessToken, settings).pipe(
      Effect.provide(jwksLayer),
      Effect.result
    );

    if (Result.isFailure(verified)) {
      return jsonResponse(
        { error: "Unauthenticated", reason: verified.failure.reason },
        401
      );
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

const scheduledWiseSync = (bindings: LiveBindings, wiseToken: string) =>
  runWiseSync(bindings, wiseToken).pipe(
    Effect.matchEffect({
      onFailure: (failure) =>
        Effect.logWarning("Scheduled Wise sync failed", failure._tag),
      onSuccess: (summary) =>
        Effect.logInfo("Scheduled Wise sync finished", summary.totalInserted),
    }),
    Effect.exit,
    Effect.asVoid
  );

export default {
  // @effect-diagnostics-next-line asyncFunction:off -- Cloudflare Worker fetch boundary returns a Promise.
  async fetch(request: Request, env: LiveEnv): Promise<Response> {
    const decoded = decodeLiveEnv(env);

    if (Option.isNone(decoded)) {
      return new Response("Live Worker bindings missing", { status: 500 });
    }

    const bindings = decoded.value;
    const url = new URL(request.url);

    if (url.pathname === "/") {
      return Response.redirect(new URL("/app", url), 302);
    }

    if (url.pathname === "/app/rpc" || url.pathname.startsWith("/app/rpc/")) {
      const rpc = pecuniaRpcWebHandler(
        d1SqliteClientLayer(bindings.DB),
        Flags.defaults(eventFlags),
        { access: accessSettingsOf(bindings) }
      );

      try {
        return await rpc.handler(rewriteBrowserRpc(request));
      } finally {
        await rpc.dispose();
      }
    }

    if (url.pathname === "/app/sync/wise" && request.method === "POST") {
      return await Effect.runPromise(syncWiseResponse(request, bindings));
    }

    return await bindings.ASSETS.fetch(request);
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

    const wiseToken = wiseTokenOf(decoded.value);

    if (wiseToken === undefined) {
      return;
    }

    ctx.waitUntil(
      Effect.runPromise(scheduledWiseSync(decoded.value, wiseToken))
    );
  },
};
