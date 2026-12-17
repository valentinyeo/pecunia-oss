import { normalizeName } from "@pecunia/bank-lines";
import { effectiveSpendingTypeSql } from "@pecunia/database/invoiceability";
import { SqliteClient } from "@pecunia/database/sqlite-client";
import { NeedsHumanBlockerKindSchema } from "@pecunia/invoices";
import { Clock, Data, DateTime, Effect, Option, Schema } from "effect";
import * as SecureRandom from "effect/crypto/SecureRandom";

export const DEFAULT_PENDING_RESEARCH_LIMIT = 100;

export const MAX_PENDING_RESEARCH_LIMIT = 500;

export const MAX_NEEDS_HUMAN_TRANSACTIONS = 200;

const NEEDS_HUMAN_CHUNK = 50;

const HttpUrlSchema = Schema.String.check(
  Schema.isPattern(/^https?:\/\/\S+$/u)
);

const DateTextSchema = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u)
);

const CurrencyTextSchema = Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/u));

const MAX_SERVICE_KEY_LENGTH = 100;

const ServiceKeyTextSchema = Schema.String.check(
  Schema.isMaxLength(MAX_SERVICE_KEY_LENGTH)
);

const StoredFrequencySchema = Schema.Literals([
  "weekly",
  "monthly",
  "quarterly",
  "annual",
]);

type StoredFrequency = typeof StoredFrequencySchema.Type;

const SubscriptionStatusSchema = Schema.Literals([
  "detected",
  "confirmed",
  "dismissed",
  "cancelled",
  "not_recurring",
]);

export const FlagResearchRequestSchema = Schema.Struct({
  flag: Schema.optional(Schema.Boolean),
  transactionId: Schema.NonEmptyString,
});

export type FlagResearchRequest = typeof FlagResearchRequestSchema.Type;

export const SpendingOverrideRequestSchema = Schema.Struct({
  spendingOverride: Schema.NullOr(Schema.Literals(["business", "personal"])),
  transactionId: Schema.NonEmptyString,
});

export type SpendingOverrideRequest = typeof SpendingOverrideRequestSchema.Type;

const MAX_BULK_HMRC_ITEMS = 200;

export const BulkHmrcClassifyRequestSchema = Schema.Struct({
  items: Schema.NonEmptyArray(
    Schema.Struct({
      categoryId: Schema.optionalKey(Schema.NullOr(Schema.NonEmptyString)),
      spendingOverride: Schema.NullOr(
        Schema.Literals(["business", "personal"])
      ),
      transactionId: Schema.NonEmptyString,
    })
  ).check(Schema.isMaxLength(MAX_BULK_HMRC_ITEMS)),
});

export type BulkHmrcClassifyRequest = typeof BulkHmrcClassifyRequestSchema.Type;

export const ResolveResearchRequestSchema = Schema.Struct({
  merchantUrl: Schema.optional(HttpUrlSchema),
  serviceName: Schema.optional(Schema.String),
  summary: Schema.NonEmptyString,
  transactionId: Schema.NonEmptyString,
  websiteUrl: Schema.optional(HttpUrlSchema),
});

export type ResolveResearchRequest = typeof ResolveResearchRequestSchema.Type;

export const UpsertSubscriptionRequestSchema = Schema.Struct({
  baseCurrency: CurrencyTextSchema,
  categoryId: Schema.optional(Schema.NullOr(Schema.NonEmptyString)),
  frequency: Schema.optional(
    Schema.Literals(["weekly", "monthly", "quarterly", "yearly", "annual"])
  ),
  lastChargedOn: Schema.optional(DateTextSchema),
  nextExpectedOn: Schema.optional(Schema.NullOr(DateTextSchema)),
  notes: Schema.optional(Schema.String),
  payeeName: Schema.NonEmptyString,
  profileId: Schema.NonEmptyString,
  serviceKey: Schema.optional(ServiceKeyTextSchema),
  status: Schema.optional(SubscriptionStatusSchema),
  typicalBaseMinor: Schema.Int,
  typicalCurrency: CurrencyTextSchema,
  typicalMinor: Schema.Int,
  websiteUrl: Schema.optional(HttpUrlSchema),
});

export type UpsertSubscriptionRequest =
  typeof UpsertSubscriptionRequestSchema.Type;

const NeedsHumanTransactionIdsSchema = Schema.Array(Schema.NonEmptyString);

export const FlagNeedsHumanRequestSchema = Schema.Struct({
  actionNote: Schema.String,
  blockerKind: NeedsHumanBlockerKindSchema,
  portalUrl: Schema.optional(HttpUrlSchema),
  transactionIds: NeedsHumanTransactionIdsSchema,
});

export type FlagNeedsHumanRequest = typeof FlagNeedsHumanRequestSchema.Type;

export const ClearNeedsHumanRequestSchema = Schema.Struct({
  clear: Schema.Literal(true),
  transactionIds: NeedsHumanTransactionIdsSchema,
});

export const NeedsHumanRequestSchema = Schema.Union([
  ClearNeedsHumanRequestSchema,
  FlagNeedsHumanRequestSchema,
]);

export type NeedsHumanRequest = typeof NeedsHumanRequestSchema.Type;

export interface PendingResearchQuery {
  readonly limit: number;
  readonly profileId: string | null;
  readonly profileIds?: readonly string[];
}

export interface FlagResearchResult {
  readonly ok: true;
  readonly researchStatus: "none" | "requested";
  readonly transactionId: string;
}

export interface SpendingOverrideResult {
  readonly ok: true;
  readonly spendingOverride: SpendingOverrideRequest["spendingOverride"];
  readonly transactionId: string;
}

export interface BulkHmrcClassifyResult {
  readonly clearedNeedsHuman: number;
  readonly ok: true;
  readonly updated: number;
}

export interface PendingResearchItem {
  readonly baseCurrency: string;
  readonly baseMinor: number;
  readonly id: string;
  readonly note: string;
  readonly payeeName: string | null;
  readonly profileId: string;
  readonly profileName: string;
  readonly rawDescription: string;
  readonly rawMerchant: string;
  readonly rawReference: string;
  readonly researchStatus: string;
  readonly sourceCurrency: string;
  readonly sourceMinor: number;
  readonly valueDate: string;
}

export interface PendingResearchResult {
  readonly items: readonly PendingResearchItem[];
}

export interface ResolveResearchResult {
  readonly ok: true;
  readonly payeeId: string | null;
  readonly researchStatus: "resolved";
  readonly transactionId: string;
}

interface SubscriptionSchedule {
  readonly frequency: StoredFrequency;
  readonly lastChargedOn: string;
  readonly nextExpectedOn: string;
}

export interface UpsertSubscriptionResult {
  readonly action: "created" | "updated";
  readonly ok: true;
  readonly payeeId: string;
  readonly subscriptionId: string;
}

export interface NeedsHumanResult {
  readonly cleared?: boolean;
  readonly count: number;
  readonly ok: true;
}

export class ResearchFailure extends Data.TaggedError("ResearchFailure")<{
  readonly error: string;
  readonly status: 400 | 403 | 404 | 502;
}> {}

const rejected = (error: string) =>
  Effect.fail(new ResearchFailure({ error, status: 400 }));

const missing = (error: string) =>
  Effect.fail(new ResearchFailure({ error, status: 404 }));

const storeUnavailable = () =>
  new ResearchFailure({ error: "ResearchStoreUnavailable", status: 502 });

const placeholdersOf = (count: number): string =>
  Array.from({ length: count }, () => "?").join(", ");

const IdRowSchema = Schema.Struct({ id: Schema.String });

const TransactionProfileRowSchema = Schema.Struct({
  profile_id: Schema.String,
});

const TransactionOwnerRowSchema = Schema.Struct({
  id: Schema.String,
  profile_id: Schema.String,
});

const ProfileCurrencyRowSchema = Schema.Struct({
  base_currency: Schema.String,
});

const PendingRowSchema = Schema.Struct({
  base_currency: Schema.String,
  base_minor: Schema.Finite,
  id: Schema.String,
  note: Schema.String,
  payee_name: Schema.NullOr(Schema.String),
  profile_id: Schema.String,
  profile_name: Schema.String,
  raw_description: Schema.String,
  raw_merchant: Schema.String,
  raw_reference: Schema.String,
  research_status: Schema.String,
  source_currency: Schema.String,
  source_minor: Schema.Finite,
  value_date: Schema.String,
});

const ExistingSubscriptionRowSchema = Schema.Struct({
  category_id: Schema.NullOr(Schema.String),
  frequency: StoredFrequencySchema,
  id: Schema.String,
  last_charged_on: Schema.String,
  next_expected_on: Schema.String,
  notes: Schema.String,
  status: SubscriptionStatusSchema,
  status_changed_at: Schema.Finite,
});

type ExistingSubscriptionRow = typeof ExistingSubscriptionRowSchema.Type;

const SELECT_PENDING_RESEARCH =
  "SELECT t.id, t.profile_id, pr.name AS profile_name, t.value_date, t.source_minor, t.source_currency, t.base_minor, t.base_currency, t.raw_merchant, t.raw_description, t.raw_reference, p.name AS payee_name, t.note, t.research_status FROM transactions t LEFT JOIN payees p ON p.profile_id = t.profile_id AND p.id = t.payee_id JOIN profiles pr ON pr.id = t.profile_id WHERE t.research_status = 'requested' AND (? IS NULL OR t.profile_id = ?)";

const PENDING_RESEARCH_ORDER =
  " ORDER BY t.occurred_at DESC, t.id DESC LIMIT ?";

const pendingScopeClauseOf = (profileIds: readonly string[] | null): string =>
  profileIds === null
    ? ""
    : ` AND t.profile_id IN (${placeholdersOf(profileIds.length)})`;

const SELECT_EXISTING_SUBSCRIPTION =
  "SELECT id, frequency, status, status_changed_at, last_charged_on, next_expected_on, category_id, notes FROM subscriptions WHERE profile_id = ? AND payee_id = ? AND service_key = ?";

const INSERT_SUBSCRIPTION =
  "INSERT INTO subscriptions (id, profile_id, payee_id, service_key, frequency, typical_minor, typical_currency, typical_base_minor, base_currency, status, status_changed_at, last_charged_on, next_expected_on, category_id, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)";

const UPDATE_SUBSCRIPTION =
  "UPDATE subscriptions SET frequency = ?, typical_minor = ?, typical_currency = ?, typical_base_minor = ?, base_currency = ?, status = ?, status_changed_at = ?, last_charged_on = ?, next_expected_on = ?, category_id = ?, notes = ?, updated_at = ? WHERE profile_id = ? AND id = ?";

const UPSERT_NEEDS_HUMAN =
  "INSERT INTO invoice_needs_human (transaction_id, profile_id, blocker_kind, action_note, portal_url, flagged_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (transaction_id) DO UPDATE SET profile_id = excluded.profile_id, blocker_kind = excluded.blocker_kind, action_note = excluded.action_note, portal_url = excluded.portal_url, updated_at = excluded.updated_at";

const frequencySteps = {
  annual: { months: 12 },
  monthly: { months: 1 },
  quarterly: { months: 3 },
  weekly: { days: 7 },
};

const instantOfDay = (day: string) => DateTime.make(`${day}T00:00:00.000Z`);

const isCalendarDay = (day: string): boolean => {
  const instant = instantOfDay(day);

  return (
    Option.isSome(instant) && DateTime.formatIsoDateUtc(instant.value) === day
  );
};

const nextChargeOf = (
  lastChargedOn: string,
  frequency: StoredFrequency
): Option.Option<string> =>
  Option.map(instantOfDay(lastChargedOn), (charged) =>
    DateTime.formatIsoDateUtc(DateTime.add(charged, frequencySteps[frequency]))
  );

const todayOf = (now: number): string =>
  DateTime.formatIsoDateUtc(DateTime.makeUnsafe(now));

export const pendingLimitOf = (raw: string | null): Option.Option<number> => {
  if (raw === null || raw.length === 0) {
    return Option.some(DEFAULT_PENDING_RESEARCH_LIMIT);
  }

  if (!/^\d+$/u.test(raw)) {
    return Option.none();
  }

  const parsed = Number(raw);

  return parsed < 1
    ? Option.none()
    : Option.some(Math.min(parsed, MAX_PENDING_RESEARCH_LIMIT));
};

const ensurePayee = (
  profileId: string,
  name: string,
  websiteUrl: string | undefined,
  now: number
): Effect.Effect<
  string,
  ResearchFailure,
  SqliteClient | SecureRandom.SecureRandom
> =>
  Effect.gen(function* findOrCreatePayee() {
    const trimmed = name.trim();
    const lowerName = trimmed.toLowerCase();
    const slugName = normalizeName(trimmed);

    if (lowerName.length === 0 || slugName.length === 0) {
      return yield* rejected("InvalidPayeeName");
    }

    const sql = yield* SqliteClient;

    const found = yield* sql
      .query(
        "SELECT id FROM payees WHERE profile_id = ? AND (lower(trim(name)) = ? OR normalized_name = ? OR normalized_name = ?) ORDER BY CASE WHEN lower(trim(name)) = ? THEN 0 WHEN normalized_name = ? THEN 1 ELSE 2 END LIMIT 1",
        [profileId, lowerName, lowerName, slugName, lowerName, lowerName],
        IdRowSchema
      )
      .pipe(Effect.mapError(storeUnavailable));

    const existing = found.at(0);

    if (existing !== undefined) {
      if (websiteUrl !== undefined) {
        yield* sql
          .execute(
            "UPDATE payees SET website_url = ? WHERE profile_id = ? AND id = ?",
            [websiteUrl, profileId, existing.id]
          )
          .pipe(Effect.mapError(storeUnavailable));
      }

      return existing.id;
    }

    const random = yield* SecureRandom.SecureRandom;
    const payeeId = yield* random.uuidV7();

    yield* sql
      .execute(
        "INSERT INTO payees (id, profile_id, name, normalized_name, kind, default_category_id, created_at, archived_at, website_url) VALUES (?, ?, ?, ?, 'merchant', NULL, ?, NULL, ?)",
        [payeeId, profileId, trimmed, lowerName, now, websiteUrl ?? null]
      )
      .pipe(Effect.mapError(storeUnavailable));

    return payeeId;
  });

export const flagResearch = (
  request: FlagResearchRequest
): Effect.Effect<FlagResearchResult, ResearchFailure, SqliteClient> =>
  Effect.gen(function* flagTransactionForResearch() {
    const sql = yield* SqliteClient;
    const now = yield* Clock.currentTimeMillis;
    const researchStatus = request.flag === false ? "none" : "requested";

    const updated = yield* sql
      .execute(
        "UPDATE transactions SET research_status = ?, updated_at = ? WHERE id = ?",
        [researchStatus, now, request.transactionId]
      )
      .pipe(Effect.mapError(storeUnavailable));

    if (updated.changes === 0) {
      return yield* missing("TransactionNotFound");
    }

    return {
      ok: true,
      researchStatus,
      transactionId: request.transactionId,
    } satisfies FlagResearchResult;
  });

export const setSpendingOverride = (
  request: SpendingOverrideRequest
): Effect.Effect<SpendingOverrideResult, ResearchFailure, SqliteClient> =>
  Effect.gen(function* setTransactionSpendingOverride() {
    const sql = yield* SqliteClient;
    const now = yield* Clock.currentTimeMillis;

    const updated = yield* sql
      .execute(
        "UPDATE transactions SET spending_override = ?, updated_at = ? WHERE id = ?",
        [request.spendingOverride, now, request.transactionId]
      )
      .pipe(Effect.mapError(storeUnavailable));

    if (updated.changes === 0) {
      return yield* missing("TransactionNotFound");
    }

    if (request.spendingOverride === "personal") {
      yield* sql
        .execute("DELETE FROM invoice_needs_human WHERE transaction_id = ?", [
          request.transactionId,
        ])
        .pipe(Effect.mapError(storeUnavailable));
    }

    return {
      ok: true,
      spendingOverride: request.spendingOverride,
      transactionId: request.transactionId,
    } satisfies SpendingOverrideResult;
  });

const NON_INVOICEABLE_SPENDING_TYPES = new Set(["mixed", "personal"]);

const EffectiveSpendingRowSchema = Schema.Struct({
  id: Schema.String,
  spending_type: Schema.String,
});

const CategoryOwnerRowSchema = Schema.Struct({
  id: Schema.String,
  profile_id: Schema.String,
});

const bulkUpdateStatementOf = (
  item: BulkHmrcClassifyRequest["items"][number],
  now: number
) =>
  item.categoryId === undefined
    ? {
        params: [item.spendingOverride, now, item.transactionId],
        sql: "UPDATE transactions SET spending_override = ?, updated_at = ? WHERE id = ?",
      }
    : {
        params: [
          item.spendingOverride,
          item.categoryId,
          now,
          item.transactionId,
        ],
        sql: "UPDATE transactions SET spending_override = ?, category_id = ?, updated_at = ? WHERE id = ?",
      };

const requireBulkCategoriesInProfile = (
  request: BulkHmrcClassifyRequest,
  profileOf: ReadonlyMap<string, string>
): Effect.Effect<void, ResearchFailure, SqliteClient> =>
  Effect.gen(function* checkBulkCategories() {
    const sql = yield* SqliteClient;

    const categoryIds = [
      ...new Set(
        request.items.flatMap((item) =>
          item.categoryId === undefined || item.categoryId === null
            ? []
            : [item.categoryId]
        )
      ),
    ];

    const pages = yield* Effect.forEach(chunksOf(categoryIds), (chunk) =>
      sql
        .query(
          `SELECT id, profile_id FROM categories WHERE id IN (${placeholdersOf(chunk.length)})`,
          chunk,
          CategoryOwnerRowSchema
        )
        .pipe(Effect.mapError(storeUnavailable))
    );

    const categoryProfile = new Map(
      pages.flat().map((row) => [row.id, row.profile_id] as const)
    );

    const foreign = request.items.some(
      (item) =>
        item.categoryId !== undefined &&
        item.categoryId !== null &&
        categoryProfile.get(item.categoryId) !==
          profileOf.get(item.transactionId)
    );

    if (foreign) {
      return yield* missing("CategoryNotFound");
    }

    return yield* Effect.void;
  });

const clearNonInvoiceable = (
  ids: readonly string[]
): Effect.Effect<number, ResearchFailure, SqliteClient> =>
  Effect.gen(function* clearNonInvoiceableFlags() {
    const sql = yield* SqliteClient;

    const pages = yield* Effect.forEach(chunksOf(ids), (chunk) =>
      sql
        .query(
          `SELECT transactions.id AS id, ${effectiveSpendingTypeSql("transactions")} AS spending_type FROM transactions WHERE transactions.id IN (${placeholdersOf(chunk.length)})`,
          chunk,
          EffectiveSpendingRowSchema
        )
        .pipe(Effect.mapError(storeUnavailable))
    );

    const clearIds = pages
      .flat()
      .flatMap((row) =>
        NON_INVOICEABLE_SPENDING_TYPES.has(row.spending_type) ? [row.id] : []
      );

    if (clearIds.length === 0) {
      return 0;
    }

    const results = yield* sql
      .batch(
        chunksOf(clearIds).map((chunk) => ({
          params: chunk,
          sql: `DELETE FROM invoice_needs_human WHERE transaction_id IN (${placeholdersOf(chunk.length)})`,
        }))
      )
      .pipe(Effect.mapError(storeUnavailable));

    let cleared = 0;

    for (const result of results) {
      cleared += result.changes;
    }

    return cleared;
  });

export const bulkHmrcClassify = (
  request: BulkHmrcClassifyRequest
): Effect.Effect<BulkHmrcClassifyResult, ResearchFailure, SqliteClient> =>
  Effect.gen(function* bulkClassifyTransactions() {
    const sql = yield* SqliteClient;
    const now = yield* Clock.currentTimeMillis;
    const ids = [...new Set(request.items.map((item) => item.transactionId))];

    if (ids.length !== request.items.length) {
      return yield* rejected("InvalidRequest");
    }

    const pages = yield* Effect.forEach(chunksOf(ids), (chunk) =>
      sql
        .query(
          `SELECT id, profile_id FROM transactions WHERE id IN (${placeholdersOf(chunk.length)})`,
          chunk,
          TransactionOwnerRowSchema
        )
        .pipe(Effect.mapError(storeUnavailable))
    );

    const found = pages.flat();

    if (found.length !== ids.length) {
      return yield* missing("TransactionNotFound");
    }

    yield* requireBulkCategoriesInProfile(
      request,
      new Map(found.map((row) => [row.id, row.profile_id] as const))
    );

    yield* sql
      .batch(request.items.map((item) => bulkUpdateStatementOf(item, now)))
      .pipe(Effect.mapError(storeUnavailable));

    return {
      clearedNeedsHuman: yield* clearNonInvoiceable(ids),
      ok: true,
      updated: ids.length,
    } satisfies BulkHmrcClassifyResult;
  });

export const listPendingResearch = (
  query: PendingResearchQuery
): Effect.Effect<PendingResearchResult, ResearchFailure, SqliteClient> =>
  Effect.gen(function* listResearchQueue() {
    const scopedProfileIds = query.profileIds ?? null;

    if (scopedProfileIds !== null && scopedProfileIds.length === 0) {
      return { items: [] };
    }

    const sql = yield* SqliteClient;

    const rows = yield* sql
      .query(
        `${SELECT_PENDING_RESEARCH}${pendingScopeClauseOf(scopedProfileIds)}${PENDING_RESEARCH_ORDER}`,
        [
          query.profileId,
          query.profileId,
          ...(scopedProfileIds ?? []),
          query.limit,
        ],
        PendingRowSchema
      )
      .pipe(Effect.mapError(storeUnavailable));

    return {
      items: rows.map((row) => ({
        baseCurrency: row.base_currency,
        baseMinor: row.base_minor,
        id: row.id,
        note: row.note,
        payeeName: row.payee_name,
        profileId: row.profile_id,
        profileName: row.profile_name,
        rawDescription: row.raw_description,
        rawMerchant: row.raw_merchant,
        rawReference: row.raw_reference,
        researchStatus: row.research_status,
        sourceCurrency: row.source_currency,
        sourceMinor: row.source_minor,
        valueDate: row.value_date,
      })),
    };
  });

export const resolveResearch = (
  request: ResolveResearchRequest
): Effect.Effect<
  ResolveResearchResult,
  ResearchFailure,
  SqliteClient | SecureRandom.SecureRandom
> =>
  Effect.gen(function* resolveTransactionResearch() {
    const summary = request.summary.trim();

    if (summary.length === 0) {
      return yield* rejected("InvalidRequest");
    }

    const sql = yield* SqliteClient;

    const transactions = yield* sql
      .query(
        "SELECT profile_id FROM transactions WHERE id = ?",
        [request.transactionId],
        TransactionProfileRowSchema
      )
      .pipe(Effect.mapError(storeUnavailable));

    const transaction = transactions.at(0);

    if (transaction === undefined) {
      return yield* missing("TransactionNotFound");
    }

    const now = yield* Clock.currentTimeMillis;
    const serviceName = request.serviceName?.trim() ?? "";

    const payeeId =
      serviceName.length === 0
        ? null
        : yield* ensurePayee(
            transaction.profile_id,
            serviceName,
            request.websiteUrl,
            now
          );

    yield* sql
      .execute(
        "UPDATE transactions SET research_status = 'resolved', research_summary = ?, researched_at = ?, merchant_url = ?, payee_id = COALESCE(?, payee_id), updated_at = ? WHERE id = ?",
        [
          summary,
          now,
          request.merchantUrl ?? null,
          payeeId,
          now,
          request.transactionId,
        ]
      )
      .pipe(Effect.mapError(storeUnavailable));

    return {
      ok: true,
      payeeId,
      researchStatus: "resolved",
      transactionId: request.transactionId,
    } satisfies ResolveResearchResult;
  });

const scheduleOf = (
  request: UpsertSubscriptionRequest,
  existing: ExistingSubscriptionRow | undefined,
  now: number
): Effect.Effect<SubscriptionSchedule, ResearchFailure> =>
  Effect.gen(function* resolveSchedule() {
    const requestedFrequency =
      request.frequency === "yearly" ? "annual" : request.frequency;

    const frequency = requestedFrequency ?? existing?.frequency ?? "monthly";

    const lastChargedOn =
      request.lastChargedOn ?? existing?.last_charged_on ?? todayOf(now);

    const requestedNext = request.nextExpectedOn ?? null;

    if (requestedNext !== null) {
      return {
        frequency,
        lastChargedOn,
        nextExpectedOn: requestedNext,
      } satisfies SubscriptionSchedule;
    }

    if (
      existing !== undefined &&
      request.lastChargedOn === undefined &&
      request.frequency === undefined
    ) {
      return {
        frequency,
        lastChargedOn,
        nextExpectedOn: existing.next_expected_on,
      } satisfies SubscriptionSchedule;
    }

    const computedNext = nextChargeOf(lastChargedOn, frequency);

    if (Option.isNone(computedNext)) {
      return yield* rejected("InvalidDate");
    }

    return {
      frequency,
      lastChargedOn,
      nextExpectedOn: computedNext.value,
    } satisfies SubscriptionSchedule;
  });

const checkUpsertInput = (
  request: UpsertSubscriptionRequest
): Effect.Effect<void, ResearchFailure> =>
  Effect.gen(function* checkSubscriptionInput() {
    const amountsAreSafe =
      Number.isSafeInteger(request.typicalMinor) &&
      Number.isSafeInteger(request.typicalBaseMinor);

    const sameCurrencyDiffers =
      request.typicalCurrency === request.baseCurrency &&
      request.typicalMinor !== request.typicalBaseMinor;

    if (!amountsAreSafe || sameCurrencyDiffers) {
      return yield* rejected("InvalidAmount");
    }

    const days = [request.lastChargedOn, request.nextExpectedOn].flatMap(
      (day) => (day === undefined || day === null ? [] : [day])
    );

    if (!days.every(isCalendarDay)) {
      return yield* rejected("InvalidDate");
    }

    return yield* Effect.void;
  });

const serviceKeyOf = (request: UpsertSubscriptionRequest): string =>
  (request.serviceKey ?? "").trim().toLowerCase();

export const upsertSubscription = (
  request: UpsertSubscriptionRequest
): Effect.Effect<
  UpsertSubscriptionResult,
  ResearchFailure,
  SqliteClient | SecureRandom.SecureRandom
> =>
  Effect.gen(function* upsertSubscriptionRow() {
    yield* checkUpsertInput(request);

    const sql = yield* SqliteClient;

    const profiles = yield* sql
      .query(
        "SELECT base_currency FROM profiles WHERE id = ?",
        [request.profileId],
        ProfileCurrencyRowSchema
      )
      .pipe(Effect.mapError(storeUnavailable));

    const profile = profiles.at(0);

    if (profile === undefined) {
      return yield* missing("ProfileNotFound");
    }

    if (profile.base_currency !== request.baseCurrency) {
      return yield* rejected("BaseCurrencyMismatch");
    }

    const requestedCategory = request.categoryId ?? null;

    if (requestedCategory !== null) {
      const categories = yield* sql
        .query(
          "SELECT id FROM categories WHERE profile_id = ? AND id = ?",
          [request.profileId, requestedCategory],
          IdRowSchema
        )
        .pipe(Effect.mapError(storeUnavailable));

      if (categories.length === 0) {
        return yield* rejected("UnknownCategory");
      }
    }

    const now = yield* Clock.currentTimeMillis;
    const serviceKey = serviceKeyOf(request);

    const payeeId = yield* ensurePayee(
      request.profileId,
      request.payeeName.trim(),
      request.websiteUrl,
      now
    );

    const found = yield* sql
      .query(
        SELECT_EXISTING_SUBSCRIPTION,
        [request.profileId, payeeId, serviceKey],
        ExistingSubscriptionRowSchema
      )
      .pipe(Effect.mapError(storeUnavailable));

    const existing = found.at(0);
    const schedule = yield* scheduleOf(request, existing, now);
    const status = request.status ?? existing?.status ?? "detected";
    const notes = request.notes ?? existing?.notes ?? "";

    const existingCategory = existing?.category_id ?? null;

    const categoryId =
      request.categoryId === undefined ? existingCategory : request.categoryId;

    if (existing === undefined) {
      const random = yield* SecureRandom.SecureRandom;
      const subscriptionId = yield* random.uuidV7();

      yield* sql
        .execute(INSERT_SUBSCRIPTION, [
          subscriptionId,
          request.profileId,
          payeeId,
          serviceKey,
          schedule.frequency,
          request.typicalMinor,
          request.typicalCurrency,
          request.typicalBaseMinor,
          request.baseCurrency,
          status,
          now,
          schedule.lastChargedOn,
          schedule.nextExpectedOn,
          categoryId,
          notes,
          now,
          now,
        ])
        .pipe(Effect.mapError(storeUnavailable));

      return {
        action: "created",
        ok: true,
        payeeId,
        subscriptionId,
      } satisfies UpsertSubscriptionResult;
    }

    const statusChangedAt =
      existing.status === status ? existing.status_changed_at : now;

    yield* sql
      .execute(UPDATE_SUBSCRIPTION, [
        schedule.frequency,
        request.typicalMinor,
        request.typicalCurrency,
        request.typicalBaseMinor,
        request.baseCurrency,
        status,
        statusChangedAt,
        schedule.lastChargedOn,
        schedule.nextExpectedOn,
        categoryId,
        notes,
        now,
        request.profileId,
        existing.id,
      ])
      .pipe(Effect.mapError(storeUnavailable));

    return {
      action: "updated",
      ok: true,
      payeeId,
      subscriptionId: existing.id,
    } satisfies UpsertSubscriptionResult;
  });

const chunksOf = (ids: readonly string[]): readonly (readonly string[])[] => {
  const count = Math.ceil(ids.length / NEEDS_HUMAN_CHUNK);

  return Array.from({ length: count }, (_, index) =>
    ids.slice(index * NEEDS_HUMAN_CHUNK, (index + 1) * NEEDS_HUMAN_CHUNK)
  );
};

const clearNeedsHuman = (
  ids: readonly string[]
): Effect.Effect<NeedsHumanResult, ResearchFailure, SqliteClient> =>
  Effect.gen(function* clearNeedsHumanFlags() {
    const sql = yield* SqliteClient;

    const results = yield* sql
      .batch(
        chunksOf(ids).map((chunk) => ({
          params: chunk,
          sql: `DELETE FROM invoice_needs_human WHERE transaction_id IN (${placeholdersOf(chunk.length)})`,
        }))
      )
      .pipe(Effect.mapError(storeUnavailable));

    return {
      cleared: true,
      count: results.reduce((total, result) => total + result.changes, 0),
      ok: true,
    } satisfies NeedsHumanResult;
  });

const flagNeedsHuman = (
  request: FlagNeedsHumanRequest,
  ids: readonly string[]
): Effect.Effect<NeedsHumanResult, ResearchFailure, SqliteClient> =>
  Effect.gen(function* flagNeedsHumanTransactions() {
    const actionNote = request.actionNote.trim();

    if (actionNote.length === 0) {
      return yield* rejected("InvalidRequest");
    }

    const sql = yield* SqliteClient;

    const pages = yield* Effect.forEach(chunksOf(ids), (chunk) =>
      sql
        .query(
          `SELECT id, profile_id FROM transactions WHERE id IN (${placeholdersOf(chunk.length)})`,
          chunk,
          TransactionOwnerRowSchema
        )
        .pipe(Effect.mapError(storeUnavailable))
    );

    const found = pages.flat();

    if (found.length !== ids.length) {
      return yield* missing("TransactionNotFound");
    }

    const now = yield* Clock.currentTimeMillis;

    yield* sql
      .batch(
        found.map((transaction) => ({
          params: [
            transaction.id,
            transaction.profile_id,
            request.blockerKind,
            actionNote,
            request.portalUrl ?? null,
            now,
            now,
          ],
          sql: UPSERT_NEEDS_HUMAN,
        }))
      )
      .pipe(Effect.mapError(storeUnavailable));

    return { count: found.length, ok: true } satisfies NeedsHumanResult;
  });

export const writeNeedsHuman = (
  request: NeedsHumanRequest
): Effect.Effect<NeedsHumanResult, ResearchFailure, SqliteClient> =>
  Effect.gen(function* writeNeedsHumanFlags() {
    const requested = request.transactionIds.length;

    if (requested === 0 || requested > MAX_NEEDS_HUMAN_TRANSACTIONS) {
      return yield* rejected("InvalidRequest");
    }

    const ids = [...new Set(request.transactionIds)];

    if ("clear" in request) {
      return yield* clearNeedsHuman(ids);
    }

    return yield* flagNeedsHuman(request, ids);
  });

export const transactionProfileIdsOf = (
  transactionIds: readonly string[]
): Effect.Effect<readonly string[], ResearchFailure, SqliteClient> =>
  Effect.gen(function* findTransactionProfiles() {
    const sql = yield* SqliteClient;
    const chunks = chunksOf([...new Set(transactionIds)]);

    // oxlint-disable-next-line unicorn/no-array-method-this-argument -- Effect.forEach is not Array#forEach; the callback is an effectful mapper.
    const pages = yield* Effect.forEach(chunks, (chunk) =>
      sql
        .query(
          `SELECT DISTINCT profile_id FROM transactions WHERE id IN (${placeholdersOf(chunk.length)})`,
          chunk,
          TransactionProfileRowSchema
        )
        .pipe(Effect.mapError(storeUnavailable))
    );

    return [...new Set(pages.flat().map((row) => row.profile_id))];
  });
