import { SqliteClient } from "@pecunia/database/sqlite-client";
import type {
  SqliteClientError,
  SqliteRunResult,
  SqlValue,
} from "@pecunia/database/sqlite-client";
import { Clock, DateTime, Effect, Option, Redacted, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import { ProviderUnavailable } from "./provider-unavailable.js";
import { StoreUnavailable } from "./store-unavailable.js";
import {
  decimalToMinorUnits,
  fetchWiseActivitiesPage,
  fetchWiseBalances,
  fetchWiseProfiles,
  wiseApiBaseUrl,
  WiseProfileKindSchema,
} from "./wise-live.js";
import type {
  WiseActivitiesPage,
  WiseActivitiesRequest,
  WiseBalance,
  WiseLiveConfig,
  WiseNormalizedActivity,
  WiseProfile,
} from "./wise-live.js";

export interface WiseD1SyncOptions {
  readonly baseCurrency?: string;
  readonly config: WiseLiveConfig;
  readonly locale?: string;
  readonly maxPagesPerProfile?: number;
  readonly ownerEmail?: string;
  readonly ownerEmails?: readonly string[];
  readonly since?: string;
  readonly timezone?: string;
  readonly until?: string;
}

const CountSchema = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

export const WiseD1SyncProfileSummarySchema = Schema.Struct({
  accountsSynced: CountSchema,
  duplicates: CountSchema,
  inserted: CountSchema,
  kind: WiseProfileKindSchema,
  name: Schema.String,
  pagesFetched: CountSchema,
  profileId: Schema.String,
  skipped: CountSchema,
  wiseProfileId: Schema.Int,
});

export type WiseD1SyncProfileSummary =
  typeof WiseD1SyncProfileSummarySchema.Type;

export const WiseD1SyncSummarySchema = Schema.Struct({
  profiles: Schema.Array(WiseD1SyncProfileSummarySchema),
  totalAccounts: CountSchema,
  totalDuplicates: CountSchema,
  totalInserted: CountSchema,
  totalSkipped: CountSchema,
});

export type WiseD1SyncSummary = typeof WiseD1SyncSummarySchema.Type;

export const wiseD1DefaultMaxPagesPerProfile = 20;

const foreignMinorLimit = 1_000_000_000_000;

const RATE_DECIMALS = 12;

const updateProfileNameSql = "UPDATE profiles SET name = ? WHERE id = ?";

const ProfileRowSchema = Schema.Struct({
  base_currency: Schema.String,
  name: Schema.String,
});

const IdRowSchema = Schema.Struct({ id: Schema.String });

const WiseRatesSchema = Schema.Array(
  Schema.Struct({
    rate: Schema.Number,
    source: Schema.NonEmptyString,
    target: Schema.NonEmptyString,
    time: Schema.optionalKey(Schema.String),
  })
);

const decodeWiseRates = HttpClientResponse.schemaBodyJson(WiseRatesSchema);

const RATE_LIMIT = 1e300;

const dateOnlyPattern = /^\d{4}-\d{2}-\d{2}$/u;

const trailingSlashes = /\/+$/u;

interface StoredProfile {
  readonly baseCurrency: string;
  readonly name: string;
  readonly profileId: string;
}

interface AccountSpec {
  readonly currency: string | null;
  readonly externalId: string;
  readonly idSeed: string;
  readonly label: string;
}

interface StoredAccount {
  readonly currency: string | null;
  readonly id: string;
}

interface RatePair {
  readonly source: string;
  readonly target: string;
}

interface SyncedProfile {
  readonly ratePairs: readonly RatePair[];
  readonly summary: WiseD1SyncProfileSummary;
}

interface Booking {
  readonly baseMinor: number;
  readonly rate: number | null;
  readonly rateAsOf: string | null;
}

type ActivityOutcome = "duplicate" | "inserted" | "skipped";

const skippedOutcome: ActivityOutcome = "skipped";

const writtenOutcome = (changes: number): ActivityOutcome =>
  changes > 0 ? "inserted" : "duplicate";

interface Tally {
  duplicates: number;
  inserted: number;
  skipped: number;
}

const causeText = (error: SqliteClientError): string =>
  error.cause instanceof Error ? error.cause.message : "unknown error";

const storeFailed = (error: SqliteClientError): StoreUnavailable =>
  new StoreUnavailable({
    reason: `Wise sync could not ${error.operation} D1: ${causeText(error)}`,
  });

const execute = (
  sql: string,
  params: readonly SqlValue[]
): Effect.Effect<SqliteRunResult, StoreUnavailable, SqliteClient> =>
  Effect.gen(function* executeSql() {
    const client = yield* SqliteClient;

    return yield* Effect.mapError(client.execute(sql, params), storeFailed);
  });

const query = <Row>(
  sql: string,
  params: readonly SqlValue[],
  rowSchema: Schema.Decoder<Row>
): Effect.Effect<readonly Row[], StoreUnavailable, SqliteClient> =>
  Effect.gen(function* querySql() {
    const client = yield* SqliteClient;

    return yield* Effect.mapError(
      client.query(sql, params, rowSchema),
      storeFailed
    );
  });

const WISE_ENTITY_EPOCH_MS = 1_700_000_000_000;

const UUID_TIMESTAMP_BYTES = 6;

const UUID_SEED_BYTES = 10;

const textEncoder = new TextEncoder();

const hexOf = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

const uuidTimestampOf = (millis: number): bigint =>
  Number.isFinite(millis)
    ? BigInt(Math.max(0, Math.trunc(millis))) % 2n ** 48n
    : 0n;

const deterministicUuidV7 = (
  timestampMillis: number,
  seed: string
): Effect.Effect<string> =>
  Effect.gen(function* makeDeterministicUuidV7() {
    const digest = yield* Effect.promise(() =>
      globalThis.crypto.subtle.digest("SHA-256", textEncoder.encode(seed))
    );

    const bytes = new Uint8Array(16);

    bytes.set(new Uint8Array(digest, 0, UUID_SEED_BYTES), UUID_TIMESTAMP_BYTES);

    const stamp = uuidTimestampOf(timestampMillis);

    for (let index = 0; index < UUID_TIMESTAMP_BYTES; index += 1) {
      bytes[index] = Number(
        (stamp / 2n ** BigInt(8 * (UUID_TIMESTAMP_BYTES - 1 - index))) % 256n
      );
    }

    bytes[6] = ((bytes[6] ?? 0) % 16) + 0x70;
    bytes[8] = ((bytes[8] ?? 0) % 64) + 0x80;

    const hex = hexOf(bytes);

    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  });

const profileIdOf = (profile: WiseProfile): Effect.Effect<string> =>
  deterministicUuidV7(WISE_ENTITY_EPOCH_MS, `wise-profile:${profile.id}`);

const fallbackProfileNameOf = (profile: WiseProfile): string =>
  `Wise ${profile.kind} ${profile.id}`;

const nameCandidatesOf = (profile: WiseProfile): readonly string[] => {
  const trimmed = profile.name.trim();
  const name = trimmed === "" ? fallbackProfileNameOf(profile) : trimmed;

  return [name, `${name} (${profile.kind})`, `${name} (Wise ${profile.id})`];
};

const freeProfileName = (
  profile: WiseProfile,
  profileId: string
): Effect.Effect<string, StoreUnavailable, SqliteClient> =>
  Effect.gen(function* freeName() {
    for (const candidate of nameCandidatesOf(profile)) {
      const taken = yield* query(
        "SELECT id FROM profiles WHERE name = ? AND id <> ?",
        [candidate, profileId],
        IdRowSchema
      );

      if (taken.length === 0) {
        return candidate;
      }
    }

    return yield* new StoreUnavailable({
      reason: `Wise profile ${profile.id} has no free profile name in D1`,
    });
  });

const ensureProfile = (
  profile: WiseProfile,
  baseCurrency: string,
  now: number
): Effect.Effect<StoredProfile, StoreUnavailable, SqliteClient> =>
  Effect.gen(function* ensureStoredProfile() {
    const profileId = yield* profileIdOf(profile);

    const [current] = yield* query(
      "SELECT base_currency, name FROM profiles WHERE id = ?",
      [profileId],
      ProfileRowSchema
    );

    if (current === undefined) {
      const name = yield* freeProfileName(profile, profileId);

      yield* execute(
        "INSERT INTO profiles (id, kind, name, base_currency, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING",
        [profileId, profile.kind, name, baseCurrency, now]
      );

      return { baseCurrency, name, profileId };
    }

    const keepsName =
      current.name !== fallbackProfileNameOf(profile) ||
      profile.name.trim() === "";

    if (keepsName) {
      return {
        baseCurrency: current.base_currency,
        name: current.name,
        profileId,
      };
    }

    const name = yield* freeProfileName(profile, profileId);

    yield* execute(updateProfileNameSql, [name, profileId]);

    return { baseCurrency: current.base_currency, name, profileId };
  });

const ownerEmailsOf = (options: WiseD1SyncOptions): readonly string[] => {
  const listed = [options.ownerEmail ?? "", ...(options.ownerEmails ?? [])];

  const normalized = listed.flatMap((email) => {
    const trimmed = email.trim().toLowerCase();

    return trimmed === "" ? [] : [trimmed];
  });

  return [...new Set(normalized)];
};

const ensureOwners = (
  profileId: string,
  ownerEmails: readonly string[],
  now: number
): Effect.Effect<void, StoreUnavailable, SqliteClient> =>
  Effect.gen(function* ensureOwnerMembers() {
    for (const email of ownerEmails) {
      const memberId = yield* deterministicUuidV7(
        WISE_ENTITY_EPOCH_MS,
        `wise-member:${profileId}:${email}`
      );

      yield* execute(
        "INSERT INTO members (id, profile_id, email, role, created_at) VALUES (?, ?, ?, 'owner', ?) ON CONFLICT DO NOTHING",
        [memberId, profileId, email, now]
      );
    }
  });

const balanceLabelOf = (balance: WiseBalance): string =>
  balance.name !== null && balance.name.length > 0
    ? `Wise ${balance.name} (${balance.currency})`
    : `Wise ${balance.currency}`;

const accountSpecsOf = (
  profile: WiseProfile,
  balances: readonly WiseBalance[]
): readonly AccountSpec[] =>
  balances.length === 0
    ? [
        {
          currency: null,
          externalId: `wise-profile-${profile.id}`,
          idSeed: `wise-account:${profile.id}:default`,
          label: "Wise",
        },
      ]
    : balances.map((balance) => ({
        currency: balance.currency,
        externalId: `wise-balance-${balance.balanceId}`,
        idSeed: `wise-account:${profile.id}:${balance.balanceId}`,
        label: balanceLabelOf(balance),
      }));

const ensureAccount = (
  profileId: string,
  spec: AccountSpec,
  now: number
): Effect.Effect<StoredAccount, StoreUnavailable, SqliteClient> =>
  Effect.gen(function* ensureStoredAccount() {
    const accountId = yield* deterministicUuidV7(
      WISE_ENTITY_EPOCH_MS,
      spec.idSeed
    );

    yield* execute(
      "INSERT INTO provider_accounts (id, profile_id, provider_id, external_id, kind, label, last_synced_at, created_at) VALUES (?, ?, 'wise', ?, 'bank', ?, ?, ?) ON CONFLICT DO NOTHING",
      [accountId, profileId, spec.externalId, spec.label, now, now]
    );

    const [stored] = yield* query(
      "SELECT id FROM provider_accounts WHERE profile_id = ? AND provider_id = 'wise' AND external_id = ?",
      [profileId, spec.externalId],
      IdRowSchema
    );

    if (stored === undefined) {
      return yield* new StoreUnavailable({
        reason: `Wise account ${spec.externalId} was not stored in D1`,
      });
    }

    return { currency: spec.currency, id: stored.id };
  });

const accountIdFor = (
  accounts: readonly StoredAccount[],
  primary: StoredAccount,
  activity: WiseNormalizedActivity,
  baseCurrency: string
): string => {
  const wanted = [
    activity.sourceAmount.currency,
    activity.baseAmount?.currency,
    baseCurrency,
  ];

  for (const currency of wanted) {
    const match = accounts.find((account) => account.currency === currency);

    if (match !== undefined) {
      return match.id;
    }
  }

  return primary.id;
};

const unitOf = (currency: string): Option.Option<number> =>
  decimalToMinorUnits(1, currency);

const bookingOf = (
  activity: WiseNormalizedActivity,
  baseCurrency: string
): Option.Option<Booking> => {
  const source = activity.sourceAmount;
  const base = activity.baseAmount;

  if (source.currency === baseCurrency) {
    return Option.some({
      baseMinor: source.minor,
      rate: null,
      rateAsOf: null,
    });
  }

  if (
    base === null ||
    base.currency !== baseCurrency ||
    source.minor === 0 ||
    base.minor === 0 ||
    source.minor > foreignMinorLimit ||
    base.minor > foreignMinorLimit
  ) {
    return Option.none();
  }

  const sourceUnit = unitOf(source.currency);

  const baseUnit = unitOf(baseCurrency);

  if (Option.isNone(sourceUnit) || Option.isNone(baseUnit)) {
    return Option.none();
  }

  const rate =
    (base.minor * sourceUnit.value) / (source.minor * baseUnit.value);

  return Option.some({
    baseMinor: base.minor,
    rate: Number(rate.toFixed(RATE_DECIMALS)),
    rateAsOf: activity.occurredOn,
  });
};

const occurredAtOf = (activity: WiseNormalizedActivity): number =>
  Option.match(DateTime.make(activity.occurredAt), {
    onNone: () => Date.parse(`${activity.occurredOn}T12:00:00.000Z`),
    onSome: DateTime.toEpochMillis,
  });

const directionOf = (
  activity: WiseNormalizedActivity
): "in" | "neutral" | "out" =>
  activity.sourceAmount.minor === 0
    ? "neutral"
    : activity.sourceAmount.direction;

const syncActivity = (
  wiseProfileId: number,
  stored: StoredProfile,
  accountId: string,
  activity: WiseNormalizedActivity,
  now: number
): Effect.Effect<ActivityOutcome, StoreUnavailable, SqliteClient> =>
  Effect.gen(function* syncStoredActivity() {
    const booking = bookingOf(activity, stored.baseCurrency);

    if (activity.status === "skipped" || Option.isNone(booking)) {
      return skippedOutcome;
    }

    const merchant =
      activity.merchant === "" ? activity.description : activity.merchant;

    const occurredAt = occurredAtOf(activity);

    const transactionId = yield* deterministicUuidV7(
      occurredAt,
      `wise-txn:${wiseProfileId}:${activity.id}`
    );

    const outcome = yield* execute(
      `INSERT INTO transactions (
        id, profile_id, provider_account_id, external_id, status, direction,
        occurred_at, value_date, source_minor, source_currency,
        base_minor, base_currency, rate, rate_as_of, raw_merchant,
        raw_reference, raw_description, note, categorization, classification,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', 'none', 'none', ?, ?)
      ON CONFLICT DO NOTHING`,
      [
        transactionId,
        stored.profileId,
        accountId,
        `wise-activity-${activity.id}`,
        activity.status,
        directionOf(activity),
        occurredAt,
        activity.occurredOn,
        activity.sourceAmount.minor,
        activity.sourceAmount.currency,
        booking.value.baseMinor,
        stored.baseCurrency,
        booking.value.rate,
        booking.value.rateAsOf,
        merchant,
        "",
        activity.description,
        now,
        now,
      ]
    );

    return writtenOutcome(outcome.changes);
  });

const activitiesRequestOf = (
  profileId: number,
  cursor: string | null,
  options: WiseD1SyncOptions
): WiseActivitiesRequest => {
  const base: WiseActivitiesRequest = { cursor, profileId };

  const withSince =
    options.since === undefined ? base : { ...base, since: options.since };

  return options.until === undefined
    ? withSince
    : { ...withSince, until: options.until };
};

const record = (tally: Tally, outcome: ActivityOutcome): void => {
  if (outcome === "inserted") {
    tally.inserted += 1;
  } else if (outcome === "duplicate") {
    tally.duplicates += 1;
  } else {
    tally.skipped += 1;
  }
};

const rateCurrenciesAlwaysKept = ["GBP", "EUR"];

const ratePairsOf = (
  baseCurrency: string,
  accounts: readonly StoredAccount[]
): readonly RatePair[] => {
  const held = accounts.flatMap((account) =>
    account.currency === null ? [] : [account.currency]
  );

  const currencies = new Set([...held, ...rateCurrenciesAlwaysKept]);

  return [...currencies].flatMap((currency) =>
    currency === baseCurrency
      ? []
      : [{ source: currency, target: baseCurrency }]
  );
};

const rateUrlOf = (config: WiseLiveConfig, pair: RatePair): string => {
  const base = (config.baseUrl ?? wiseApiBaseUrl).replace(trailingSlashes, "");

  const url = new URL(`${base}/v1/rates`);

  url.searchParams.set("source", pair.source);

  url.searchParams.set("target", pair.target);

  return url.toString();
};

const utcDateOf = (millis: number): string =>
  DateTime.formatIso(DateTime.makeUnsafe(millis)).slice(0, 10);

const rateAsOf = (time: string | undefined, now: number): string => {
  const day = (time ?? "").slice(0, 10);

  return dateOnlyPattern.test(day) ? day : utcDateOf(now);
};

const roundedRateOf = (rate: number): Option.Option<number> => {
  if (!Number.isFinite(rate) || rate <= 0) {
    return Option.none();
  }

  const rounded = Number(rate.toFixed(RATE_DECIMALS));

  return rounded > 0 && rounded < RATE_LIMIT
    ? Option.some(rounded)
    : Option.none();
};

const rateUnavailable = (pair: RatePair, detail: string): ProviderUnavailable =>
  new ProviderUnavailable({
    reason: `Wise rate ${pair.source}->${pair.target}: ${detail}`,
  });

const fetchWiseRate = (
  config: WiseLiveConfig,
  pair: RatePair
): Effect.Effect<
  typeof WiseRatesSchema.Type,
  ProviderUnavailable,
  HttpClient.HttpClient
> =>
  Effect.gen(function* requestWiseRate() {
    const http = yield* HttpClient.HttpClient;

    const request = HttpClientRequest.get(rateUrlOf(config, pair)).pipe(
      HttpClientRequest.bearerToken(Redacted.value(config.token)),
      HttpClientRequest.setHeader("Accept", "application/json")
    );

    const response = yield* Effect.mapError(http.execute(request), () =>
      rateUnavailable(pair, "Wise could not be reached")
    );

    if (response.status < 200 || response.status > 299) {
      return yield* rateUnavailable(
        pair,
        `Wise answered with an error (HTTP ${response.status})`
      );
    }

    return yield* Effect.mapError(decodeWiseRates(response), () =>
      rateUnavailable(pair, "response does not match the expected schema")
    );
  });

const storeWiseRate = (
  config: WiseLiveConfig,
  pair: RatePair,
  now: number
): Effect.Effect<
  void,
  ProviderUnavailable | StoreUnavailable,
  HttpClient.HttpClient | SqliteClient
> =>
  Effect.gen(function* storeRate() {
    const rates = yield* fetchWiseRate(config, pair);

    const quoted = rates.find(
      (quote) =>
        quote.source.toUpperCase() === pair.source &&
        quote.target.toUpperCase() === pair.target
    );

    if (quoted === undefined) {
      return yield* rateUnavailable(pair, "Wise returned no rate for the pair");
    }

    const rate = roundedRateOf(quoted.rate);

    if (Option.isNone(rate)) {
      return yield* rateUnavailable(
        pair,
        "Wise returned no positive finite rate"
      );
    }

    return yield* execute(
      "INSERT INTO exchange_rates (base_currency, quote_currency, as_of, rate, fetched_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (base_currency, quote_currency, as_of) DO UPDATE SET rate = excluded.rate, fetched_at = excluded.fetched_at",
      [pair.source, pair.target, rateAsOf(quoted.time, now), rate.value, now]
    );
  });

const syncProfile = (
  options: WiseD1SyncOptions,
  profile: WiseProfile,
  now: number
): Effect.Effect<
  SyncedProfile,
  ProviderUnavailable | StoreUnavailable,
  HttpClient.HttpClient | SqliteClient
> =>
  Effect.gen(function* syncWiseProfile() {
    const stored = yield* ensureProfile(
      profile,
      options.baseCurrency ?? "EUR",
      now
    );

    yield* ensureOwners(stored.profileId, ownerEmailsOf(options), now);

    yield* execute(
      "INSERT INTO app_setting (id, locale, timezone, primary_profile_id, updated_at) VALUES (1, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING",
      [
        options.locale ?? "en-GB",
        options.timezone ?? "Europe/London",
        stored.profileId,
        now,
      ]
    );

    const balances = yield* fetchWiseBalances(options.config, profile.id);

    const accounts: StoredAccount[] = [];

    for (const spec of accountSpecsOf(profile, balances)) {
      accounts.push(yield* ensureAccount(stored.profileId, spec, now));
    }

    const [primary] = accounts;

    if (primary === undefined) {
      return yield* new StoreUnavailable({
        reason: `Wise profile ${profile.id} has no account in D1`,
      });
    }

    const maxPages =
      options.maxPagesPerProfile ?? wiseD1DefaultMaxPagesPerProfile;

    const seenCursors = new Set<string>();

    const tally: Tally = { duplicates: 0, inserted: 0, skipped: 0 };

    let cursor: string | null = null;

    let pagesFetched = 0;

    while (pagesFetched < maxPages) {
      const page: WiseActivitiesPage = yield* fetchWiseActivitiesPage(
        options.config,
        activitiesRequestOf(profile.id, cursor, options)
      );

      pagesFetched += 1;

      tally.skipped += page.unreadable.length;

      for (const activity of page.activities) {
        const accountId = accountIdFor(
          accounts,
          primary,
          activity,
          stored.baseCurrency
        );

        record(
          tally,
          yield* syncActivity(profile.id, stored, accountId, activity, now)
        );
      }

      if (page.nextCursor === null || seenCursors.has(page.nextCursor)) {
        break;
      }

      seenCursors.add(page.nextCursor);

      cursor = page.nextCursor;
    }

    for (const account of accounts) {
      yield* execute(
        "UPDATE provider_accounts SET last_synced_at = ? WHERE id = ?",
        [now, account.id]
      );
    }

    return {
      ratePairs: ratePairsOf(stored.baseCurrency, accounts),
      summary: {
        accountsSynced: accounts.length,
        duplicates: tally.duplicates,
        inserted: tally.inserted,
        kind: profile.kind,
        name: stored.name,
        pagesFetched,
        profileId: stored.profileId,
        skipped: tally.skipped,
        wiseProfileId: profile.id,
      },
    };
  });

export const syncWiseToD1 = (
  options: WiseD1SyncOptions
): Effect.Effect<
  WiseD1SyncSummary,
  ProviderUnavailable | StoreUnavailable,
  HttpClient.HttpClient | SqliteClient
> =>
  Effect.gen(function* syncWise() {
    const now = yield* Clock.currentTimeMillis;

    yield* execute(
      "INSERT INTO providers (id, kind, label, enabled) VALUES ('wise', 'bank', 'Wise', 1) ON CONFLICT (id) DO NOTHING",
      []
    );

    const profiles = yield* fetchWiseProfiles(options.config);

    const summaries: WiseD1SyncProfileSummary[] = [];

    let totalAccounts = 0;

    const totals: Tally = { duplicates: 0, inserted: 0, skipped: 0 };

    const ratePairs = new Map<string, RatePair>();

    for (const profile of profiles) {
      const synced = yield* syncProfile(options, profile, now);

      for (const pair of synced.ratePairs) {
        ratePairs.set(`${pair.source}->${pair.target}`, pair);
      }

      const { summary } = synced;

      summaries.push(summary);

      totalAccounts += summary.accountsSynced;

      totals.duplicates += summary.duplicates;

      totals.inserted += summary.inserted;

      totals.skipped += summary.skipped;
    }

    for (const pair of ratePairs.values()) {
      yield* storeWiseRate(options.config, pair, now);
    }

    return {
      profiles: summaries,
      totalAccounts,
      totalDuplicates: totals.duplicates,
      totalInserted: totals.inserted,
      totalSkipped: totals.skipped,
    };
  });
