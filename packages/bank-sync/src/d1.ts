import { SqliteClient } from "@pecunia/database/sqlite-client";
import type {
  SqliteClientError,
  SqliteRunResult,
  SqlValue,
} from "@pecunia/database/sqlite-client";
import { Clock, DateTime, Effect, Option, Redacted, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import {
  IngestLineRowSchema,
  IngestRuleRowSchema,
  ingestStatementsOf,
  vendorHistoryOf,
  VendorHistoryRowSchema,
  wiseFxPatternsOf,
} from "./ingest-rules.js";
import type { MerchantAliasRow } from "./merchant-alias.js";
import {
  aliasLinkStatementsOf,
  aliasPayeeIdOf,
  MerchantAliasRowSchema,
  orderAliases,
  UnlinkedLineRowSchema,
} from "./merchant-alias.js";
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

const RATE_SCALE = 10n ** BigInt(RATE_DECIMALS);

const scaledRatePattern = /^\d+\.\d{12}$/u;

const updateProfileNameSql = "UPDATE profiles SET name = ? WHERE id = ?";

const ProfileRowSchema = Schema.Struct({
  base_currency: Schema.String,
  name: Schema.String,
});

const IdRowSchema = Schema.Struct({ id: Schema.String });

const SinceDateRowSchema = Schema.Struct({
  since_date: Schema.NullOr(Schema.String),
});

const LegacyDateRowSchema = Schema.Struct({
  max_legacy_date: Schema.NullOr(Schema.String),
});

const StoredLineRowSchema = Schema.Struct({
  base_minor: Schema.Finite,
  direction: Schema.String,
  id: Schema.String,
  rate: Schema.NullOr(Schema.Finite),
  rate_as_of: Schema.NullOr(Schema.String),
  source_currency: Schema.String,
  source_minor: Schema.Finite,
  status: Schema.String,
  value_date: Schema.String,
});

type StoredLine = typeof StoredLineRowSchema.Type;

type FreshLine = Omit<StoredLine, "id">;

const WiseRatesSchema = Schema.Array(
  Schema.Struct({
    rate: Schema.Finite,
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
  readonly balanceCurrency: string | null;
  readonly balanceMinor: number | null;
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

type RateBook = Map<string, Option.Option<number>>;

type RateLookup = (
  pair: RatePair
) => Effect.Effect<
  Option.Option<number>,
  StoreUnavailable,
  HttpClient.HttpClient | SqliteClient
>;

interface Booking {
  readonly baseMinor: number;
  readonly rate: number | null;
  readonly rateAsOf: string | null;
}

type ActivityOutcome = "duplicate" | "inserted" | "skipped";

const duplicateOutcome: ActivityOutcome = "duplicate";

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
          balanceCurrency: null,
          balanceMinor: null,
          currency: null,
          externalId: `wise-profile-${profile.id}`,
          idSeed: `wise-account:${profile.id}:default`,
          label: "Wise",
        },
      ]
    : balances.map((balance) => ({
        balanceCurrency: balance.currency,
        balanceMinor: balance.amountMinor,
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

    const hasBalance =
      spec.balanceMinor !== null && spec.balanceCurrency !== null;

    yield* execute(
      "INSERT INTO provider_accounts (id, profile_id, provider_id, external_id, kind, label, balance_minor, balance_currency, balance_updated_at, last_synced_at, created_at) VALUES (?, ?, 'wise', ?, 'bank', ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
      [
        accountId,
        profileId,
        spec.externalId,
        spec.label,
        hasBalance ? spec.balanceMinor : null,
        hasBalance ? spec.balanceCurrency : null,
        hasBalance ? now : null,
        now,
        now,
      ]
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

    if (hasBalance) {
      yield* execute(
        "UPDATE provider_accounts SET balance_minor = ?, balance_currency = ?, balance_updated_at = ? WHERE id = ?",
        [spec.balanceMinor, spec.balanceCurrency, now, stored.id]
      );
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

const settledBookingOf = (
  activity: WiseNormalizedActivity,
  baseCurrency: string
): Option.Option<Booking> => {
  const source = activity.sourceAmount;
  const base = activity.baseAmount;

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

const scaledRateOf = (rate: number): Option.Option<bigint> => {
  const text = rate.toFixed(RATE_DECIMALS);

  return scaledRatePattern.test(text)
    ? Option.some(BigInt(text.replace(".", "")))
    : Option.none();
};

const divideRoundHalfUp = (numerator: bigint, denominator: bigint): bigint => {
  const quotient = numerator / denominator;

  return (numerator % denominator) * 2n >= denominator
    ? quotient + 1n
    : quotient;
};

const convertedBookingOf = (
  activity: WiseNormalizedActivity,
  baseCurrency: string,
  rate: number
): Option.Option<Booking> => {
  const source = activity.sourceAmount;

  const sourceUnit = unitOf(source.currency);

  const baseUnit = unitOf(baseCurrency);

  const scaledRate = scaledRateOf(rate);

  if (
    Option.isNone(sourceUnit) ||
    Option.isNone(baseUnit) ||
    Option.isNone(scaledRate) ||
    source.minor > foreignMinorLimit
  ) {
    return Option.none();
  }

  const baseMinor = divideRoundHalfUp(
    BigInt(source.minor) * scaledRate.value * BigInt(baseUnit.value),
    RATE_SCALE * BigInt(sourceUnit.value)
  );

  return baseMinor > BigInt(foreignMinorLimit)
    ? Option.none()
    : Option.some({
        baseMinor: Number(baseMinor),
        rate,
        rateAsOf: activity.occurredOn,
      });
};

const bookingOf = (
  activity: WiseNormalizedActivity,
  baseCurrency: string,
  rateFor: RateLookup
): Effect.Effect<
  Option.Option<Booking>,
  StoreUnavailable,
  HttpClient.HttpClient | SqliteClient
> =>
  Effect.gen(function* bookActivity() {
    const source = activity.sourceAmount;

    if (source.currency === baseCurrency) {
      return Option.some({
        baseMinor: source.minor,
        rate: null,
        rateAsOf: null,
      });
    }

    const settled = settledBookingOf(activity, baseCurrency);

    if (Option.isSome(settled)) {
      return settled;
    }

    const known = yield* rateFor({
      source: source.currency,
      target: baseCurrency,
    });

    if (Option.isNone(known)) {
      return Option.none();
    }

    return convertedBookingOf(activity, baseCurrency, known.value);
  });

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

const wiseExternalIdOf = (activity: WiseNormalizedActivity): string =>
  `wise-activity-${activity.id}`;

const storedLineOf = (
  profileId: string,
  externalId: string
): Effect.Effect<Option.Option<StoredLine>, StoreUnavailable, SqliteClient> =>
  Effect.gen(function* readStoredLine() {
    const [row] = yield* query(
      "SELECT id, status, direction, value_date, source_minor, source_currency, base_minor, rate, rate_as_of FROM transactions WHERE profile_id = ? AND external_id = ? ORDER BY created_at, id LIMIT 1",
      [profileId, externalId],
      StoredLineRowSchema
    );

    return Option.fromNullishOr(row);
  });

const reverseOpenLine = (
  existing: Option.Option<StoredLine>,
  now: number
): Effect.Effect<ActivityOutcome, StoreUnavailable, SqliteClient> =>
  Effect.gen(function* reverseCancelledLine() {
    if (Option.isSome(existing) && existing.value.status === "pending") {
      yield* execute(
        "UPDATE transactions SET status = 'reversed', updated_at = ? WHERE id = ?",
        [now, existing.value.id]
      );
    }

    return skippedOutcome;
  });

const freshLineOf = (
  activity: WiseNormalizedActivity,
  booking: Booking
): FreshLine => ({
  base_minor: booking.baseMinor,
  direction: directionOf(activity),
  rate: booking.rate,
  rate_as_of: booking.rateAsOf,
  source_currency: activity.sourceAmount.currency,
  source_minor: activity.sourceAmount.minor,
  status: activity.status,
  value_date: activity.occurredOn,
});

const lineDiffers = (existing: StoredLine, fresh: FreshLine): boolean =>
  existing.status !== fresh.status ||
  existing.direction !== fresh.direction ||
  existing.value_date !== fresh.value_date ||
  existing.source_minor !== fresh.source_minor ||
  existing.source_currency !== fresh.source_currency ||
  existing.base_minor !== fresh.base_minor ||
  existing.rate !== fresh.rate ||
  existing.rate_as_of !== fresh.rate_as_of;

const settlementMoved = (
  existing: StoredLine,
  fresh: FreshLine,
  activity: WiseNormalizedActivity,
  baseCurrency: string
): boolean =>
  existing.status === "pending" ||
  existing.status !== fresh.status ||
  existing.source_minor !== fresh.source_minor ||
  existing.source_currency !== fresh.source_currency ||
  (existing.base_minor !== fresh.base_minor &&
    Option.isSome(settledBookingOf(activity, baseCurrency)));

const refreshStoredLine = (
  existing: StoredLine,
  activity: WiseNormalizedActivity,
  booking: Booking,
  baseCurrency: string,
  now: number
): Effect.Effect<ActivityOutcome, StoreUnavailable, SqliteClient> =>
  Effect.gen(function* refreshLine() {
    const fresh = freshLineOf(activity, booking);

    if (
      lineDiffers(existing, fresh) &&
      settlementMoved(existing, fresh, activity, baseCurrency)
    ) {
      yield* execute(
        "UPDATE transactions SET status = ?, direction = ?, value_date = ?, source_minor = ?, source_currency = ?, base_minor = ?, rate = ?, rate_as_of = ?, updated_at = ? WHERE id = ?",
        [
          fresh.status,
          fresh.direction,
          fresh.value_date,
          fresh.source_minor,
          fresh.source_currency,
          fresh.base_minor,
          fresh.rate,
          fresh.rate_as_of,
          now,
          existing.id,
        ]
      );
    }

    return duplicateOutcome;
  });

const legacyCopyExists = (
  profileId: string,
  activity: WiseNormalizedActivity,
  merchant: string
): Effect.Effect<boolean, StoreUnavailable, SqliteClient> =>
  Effect.gen(function* findLegacyCopy() {
    const rows = yield* query(
      "SELECT id FROM transactions WHERE profile_id = ? AND value_date = ? AND source_minor = ? AND source_currency = ? AND direction = ? AND lower(trim(raw_merchant)) = lower(trim(?)) AND external_id NOT LIKE 'wise-activity-%' LIMIT 1",
      [
        profileId,
        activity.occurredOn,
        activity.sourceAmount.minor,
        activity.sourceAmount.currency,
        directionOf(activity),
        merchant,
      ],
      IdRowSchema
    );

    return rows.length > 0;
  });

const syncActivity = (
  wiseProfileId: number,
  stored: StoredProfile,
  accountId: string,
  activity: WiseNormalizedActivity,
  now: number,
  rateFor: RateLookup,
  aliases: readonly MerchantAliasRow[]
): Effect.Effect<
  ActivityOutcome,
  StoreUnavailable,
  HttpClient.HttpClient | SqliteClient
> =>
  Effect.gen(function* syncStoredActivity() {
    const externalId = wiseExternalIdOf(activity);

    const existing = yield* storedLineOf(stored.profileId, externalId);

    if (activity.status === "skipped") {
      return yield* reverseOpenLine(existing, now);
    }

    const booking = yield* bookingOf(activity, stored.baseCurrency, rateFor);

    if (Option.isNone(booking)) {
      return skippedOutcome;
    }

    if (Option.isSome(existing)) {
      return yield* refreshStoredLine(
        existing.value,
        activity,
        booking.value,
        stored.baseCurrency,
        now
      );
    }

    const merchant =
      activity.merchant === "" ? activity.description : activity.merchant;

    const legacyCopy = yield* legacyCopyExists(
      stored.profileId,
      activity,
      merchant
    );

    if (legacyCopy) {
      return duplicateOutcome;
    }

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
        raw_reference, raw_description, payee_id, note, categorization,
        classification, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', 'none', 'none', ?, ?)
      ON CONFLICT DO NOTHING`,
      [
        transactionId,
        stored.profileId,
        accountId,
        externalId,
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
        aliasPayeeIdOf(aliases, merchant, activity.description),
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
  accounts: readonly AccountSpec[]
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
  number,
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

    yield* execute(
      "INSERT INTO exchange_rates (base_currency, quote_currency, as_of, rate, fetched_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (base_currency, quote_currency, as_of) DO UPDATE SET rate = excluded.rate, fetched_at = excluded.fetched_at",
      [pair.source, pair.target, rateAsOf(quoted.time, now), rate.value, now]
    );

    return rate.value;
  });

const rateKeyOf = (pair: RatePair): string => `${pair.source}->${pair.target}`;

const storeHeldRates = (
  config: WiseLiveConfig,
  pairs: readonly RatePair[],
  rates: RateBook,
  now: number
): Effect.Effect<
  void,
  ProviderUnavailable | StoreUnavailable,
  HttpClient.HttpClient | SqliteClient
> =>
  Effect.gen(function* storeRatesForHeldCurrencies() {
    for (const pair of pairs) {
      const known = rates.get(rateKeyOf(pair)) ?? Option.none();

      if (Option.isNone(known)) {
        const stored = yield* storeWiseRate(config, pair, now);

        rates.set(rateKeyOf(pair), Option.some(stored));
      }
    }
  });

const rateLookupOf =
  (config: WiseLiveConfig, rates: RateBook, now: number): RateLookup =>
  (pair) =>
    Effect.gen(function* lookUpRate() {
      const cached = rates.get(rateKeyOf(pair));

      if (cached !== undefined) {
        return cached;
      }

      const fetched = yield* storeWiseRate(config, pair, now).pipe(
        Effect.asSome,
        Effect.catchTag("ProviderUnavailable", () =>
          Effect.succeed(Option.none<number>())
        )
      );

      rates.set(rateKeyOf(pair), fetched);

      return fetched;
    });

const syncWindowOf = (
  profileId: string,
  options: WiseD1SyncOptions
): Effect.Effect<WiseD1SyncOptions, StoreUnavailable, SqliteClient> =>
  Effect.gen(function* readSyncWindow() {
    if (options.since !== undefined) {
      return options;
    }

    const [row] = yield* query(
      "SELECT MIN(sync_start_date) AS since_date FROM provider_accounts WHERE profile_id = ? AND provider_id = 'wise' AND sync_start_date IS NOT NULL",
      [profileId],
      SinceDateRowSchema
    );

    const sinceDate = row?.since_date ?? null;

    if (sinceDate !== null) {
      return { ...options, since: `${sinceDate}T00:00:00.000Z` };
    }

    const [legacy] = yield* query(
      "SELECT MAX(value_date) AS max_legacy_date FROM transactions WHERE profile_id = ? AND external_id NOT LIKE 'wise-activity-%'",
      [profileId],
      LegacyDateRowSchema
    );

    const legacyDate = legacy?.max_legacy_date ?? null;

    if (legacyDate !== null) {
      return yield* new StoreUnavailable({
        reason: `Wise sync refused: profile ${profileId} has legacy transactions but no sync_start_date is configured on any Wise account. A full Wise backfill would count that history twice. Fix: set \`provider_accounts.sync_start_date\` on the profile's Wise accounts.`,
      });
    }

    return options;
  });

const PENDING_LINE_LIMIT = 500;

const WISE_FX_RULE_PRIORITY = -1_000_000;

const ensureWiseFxRules = (
  profileId: string,
  patterns: readonly string[],
  now: number
): Effect.Effect<void, StoreUnavailable, SqliteClient> =>
  Effect.gen(function* insertWiseFxRules() {
    if (patterns.length === 0) {
      return;
    }

    // oxlint-disable-next-line unicorn/no-array-method-this-argument -- Effect.forEach is not Array#forEach; the callback is an effectful mapper.
    const statements = yield* Effect.forEach(patterns, (pattern) =>
      deterministicUuidV7(0, `wise-fx-rule:${profileId}:${pattern}`).pipe(
        Effect.map((ruleId) => ({
          params: [ruleId, profileId, pattern, WISE_FX_RULE_PRIORITY, now, now],
          sql: "INSERT INTO rules (id, profile_id, kind, match_field, match_type, pattern, direction, priority, enabled, created_at, updated_at) VALUES (?, ?, 'internal_transfer', 'merchant', 'exact', ?, 'any', ?, 1, ?, ?) ON CONFLICT DO NOTHING",
        }))
      )
    );

    const client = yield* SqliteClient;

    yield* Effect.mapError(client.batch(statements), storeFailed);
  });

const loadAliases = (
  profileId: string
): Effect.Effect<readonly MerchantAliasRow[], StoreUnavailable, SqliteClient> =>
  Effect.gen(function* loadProfileAliases() {
    const aliases = yield* query(
      "SELECT payee_id, match_type, pattern FROM merchant_aliases WHERE profile_id = ?",
      [profileId],
      MerchantAliasRowSchema
    );

    return orderAliases(aliases);
  });

const linkAliasedPayees = (
  profileId: string,
  aliases: readonly MerchantAliasRow[]
): Effect.Effect<number, StoreUnavailable, SqliteClient> =>
  Effect.gen(function* linkProfileAliases() {
    if (aliases.length === 0) {
      return 0;
    }

    const lines = yield* query(
      "SELECT id, raw_merchant, raw_description FROM transactions WHERE profile_id = ? AND payee_id IS NULL ORDER BY occurred_at DESC, id DESC LIMIT ?",
      [profileId, PENDING_LINE_LIMIT],
      UnlinkedLineRowSchema
    );

    const statements = aliasLinkStatementsOf(aliases, lines, profileId);

    if (statements.length === 0) {
      return 0;
    }

    const client = yield* SqliteClient;

    const results = yield* Effect.mapError(
      client.batch(statements),
      storeFailed
    );

    return results.filter((result) => result.changes > 0).length;
  });

const applyRulesToPendingLines = (
  profileId: string,
  insertedAt: number
): Effect.Effect<number, StoreUnavailable, SqliteClient> =>
  Effect.gen(function* applyProfileRules() {
    const lines = yield* query(
      "SELECT id, direction, source_minor, raw_merchant, raw_description, raw_reference FROM transactions WHERE profile_id = ? AND categorization = 'none' AND classification = 'none' AND (created_at = ? OR id IN (SELECT id FROM transactions WHERE profile_id = ? AND categorization = 'none' AND classification = 'none' ORDER BY occurred_at DESC, id DESC LIMIT ?))",
      [profileId, insertedAt, profileId, PENDING_LINE_LIMIT],
      IngestLineRowSchema
    );

    if (lines.length === 0) {
      return 0;
    }

    yield* ensureWiseFxRules(profileId, wiseFxPatternsOf(lines), insertedAt);

    const rules = yield* query(
      "SELECT id, kind, match_field, match_type, pattern, direction, min_amount_minor, max_amount_minor, category_id, client_payee_id, counterpart_profile_id FROM rules WHERE profile_id = ? AND enabled = 1 ORDER BY priority DESC, id ASC",
      [profileId],
      IngestRuleRowSchema
    );

    const history = yield* query(
      "SELECT transactions.raw_merchant AS raw_merchant, transactions.category_id AS category_id, COUNT(*) AS confirmed_count FROM transactions JOIN categories ON categories.profile_id = transactions.profile_id AND categories.id = transactions.category_id WHERE transactions.profile_id = ? AND transactions.categorization = 'confirmed' AND categories.archived_at IS NULL AND TRIM(transactions.raw_merchant) <> '' GROUP BY transactions.raw_merchant, transactions.category_id",
      [profileId],
      VendorHistoryRowSchema
    );

    const statements = ingestStatementsOf(
      rules,
      lines,
      insertedAt,
      vendorHistoryOf(history)
    );

    if (statements.length === 0) {
      return 0;
    }

    const client = yield* SqliteClient;

    const results = yield* Effect.mapError(
      client.batch(statements),
      storeFailed
    );

    return results.filter((result) => result.changes > 0).length;
  });

const syncProfile = (
  options: WiseD1SyncOptions,
  profile: WiseProfile,
  rates: RateBook,
  now: number
): Effect.Effect<
  WiseD1SyncProfileSummary,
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

    const aliases = yield* loadAliases(stored.profileId);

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

    const specs = accountSpecsOf(profile, balances);

    yield* storeHeldRates(
      options.config,
      ratePairsOf(stored.baseCurrency, specs),
      rates,
      now
    );

    const accounts: StoredAccount[] = [];

    for (const spec of specs) {
      accounts.push(yield* ensureAccount(stored.profileId, spec, now));
    }

    const [primary] = accounts;

    if (primary === undefined) {
      return yield* new StoreUnavailable({
        reason: `Wise profile ${profile.id} has no account in D1`,
      });
    }

    const rateFor = rateLookupOf(options.config, rates, now);

    const activityWindow = yield* syncWindowOf(stored.profileId, options);

    const maxPages =
      options.maxPagesPerProfile ?? wiseD1DefaultMaxPagesPerProfile;

    const seenCursors = new Set<string>();

    const tally: Tally = { duplicates: 0, inserted: 0, skipped: 0 };

    let cursor: string | null = null;

    let pagesFetched = 0;

    while (pagesFetched < maxPages) {
      const page: WiseActivitiesPage = yield* fetchWiseActivitiesPage(
        options.config,
        activitiesRequestOf(profile.id, cursor, activityWindow)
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
          yield* syncActivity(
            profile.id,
            stored,
            accountId,
            activity,
            now,
            rateFor,
            aliases
          )
        );
      }

      if (page.nextCursor === null || seenCursors.has(page.nextCursor)) {
        break;
      }

      seenCursors.add(page.nextCursor);

      cursor = page.nextCursor;
    }

    yield* linkAliasedPayees(stored.profileId, aliases);

    yield* applyRulesToPendingLines(stored.profileId, now);

    for (const account of accounts) {
      yield* execute(
        "UPDATE provider_accounts SET last_synced_at = ? WHERE id = ?",
        [now, account.id]
      );
    }

    return {
      accountsSynced: accounts.length,
      duplicates: tally.duplicates,
      inserted: tally.inserted,
      kind: profile.kind,
      name: stored.name,
      pagesFetched,
      profileId: stored.profileId,
      skipped: tally.skipped,
      wiseProfileId: profile.id,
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

    const rates: RateBook = new Map();

    for (const profile of profiles) {
      const summary = yield* syncProfile(options, profile, rates, now);

      summaries.push(summary);

      totalAccounts += summary.accountsSynced;

      totals.duplicates += summary.duplicates;

      totals.inserted += summary.inserted;

      totals.skipped += summary.skipped;
    }

    return {
      profiles: summaries,
      totalAccounts,
      totalDuplicates: totals.duplicates,
      totalInserted: totals.inserted,
      totalSkipped: totals.skipped,
    };
  });
