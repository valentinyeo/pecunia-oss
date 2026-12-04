import { SqliteClient } from "@pecunia/database/sqlite-client";
import type {
  SqliteClientError,
  SqliteRunResult,
  SqlValue,
} from "@pecunia/database/sqlite-client";
import { Clock, DateTime, Effect, Option, Schema } from "effect";
import type { HttpClient } from "effect/http";

import type { ProviderUnavailable } from "./provider-unavailable.js";
import { StoreUnavailable } from "./store-unavailable.js";
import {
  decimalToMinorUnits,
  fetchWiseActivitiesPage,
  fetchWiseBalances,
  fetchWiseProfiles,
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

const ProfileRowSchema = Schema.Struct({
  base_currency: Schema.String,
  name: Schema.String,
});

const IdRowSchema = Schema.Struct({ id: Schema.String });

interface StoredProfile {
  readonly baseCurrency: string;
  readonly name: string;
  readonly profileId: string;
}

interface AccountSpec {
  readonly currency: string | null;
  readonly externalId: string;
  readonly id: string;
  readonly label: string;
}

interface StoredAccount {
  readonly currency: string | null;
  readonly id: string;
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

const profileIdOf = (profile: WiseProfile): string =>
  `wise-profile-${profile.id}`;

const nameCandidatesOf = (profile: WiseProfile): readonly string[] => {
  const trimmed = profile.name.trim();
  const name = trimmed === "" ? `Wise ${profile.kind} ${profile.id}` : trimmed;

  return [name, `${name} (${profile.kind})`, `${name} (Wise ${profile.id})`];
};

const freeProfileName = (
  profile: WiseProfile
): Effect.Effect<string, StoreUnavailable, SqliteClient> =>
  Effect.gen(function* freeName() {
    for (const candidate of nameCandidatesOf(profile)) {
      const taken = yield* query(
        "SELECT id FROM profiles WHERE name = ? AND id <> ?",
        [candidate, profileIdOf(profile)],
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
    const profileId = profileIdOf(profile);

    const [current] = yield* query(
      "SELECT base_currency, name FROM profiles WHERE id = ?",
      [profileId],
      ProfileRowSchema
    );

    if (current !== undefined) {
      return {
        baseCurrency: current.base_currency,
        name: current.name,
        profileId,
      };
    }

    const name = yield* freeProfileName(profile);

    yield* execute(
      "INSERT INTO profiles (id, kind, name, base_currency, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING",
      [profileId, profile.kind, name, baseCurrency, now]
    );

    return { baseCurrency, name, profileId };
  });

const ownerEmailsOf = (options: WiseD1SyncOptions): readonly string[] => [
  ...new Set(
    [options.ownerEmail ?? "", ...(options.ownerEmails ?? [])]
      .map((email) => email.trim().toLowerCase())
      .filter((email) => email !== "")
  ),
];

const ensureOwners = (
  profileId: string,
  ownerEmails: readonly string[],
  now: number
): Effect.Effect<void, StoreUnavailable, SqliteClient> =>
  Effect.gen(function* ensureOwnerMembers() {
    for (const email of ownerEmails) {
      yield* execute(
        "INSERT INTO members (id, profile_id, email, role, created_at) VALUES (?, ?, ?, 'owner', ?) ON CONFLICT DO NOTHING",
        [`member-${profileId}-${email}`, profileId, email, now]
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
          id: `wise-account-${profile.id}-default`,
          label: "Wise",
        },
      ]
    : balances.map((balance) => ({
        currency: balance.currency,
        externalId: `wise-balance-${balance.balanceId}`,
        id: `wise-account-${profile.id}-${balance.balanceId}`,
        label: balanceLabelOf(balance),
      }));

const ensureAccount = (
  profileId: string,
  spec: AccountSpec,
  now: number
): Effect.Effect<StoredAccount, StoreUnavailable, SqliteClient> =>
  Effect.gen(function* ensureStoredAccount() {
    yield* execute(
      "INSERT INTO provider_accounts (id, profile_id, provider_id, external_id, kind, label, last_synced_at, created_at) VALUES (?, ?, 'wise', ?, 'bank', ?, ?, ?) ON CONFLICT DO NOTHING",
      [spec.id, profileId, spec.externalId, spec.label, now, now]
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

  return Option.some({
    baseMinor: base.minor,
    rate: (base.minor * sourceUnit.value) / (source.minor * baseUnit.value),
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
        `wise-txn-${wiseProfileId}-${activity.id}`,
        stored.profileId,
        accountId,
        `wise-activity-${activity.id}`,
        activity.status,
        directionOf(activity),
        occurredAtOf(activity),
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

const syncProfile = (
  options: WiseD1SyncOptions,
  profile: WiseProfile,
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

    for (const profile of profiles) {
      const summary = yield* syncProfile(options, profile, now);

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
