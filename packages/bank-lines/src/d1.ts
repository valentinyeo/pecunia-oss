import { invoiceRequiredSql } from "@pecunia/database/invoiceability";
import { SqliteClient } from "@pecunia/database/sqlite-client";
import type {
  SqliteClientError,
  SqlStatement,
} from "@pecunia/database/sqlite-client";
import { Clock, Effect, Layer, Match, Option, Predicate, Schema } from "effect";

import { BankLineStoreError } from "./bank-line-store-error.js";
import {
  AmountSchema,
  BankLineIdSchema,
  CategoryIdSchema,
  CurrencyCodeSchema,
  DateOnlySchema,
  DirectionSchema,
  LineInvoiceStatusSchema,
  MinorUnitsSchema,
  NoteTextSchema,
  ProfileIdSchema,
  ProviderAccountIdSchema,
  ReviewSchema,
  SpendingOverrideSchema,
  StatusSchema,
  TimestampMillisSchema,
} from "./model.js";
import type {
  BankLine,
  BankLineFilter,
  BankLineId,
  BankLinePage,
  LinePatch,
  ListBankLinesRequest,
  ProfileId,
  TimestampMillis,
} from "./model.js";
import { applyLinePatch } from "./patch.js";
import { filterFingerprint, selectBankLines, validateCursor } from "./query.js";
import { BankLineStore } from "./store.js";
import {
  AliasRowSchema,
  CategoryRowSchema,
  PayeeRowSchema,
  RuleRowSchema,
  StudioLineSchema,
} from "./studio-model.js";
import type { StudioBook, StudioWrite } from "./studio-model.js";

const CategoryIdRowSchema = Schema.Struct({
  id: CategoryIdSchema,
});

const TransactionRowSchema = Schema.Struct({
  base_currency: CurrencyCodeSchema,
  base_minor: MinorUnitsSchema,
  categorization: Schema.Literals([
    "applied",
    "confirmed",
    "none",
    "suggested",
  ]),
  category_id: Schema.NullOr(CategoryIdSchema),
  direction: DirectionSchema,
  id: BankLineIdSchema,
  invoice_document_id: Schema.NullOr(Schema.String),
  invoice_status: Schema.NullOr(LineInvoiceStatusSchema),
  merchant_url: Schema.NullOr(Schema.String),
  note: NoteTextSchema,
  occurred_at: TimestampMillisSchema,
  payee_name: Schema.NullOr(Schema.String),
  payee_website_url: Schema.NullOr(Schema.String),
  profile_id: ProfileIdSchema,
  provider_account_id: ProviderAccountIdSchema,
  raw_description: NoteTextSchema,
  raw_merchant: NoteTextSchema,
  raw_reference: NoteTextSchema,
  research_status: Schema.Literals(["none", "requested", "resolved"]),
  research_summary: Schema.NullOr(Schema.String),
  source_currency: CurrencyCodeSchema,
  source_minor: MinorUnitsSchema,
  spending_override: Schema.NullOr(SpendingOverrideSchema),
  status: StatusSchema,
  updated_at: TimestampMillisSchema,
  value_date: DateOnlySchema,
});

type TransactionRow = typeof TransactionRowSchema.Type;

const storeFailed =
  (action: string) =>
  (cause: SqliteClientError): BankLineStoreError =>
    new BankLineStoreError({
      message: `Could not ${action} in the D1 bank-line store: ${cause.message}`,
      repair:
        "Check that the D1 migrations are applied and the database binding is reachable, then retry.",
    });

const decodeAmount = Schema.decodeResult(AmountSchema);

const presentTextOf = (value: string | null): string | null =>
  value === null || value.trim().length === 0 ? null : value;

const toBankLine = (
  row: TransactionRow
): Effect.Effect<BankLine, BankLineStoreError> =>
  Effect.gen(function* decodeLine() {
    const amount = yield* Effect.fromResult(
      decodeAmount({
        currency: row.source_currency,
        minor: row.source_minor,
      })
    ).pipe(
      Effect.mapError(
        (cause) =>
          new BankLineStoreError({
            message: `Stored source amount on bank line ${row.id} failed validation: ${cause.message}`,
            repair:
              "Inspect the stored transaction row in D1 and fix its currency or minor units.",
          })
      )
    );

    const baseAmount = yield* Effect.fromResult(
      decodeAmount({
        currency: row.base_currency,
        minor: row.base_minor,
      })
    ).pipe(
      Effect.mapError(
        (cause) =>
          new BankLineStoreError({
            message: `Stored base amount on bank line ${row.id} failed validation: ${cause.message}`,
            repair:
              "Inspect the stored transaction row in D1 and fix its base currency or minor units.",
          })
      )
    );

    const line: BankLine = {
      accountId: row.provider_account_id,
      amount,
      baseAmount,
      category: Option.fromNullishOr(row.category_id),
      direction: row.direction,
      id: row.id,
      note: row.note,
      occurredAt: row.occurred_at,
      profileId: row.profile_id,
      raw: {
        description: row.raw_description,
        merchant: row.raw_merchant,
        reference: row.raw_reference,
      },
      review:
        row.categorization === "confirmed"
          ? ReviewSchema.cases.Reviewed.make({ at: row.updated_at })
          : ReviewSchema.cases.Awaiting.make({}),
      status: row.status,
      valueDate: row.value_date,
    };

    const merchantUrl = presentTextOf(row.merchant_url);
    const payeeWebsiteUrl = presentTextOf(row.payee_website_url);
    const researchSummary = presentTextOf(row.research_summary);

    const withPayee =
      row.payee_name === null ? line : { ...line, payeeName: row.payee_name };

    const withWebsite =
      payeeWebsiteUrl === null ? withPayee : { ...withPayee, payeeWebsiteUrl };

    const withMerchantUrl =
      merchantUrl === null ? withWebsite : { ...withWebsite, merchantUrl };

    const withStatus =
      row.research_status === "none"
        ? withMerchantUrl
        : { ...withMerchantUrl, researchStatus: row.research_status };

    const withResearch =
      researchSummary === null
        ? withStatus
        : { ...withStatus, researchSummary };

    const withOverride =
      row.spending_override === null
        ? withResearch
        : { ...withResearch, spendingOverride: row.spending_override };

    if (row.invoice_status === null) {
      return withOverride;
    }

    const withInvoice = { ...withOverride, invoiceStatus: row.invoice_status };

    return row.invoice_document_id === null
      ? withInvoice
      : { ...withInvoice, invoiceDocumentId: row.invoice_document_id };
  });

const decodeLines = (
  rows: readonly TransactionRow[]
): Effect.Effect<readonly BankLine[], BankLineStoreError> =>
  Effect.gen(function* decodeRows() {
    const decoded: BankLine[] = [];

    for (const row of rows) {
      decoded.push(yield* toBankLine(row));
    }

    return decoded;
  });

const CountRowSchema = Schema.Struct({
  total: Schema.Int,
});

interface WhereClause {
  readonly params: readonly (number | string)[];
  readonly sql: string;
}

const NO_CLAUSE: WhereClause = { params: [], sql: "" };

const optionalClause = <Value>(
  value: Option.Option<Value>,
  toClause: (present: Value) => WhereClause
): WhereClause =>
  Option.match(value, { onNone: () => NO_CLAUSE, onSome: toClause });

const categoryClause = (category: BankLineFilter["category"]): WhereClause =>
  Match.value(category).pipe(
    Match.tag("Any", () => NO_CLAUSE),
    Match.tag("Uncategorised", () => ({
      params: [],
      sql: " AND transactions.category_id IS NULL",
    })),
    Match.tag("Of", ({ categoryId }) => ({
      params: [categoryId],
      sql: " AND transactions.category_id = ?",
    })),
    Match.exhaustive
  );

const reviewClause = (review: BankLineFilter["review"]): WhereClause =>
  Match.value(review).pipe(
    Match.tag("Any", () => NO_CLAUSE),
    Match.tag("Awaiting", () => ({
      params: [],
      sql: " AND transactions.categorization <> 'confirmed'",
    })),
    Match.tag("Reviewed", () => ({
      params: [],
      sql: " AND transactions.categorization = 'confirmed'",
    })),
    Match.exhaustive
  );

const whereOf = (request: ListBankLinesRequest): WhereClause => {
  const { filter } = request;

  const clauses: readonly WhereClause[] = [
    { params: [request.profileId], sql: "transactions.profile_id = ?" },
    optionalClause(filter.account, (accountId) => ({
      params: [accountId],
      sql: " AND transactions.provider_account_id = ?",
    })),
    optionalClause(filter.amount, (range) => ({
      params: [range.currency, range.min, range.max],
      sql: " AND transactions.source_currency = ? AND transactions.source_minor >= ? AND transactions.source_minor <= ?",
    })),
    categoryClause(filter.category),
    optionalClause(filter.direction, (direction) => ({
      params: [direction],
      sql: " AND transactions.direction = ?",
    })),
    optionalClause(filter.occurred, (range) => ({
      params: [range.from, range.to],
      sql: " AND transactions.occurred_at >= ? AND transactions.occurred_at <= ?",
    })),
    reviewClause(filter.review),
  ];

  return {
    params: clauses.flatMap((clause) => clause.params),
    sql: clauses.map((clause) => clause.sql).join(""),
  };
};

const StoredCategorySchema = Schema.Struct({
  archived_at: Schema.NullOr(Schema.Finite),
  color: Schema.String,
  created_at: Schema.Finite,
  id: Schema.String,
  name: Schema.String,
  parent_id: Schema.NullOr(Schema.String),
  profile_id: Schema.String,
  spending_type: Schema.String,
});

const StoredRuleSchema = Schema.Struct({
  category_id: Schema.NullOr(Schema.String),
  client_payee_id: Schema.NullOr(Schema.String),
  counterpart_profile_id: Schema.NullOr(Schema.String),
  created_at: Schema.Finite,
  direction: Schema.String,
  enabled: Schema.Finite,
  id: Schema.String,
  kind: Schema.String,
  match_field: Schema.String,
  match_type: Schema.String,
  max_amount_minor: Schema.NullOr(Schema.Finite),
  min_amount_minor: Schema.NullOr(Schema.Finite),
  obligation_kind: Schema.NullOr(Schema.String),
  pattern: Schema.String,
  priority: Schema.Finite,
  profile_id: Schema.String,
  updated_at: Schema.Finite,
});

const StoredPayeeSchema = Schema.Struct({
  created_at: Schema.Finite,
  id: Schema.String,
  name: Schema.String,
  normalized_name: Schema.String,
  profile_id: Schema.String,
});

const StoredAliasSchema = Schema.Struct({
  created_at: Schema.Finite,
  id: Schema.String,
  match_type: Schema.String,
  pattern: Schema.String,
  payee_id: Schema.String,
  profile_id: Schema.String,
});

const StoredStudioLineSchema = Schema.Struct({
  applied_rule_id: Schema.NullOr(Schema.String),
  base_currency: Schema.String,
  base_minor: Schema.Finite,
  categorization: Schema.String,
  category_id: Schema.NullOr(Schema.String),
  classification: Schema.String,
  classification_rule_id: Schema.NullOr(Schema.String),
  direction: Schema.String,
  id: Schema.String,
  occurred_at: Schema.Finite,
  payee_id: Schema.NullOr(Schema.String),
  profile_id: Schema.String,
  raw_description: Schema.String,
  raw_merchant: Schema.String,
  raw_reference: Schema.String,
  source_currency: Schema.String,
  source_minor: Schema.Finite,
  status: Schema.String,
  value_date: Schema.String,
});

const decodeStudioRows = <Decoded>(
  schema: Schema.Decoder<Decoded>,
  table: string,
  rows: readonly object[]
) =>
  Schema.decodeUnknownEffect(schema)(rows).pipe(
    Effect.mapError(
      (cause) =>
        new BankLineStoreError({
          message: `Stored ${table} rows failed validation: ${cause.message}`,
          repair: `Inspect the ${table} rows in D1 and fix the values the message names.`,
        })
    )
  );

const studioLineQuery =
  "SELECT id, profile_id, status, direction, occurred_at, value_date, source_minor, source_currency, base_minor, base_currency, raw_merchant, raw_reference, raw_description, payee_id, category_id, categorization, classification, applied_rule_id, classification_rule_id FROM transactions WHERE profile_id = ?";

const studioRuleQuery =
  "SELECT id, profile_id, kind, match_field, match_type, pattern, direction, min_amount_minor, max_amount_minor, priority, enabled, category_id, client_payee_id, counterpart_profile_id, obligation_kind, created_at, updated_at FROM rules WHERE profile_id = ?";

const statementOf = (
  profileId: ProfileId,
  at: TimestampMillis,
  write: StudioWrite
): SqlStatement =>
  Match.value(write).pipe(
    Match.tagsExhaustive({
      Applied: ({ categoryId, lineId, ruleId }) => ({
        params: [categoryId, ruleId, at, profileId, lineId],
        sql: "UPDATE transactions SET category_id = ?, categorization = 'applied', applied_rule_id = ?, suggestion_model = NULL, suggested_at = NULL, updated_at = ? WHERE profile_id = ? AND id = ? AND categorization IN ('none', 'suggested')",
      }),
      Classified: (change) => ({
        params: [
          change.classification,
          change.ruleId,
          change.clientPayeeId,
          change.counterpartProfileId,
          at,
          profileId,
          change.lineId,
        ],
        sql: "UPDATE transactions SET classification = ?, classification_rule_id = ?, client_payee_id = ?, counterpart_profile_id = ?, updated_at = ? WHERE profile_id = ? AND id = ?",
      }),
      Confirmed: (change) => ({
        params: [change.categoryId, change.at, profileId, change.lineId],
        sql: "UPDATE transactions SET category_id = ?, categorization = 'confirmed', applied_rule_id = NULL, auto_confirmed_model = NULL, suggestion_model = NULL, suggested_at = NULL, updated_at = ? WHERE profile_id = ? AND id = ?",
      }),
      DeleteAlias: ({ aliasId }) => ({
        params: [profileId, aliasId],
        sql: "DELETE FROM merchant_aliases WHERE profile_id = ? AND id = ?",
      }),
      DeleteRule: ({ ruleId }) => ({
        params: [profileId, ruleId],
        sql: "DELETE FROM rules WHERE profile_id = ? AND id = ?",
      }),
      PutAlias: ({ alias }) => ({
        params: [
          alias.id,
          profileId,
          alias.payeeId,
          alias.matchType,
          alias.pattern,
          alias.createdAt,
        ],
        sql: "INSERT INTO merchant_aliases (id, profile_id, payee_id, match_type, pattern, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET payee_id = excluded.payee_id, match_type = excluded.match_type, pattern = excluded.pattern WHERE merchant_aliases.profile_id = excluded.profile_id",
      }),
      PutCategory: ({ category }) => ({
        params: [
          category.id,
          profileId,
          category.name,
          category.parentId,
          category.color,
          category.spendingType,
          category.createdAt,
          category.archived ? at : null,
        ],
        sql: "INSERT INTO categories (id, profile_id, name, parent_id, color, spending_type, created_at, archived_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET name = excluded.name, parent_id = excluded.parent_id, color = excluded.color, spending_type = excluded.spending_type, archived_at = CASE WHEN excluded.archived_at IS NULL THEN NULL ELSE COALESCE(categories.archived_at, excluded.archived_at) END WHERE categories.profile_id = excluded.profile_id",
      }),
      PutPayee: ({ payee }) => ({
        params: [
          payee.id,
          profileId,
          payee.name,
          payee.normalizedName,
          payee.createdAt,
        ],
        sql: "INSERT INTO payees (id, profile_id, name, normalized_name, kind, default_category_id, created_at, archived_at) VALUES (?, ?, ?, ?, 'merchant', NULL, ?, NULL) ON CONFLICT (id) DO NOTHING",
      }),
      PutRule: ({ rule }) => ({
        params: [
          rule.id,
          profileId,
          rule.kind,
          rule.matchField,
          rule.matchType,
          rule.pattern,
          rule.direction,
          rule.minAmountMinor,
          rule.maxAmountMinor,
          rule.priority,
          rule.enabled ? 1 : 0,
          rule.categoryId,
          rule.clientPayeeId,
          rule.counterpartProfileId,
          rule.obligationKind,
          rule.createdAt,
          rule.updatedAt,
        ],
        sql: "INSERT INTO rules (id, profile_id, kind, match_field, match_type, pattern, direction, min_amount_minor, max_amount_minor, priority, enabled, category_id, client_payee_id, counterpart_profile_id, obligation_kind, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET kind = excluded.kind, match_field = excluded.match_field, match_type = excluded.match_type, pattern = excluded.pattern, direction = excluded.direction, min_amount_minor = excluded.min_amount_minor, max_amount_minor = excluded.max_amount_minor, priority = excluded.priority, enabled = excluded.enabled, category_id = excluded.category_id, client_payee_id = excluded.client_payee_id, counterpart_profile_id = excluded.counterpart_profile_id, obligation_kind = excluded.obligation_kind, updated_at = excluded.updated_at WHERE rules.profile_id = excluded.profile_id",
      }),
    })
  );

const INVOICE_DOCUMENTS_OF_LINE =
  "FROM invoice_documents WHERE invoice_documents.profile_id = transactions.profile_id AND invoice_documents.transaction_id = transactions.id";

const INVOICE_STATUS_COLUMN = `CASE WHEN transactions.direction <> 'out' OR transactions.status = 'reversed' OR NOT EXISTS (SELECT 1 FROM profiles WHERE profiles.id = transactions.profile_id AND profiles.kind = 'business') THEN NULL WHEN EXISTS (SELECT 1 ${INVOICE_DOCUMENTS_OF_LINE} AND invoice_documents.archive_state = 'archived') THEN 'archived' WHEN EXISTS (SELECT 1 ${INVOICE_DOCUMENTS_OF_LINE}) THEN 'attached' WHEN NOT (${invoiceRequiredSql("transactions")}) THEN NULL WHEN EXISTS (SELECT 1 FROM invoice_exceptions WHERE invoice_exceptions.profile_id = transactions.profile_id AND invoice_exceptions.transaction_id = transactions.id) THEN 'excepted' ELSE 'missing' END AS invoice_status`;

const INVOICE_DOCUMENT_COLUMN = `(SELECT invoice_documents.id ${INVOICE_DOCUMENTS_OF_LINE} ORDER BY invoice_documents.archive_state = 'archived' DESC, invoice_documents.created_at DESC, invoice_documents.id ASC LIMIT 1) AS invoice_document_id`;

const SELECT_LINE_COLUMNS = `id, profile_id, provider_account_id, status, direction, occurred_at, value_date, source_minor, source_currency, base_minor, base_currency, raw_merchant, raw_reference, raw_description, note, category_id, categorization, updated_at, research_status, research_summary, merchant_url, spending_override, (SELECT payees.name FROM payees WHERE payees.profile_id = transactions.profile_id AND payees.id = transactions.payee_id) AS payee_name, (SELECT payees.website_url FROM payees WHERE payees.profile_id = transactions.profile_id AND payees.id = transactions.payee_id) AS payee_website_url, ${INVOICE_STATUS_COLUMN}, ${INVOICE_DOCUMENT_COLUMN}`;

export const d1BankLineStoreLayer = Layer.effect(
  BankLineStore,
  Effect.gen(function* makeD1BankLineStore() {
    const client = yield* SqliteClient;

    const categories = Effect.fn("D1BankLineStore.categories")(
      function* categories(profileId: ProfileId) {
        const rows = yield* client
          .query(
            "SELECT id FROM categories WHERE profile_id = ? AND archived_at IS NULL",
            [profileId],
            CategoryIdRowSchema
          )
          .pipe(Effect.mapError(storeFailed("read categories")));

        return rows.map((row) => row.id);
      }
    );

    const lines = Effect.fn("D1BankLineStore.lines")(function* lines(
      profileId: ProfileId
    ) {
      const rows = yield* client
        .query(
          `SELECT ${SELECT_LINE_COLUMNS} FROM transactions WHERE profile_id = ? ORDER BY occurred_at DESC, id DESC`,
          [profileId],
          TransactionRowSchema
        )
        .pipe(Effect.mapError(storeFailed("read bank lines")));

      return yield* decodeLines(rows);
    });

    const page = Effect.fn("D1BankLineStore.page")(function* page(
      request: ListBankLinesRequest
    ) {
      const fingerprint = filterFingerprint(
        request.profileId,
        request.filter,
        request.search
      );

      const { cursor } = request;

      yield* validateCursor(cursor, fingerprint);

      const where = whereOf(request);

      if (request.search.trim() !== "") {
        const filteredRows = yield* client
          .query(
            `SELECT ${SELECT_LINE_COLUMNS} FROM transactions WHERE ${where.sql} ORDER BY transactions.occurred_at DESC, transactions.id ASC`,
            where.params,
            TransactionRowSchema
          )
          .pipe(Effect.mapError(storeFailed("read filtered bank lines")));

        const filtered = yield* decodeLines(filteredRows);

        return yield* selectBankLines(filtered, request);
      }

      const after = optionalClause(cursor, (position) => ({
        params: [position.occurredAt, position.occurredAt, position.id],
        sql: " AND transactions.occurred_at <= ? AND (transactions.occurred_at < ? OR transactions.id > ?)",
      }));

      const { counted, rows } = yield* Effect.all(
        {
          counted: client.query(
            `SELECT COUNT(*) AS total FROM transactions WHERE ${where.sql}`,
            where.params,
            CountRowSchema
          ),
          rows: client.query(
            `SELECT ${SELECT_LINE_COLUMNS} FROM transactions WHERE ${where.sql}${after.sql} ORDER BY transactions.occurred_at DESC, transactions.id ASC LIMIT ?`,
            [...where.params, ...after.params, request.limit + 1],
            TransactionRowSchema
          ),
        },
        { concurrency: "unbounded" }
      ).pipe(Effect.mapError(storeFailed("read a page of bank lines")));

      const decoded = yield* decodeLines(rows);
      const pageLines = decoded.slice(0, request.limit);
      const last = pageLines.at(-1);
      const hasMore = last !== undefined && decoded.length > request.limit;

      const result: BankLinePage = {
        lines: pageLines,
        next: hasMore
          ? Option.some({
              fingerprint,
              id: last.id,
              occurredAt: last.occurredAt,
            })
          : Option.none(),
        total: counted.at(0)?.total ?? 0,
      };

      return result;
    });

    const patch = Effect.fn("D1BankLineStore.patch")(function* patch(
      profileId: ProfileId,
      lineId: BankLineId,
      change: LinePatch
    ) {
      const existingRows = yield* client
        .query(
          `SELECT ${SELECT_LINE_COLUMNS} FROM transactions WHERE profile_id = ? AND id = ?`,
          [profileId, lineId],
          TransactionRowSchema
        )
        .pipe(Effect.mapError(storeFailed("read bank line before patch")));

      const currentRow = existingRows.at(0);

      if (currentRow === undefined) {
        return Option.none<BankLine>();
      }

      const current = yield* toBankLine(currentRow);
      const next = applyLinePatch(current, change);
      const nextCategoryId = Option.getOrNull(next.category);
      const nowMillis = yield* Clock.currentTimeMillis;

      const updatedAt = Match.value(next.review).pipe(
        Match.tag("Awaiting", () => nowMillis),
        Match.tag("Reviewed", ({ at }) => at),
        Match.exhaustive
      );

      const categoryChanged = !Predicate.isTagged(change.category, "Unchanged");
      const reviewMarked = Predicate.isTagged(change.review, "Mark");

      const nextCategorization = (() => {
        if (nextCategoryId === null) {
          return "none" as const;
        }

        return categoryChanged || reviewMarked
          ? ("confirmed" as const)
          : currentRow.categorization;
      })();

      const clearsProvenance =
        nextCategorization === "none" || nextCategorization === "confirmed";

      yield* clearsProvenance
        ? client
            .execute(
              "UPDATE transactions SET category_id = ?, categorization = ?, applied_rule_id = NULL, auto_confirmed_model = NULL, suggestion_model = NULL, suggested_at = NULL, note = ?, updated_at = ? WHERE profile_id = ? AND id = ?",
              [
                nextCategoryId,
                nextCategorization,
                next.note,
                updatedAt,
                profileId,
                lineId,
              ]
            )
            .pipe(Effect.mapError(storeFailed("update bank line")))
        : client
            .execute(
              "UPDATE transactions SET note = ?, updated_at = ? WHERE profile_id = ? AND id = ?",
              [next.note, updatedAt, profileId, lineId]
            )
            .pipe(Effect.mapError(storeFailed("update bank line note")));

      return Option.some(next);
    });

    const studio = Effect.fn("D1BankLineStore.studio")(function* studio(
      profileId: ProfileId
    ) {
      const categoryQuery = client
        .query(
          "SELECT id, profile_id, name, parent_id, color, spending_type, created_at, archived_at FROM categories WHERE profile_id = ?",
          [profileId],
          StoredCategorySchema
        )
        .pipe(Effect.mapError(storeFailed("read categories")));

      const ruleQuery = client
        .query(studioRuleQuery, [profileId], StoredRuleSchema)
        .pipe(Effect.mapError(storeFailed("read rules")));

      const payeeQuery = client
        .query(
          "SELECT id, profile_id, name, normalized_name, created_at FROM payees WHERE profile_id = ?",
          [profileId],
          StoredPayeeSchema
        )
        .pipe(Effect.mapError(storeFailed("read payees")));

      const aliasQuery = client
        .query(
          "SELECT id, profile_id, payee_id, match_type, pattern, created_at FROM merchant_aliases WHERE profile_id = ?",
          [profileId],
          StoredAliasSchema
        )
        .pipe(Effect.mapError(storeFailed("read merchant aliases")));

      const lineQuery = client
        .query(studioLineQuery, [profileId], StoredStudioLineSchema)
        .pipe(Effect.mapError(storeFailed("read bank lines")));

      const stored = yield* Effect.all(
        {
          aliases: aliasQuery,
          categories: categoryQuery,
          lines: lineQuery,
          payees: payeeQuery,
          rules: ruleQuery,
        },
        { concurrency: "unbounded" }
      );

      const aliases = yield* decodeStudioRows(
        Schema.Array(AliasRowSchema),
        "merchant_aliases",
        stored.aliases.map((row) => ({
          createdAt: row.created_at,
          id: row.id,
          matchType: row.match_type,
          pattern: row.pattern,
          payeeId: row.payee_id,
          profileId: row.profile_id,
        }))
      );

      const studioCategories = yield* decodeStudioRows(
        Schema.Array(CategoryRowSchema),
        "categories",
        stored.categories.map((row) => ({
          archived: row.archived_at !== null,
          color: row.color,
          createdAt: row.created_at,
          id: row.id,
          name: row.name,
          parentId: row.parent_id,
          profileId: row.profile_id,
          spendingType: row.spending_type,
        }))
      );

      const studioLines = yield* decodeStudioRows(
        Schema.Array(StudioLineSchema),
        "transactions",
        stored.lines.map((row) => ({
          amount: { currency: row.source_currency, minor: row.source_minor },
          appliedRuleId: row.applied_rule_id,
          baseAmount: { currency: row.base_currency, minor: row.base_minor },
          categorization: row.categorization,
          categoryId: row.category_id,
          classification: row.classification,
          classificationRuleId: row.classification_rule_id,
          description: row.raw_description,
          direction: row.direction,
          id: row.id,
          merchant: row.raw_merchant,
          occurredAt: row.occurred_at,
          payeeId: row.payee_id,
          profileId: row.profile_id,
          reference: row.raw_reference,
          status: row.status,
          valueDate: row.value_date,
        }))
      );

      const payees = yield* decodeStudioRows(
        Schema.Array(PayeeRowSchema),
        "payees",
        stored.payees.map((row) => ({
          createdAt: row.created_at,
          id: row.id,
          name: row.name,
          normalizedName: row.normalized_name,
          profileId: row.profile_id,
        }))
      );

      const rules = yield* decodeStudioRows(
        Schema.Array(RuleRowSchema),
        "rules",
        stored.rules.map((row) => ({
          categoryId: row.category_id,
          clientPayeeId: row.client_payee_id,
          counterpartProfileId: row.counterpart_profile_id,
          createdAt: row.created_at,
          direction: row.direction,
          enabled: row.enabled === 1,
          id: row.id,
          kind: row.kind,
          matchField: row.match_field,
          matchType: row.match_type,
          maxAmountMinor: row.max_amount_minor,
          minAmountMinor: row.min_amount_minor,
          obligationKind: row.obligation_kind,
          pattern: row.pattern,
          priority: row.priority,
          profileId: row.profile_id,
          updatedAt: row.updated_at,
        }))
      );

      const book: StudioBook = {
        aliases,
        categories: studioCategories,
        lines: studioLines,
        payees,
        rules,
      };

      return book;
    });

    const commit = Effect.fn("D1BankLineStore.commit")(function* commit(
      profileId: ProfileId,
      writes: readonly StudioWrite[],
      at: TimestampMillis
    ) {
      if (writes.length === 0) {
        return;
      }

      yield* client
        .batch(writes.map((write) => statementOf(profileId, at, write)))
        .pipe(Effect.mapError(storeFailed("write the categorization studio")));
    });

    return BankLineStore.of({ categories, commit, lines, page, patch, studio });
  })
);
