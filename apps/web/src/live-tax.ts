import { SqliteClient } from "@pecunia/database/sqlite-client";
import type { SqlValue } from "@pecunia/database/sqlite-client";
import { Clock, DateTime, Effect, Schema } from "effect";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { ResearchFailure } from "./live-research.js";

const DateTextSchema = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u)
);

const CurrencyTextSchema = Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/u));

const MAX_HMRC_PAYMENTS = 100;

const DEFAULT_TAX_CURRENCY = "GBP";

const TAX_YEAR_START_MONTH = 4;

const TAX_YEAR_START_DAY = 6;

export const CreateManualTaxObligationRequestSchema = Schema.Struct({
  amountCurrency: Schema.optional(CurrencyTextSchema),
  amountMinor: Schema.Int.check(Schema.isGreaterThan(0)),
  dueOn: DateTextSchema,
  kind: Schema.Literals([
    "SelfAssessment",
    "CorporationTax",
    "VAT",
    "PAYE",
    "Other",
  ]),
  label: Schema.NonEmptyString,
  periodEndsOn: DateTextSchema,
  profileId: Schema.NonEmptyString,
});

export type CreateManualTaxObligationRequest =
  typeof CreateManualTaxObligationRequestSchema.Type;

export const AllocateTaxPaymentRequestSchema = Schema.Struct({
  allocatedMinor: Schema.Int.check(Schema.isGreaterThan(0)),
  note: Schema.optional(Schema.String),
  obligationId: Schema.NonEmptyString,
  profileId: Schema.NonEmptyString,
  transactionId: Schema.NonEmptyString,
});

export type AllocateTaxPaymentRequest =
  typeof AllocateTaxPaymentRequestSchema.Type;

export type EffectiveTaxStatus =
  | "estimated"
  | "paid"
  | "partial"
  | "written_off";

export interface TaxObligationAllocation {
  readonly allocatedCurrency: string;
  readonly allocatedMinor: number;
  readonly id: string;
  readonly merchant: string;
  readonly note: string;
  readonly transactionId: string;
  readonly valueDate: string;
}

export interface TaxObligationView {
  readonly allocations: readonly TaxObligationAllocation[];
  readonly amountCurrency: string;
  readonly booksStatus: string;
  readonly dueOn: string;
  readonly effectiveStatus: EffectiveTaxStatus;
  readonly grossMinor: number;
  readonly id: string;
  readonly kind: string;
  readonly label: string;
  readonly paidMinor: number;
  readonly periodEndsOn: string;
  readonly remainingMinor: number;
  readonly status: string;
}

export interface HmrcPaymentAllocation {
  readonly allocatedCurrency: string;
  readonly allocatedMinor: number;
  readonly id: string;
  readonly obligationId: string;
  readonly obligationLabel: string;
}

export interface HmrcPaymentView {
  readonly allocatedMinor: number;
  readonly allocations: readonly HmrcPaymentAllocation[];
  readonly id: string;
  readonly merchant: string;
  readonly sourceCurrency: string;
  readonly sourceMinor: number;
  readonly unallocatedMinor: number;
  readonly valueDate: string;
}

export interface TaxOverviewSummary {
  readonly currency: string;
  readonly grossDueMinor: number;
  readonly nextDueAmountMinor: number;
  readonly nextDueOn: string | null;
  readonly paidTowardObligationsMinor: number;
  readonly remainingDueMinor: number;
  readonly totalHmrcPaidThisTaxYearMinor: number;
  readonly unallocatedHmrcMinor: number;
}

export interface TaxOverview {
  readonly hmrcPayments: readonly HmrcPaymentView[];
  readonly obligations: readonly TaxObligationView[];
  readonly profileId: string;
  readonly summary: TaxOverviewSummary;
  readonly taxProfiles: readonly TaxProfileView[];
}

export interface TaxProfileView {
  readonly id: string;
  readonly jurisdiction: string;
  readonly primary: boolean;
  readonly yearStartDay: number;
  readonly yearStartMonth: number;
}

export interface TaxObligationCreated {
  readonly id: string;
  readonly ok: true;
}

export interface TaxObligationDeleted {
  readonly ok: true;
}

export interface TaxPaymentAllocated {
  readonly allocatedMinor: number;
  readonly id: string;
  readonly obligationId: string;
  readonly ok: true;
  readonly transactionId: string;
}

export interface TaxAllocationDeleted {
  readonly ok: true;
}

const ProfileRowSchema = Schema.Struct({
  base_currency: Schema.String,
  id: Schema.String,
});

const TaxProfileRowSchema = Schema.Struct({
  id: Schema.String,
  jurisdiction: Schema.String,
  primary: Schema.Int,
  year_start_day: Schema.Int,
  year_start_month: Schema.Int,
});

const ObligationRowSchema = Schema.Struct({
  amount_currency: Schema.String,
  amount_minor: Schema.Int,
  books_status: Schema.String,
  due_on: Schema.String,
  id: Schema.String,
  kind: Schema.String,
  label: Schema.String,
  period_ends_on: Schema.String,
  status: Schema.String,
});

const AllocationRowSchema = Schema.Struct({
  allocated_currency: Schema.String,
  allocated_minor: Schema.Int,
  id: Schema.String,
  note: Schema.String,
  obligation_id: Schema.String,
  obligation_label: Schema.String,
  raw_merchant: Schema.String,
  transaction_id: Schema.String,
  value_date: Schema.String,
});

const HmrcRowSchema = Schema.Struct({
  id: Schema.String,
  raw_merchant: Schema.String,
  source_currency: Schema.String,
  source_minor: Schema.Int,
  value_date: Schema.String,
});

const IdRowSchema = Schema.Struct({ id: Schema.String });

const ManualCheckRowSchema = Schema.Struct({ books_status: Schema.String });

const PaymentTargetRowSchema = Schema.Struct({
  amount_currency: Schema.String,
});

const TransactionTargetRowSchema = Schema.Struct({
  source_currency: Schema.String,
  source_minor: Schema.Int,
});

type ObligationRow = typeof ObligationRowSchema.Type;

type AllocationRow = typeof AllocationRowSchema.Type;

type HmrcRow = typeof HmrcRowSchema.Type;

const storeUnavailable = (): ResearchFailure =>
  new ResearchFailure({ error: "TaxStoreUnavailable", status: 502 });

const rejected = (error: string) =>
  Effect.fail(new ResearchFailure({ error, status: 400 }));

const missing = (error: string) =>
  Effect.fail(new ResearchFailure({ error, status: 404 }));

const queryRows = <Row>(
  sql: string,
  params: readonly SqlValue[],
  rowSchema: Schema.Decoder<Row>
): Effect.Effect<readonly Row[], ResearchFailure, SqliteClient> =>
  Effect.gen(function* queryTaxRows() {
    const client = yield* SqliteClient;

    return yield* Effect.mapError(
      client.query(sql, params, rowSchema),
      storeUnavailable
    );
  });

const executeSql = (
  sql: string,
  params: readonly SqlValue[]
): Effect.Effect<number, ResearchFailure, SqliteClient> =>
  Effect.gen(function* executeTaxSql() {
    const client = yield* SqliteClient;

    const outcome = yield* Effect.mapError(
      client.execute(sql, params),
      storeUnavailable
    );

    return outcome.changes;
  });

const taxYearStartOf = (nowMs: number): string => {
  const today = DateTime.formatIsoDateUtc(DateTime.makeUnsafe(nowMs));

  const year = Number(today.slice(0, 4));

  const startThisYear = `${year}-04-06`;

  return today < startThisYear ? `${year - 1}-04-06` : startThisYear;
};

const allocationOf = (row: AllocationRow): TaxObligationAllocation => ({
  allocatedCurrency: row.allocated_currency,
  allocatedMinor: row.allocated_minor,
  id: row.id,
  merchant: row.raw_merchant,
  note: row.note,
  transactionId: row.transaction_id,
  valueDate: row.value_date,
});

const effectiveStatusOf = (
  row: ObligationRow,
  remainingMinor: number,
  paidMinor: number
): EffectiveTaxStatus => {
  if (row.status === "written_off") {
    return "written_off";
  }

  if (row.status === "paid" || remainingMinor === 0) {
    return "paid";
  }

  return paidMinor > 0 ? "partial" : "estimated";
};

const obligationViewOf = (
  row: ObligationRow,
  allocationRows: readonly AllocationRow[]
): TaxObligationView => {
  const allocations = allocationRows.filter(
    (allocation) => allocation.obligation_id === row.id
  );

  let allocatedMinor = 0;

  for (const allocation of allocations) {
    if (allocation.allocated_currency === row.amount_currency) {
      allocatedMinor += allocation.allocated_minor;
    }
  }

  const paidMinor = row.status === "paid" ? row.amount_minor : allocatedMinor;

  const remainingMinor =
    row.status === "written_off"
      ? 0
      : Math.max(0, row.amount_minor - paidMinor);

  return {
    allocations: allocations.map(allocationOf),
    amountCurrency: row.amount_currency,
    booksStatus: row.books_status,
    dueOn: row.due_on,
    effectiveStatus: effectiveStatusOf(row, remainingMinor, paidMinor),
    grossMinor: row.amount_minor,
    id: row.id,
    kind: row.kind,
    label: row.label,
    paidMinor,
    periodEndsOn: row.period_ends_on,
    remainingMinor,
    status: row.status,
  };
};

const hmrcViewOf = (
  row: HmrcRow,
  allocationRows: readonly AllocationRow[]
): HmrcPaymentView => {
  const allocations = allocationRows.filter(
    (allocation) => allocation.transaction_id === row.id
  );

  let allocatedMinor = 0;

  for (const allocation of allocations) {
    if (allocation.allocated_currency === row.source_currency) {
      allocatedMinor += allocation.allocated_minor;
    }
  }

  return {
    allocatedMinor,
    allocations: allocations.map((allocation) => ({
      allocatedCurrency: allocation.allocated_currency,
      allocatedMinor: allocation.allocated_minor,
      id: allocation.id,
      obligationId: allocation.obligation_id,
      obligationLabel: allocation.obligation_label,
    })),
    id: row.id,
    merchant: row.raw_merchant,
    sourceCurrency: row.source_currency,
    sourceMinor: row.source_minor,
    unallocatedMinor: Math.max(0, row.source_minor - allocatedMinor),
    valueDate: row.value_date,
  };
};

const summaryOf = (
  obligations: readonly TaxObligationView[],
  payments: readonly HmrcPaymentView[],
  currency: string,
  yearStart: string
): TaxOverviewSummary => {
  let grossDueMinor = 0;
  let paidTowardObligationsMinor = 0;
  let remainingDueMinor = 0;
  let nextDueOn: string | null = null;

  for (const obligation of obligations) {
    if (
      obligation.amountCurrency !== currency ||
      obligation.effectiveStatus === "written_off"
    ) {
      continue;
    }

    grossDueMinor += obligation.grossMinor;
    paidTowardObligationsMinor += obligation.paidMinor;
    remainingDueMinor += obligation.remainingMinor;

    if (
      obligation.remainingMinor > 0 &&
      (nextDueOn === null || obligation.dueOn < nextDueOn)
    ) {
      nextDueOn = obligation.dueOn;
    }
  }

  let nextDueAmountMinor = 0;

  for (const obligation of obligations) {
    if (
      nextDueOn !== null &&
      obligation.amountCurrency === currency &&
      obligation.dueOn === nextDueOn
    ) {
      nextDueAmountMinor += obligation.remainingMinor;
    }
  }

  let totalHmrcPaidThisTaxYearMinor = 0;
  let unallocatedHmrcMinor = 0;

  for (const payment of payments) {
    if (payment.valueDate < yearStart) {
      continue;
    }

    if (payment.sourceCurrency === DEFAULT_TAX_CURRENCY) {
      totalHmrcPaidThisTaxYearMinor += payment.sourceMinor;
    }

    if (payment.sourceCurrency === currency) {
      unallocatedHmrcMinor += payment.unallocatedMinor;
    }
  }

  return {
    currency,
    grossDueMinor,
    nextDueAmountMinor,
    nextDueOn,
    paidTowardObligationsMinor,
    remainingDueMinor,
    totalHmrcPaidThisTaxYearMinor,
    unallocatedHmrcMinor,
  };
};

const requireProfile = (
  profileId: string
): Effect.Effect<
  typeof ProfileRowSchema.Type,
  ResearchFailure,
  SqliteClient
> =>
  Effect.gen(function* findProfile() {
    const rows = yield* queryRows(
      "SELECT id, base_currency FROM profiles WHERE id = ?",
      [profileId],
      ProfileRowSchema
    );

    const [profile] = rows;

    if (profile === undefined) {
      return yield* missing("ProfileNotFound");
    }

    return profile;
  });

export const readTaxOverview = (
  profileId: string
): Effect.Effect<TaxOverview, ResearchFailure, SqliteClient> =>
  Effect.gen(function* readOverview() {
    const profile = yield* requireProfile(profileId);

    const now = yield* Clock.currentTimeMillis;

    const taxProfiles = yield* queryRows(
      'SELECT id, jurisdiction, "primary", year_start_day, year_start_month FROM tax_profiles WHERE profile_id = ? ORDER BY "primary" DESC, created_at ASC, id ASC',
      [profileId],
      TaxProfileRowSchema
    );

    const obligationRows = yield* queryRows(
      "SELECT id, kind, label, period_ends_on, due_on, amount_minor, amount_currency, status, books_status FROM tax_obligations WHERE profile_id = ? ORDER BY due_on ASC, id ASC",
      [profileId],
      ObligationRowSchema
    );

    const allocationRows = yield* queryRows(
      `SELECT p.id, p.obligation_id, p.transaction_id, p.allocated_minor,
              p.allocated_currency, p.note, t.value_date, t.raw_merchant,
              o.label AS obligation_label
       FROM tax_obligation_payments p
       JOIN transactions t
         ON t.id = p.transaction_id AND t.profile_id = p.profile_id
       JOIN tax_obligations o
         ON o.id = p.obligation_id AND o.profile_id = p.profile_id
       WHERE p.profile_id = ?
       ORDER BY t.value_date ASC, p.id ASC`,
      [profileId],
      AllocationRowSchema
    );

    const hmrcRows = yield* queryRows(
      `SELECT t.id, t.value_date, t.raw_merchant, t.source_minor,
              t.source_currency
       FROM transactions t
       WHERE t.profile_id = ?
         AND t.status <> 'void'
         AND t.direction = 'out'
         AND (
           lower(t.raw_merchant || ' ' || t.raw_description || ' ' || t.raw_reference) LIKE '%hmrc%'
           OR lower(t.raw_merchant || ' ' || t.raw_description) LIKE '%shipley%'
           OR lower(t.raw_merchant || ' ' || t.raw_description) LIKE '%cumbernauld%'
         )
       ORDER BY t.value_date DESC, t.id DESC
       LIMIT ${MAX_HMRC_PAYMENTS}`,
      [profileId],
      HmrcRowSchema
    );

    const obligations = obligationRows.map((row) =>
      obligationViewOf(row, allocationRows)
    );

    const hmrcPayments = hmrcRows.map((row) => hmrcViewOf(row, allocationRows));

    const currency = obligations[0]?.amountCurrency ?? profile.base_currency;

    return {
      hmrcPayments,
      obligations,
      profileId,
      summary: summaryOf(
        obligations,
        hmrcPayments,
        currency,
        taxYearStartOf(now)
      ),
      taxProfiles: taxProfiles.map((row) => ({
        id: row.id,
        jurisdiction: row.jurisdiction,
        primary: row.primary === 1,
        yearStartDay: row.year_start_day,
        yearStartMonth: row.year_start_month,
      })),
    };
  });

const ensurePrimaryTaxProfile = (
  profileId: string,
  now: number
): Effect.Effect<
  string,
  ResearchFailure,
  SqliteClient | SecureRandom.SecureRandom
> =>
  Effect.gen(function* ensureTaxProfile() {
    const existing = yield* queryRows(
      'SELECT id FROM tax_profiles WHERE profile_id = ? ORDER BY "primary" DESC, created_at ASC, id ASC',
      [profileId],
      IdRowSchema
    );

    const [first] = existing;

    if (first !== undefined) {
      return first.id;
    }

    const random = yield* SecureRandom.SecureRandom;
    const taxProfileId = yield* random.uuidV7();

    yield* executeSql(
      'INSERT INTO tax_profiles (id, profile_id, jurisdiction, year_start_month, year_start_day, "primary", created_at) VALUES (?, ?, ?, ?, ?, 1, ?)',
      [
        taxProfileId,
        profileId,
        "UK",
        TAX_YEAR_START_MONTH,
        TAX_YEAR_START_DAY,
        now,
      ]
    );

    return taxProfileId;
  });

export const createManualTaxObligation = (
  request: CreateManualTaxObligationRequest
): Effect.Effect<
  TaxObligationCreated,
  ResearchFailure,
  SqliteClient | SecureRandom.SecureRandom
> =>
  Effect.gen(function* createObligation() {
    yield* requireProfile(request.profileId);

    const now = yield* Clock.currentTimeMillis;

    const taxProfileId = yield* ensurePrimaryTaxProfile(
      request.profileId,
      now
    );

    const random = yield* SecureRandom.SecureRandom;
    const id = yield* random.uuidV7();

    yield* executeSql(
      "INSERT INTO tax_obligations (id, profile_id, tax_profile_id, kind, period_ends_on, due_on, label, amount_minor, amount_currency, status, settled_transaction_id, books_status, write_off_reason, synced_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'estimated', NULL, 'manual', NULL, ?, ?)",
      [
        id,
        request.profileId,
        taxProfileId,
        request.kind,
        request.periodEndsOn,
        request.dueOn,
        request.label,
        request.amountMinor,
        request.amountCurrency ?? DEFAULT_TAX_CURRENCY,
        now,
        now,
      ]
    );

    return { id, ok: true };
  });

export const deleteManualTaxObligation = (
  profileId: string,
  obligationId: string
): Effect.Effect<TaxObligationDeleted, ResearchFailure, SqliteClient> =>
  Effect.gen(function* deleteObligation() {
    const rows = yield* queryRows(
      "SELECT books_status FROM tax_obligations WHERE profile_id = ? AND id = ?",
      [profileId, obligationId],
      ManualCheckRowSchema
    );

    const [row] = rows;

    if (row === undefined) {
      return yield* missing("ObligationNotFound");
    }

    if (row.books_status !== "manual") {
      return yield* rejected("ObligationNotManual");
    }

    yield* executeSql(
      "DELETE FROM tax_obligation_payments WHERE profile_id = ? AND obligation_id = ?",
      [profileId, obligationId]
    );

    yield* executeSql(
      "DELETE FROM tax_obligations WHERE profile_id = ? AND id = ? AND books_status = 'manual'",
      [profileId, obligationId]
    );

    return { ok: true };
  });

export const allocateTaxPayment = (
  request: AllocateTaxPaymentRequest
): Effect.Effect<
  TaxPaymentAllocated,
  ResearchFailure,
  SqliteClient | SecureRandom.SecureRandom
> =>
  Effect.gen(function* allocatePayment() {
    const obligations = yield* queryRows(
      "SELECT amount_currency FROM tax_obligations WHERE profile_id = ? AND id = ?",
      [request.profileId, request.obligationId],
      PaymentTargetRowSchema
    );

    const transactions = yield* queryRows(
      "SELECT source_minor, source_currency FROM transactions WHERE profile_id = ? AND id = ?",
      [request.profileId, request.transactionId],
      TransactionTargetRowSchema
    );

    const [obligation] = obligations;
    const [transaction] = transactions;

    if (obligation === undefined) {
      return yield* missing("ObligationNotFound");
    }

    if (transaction === undefined) {
      return yield* missing("TransactionNotFound");
    }

    if (transaction.source_currency !== obligation.amount_currency) {
      return yield* rejected("CurrencyMismatch");
    }

    if (request.allocatedMinor > transaction.source_minor) {
      return yield* rejected("ExceedsPaymentAmount");
    }

    const now = yield* Clock.currentTimeMillis;
    const random = yield* SecureRandom.SecureRandom;
    const newId = yield* random.uuidV7();

    yield* executeSql(
      "INSERT INTO tax_obligation_payments (id, profile_id, obligation_id, transaction_id, allocated_minor, allocated_currency, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(obligation_id, transaction_id) DO UPDATE SET allocated_minor = excluded.allocated_minor, note = excluded.note",
      [
        newId,
        request.profileId,
        request.obligationId,
        request.transactionId,
        request.allocatedMinor,
        obligation.amount_currency,
        request.note ?? "",
        now,
      ]
    );

    const stored = yield* queryRows(
      "SELECT id FROM tax_obligation_payments WHERE obligation_id = ? AND transaction_id = ?",
      [request.obligationId, request.transactionId],
      IdRowSchema
    );

    return {
      allocatedMinor: request.allocatedMinor,
      id: stored[0]?.id ?? newId,
      obligationId: request.obligationId,
      ok: true,
      transactionId: request.transactionId,
    };
  });

export const deleteTaxAllocation = (
  profileId: string,
  allocationId: string
): Effect.Effect<TaxAllocationDeleted, ResearchFailure, SqliteClient> =>
  Effect.gen(function* deleteAllocation() {
    const changes = yield* executeSql(
      "DELETE FROM tax_obligation_payments WHERE profile_id = ? AND id = ?",
      [profileId, allocationId]
    );

    if (changes === 0) {
      return yield* missing("AllocationNotFound");
    }

    return { ok: true };
  });
