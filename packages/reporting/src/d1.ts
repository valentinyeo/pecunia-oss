// oxlint-disable anti-slop-effect/no-manual-tagged-construction -- D1 rows are assembled as encoded wire objects and validated through the core model codecs
import type {
  Category,
  Payee,
  Rate,
  TaxObligation,
  Transaction,
} from "@pecunia/core/model";
import { codecs } from "@pecunia/core/model";
import { NO_INVOICE_CLASSIFICATIONS_SQL } from "@pecunia/database/invoiceability";
import { SqliteClient } from "@pecunia/database/sqlite-client";
import type { SqliteClientError } from "@pecunia/database/sqlite-client";
import {
  Clock,
  DateTime,
  Effect,
  Layer,
  Match,
  Option,
  Result,
  Schema,
} from "effect";

import { addDays, monthOfDate, ordinalOf, startOfMonth } from "./date.js";
import { ReportSourceError } from "./errors.js";
import type {
  AccountBalance,
  Bound,
  CurrencyCode,
  DateOnly,
  EntityProfile,
  HoldingPosition,
  ProfileId,
  RecurringCharge,
  YearMonth,
} from "./model.js";
import {
  AccountBalanceSchema,
  CancelledRebillSchema,
  CurrencyCodeSchema,
  DateOnlySchema,
  EntityProfileSchema,
  HoldingPositionSchema,
  PayeeIdSchema,
  RecurringChargeSchema,
  StaleFeedAccountSchema,
  YearMonthSchema,
} from "./model.js";
import { compareText } from "./money.js";
import { ReportSource } from "./source.js";
import type {
  ControlRoomLedgerSummary,
  EntityComplianceSnapshot,
  SpendVendorMonth,
} from "./source.js";
import type { MerchantAliasRule } from "./vendor-canonical.js";

const ProfileCurrencyRowSchema = Schema.Struct({
  base_currency: CurrencyCodeSchema,
});

const CategoryRowSchema = Schema.Struct({
  archived_at: Schema.NullOr(Schema.Int),
  color: Schema.String,
  id: Schema.String,
  name: Schema.String,
  parent_id: Schema.NullOr(Schema.String),
  profile_id: Schema.String,
  spending_type: Schema.String,
});

const PayeeRowSchema = Schema.Struct({
  archived_at: Schema.NullOr(Schema.Int),
  default_category_id: Schema.NullOr(Schema.String),
  id: Schema.String,
  kind: Schema.String,
  name: Schema.String,
  profile_id: Schema.String,
});

const MerchantAliasRowSchema = Schema.Struct({
  match_type: Schema.Literals(["contains", "exact", "prefix"]),
  pattern: Schema.String,
  payee_id: Schema.String,
});

const AccountBalanceRowSchema = Schema.Struct({
  balance_currency: CurrencyCodeSchema,
  balance_minor: Schema.Int,
  id: Schema.String,
  kind: Schema.String,
  label: Schema.String,
});

const ObligationRowSchema = Schema.Struct({
  allocated_minor: Schema.Int,
  amount_currency: Schema.String,
  amount_minor: Schema.Int,
  books_status: Schema.String,
  due_on: Schema.String,
  id: Schema.String,
  kind: Schema.String,
  label: Schema.String,
  period_ends_on: Schema.String,
  profile_id: Schema.String,
  settled_occurred_at: Schema.NullOr(Schema.Int),
  settled_transaction_id: Schema.NullOr(Schema.String),
  status: Schema.String,
  synced_at: Schema.Int,
  tax_profile_id: Schema.String,
  write_off_reason: Schema.NullOr(Schema.String),
});

const TransactionRowSchema = Schema.Struct({
  applied_rule_id: Schema.NullOr(Schema.String),
  base_currency: Schema.String,
  base_minor: Schema.Int,
  categorization: Schema.String,
  category_id: Schema.NullOr(Schema.String),
  classification: Schema.String,
  classification_rule_id: Schema.NullOr(Schema.String),
  client_payee_id: Schema.NullOr(Schema.String),
  counterpart_profile_id: Schema.NullOr(Schema.String),
  created_at: Schema.Int,
  direction: Schema.String,
  external_id: Schema.String,
  fee_currency: Schema.NullOr(Schema.String),
  fee_minor: Schema.NullOr(Schema.Int),
  id: Schema.String,
  note: Schema.String,
  occurred_at: Schema.Int,
  payee_id: Schema.NullOr(Schema.String),
  profile_id: Schema.String,
  provider_account_id: Schema.String,
  rate: Schema.NullOr(Schema.Finite),
  rate_as_of: Schema.NullOr(Schema.String),
  raw_description: Schema.String,
  raw_merchant: Schema.String,
  raw_reference: Schema.String,
  rule_obligation_kind: Schema.NullOr(Schema.String),
  source_currency: Schema.String,
  source_minor: Schema.Int,
  spending_override: Schema.NullOr(Schema.Literals(["business", "personal"])),
  status: Schema.String,
  suggested_at: Schema.NullOr(Schema.Int),
  suggestion_model: Schema.NullOr(Schema.String),
  updated_at: Schema.Int,
  value_date: Schema.String,
});

const HeldMonthRowSchema = Schema.Struct({
  month: YearMonthSchema,
});

const SpendVendorMonthRowSchema = Schema.Struct({
  month: YearMonthSchema,
  payee_id: Schema.NullOr(PayeeIdSchema),
  raw_description: Schema.String,
  raw_merchant: Schema.String,
});

const ControlRoomSummaryRowSchema = Schema.Struct({
  mixed: Schema.Int,
  period_income_minor: Schema.Finite,
  period_spend_minor: Schema.Finite,
  rolling_income_minor: Schema.Finite,
  suggested_count: Schema.Int,
  uncategorized_count: Schema.Int,
});

const MixedCurrencyRowSchema = Schema.Struct({
  mixed: Schema.Int,
});

const ProfileRowSchema = Schema.Struct({
  kind: Schema.String,
  name: Schema.String,
});

const HoldingRowSchema = Schema.Struct({
  cost_basis_currency: Schema.NullOr(Schema.String),
  cost_basis_minor: Schema.NullOr(Schema.Int),
  id: Schema.String,
  last_price_currency: Schema.NullOr(Schema.String),
  last_price_minor: Schema.NullOr(Schema.Int),
  quantity_micros: Schema.Int,
  state: Schema.String,
});

const SubscriptionRowSchema = Schema.Struct({
  base_currency: Schema.String,
  frequency: Schema.String,
  id: Schema.String,
  payee_name: Schema.NullOr(Schema.String),
  status: Schema.String,
  typical_base_minor: Schema.Int,
});

const ExchangeRateRowSchema = Schema.Struct({
  base_currency: Schema.String,
  quote_currency: Schema.String,
  rate: Schema.Finite,
});

const MissingInvoicesCountRowSchema = Schema.Struct({
  month_count: Schema.Int,
  ninety_day_count: Schema.Int,
});

const CancelledRebillRowSchema = Schema.Struct({
  amount_minor: Schema.Int,
  currency: Schema.String,
  merchant: Schema.String,
  occurred_on: Schema.String,
  profile_id: Schema.String,
  subscription_id: Schema.String,
});

const StaleFeedRowSchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  last_synced_at: Schema.NullOr(Schema.Int),
});

const MS_PER_DAY = 86_400_000;

const STALE_FEED_DAYS = 7;

const MISSING_INVOICES_WINDOW_DAYS = 90;

const COUNTED_FLOW_SQL =
  "t.status = 'posted' AND t.direction <> 'neutral' AND t.classification NOT IN ('excluded', 'internal_transfer', 'self_transfer')";

const SPEND_FLOW_SQL = `${COUNTED_FLOW_SQL} AND t.direction = 'out' AND t.classification <> 'tax_payment'`;

const INCOME_FLOW_SQL = `${COUNTED_FLOW_SQL} AND t.direction = 'in' AND t.classification <> 'refund'`;

const BASE_AMOUNT_SQL =
  "CASE WHEN t.source_currency = t.base_currency THEN t.source_minor ELSE t.base_minor END";

type ControlRoomSummaryRow = typeof ControlRoomSummaryRowSchema.Type;

type ObligationRow = typeof ObligationRowSchema.Type;

type TransactionRow = typeof TransactionRowSchema.Type;

type HoldingRow = typeof HoldingRowSchema.Type;

const moneyWireOf = (currency: string | null, minor: number | null) =>
  currency === null || minor === null ? null : { currency, minor };

const decodeProfile = Schema.decodeUnknownEffect(EntityProfileSchema);

const decodeAccountBalance = Schema.decodeUnknownResult(AccountBalanceSchema);

const decodeHolding = Schema.decodeUnknownResult(HoldingPositionSchema);

const decodeCharge = Schema.decodeUnknownResult(RecurringChargeSchema);

const decodeCancelledRebill = Schema.decodeUnknownResult(CancelledRebillSchema);

const decodeStaleFeedAccount = Schema.decodeUnknownResult(
  StaleFeedAccountSchema
);

const daysSinceSyncOf = (
  todayEndMs: number,
  lastSyncedAt: number | null
): number | null =>
  lastSyncedAt === null
    ? null
    : Math.max(0, Math.floor((todayEndMs - lastSyncedAt) / MS_PER_DAY));

const holdingWireOf = (row: HoldingRow) => ({
  costBasis: moneyWireOf(row.cost_basis_currency, row.cost_basis_minor),
  lastPrice: moneyWireOf(row.last_price_currency, row.last_price_minor),
  quantityMicros: row.quantity_micros,
  state: row.state,
});

const sourceFailed =
  (action: string) =>
  (cause: SqliteClientError): ReportSourceError =>
    new ReportSourceError({
      message: `Could not ${action} from the D1 report source: ${cause.message}`,
      repair:
        "Check that the D1 migrations are applied and the database binding is reachable, then retry.",
    });

const decodeFailed =
  (label: string) =>
  (cause: Schema.SchemaError): ReportSourceError =>
    new ReportSourceError({
      message: `Stored ${label} row failed domain validation: ${cause.message}`,
      repair:
        "Inspect the stored row in D1 and repair any malformed amount, date, or status fields.",
    });

const decodeAll = <Row, A>(
  rows: readonly Row[],
  decode: (row: Row) => Result.Result<A, Schema.SchemaError>,
  labelOf: (row: Row) => string
): Effect.Effect<readonly A[], ReportSourceError> =>
  Effect.suspend(() => {
    const decoded: A[] = [];

    for (const row of rows) {
      const result = decode(row);

      if (Result.isFailure(result)) {
        return Effect.fail(decodeFailed(labelOf(row))(result.failure));
      }

      decoded.push(result.success);
    }

    return Effect.succeed(decoded);
  });

interface TransactionWindow {
  readonly params: readonly DateOnly[];
  readonly sql: string;
}

const transactionWindowOf = (bound: Bound): TransactionWindow =>
  Match.value(bound).pipe(
    Match.tagsExhaustive({
      All: () => ({ params: [], sql: "" }),
      Between: ({ from, to }) => ({
        params: [from, to],
        sql: " AND t.value_date >= ? AND t.value_date <= ?",
      }),
    })
  );

const controlRoomSummaryOf = (
  row: ControlRoomSummaryRow
): Option.Option<ControlRoomLedgerSummary> => {
  const sums = [
    row.period_income_minor,
    row.period_spend_minor,
    row.rolling_income_minor,
  ];

  if (row.mixed !== 0 || !sums.every((sum) => Number.isSafeInteger(sum))) {
    return Option.none();
  }

  return Option.some({
    inbox: {
      suggestedCount: row.suggested_count,
      totalNeedsAction: row.suggested_count + row.uncategorized_count,
      uncategorizedCount: row.uncategorized_count,
    },
    periodIncomeMinor: BigInt(row.period_income_minor),
    periodSpendMinor: BigInt(row.period_spend_minor),
    rolling12mIncomeMinor: BigInt(row.rolling_income_minor),
  });
};

const isoOf = (millis: number): string =>
  DateTime.formatIso(DateTime.makeUnsafe(millis));

const utcDateOf = (millis: number): string => isoOf(millis).slice(0, 10);

const rateKey = (from: string, to: string): string => `${from}->${to}`;

const decodeRate = (value: number): Option.Option<Rate> => {
  if (!Number.isFinite(value) || value <= 0) {
    return Option.none();
  }

  const fixed = value.toFixed(8).replace(/0+$/u, "").replace(/\.$/u, "");
  const decoded = codecs.rate.decode(fixed);

  return Result.isSuccess(decoded)
    ? Option.some(decoded.success)
    : Option.none();
};

const spendingOverrideWireOf = (row: TransactionRow) =>
  row.spending_override === null
    ? {}
    : { spendingOverride: row.spending_override };

const categorizationWireOf = (row: TransactionRow) => {
  if (row.categorization === "applied") {
    return {
      _tag: "Applied" as const,
      at: isoOf(row.updated_at),
      categoryId: row.category_id,
      ruleId: row.applied_rule_id,
    };
  }

  if (row.categorization === "confirmed") {
    return {
      _tag: "Confirmed" as const,
      at: isoOf(row.updated_at),
      categoryId: row.category_id,
    };
  }

  if (row.categorization === "suggested") {
    return {
      _tag: "Suggested" as const,
      at: isoOf(row.suggested_at ?? row.updated_at),
      categoryId: row.category_id,
      model: row.suggestion_model,
    };
  }

  return { _tag: "None" as const };
};

const classificationWireOf = (row: TransactionRow) => {
  if (row.classification === "excluded") {
    return {
      _tag: "Excluded" as const,
      ruleId: row.classification_rule_id,
    };
  }

  if (row.classification === "income") {
    return {
      _tag: "Income" as const,
      clientPayeeId: row.client_payee_id,
      ruleId: row.classification_rule_id,
    };
  }

  if (row.classification === "internal_transfer") {
    return {
      _tag: "InternalTransfer" as const,
      ruleId: row.classification_rule_id,
    };
  }

  if (row.classification === "refund") {
    return {
      _tag: "Refund" as const,
      ofPayeeId: row.payee_id,
      ruleId: row.classification_rule_id,
    };
  }

  if (row.classification === "self_transfer") {
    return {
      _tag: "SelfTransfer" as const,
      counterpartProfileId: row.counterpart_profile_id,
      ruleId: row.classification_rule_id,
    };
  }

  if (row.classification === "tax_payment") {
    return {
      _tag: "TaxPayment" as const,
      obligationKind: row.rule_obligation_kind ?? "tax",
      ruleId: row.classification_rule_id,
    };
  }

  return { _tag: "None" as const };
};

const obligationStatusWireOf = (row: ObligationRow) => {
  if (row.status === "paid") {
    return {
      _tag: "Paid" as const,
      at: isoOf(row.settled_occurred_at ?? row.synced_at),
      settledBy: row.settled_transaction_id,
    };
  }

  if (row.status === "written_off") {
    return {
      _tag: "WrittenOff" as const,
      reason: row.write_off_reason,
    };
  }

  return {
    _tag: "Estimated" as const,
    booksStatus: row.books_status,
  };
};

const remainingMinorOf = (row: ObligationRow): number =>
  row.status === "estimated"
    ? Math.max(0, row.amount_minor - row.allocated_minor)
    : row.amount_minor;

export interface D1ReportSourceOptions {
  readonly today?: DateOnly;
}

const todayOf =
  (
    options: D1ReportSourceOptions
  ): (() => Effect.Effect<DateOnly, ReportSourceError>) =>
  () =>
    options.today === undefined
      ? Clock.currentTimeMillis.pipe(
          Effect.flatMap((millis) =>
            Schema.decodeEffect(DateOnlySchema)(utcDateOf(millis)).pipe(
              Effect.mapError(decodeFailed("clock date"))
            )
          )
        )
      : Effect.succeed(options.today);

export const d1ReportSourceLayer = (
  options: D1ReportSourceOptions = {}
): Layer.Layer<ReportSource, never, SqliteClient> =>
  Layer.effect(
    ReportSource,
    Effect.gen(function* makeD1ReportSource() {
      const sqlite = yield* SqliteClient;
      const rateCache = new Map<string, Rate>();
      const resolveToday = todayOf(options);

      const refreshRates = sqlite
        .query(
          `SELECT base_currency, quote_currency, rate
           FROM (
             SELECT
               base_currency,
               quote_currency,
               rate,
               as_of,
               fetched_at,
               ROW_NUMBER() OVER (
                 PARTITION BY base_currency, quote_currency
                 ORDER BY as_of DESC, fetched_at DESC
               ) AS rn
             FROM exchange_rates
           )
           WHERE rn = 1
           ORDER BY as_of DESC, fetched_at DESC`,
          [],
          ExchangeRateRowSchema
        )
        .pipe(
          Effect.tap((rows) =>
            Effect.sync(() => {
              rateCache.clear();

              for (const row of rows) {
                const directKey = rateKey(
                  row.base_currency,
                  row.quote_currency
                );

                if (!rateCache.has(directKey)) {
                  const direct = decodeRate(row.rate);

                  if (Option.isSome(direct)) {
                    rateCache.set(directKey, direct.value);
                  }
                }

                const inverseKey = rateKey(
                  row.quote_currency,
                  row.base_currency
                );

                if (!rateCache.has(inverseKey) && row.rate > 0) {
                  const inverse = decodeRate(1 / row.rate);

                  if (Option.isSome(inverse)) {
                    rateCache.set(inverseKey, inverse.value);
                  }
                }
              }
            })
          ),
          Effect.asVoid,
          Effect.mapError(sourceFailed("read exchange rates"))
        );

      const baseCurrency = (
        profileId: ProfileId
      ): Effect.Effect<CurrencyCode, ReportSourceError> =>
        sqlite
          .query(
            "SELECT base_currency FROM profiles WHERE id = ? LIMIT 1",
            [profileId],
            ProfileCurrencyRowSchema
          )
          .pipe(
            Effect.mapError(sourceFailed("read profile base currency")),
            Effect.flatMap((rows) => {
              const [row] = rows;

              if (row === undefined) {
                return Effect.fail(
                  new ReportSourceError({
                    message: `Profile ${profileId} does not exist in D1.`,
                    repair:
                      "Choose a profile returned by `readSetup`, or create the profile before reading reports.",
                  })
                );
              }

              return Effect.succeed(row.base_currency);
            })
          );

      const accounts = (
        profileId: ProfileId
      ): Effect.Effect<readonly AccountBalance[], ReportSourceError> =>
        Effect.gen(function* loadAccounts() {
          const accountQuery = sqlite
            .query(
              `SELECT
                 pa.id,
                 pa.label,
                 pa.kind,
                 CASE
                   WHEN pa.balance_minor IS NOT NULL AND pa.balance_currency IS NOT NULL
                   THEN pa.balance_currency
                   ELSE p.base_currency
                 END AS balance_currency,
                 CASE
                   WHEN pa.balance_minor IS NOT NULL AND pa.balance_currency IS NOT NULL
                   THEN pa.balance_minor
                   ELSE COALESCE(
                     (
                       SELECT SUM(
                         CASE
                           WHEN t.status = 'posted' AND t.direction = 'in' THEN t.base_minor
                           WHEN t.status = 'posted' AND t.direction = 'out' THEN -t.base_minor
                           ELSE 0
                         END
                       )
                       FROM transactions t
                       WHERE t.provider_account_id = pa.id AND t.profile_id = pa.profile_id
                     ),
                     0
                   )
                 END AS balance_minor
               FROM provider_accounts pa
               INNER JOIN profiles p ON p.id = pa.profile_id
               WHERE pa.profile_id = ? AND pa.archived_at IS NULL
               ORDER BY pa.label ASC, pa.id ASC`,
              [profileId],
              AccountBalanceRowSchema
            )
            .pipe(Effect.mapError(sourceFailed("read account balances")));

          const [, rows] = yield* Effect.all([refreshRates, accountQuery], {
            concurrency: "unbounded",
          });

          return yield* decodeAll(
            rows,
            (row) =>
              decodeAccountBalance({
                accountId: row.id,
                balance: {
                  currency: row.balance_currency,
                  minor: row.balance_minor,
                },
                kind: row.kind === "investment" ? "brokerage" : "current",
                name: row.label,
              }),
            (row) => `account ${row.id}`
          );
        });

      const categories = (
        profileId: ProfileId
      ): Effect.Effect<readonly Category[], ReportSourceError> =>
        sqlite
          .query(
            "SELECT id, profile_id, name, parent_id, color, spending_type, archived_at FROM categories WHERE profile_id = ? ORDER BY name ASC, id ASC",
            [profileId],
            CategoryRowSchema
          )
          .pipe(
            Effect.mapError(sourceFailed("read categories")),
            Effect.flatMap((rows) =>
              decodeAll(
                rows,
                (row) =>
                  codecs.category.decode({
                    archivedAt:
                      row.archived_at === null ? null : isoOf(row.archived_at),
                    color: row.color,
                    id: row.id,
                    name: row.name,
                    parentId: row.parent_id,
                    profileId: row.profile_id,
                    spendingType: row.spending_type,
                  }),
                (row) => `category ${row.id}`
              )
            )
          );

      const payees = (
        profileId: ProfileId
      ): Effect.Effect<readonly Payee[], ReportSourceError> =>
        sqlite
          .query(
            "SELECT id, profile_id, name, kind, default_category_id, archived_at FROM payees WHERE profile_id = ? ORDER BY name ASC, id ASC",
            [profileId],
            PayeeRowSchema
          )
          .pipe(
            Effect.mapError(sourceFailed("read payees")),
            Effect.flatMap((rows) =>
              decodeAll(
                rows,
                (row) =>
                  codecs.payee.decode({
                    archivedAt:
                      row.archived_at === null ? null : isoOf(row.archived_at),
                    defaultCategoryId: row.default_category_id,
                    id: row.id,
                    kind: row.kind,
                    name: row.name,
                    profileId: row.profile_id,
                  }),
                (row) => `payee ${row.id}`
              )
            )
          );

      const merchantAliases = (
        profileId: ProfileId
      ): Effect.Effect<readonly MerchantAliasRule[], ReportSourceError> =>
        sqlite
          .query(
            "SELECT payee_id, match_type, pattern FROM merchant_aliases WHERE profile_id = ?",
            [profileId],
            MerchantAliasRowSchema
          )
          .pipe(
            Effect.mapError(sourceFailed("read merchant aliases")),
            Effect.map((rows) =>
              rows.map((row) => ({
                matchType: row.match_type,
                pattern: row.pattern,
                payeeId: row.payee_id,
              }))
            )
          );

      const obligations = (
        profileId: ProfileId
      ): Effect.Effect<readonly TaxObligation[], ReportSourceError> =>
        sqlite
          .query(
            `SELECT
               o.id,
               o.profile_id,
               o.tax_profile_id,
               o.kind,
               o.period_ends_on,
               o.due_on,
               o.label,
               o.amount_minor,
               o.amount_currency,
               COALESCE((
                 SELECT SUM(p.allocated_minor)
                 FROM tax_obligation_payments p
                 WHERE p.obligation_id = o.id
                   AND p.profile_id = o.profile_id
                   AND p.allocated_currency = o.amount_currency
               ), 0) AS allocated_minor,
               o.status,
               o.settled_transaction_id,
               o.books_status,
               o.write_off_reason,
               o.synced_at,
               t.occurred_at AS settled_occurred_at
             FROM tax_obligations o
             LEFT JOIN transactions t
               ON t.id = o.settled_transaction_id AND t.profile_id = o.profile_id
             WHERE o.profile_id = ?
             ORDER BY o.due_on ASC, o.id ASC`,
            [profileId],
            ObligationRowSchema
          )
          .pipe(
            Effect.mapError(sourceFailed("read tax obligations")),
            Effect.flatMap((rows) =>
              decodeAll(
                rows,
                (row) =>
                  codecs.taxObligation.decode({
                    amount: {
                      currency: row.amount_currency,
                      minor: remainingMinorOf(row),
                    },
                    dueOn: row.due_on,
                    id: row.id,
                    kind: row.kind,
                    label: row.label,
                    periodEndsOn: row.period_ends_on,
                    profileId: row.profile_id,
                    status: obligationStatusWireOf(row),
                    syncedAt: isoOf(row.synced_at),
                    taxProfileId: row.tax_profile_id,
                  }),
                (row) => `tax obligation ${row.id}`
              )
            )
          );

      const transactions = (
        profileId: ProfileId,
        bound: Bound
      ): Effect.Effect<readonly Transaction[], ReportSourceError> => {
        const dateWindow = transactionWindowOf(bound);

        return sqlite
          .query(
            `SELECT
               t.id,
               t.profile_id,
               t.provider_account_id,
               t.external_id,
               t.status,
               t.direction,
               t.occurred_at,
               t.value_date,
               t.source_minor,
               t.source_currency,
               t.fee_minor,
               t.fee_currency,
               t.base_minor,
               t.base_currency,
               t.rate,
               t.rate_as_of,
               t.raw_merchant,
               t.raw_reference,
               t.raw_description,
               t.note,
               t.payee_id,
               t.category_id,
               t.categorization,
               t.suggestion_model,
               t.suggested_at,
               t.applied_rule_id,
               t.classification,
               t.classification_rule_id,
               t.client_payee_id,
               t.counterpart_profile_id,
               t.created_at,
               t.updated_at,
               t.spending_override,
               r.obligation_kind AS rule_obligation_kind
             FROM transactions t
             LEFT JOIN rules r
               ON r.id = t.classification_rule_id AND r.profile_id = t.profile_id
             WHERE t.profile_id = ?${dateWindow.sql}
             ORDER BY t.occurred_at DESC, t.id DESC`,
            [profileId, ...dateWindow.params],
            TransactionRowSchema
          )
          .pipe(
            Effect.mapError(sourceFailed("read transactions")),
            Effect.flatMap((rows) =>
              decodeAll(
                rows,
                (row) =>
                  codecs.transaction.decode({
                    amounts:
                      row.source_currency === row.base_currency
                        ? {
                            _tag: "SameCurrency",
                            amount: {
                              currency: row.source_currency,
                              minor: row.source_minor,
                            },
                          }
                        : {
                            _tag: "Converted",
                            asOf: row.rate_as_of,
                            base: {
                              currency: row.base_currency,
                              minor: row.base_minor,
                            },
                            rate: String(row.rate),
                            source: {
                              currency: row.source_currency,
                              minor: row.source_minor,
                            },
                          },
                    categorization: categorizationWireOf(row),
                    classification: classificationWireOf(row),
                    createdAt: isoOf(row.created_at),
                    direction: row.direction,
                    externalId: row.external_id,
                    fee:
                      row.fee_minor === null || row.fee_currency === null
                        ? null
                        : {
                            currency: row.fee_currency,
                            minor: row.fee_minor,
                          },
                    id: row.id,
                    note: row.note,
                    occurredAt: isoOf(row.occurred_at),
                    payeeId: row.payee_id,
                    profileId: row.profile_id,
                    providerAccountId: row.provider_account_id,
                    raw: {
                      description: row.raw_description,
                      merchant: row.raw_merchant,
                      reference: row.raw_reference,
                    },
                    ...spendingOverrideWireOf(row),
                    status: row.status,
                    valueDate: row.value_date,
                  }),
                (row) => `transaction ${row.id}`
              )
            )
          );
      };

      const controlRoomSummary = (
        profileId: ProfileId,
        today: DateOnly,
        bound: Bound
      ): Effect.Effect<
        Option.Option<ControlRoomLedgerSummary>,
        ReportSourceError
      > => {
        const period = transactionWindowOf(bound);
        const rollingFrom = addDays(today, -364);

        return sqlite
          .query(
            `SELECT
               COUNT(
                 CASE WHEN f.kind = 'spend' AND f.categorization = 'suggested'
                 THEN 1 END
               ) AS suggested_count,
               COUNT(
                 CASE WHEN f.kind = 'spend'
                   AND f.categorization NOT IN ('applied', 'confirmed', 'suggested')
                 THEN 1 END
               ) AS uncategorized_count,
               COALESCE(SUM(
                 CASE WHEN f.kind = 'income' AND f.in_period = 1
                 THEN f.amount_minor END
               ), 0) AS period_income_minor,
               COALESCE(SUM(
                 CASE WHEN f.kind = 'spend' AND f.in_period = 1
                 THEN f.amount_minor END
               ), 0) AS period_spend_minor,
               COALESCE(SUM(
                 CASE WHEN f.kind = 'income' AND f.in_rolling = 1
                 THEN f.amount_minor END
               ), 0) AS rolling_income_minor,
               COALESCE(MAX(f.foreign_base), 0) AS mixed
             FROM (
               SELECT
                 CASE
                   WHEN ${SPEND_FLOW_SQL} THEN 'spend'
                   WHEN ${INCOME_FLOW_SQL} THEN 'income'
                   ELSE 'other'
                 END AS kind,
                 t.categorization,
                 ${BASE_AMOUNT_SQL} AS amount_minor,
                 CASE WHEN 1 = 1${period.sql} THEN 1 ELSE 0 END AS in_period,
                 CASE WHEN t.value_date >= ? AND t.value_date <= ?
                   THEN 1 ELSE 0 END AS in_rolling,
                 CASE WHEN t.base_currency <> p.base_currency
                   THEN 1 ELSE 0 END AS foreign_base
               FROM transactions t
               INNER JOIN profiles p ON p.id = t.profile_id
               WHERE t.profile_id = ?
             ) f`,
            [...period.params, rollingFrom, today, profileId],
            ControlRoomSummaryRowSchema
          )
          .pipe(
            Effect.mapError(sourceFailed("read control room summary")),
            Effect.map((rows) =>
              Option.fromNullishOr(rows.at(0)).pipe(
                Option.flatMap(controlRoomSummaryOf)
              )
            )
          );
      };

      const mixesBaseCurrency = (
        profileId: ProfileId
      ): Effect.Effect<boolean, ReportSourceError> =>
        sqlite
          .query(
            `SELECT EXISTS (
               SELECT 1
               FROM transactions t
               JOIN profiles p ON p.id = t.profile_id
               WHERE t.profile_id = ? AND t.base_currency <> p.base_currency
             ) AS mixed`,
            [profileId],
            MixedCurrencyRowSchema
          )
          .pipe(
            Effect.mapError(sourceFailed("check transaction base currencies")),
            Effect.map((rows) => rows.some((row) => row.mixed !== 0))
          );

      const months = (
        profileId: ProfileId
      ): Effect.Effect<readonly YearMonth[], ReportSourceError> =>
        sqlite
          .query(
            `SELECT DISTINCT substr(t.value_date, 1, 7) AS month
             FROM transactions t
             WHERE t.profile_id = ? AND ${COUNTED_FLOW_SQL}`,
            [profileId],
            HeldMonthRowSchema
          )
          .pipe(
            Effect.mapError(sourceFailed("read transaction months")),
            Effect.map((rows) =>
              rows
                .map((row) => row.month)
                .toSorted((left, right) => compareText(right, left))
            )
          );

      const spendVendorMonths = (
        profileId: ProfileId
      ): Effect.Effect<readonly SpendVendorMonth[], ReportSourceError> =>
        sqlite
          .query(
            `SELECT DISTINCT
               substr(t.value_date, 1, 7) AS month,
               t.payee_id,
               t.raw_merchant,
               t.raw_description
             FROM transactions t
             WHERE t.profile_id = ? AND ${SPEND_FLOW_SQL}`,
            [profileId],
            SpendVendorMonthRowSchema
          )
          .pipe(
            Effect.mapError(sourceFailed("read spend vendor months")),
            Effect.map((rows) =>
              rows.map((row) => ({
                month: row.month,
                payeeId: Option.fromNullishOr(row.payee_id),
                rawDescription: row.raw_description,
                rawMerchant: row.raw_merchant,
              }))
            )
          );

      const profile = (
        profileId: ProfileId
      ): Effect.Effect<EntityProfile, ReportSourceError> =>
        sqlite
          .query(
            "SELECT name, kind FROM profiles WHERE id = ? LIMIT 1",
            [profileId],
            ProfileRowSchema
          )
          .pipe(
            Effect.mapError(sourceFailed("read profile name")),
            Effect.flatMap((rows) => {
              const [row] = rows;

              if (row === undefined) {
                return Effect.fail(
                  new ReportSourceError({
                    message: `Profile ${profileId} does not exist in D1.`,
                    repair:
                      "Choose a profile returned by `readSetup`, or create the profile before reading reports.",
                  })
                );
              }

              return decodeProfile(row).pipe(
                Effect.mapError(decodeFailed(`profile ${profileId}`))
              );
            })
          );

      const holdings = (
        profileId: ProfileId
      ): Effect.Effect<readonly HoldingPosition[], ReportSourceError> =>
        sqlite
          .query(
            "SELECT id, state, quantity_micros, last_price_minor, last_price_currency, cost_basis_minor, cost_basis_currency FROM holdings WHERE profile_id = ? AND state <> 'closed' ORDER BY id ASC",
            [profileId],
            HoldingRowSchema
          )
          .pipe(
            Effect.mapError(sourceFailed("read holdings")),
            Effect.flatMap((rows) =>
              decodeAll(
                rows,
                (row) => decodeHolding(holdingWireOf(row)),
                (row) => `holding ${row.id}`
              )
            )
          );

      const recurring = (
        profileId: ProfileId
      ): Effect.Effect<readonly RecurringCharge[], ReportSourceError> =>
        sqlite
          .query(
            "SELECT subscriptions.id, subscriptions.status, subscriptions.frequency, subscriptions.typical_base_minor, subscriptions.base_currency, payees.name AS payee_name FROM subscriptions LEFT JOIN payees ON payees.id = subscriptions.payee_id AND payees.profile_id = subscriptions.profile_id WHERE subscriptions.profile_id = ? AND subscriptions.status IN ('confirmed', 'detected') ORDER BY subscriptions.id ASC",
            [profileId],
            SubscriptionRowSchema
          )
          .pipe(
            Effect.mapError(sourceFailed("read subscriptions")),
            Effect.flatMap((rows) =>
              decodeAll(
                rows,
                (row) =>
                  decodeCharge({
                    frequency: row.frequency,
                    payeeName: row.payee_name,
                    status: row.status,
                    typicalBase: {
                      currency: row.base_currency,
                      minor: row.typical_base_minor,
                    },
                  }),
                (row) => `subscription ${row.id}`
              )
            )
          );

      const compliance = (
        profileId: ProfileId
      ): Effect.Effect<EntityComplianceSnapshot, ReportSourceError> =>
        Effect.gen(function* loadCompliance() {
          const today = yield* resolveToday();
          const monthStart = startOfMonth(monthOfDate(today));
          const ninetyDaysAgo = addDays(today, -MISSING_INVOICES_WINDOW_DAYS);
          const todayStartMs = ordinalOf(today) * MS_PER_DAY;
          const todayEndMs = (ordinalOf(today) + 1) * MS_PER_DAY;
          const sevenDaysAgoMs = todayStartMs - STALE_FEED_DAYS * MS_PER_DAY;

          const missingQuery = sqlite
            .query(
              `SELECT
                 COALESCE(SUM(CASE WHEN t.value_date >= ? THEN 1 ELSE 0 END), 0) AS month_count,
                 COUNT(*) AS ninety_day_count
               FROM transactions t
               INNER JOIN profiles p ON p.id = t.profile_id
               LEFT JOIN categories c
                 ON c.id = t.category_id AND c.profile_id = t.profile_id
               WHERE t.profile_id = ?
                 AND t.value_date >= ?
                 AND t.direction = 'out'
                 AND t.status = 'posted'
                 AND t.source_minor > 0
                 AND t.classification NOT IN ${NO_INVOICE_CLASSIFICATIONS_SQL}
                 AND COALESCE(
                   t.spending_override,
                   c.spending_type,
                   CASE WHEN p.kind = 'personal' THEN 'personal' ELSE 'business' END
                 ) <> 'personal'
                 AND NOT EXISTS (
                   SELECT 1 FROM invoice_documents d
                   WHERE d.profile_id = t.profile_id AND d.transaction_id = t.id
                 )
                 AND NOT EXISTS (
                   SELECT 1 FROM invoice_exceptions e
                   WHERE e.profile_id = t.profile_id AND e.transaction_id = t.id
                 )`,
              [monthStart, profileId, ninetyDaysAgo],
              MissingInvoicesCountRowSchema
            )
            .pipe(Effect.mapError(sourceFailed("count missing invoices")));

          const rebillQuery = sqlite
            .query(
              `SELECT
                 t.source_minor AS amount_minor,
                 t.source_currency AS currency,
                 p.name AS merchant,
                 t.value_date AS occurred_on,
                 t.profile_id AS profile_id,
                 s.id AS subscription_id
               FROM transactions t
               INNER JOIN subscriptions s
                 ON s.profile_id = t.profile_id
                 AND s.payee_id = t.payee_id
                 AND s.status = 'cancelled'
               INNER JOIN payees p
                 ON p.profile_id = s.profile_id
                 AND p.id = s.payee_id
               WHERE t.profile_id = ?
                 AND t.status = 'posted'
                 AND t.direction = 'out'
                 AND t.occurred_at > s.status_changed_at
                 AND (
                   s.typical_base_minor <= 0
                   OR (
                     t.base_minor >= CAST(s.typical_base_minor * 0.5 AS INTEGER)
                     AND t.base_minor <= CAST(s.typical_base_minor * 1.5 AS INTEGER)
                   )
                 )
               ORDER BY t.occurred_at DESC, t.id ASC
               LIMIT 10`,
              [profileId],
              CancelledRebillRowSchema
            )
            .pipe(
              Effect.mapError(
                sourceFailed("read cancelled subscription re-bills")
              )
            );

          const staleQuery = sqlite
            .query(
              `SELECT id, label, last_synced_at
               FROM provider_accounts
               WHERE profile_id = ?
                 AND archived_at IS NULL
                 AND kind = 'bank'
                 AND (last_synced_at IS NULL OR last_synced_at < ?)
               ORDER BY label ASC, id ASC`,
              [profileId, sevenDaysAgoMs],
              StaleFeedRowSchema
            )
            .pipe(Effect.mapError(sourceFailed("read stale bank feeds")));

          const [missingRows, rebillRows, staleRows] = yield* Effect.all(
            [missingQuery, rebillQuery, staleQuery],
            { concurrency: "unbounded" }
          );

          const missing = missingRows.at(0);

          const cancelledRebills = yield* decodeAll(
            rebillRows,
            (row) =>
              decodeCancelledRebill({
                amountMinor: row.amount_minor,
                currency: row.currency,
                merchant: row.merchant,
                occurredOn: row.occurred_on,
                profileId: row.profile_id,
                subscriptionId: row.subscription_id,
              }),
            (row) => `cancelled re-bill ${row.subscription_id}`
          );

          const staleAccounts = yield* decodeAll(
            staleRows,
            (row) =>
              decodeStaleFeedAccount({
                accountId: row.id,
                daysSinceSync: daysSinceSyncOf(todayEndMs, row.last_synced_at),
                label: row.label,
                profileId,
              }),
            (row) => `stale feed ${row.id}`
          );

          return {
            cancelledRebills,
            missingInvoices90dCount: missing?.ninety_day_count ?? 0,
            missingInvoicesMonthCount: missing?.month_count ?? 0,
            staleAccounts,
          };
        });

      return {
        accounts,
        baseCurrency,
        categories,
        compliance,
        controlRoomSummary,
        holdings,
        merchantAliases,
        mixesBaseCurrency,
        months,
        obligations,
        payees,
        profile,
        rates: () => (query) =>
          Option.fromNullishOr(rateCache.get(rateKey(query.from, query.to))),
        recurring,
        spendVendorMonths,
        today: resolveToday,
        transactions,
      };
    })
  );
