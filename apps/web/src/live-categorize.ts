import {
  DEFAULT_OPENROUTER_MODEL,
  OpenRouterCategoryChoiceSchema,
  suggestBatchWithOpenRouter,
} from "@pecunia/ai-sorting";
import type {
  OpenRouterBatchItem,
  OpenRouterBatchSuggestion,
  OpenRouterCategoryChoice,
  OpenRouterConfig,
  OpenRouterHistoryExample,
} from "@pecunia/ai-sorting";
import { SqliteClient } from "@pecunia/database/sqlite-client";
import type {
  SqliteClientError,
  SqliteRunResult,
  SqlStatement,
  SqlValue,
} from "@pecunia/database/sqlite-client";
import { Clock, Data, Effect, Option, Result, Schema } from "effect";
import type { HttpClient } from "effect/http";

export const DEFAULT_CATEGORIZE_LIMIT_PER_PROFILE = 150;

export const DEFAULT_CATEGORIZE_MIN_CONFIDENCE = 0.65;

export const DEFAULT_CATEGORIZE_AUTO_CONFIRM_CONFIDENCE = 0.85;

const MIN_LIMIT_PER_PROFILE = 1;

const MAX_LIMIT_PER_PROFILE = 500;

const MERCHANTS_PER_BATCH = 25;

const IDS_PER_UPDATE = 80;

export interface CategorizeD1Options {
  readonly autoConfirmConfidence?: number | undefined;
  readonly config: OpenRouterConfig;
  readonly limitPerProfile?: number | undefined;
  readonly minConfidence?: number | undefined;
  readonly profileId?: string | undefined;
  readonly sinceDate?: string | undefined;
}

export interface CategorizeProfileSummary {
  readonly autoConfirmed: number;
  readonly categorized: number;
  readonly evaluatedMerchants: number;
  readonly failures: number;
  readonly pendingBefore: number;
  readonly profileId: string;
  readonly suggested: number;
}

export interface CategorizeD1Summary {
  readonly model: string;
  readonly profiles: readonly CategorizeProfileSummary[];
  readonly totalAutoConfirmed: number;
  readonly totalCategorized: number;
  readonly totalEvaluatedMerchants: number;
  readonly totalFailures: number;
  readonly totalPendingBefore: number;
  readonly totalSuggested: number;
}

export class CategorizeD1Error extends Data.TaggedError("CategorizeD1Error")<{
  readonly message: string;
  readonly reason: string;
}> {}

const SELECT_ALL_PROFILES =
  "SELECT id, name, base_currency FROM profiles ORDER BY name ASC";

const SELECT_ONE_PROFILE =
  "SELECT id, name, base_currency FROM profiles WHERE id = ? ORDER BY name ASC";

const SELECT_CATEGORIES =
  "SELECT id, name, parent_id, spending_type FROM categories WHERE profile_id = ? AND archived_at IS NULL ORDER BY name ASC";

const SELECT_EXAMPLES =
  "SELECT raw_merchant, category_id, COUNT(*) AS cnt FROM transactions WHERE profile_id = ? AND categorization IN ('confirmed', 'applied') AND category_id IS NOT NULL AND auto_confirmed_model IS NULL AND TRIM(raw_merchant) <> '' GROUP BY raw_merchant, category_id ORDER BY cnt DESC LIMIT 25";

const SELECT_PENDING =
  "SELECT id, raw_merchant, raw_description, direction, source_currency, source_minor, value_date FROM transactions WHERE profile_id = ? AND status = 'posted' AND direction = 'out' AND categorization = 'none' AND category_id IS NULL AND classification = 'none'";

const PENDING_SINCE = " AND value_date >= ?";

const PENDING_ORDER = " ORDER BY value_date DESC, occurred_at DESC";

const UPDATE_SUGGESTED =
  "UPDATE transactions SET category_id = ?, categorization = 'suggested', suggestion_model = ?, suggested_at = ?, updated_at = ? WHERE profile_id = ? AND categorization = 'none' AND category_id IS NULL AND id IN";

const UPDATE_CONFIRMED =
  "UPDATE transactions SET category_id = ?, categorization = 'confirmed', auto_confirmed_model = ?, suggestion_model = NULL, suggested_at = NULL, updated_at = ? WHERE profile_id = ? AND categorization = 'none' AND category_id IS NULL AND id IN";

const INCOME_CATEGORY_NAME = "income";

const ProfileRowSchema = Schema.Struct({
  base_currency: Schema.String,
  id: Schema.String,
  name: Schema.String,
});

type ProfileRow = typeof ProfileRowSchema.Type;

const CategoryRowSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  parent_id: Schema.NullOr(Schema.String),
  spending_type: Schema.String,
});

type CategoryRow = typeof CategoryRowSchema.Type;

const ExampleRowSchema = Schema.Struct({
  category_id: Schema.String,
  cnt: Schema.Finite,
  raw_merchant: Schema.String,
});

type ExampleRow = typeof ExampleRowSchema.Type;

const PendingRowSchema = Schema.Struct({
  direction: Schema.Literals(["in", "neutral", "out"]),
  id: Schema.String,
  raw_description: Schema.String,
  raw_merchant: Schema.String,
  source_currency: Schema.String,
  source_minor: Schema.Finite,
  value_date: Schema.String,
});

type PendingRow = typeof PendingRowSchema.Type;

interface MerchantGroup {
  readonly ids: readonly string[];
  readonly latest: PendingRow;
  readonly merchantKey: string;
}

interface CategorizeSettings {
  readonly autoConfirmConfidence: number;
  readonly config: OpenRouterConfig;
  readonly limitPerProfile: number;
  readonly minConfidence: number;
  readonly sinceDate: string | undefined;
  readonly suggestionModel: string;
}

const storeError =
  (action: string) =>
  (cause: SqliteClientError): CategorizeD1Error =>
    new CategorizeD1Error({
      message: `Jev could not ${action}: ${cause.message}`,
      reason: "StoreUnavailable",
    });

const readRows = <Row>(
  sql: string,
  params: readonly SqlValue[],
  rowSchema: Schema.Decoder<Row>,
  action: string
): Effect.Effect<readonly Row[], CategorizeD1Error, SqliteClient> =>
  Effect.gen(function* readRowsFromD1() {
    const client = yield* SqliteClient;

    const rows = client.query(sql, params, rowSchema);

    return yield* rows.pipe(Effect.mapError(storeError(action)));
  });

const clampLimit = (raw: number | undefined): number => {
  if (raw === undefined || !Number.isFinite(raw)) {
    return DEFAULT_CATEGORIZE_LIMIT_PER_PROFILE;
  }

  return Math.min(
    MAX_LIMIT_PER_PROFILE,
    Math.max(MIN_LIMIT_PER_PROFILE, Math.trunc(raw))
  );
};

const clampConfidence = (raw: number | undefined, fallback: number): number => {
  if (raw === undefined || !Number.isFinite(raw)) {
    return fallback;
  }

  return Math.min(1, Math.max(0, raw));
};

const decodeChoice = Schema.decodeUnknownOption(OpenRouterCategoryChoiceSchema);

const choicesOf = (
  rows: readonly CategoryRow[]
): readonly OpenRouterCategoryChoice[] => {
  const namesById = new Map(rows.map((row) => [row.id, row.name] as const));

  return rows.flatMap((row) => {
    const parentName = namesById.get(row.parent_id ?? "");

    const base = {
      id: row.id,
      name: row.name,
      spendingType: row.spending_type,
    };

    const choice = decodeChoice(
      parentName === undefined ? base : { ...base, parentName }
    );

    return Option.isSome(choice) ? [choice.value] : [];
  });
};

const examplesOf = (
  rows: readonly ExampleRow[],
  choices: readonly OpenRouterCategoryChoice[]
): readonly OpenRouterHistoryExample[] =>
  rows.flatMap((row) => {
    const known = choices.find((choice) => choice.id === row.category_id);

    if (known === undefined) {
      return [];
    }

    return [
      {
        categoryId: known.id,
        categoryName: known.name,
        merchant: row.raw_merchant.trim(),
      },
    ];
  });

const merchantKeyOf = (row: PendingRow): string | undefined => {
  const merchant = row.raw_merchant.trim().toLowerCase();

  if (merchant.length > 0) {
    return merchant;
  }

  const description = row.raw_description.trim().toLowerCase();

  return description.length > 0 ? description : undefined;
};

const groupPending = (
  rows: readonly PendingRow[],
  limit: number
): readonly MerchantGroup[] => {
  const groups = new Map<string, MerchantGroup>();

  for (const row of rows) {
    const merchantKey = merchantKeyOf(row);

    if (merchantKey !== undefined) {
      const existing = groups.get(merchantKey);

      groups.set(merchantKey, {
        ids: [...(existing?.ids ?? []), row.id],
        latest: existing?.latest ?? row,
        merchantKey,
      });
    }
  }

  return [...groups.values()].slice(0, limit);
};

const chunksOf = <A>(
  items: readonly A[],
  size: number
): readonly (readonly A[])[] => {
  const chunks: (readonly A[])[] = [];

  for (let start = 0; start < items.length; start += size) {
    chunks.push(items.slice(start, start + size));
  }

  return chunks;
};

const itemOf = (group: MerchantGroup): OpenRouterBatchItem => ({
  amountMinor: group.latest.source_minor,
  count: group.ids.length,
  currency: group.latest.source_currency,
  description: group.latest.raw_description.trim(),
  direction: group.latest.direction,
  key: group.merchantKey,
  merchant: group.latest.raw_merchant.trim(),
});

interface SuggestionWrite {
  readonly autoConfirmConfidence: number;
  readonly incomeCategoryIds: ReadonlySet<string>;
  readonly model: string;
  readonly now: number;
  readonly profileId: string;
}

type SortBand = "confirmed" | "suggested";

interface SortWrites {
  readonly confirmed: readonly SqlStatement[];
  readonly suggested: readonly SqlStatement[];
}

interface SortCounts {
  readonly autoConfirmed: number;
  readonly suggested: number;
}

const incomeCategoryIdsOf = (
  categories: readonly OpenRouterCategoryChoice[]
): ReadonlySet<string> =>
  new Set(
    categories.flatMap((category) =>
      category.name.trim().toLowerCase() === INCOME_CATEGORY_NAME
        ? [category.id]
        : []
    )
  );

const placeholdersOf = (ids: readonly string[]): string =>
  `(${ids.map(() => "?").join(", ")})`;

const suggestedStatementOf = (
  write: SuggestionWrite,
  categoryId: string,
  ids: readonly string[]
): SqlStatement => ({
  params: [
    categoryId,
    write.model,
    write.now,
    write.now,
    write.profileId,
    ...ids,
  ],
  sql: `${UPDATE_SUGGESTED} ${placeholdersOf(ids)}`,
});

const confirmedStatementOf = (
  write: SuggestionWrite,
  categoryId: string,
  ids: readonly string[]
): SqlStatement => ({
  params: [categoryId, write.model, write.now, write.profileId, ...ids],
  sql: `${UPDATE_CONFIRMED} ${placeholdersOf(ids)}`,
});

const bandOf = (
  group: MerchantGroup,
  suggestion: OpenRouterBatchSuggestion,
  write: SuggestionWrite
): SortBand | undefined => {
  if (
    group.latest.direction === "out" &&
    write.incomeCategoryIds.has(suggestion.categoryId)
  ) {
    return undefined;
  }

  if (suggestion.confidence >= write.autoConfirmConfidence) {
    return "confirmed";
  }

  return "suggested";
};

const statementsIn = (
  band: SortBand,
  groups: readonly MerchantGroup[],
  suggestions: readonly OpenRouterBatchSuggestion[],
  write: SuggestionWrite
): readonly SqlStatement[] => {
  const groupsByKey = new Map(
    groups.map((group) => [group.merchantKey, group] as const)
  );

  const statementOf =
    band === "confirmed" ? confirmedStatementOf : suggestedStatementOf;

  return suggestions.flatMap((suggestion) => {
    const group = groupsByKey.get(suggestion.key);

    if (group === undefined || bandOf(group, suggestion, write) !== band) {
      return [];
    }

    return chunksOf(group.ids, IDS_PER_UPDATE).map((chunk) =>
      statementOf(write, suggestion.categoryId, chunk)
    );
  });
};

const writesFor = (
  groups: readonly MerchantGroup[],
  suggestions: readonly OpenRouterBatchSuggestion[],
  write: SuggestionWrite
): SortWrites => ({
  confirmed: statementsIn("confirmed", groups, suggestions, write),
  suggested: statementsIn("suggested", groups, suggestions, write),
});

const changesOf = (results: readonly SqliteRunResult[]): number =>
  results.reduce((total, result) => total + result.changes, 0);

const writeSorts = (
  writes: SortWrites
): Effect.Effect<SortCounts, CategorizeD1Error, SqliteClient> =>
  Effect.gen(function* writeSortsToD1() {
    const statements = [...writes.confirmed, ...writes.suggested];

    if (statements.length === 0) {
      return { autoConfirmed: 0, suggested: 0 };
    }

    const client = yield* SqliteClient;

    const written = client.batch(statements);

    const results = yield* written.pipe(
      Effect.mapError(storeError("write Jev sorts"))
    );

    return {
      autoConfirmed: changesOf(results.slice(0, writes.confirmed.length)),
      suggested: changesOf(results.slice(writes.confirmed.length)),
    };
  });

const profileQueryOf = (profileId: string | undefined): SqlStatement => {
  if (profileId === undefined) {
    return { params: [], sql: SELECT_ALL_PROFILES };
  }

  return { params: [profileId], sql: SELECT_ONE_PROFILE };
};

const pendingQueryOf = (
  profileId: string,
  sinceDate: string | undefined
): SqlStatement => {
  if (sinceDate === undefined) {
    return { params: [profileId], sql: `${SELECT_PENDING}${PENDING_ORDER}` };
  }

  return {
    params: [profileId, sinceDate],
    sql: `${SELECT_PENDING}${PENDING_SINCE}${PENDING_ORDER}`,
  };
};

const categorizeProfile = (
  profile: ProfileRow,
  settings: CategorizeSettings
): Effect.Effect<
  CategorizeProfileSummary,
  CategorizeD1Error,
  HttpClient.HttpClient | SqliteClient
> =>
  Effect.gen(function* categorizeOneProfile() {
    const categoryRows = yield* readRows(
      SELECT_CATEGORIES,
      [profile.id],
      CategoryRowSchema,
      "read categories"
    );

    const categories = choicesOf(categoryRows);

    const exampleRows = yield* readRows(
      SELECT_EXAMPLES,
      [profile.id],
      ExampleRowSchema,
      "read confirmed history"
    );

    const pendingQuery = pendingQueryOf(profile.id, settings.sinceDate);

    const pending = yield* readRows(
      pendingQuery.sql,
      pendingQuery.params,
      PendingRowSchema,
      "read pending transactions"
    );

    const groups = groupPending(pending, settings.limitPerProfile);

    const examples = examplesOf(exampleRows, categories);

    const incomeCategoryIds = incomeCategoryIdsOf(categories);

    let autoConfirmed = 0;
    let suggested = 0;
    let failures = 0;

    for (const chunk of chunksOf(groups, MERCHANTS_PER_BATCH)) {
      const answered = yield* suggestBatchWithOpenRouter(settings.config, {
        categories,
        examples,
        items: chunk.map(itemOf),
        minConfidence: settings.minConfidence,
        profileName: profile.name,
      }).pipe(Effect.result);

      if (Result.isFailure(answered)) {
        failures += 1;
      } else {
        const now = yield* Clock.currentTimeMillis;

        const writes = writesFor(chunk, answered.success, {
          autoConfirmConfidence: settings.autoConfirmConfidence,
          incomeCategoryIds,
          model: settings.suggestionModel,
          now,
          profileId: profile.id,
        });

        const counts = yield* writeSorts(writes);

        autoConfirmed += counts.autoConfirmed;
        suggested += counts.suggested;
      }
    }

    return {
      autoConfirmed,
      categorized: autoConfirmed + suggested,
      evaluatedMerchants: groups.length,
      failures,
      pendingBefore: pending.length,
      profileId: profile.id,
      suggested,
    };
  });

export const categorizePendingInD1 = (
  options: CategorizeD1Options
): Effect.Effect<
  CategorizeD1Summary,
  CategorizeD1Error,
  HttpClient.HttpClient | SqliteClient
> =>
  Effect.gen(function* categorizePending() {
    const model = options.config.model ?? DEFAULT_OPENROUTER_MODEL;

    const settings: CategorizeSettings = {
      autoConfirmConfidence: clampConfidence(
        options.autoConfirmConfidence,
        DEFAULT_CATEGORIZE_AUTO_CONFIRM_CONFIDENCE
      ),
      config: options.config,
      limitPerProfile: clampLimit(options.limitPerProfile),
      minConfidence: clampConfidence(
        options.minConfidence,
        DEFAULT_CATEGORIZE_MIN_CONFIDENCE
      ),
      sinceDate: options.sinceDate,
      suggestionModel: `jev:${model}`,
    };

    const profileQuery = profileQueryOf(options.profileId);

    const profiles = yield* readRows(
      profileQuery.sql,
      profileQuery.params,
      ProfileRowSchema,
      "read profiles"
    );

    // oxlint-disable-next-line unicorn/no-array-method-this-argument -- Effect.forEach is not Array#forEach; the callback is an effectful mapper.
    const summaries = yield* Effect.forEach(profiles, (profile) =>
      categorizeProfile(profile, settings)
    );

    return {
      model,
      profiles: summaries,
      totalAutoConfirmed: summaries.reduce(
        (total, summary) => total + summary.autoConfirmed,
        0
      ),
      totalCategorized: summaries.reduce(
        (total, summary) => total + summary.categorized,
        0
      ),
      totalEvaluatedMerchants: summaries.reduce(
        (total, summary) => total + summary.evaluatedMerchants,
        0
      ),
      totalFailures: summaries.reduce(
        (total, summary) => total + summary.failures,
        0
      ),
      totalPendingBefore: summaries.reduce(
        (total, summary) => total + summary.pendingBefore,
        0
      ),
      totalSuggested: summaries.reduce(
        (total, summary) => total + summary.suggested,
        0
      ),
    };
  });
