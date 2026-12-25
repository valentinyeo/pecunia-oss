import { SqliteClient } from "@pecunia/database/sqlite-client";
import { Clock, DateTime, Effect, Schema } from "effect";

import { ResearchFailure } from "./live-research.js";

export type TriageUrgency = "fyi" | "now" | "soon";

export interface TriageCase {
  readonly account: string;
  readonly body: string;
  readonly due: string | null;
  readonly id: string;
  readonly occurred_at: string;
  readonly tag: string;
  readonly title: string;
  readonly urgency: TriageUrgency;
  readonly url: string;
}

export interface TriageCasesResponse {
  readonly items: readonly TriageCase[];
}

export interface TriageDismissResult {
  readonly dismissed: true;
  readonly id: string;
}

const MS_PER_DAY = 86_400_000;

const TAX_LOOKAHEAD_DAYS = 60;

const RENT_DUE_DAY = 18;

const RENT_MIN_MINOR = 200_000;

const SYNC_STALE_DAYS = 4;

const LARGE_OUTFLOW_MIN_MINOR = 100_000;

const LARGE_OUTFLOW_WINDOW_DAYS = 14;

const LARGE_OUTFLOW_LIMIT = 5;

const NEEDS_HUMAN_LIMIT = 25;

const MAX_CASE_ID_LENGTH = 200;

const TRAILING_SLASHES = /\/+$/u;

const DismissalRowSchema = Schema.Struct({
  case_id: Schema.String,
});

const TaxObligationCaseRowSchema = Schema.Struct({
  allocated_minor: Schema.Int,
  amount_currency: Schema.String,
  amount_minor: Schema.Int,
  due_on: Schema.String,
  id: Schema.String,
  kind: Schema.String,
  label: Schema.String,
  profile_id: Schema.String,
  profile_name: Schema.String,
});

const SoleTraderProfileRowSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
});

const CountRowSchema = Schema.Struct({
  total: Schema.Int,
});

const NeedsHumanCaseRowSchema = Schema.Struct({
  action_note: Schema.String,
  blocker_kind: Schema.String,
  flagged_at: Schema.Int,
  portal_url: Schema.NullOr(Schema.String),
  profile_id: Schema.String,
  profile_name: Schema.String,
  raw_merchant: Schema.String,
  source_currency: Schema.String,
  source_minor: Schema.Int,
  transaction_id: Schema.String,
  value_date: Schema.String,
});

const ProfileSyncRowSchema = Schema.Struct({
  id: Schema.String,
  last_value_date: Schema.NullOr(Schema.String),
  name: Schema.String,
});

const LargeOutflowRowSchema = Schema.Struct({
  id: Schema.String,
  occurred_at: Schema.Int,
  profile_id: Schema.String,
  profile_name: Schema.String,
  raw_description: Schema.String,
  raw_merchant: Schema.String,
  source_currency: Schema.String,
  source_minor: Schema.Int,
  value_date: Schema.String,
});

interface TriageContext {
  readonly base: string;
  readonly dismissed: ReadonlySet<string>;
  readonly nowIso: string;
  readonly nowMs: number;
  readonly todayIso: string;
}

const storeUnavailable = () =>
  new ResearchFailure({ error: "TriageStoreUnavailable", status: 502 });

const formatMinor = (currency: string, minor: number): string => {
  const major = (Math.abs(minor) / 100).toLocaleString("en-GB", {
    maximumFractionDigits: 2,
    minimumFractionDigits: 2,
  });

  return `${currency} ${major}`;
};

const dayDiff = (fromIsoDate: string, toIsoDate: string): number => {
  const fromMs = Date.parse(`${fromIsoDate}T00:00:00Z`);
  const toMs = Date.parse(`${toIsoDate}T00:00:00Z`);

  return Math.round((toMs - fromMs) / MS_PER_DAY);
};

const urgencyRank = (urgency: TriageUrgency): number => {
  if (urgency === "now") {
    return 0;
  }

  if (urgency === "soon") {
    return 1;
  }

  return 2;
};

const taxUrgencyOf = (daysLeft: number): TriageUrgency => {
  if (daysLeft <= 7) {
    return "now";
  }

  if (daysLeft <= 30) {
    return "soon";
  }

  return "fyi";
};

const isoTimestampOf = (ms: number): string =>
  DateTime.formatIso(DateTime.makeUnsafe(ms));

const cleanOrigin = (origin: string): string =>
  origin.replace(TRAILING_SLASHES, "");

const counterpartyOf = (merchant: string, description: string): string => {
  const trimmedMerchant = merchant.trim();

  if (trimmedMerchant.length > 0) {
    return trimmedMerchant;
  }

  const trimmedDescription = description.trim();

  if (trimmedDescription.length > 0) {
    return trimmedDescription;
  }

  return "Unreviewed outflow";
};

const loadTaxCases = (
  ctx: TriageContext
): Effect.Effect<readonly TriageCase[], ResearchFailure, SqliteClient> =>
  Effect.gen(function* queryTaxCases() {
    const sql = yield* SqliteClient;
    const rows = yield* sql
      .query(
        "SELECT o.id, o.profile_id, p.name AS profile_name, o.kind, o.label, o.due_on, o.amount_currency, o.amount_minor, COALESCE((SELECT SUM(a.allocated_minor) FROM tax_obligation_payments a WHERE a.obligation_id = o.id), 0) AS allocated_minor FROM tax_obligations o INNER JOIN profiles p ON p.id = o.profile_id WHERE o.status NOT IN ('paid', 'written_off') ORDER BY o.due_on ASC",
        [],
        TaxObligationCaseRowSchema
      )
      .pipe(Effect.mapError(storeUnavailable));

    const cases: TriageCase[] = [];

    for (const row of rows) {
      const remaining = row.amount_minor - row.allocated_minor;
      const daysLeft = dayDiff(ctx.todayIso, row.due_on);
      const id = `pecunia:tax:${row.id}`;

      if (
        remaining <= 0 ||
        daysLeft > TAX_LOOKAHEAD_DAYS ||
        ctx.dismissed.has(id)
      ) {
        continue;
      }

      const label = row.label.trim().length > 0 ? row.label.trim() : row.kind;
      const timing =
        daysLeft < 0
          ? `OVERDUE by ${Math.abs(daysLeft)}d (was due ${row.due_on})`
          : `Due in ${daysLeft}d (${row.due_on})`;

      cases.push({
        account: row.profile_name,
        body: `${timing}. Remaining: ${formatMinor(row.amount_currency, remaining)} (gross ${formatMinor(row.amount_currency, row.amount_minor)}). Review tax buffer and pay before deadline.`,
        due: row.due_on,
        id,
        occurred_at: ctx.nowIso,
        tag: "tax",
        title: `${label} (${formatMinor(row.amount_currency, remaining)})`,
        urgency: taxUrgencyOf(daysLeft),
        url: `${ctx.base}/app/tax`,
      });
    }

    return cases;
  });

const loadRentCases = (
  ctx: TriageContext
): Effect.Effect<readonly TriageCase[], ResearchFailure, SqliteClient> =>
  Effect.gen(function* queryRentCases() {
    const dayOfMonth = Number.parseInt(ctx.todayIso.slice(8, 10), 10);

    if (dayOfMonth <= RENT_DUE_DAY) {
      return [];
    }

    const currentYearMonth = ctx.todayIso.slice(0, 7);
    const rentId = `pecunia:rent:${currentYearMonth}`;

    if (ctx.dismissed.has(rentId)) {
      return [];
    }

    const sql = yield* SqliteClient;
    const profiles = yield* sql
      .query(
        "SELECT id, name FROM profiles WHERE tax_entity = 'sole_trader' ORDER BY id ASC LIMIT 1",
        [],
        SoleTraderProfileRowSchema
      )
      .pipe(Effect.mapError(storeUnavailable));

    const soleTrader = profiles.at(0);

    if (soleTrader === undefined) {
      return [];
    }

    const rentRows = yield* sql
      .query(
        "SELECT COUNT(*) AS total FROM transactions WHERE profile_id = ? AND status = 'posted' AND direction = 'out' AND value_date LIKE ? AND abs(source_minor) >= ? AND (lower(raw_merchant) LIKE '%merino%' OR lower(raw_description) LIKE '%merino%')",
        [soleTrader.id, `${currentYearMonth}-%`, RENT_MIN_MINOR],
        CountRowSchema
      )
      .pipe(Effect.mapError(storeUnavailable));

    if ((rentRows.at(0)?.total ?? 0) > 0) {
      return [];
    }

    const rentDue = `${currentYearMonth}-${String(RENT_DUE_DAY).padStart(2, "0")}`;

    return [
      {
        account: soleTrader.name,
        body: `No Merino Limited rent payment (GBP 2,200) posted in ${currentYearMonth} as of ${ctx.todayIso}. Check Wise scheduled payment or bank transfer.`,
        due: rentDue,
        id: rentId,
        occurred_at: ctx.nowIso,
        tag: "rent",
        title: `Monthly rent missing for ${currentYearMonth}`,
        urgency: "now",
        url: `${ctx.base}/app/transactions`,
      },
    ];
  });

const loadNeedsHumanCases = (
  ctx: TriageContext
): Effect.Effect<readonly TriageCase[], ResearchFailure, SqliteClient> =>
  Effect.gen(function* queryNeedsHumanCases() {
    const sql = yield* SqliteClient;
    const rows = yield* sql
      .query(
        "SELECT h.transaction_id, h.profile_id, p.name AS profile_name, h.blocker_kind, h.action_note, h.portal_url, h.flagged_at, t.raw_merchant, t.source_currency, t.source_minor, t.value_date FROM invoice_needs_human h INNER JOIN transactions t ON t.id = h.transaction_id INNER JOIN profiles p ON p.id = h.profile_id ORDER BY h.flagged_at DESC LIMIT ?",
        [NEEDS_HUMAN_LIMIT],
        NeedsHumanCaseRowSchema
      )
      .pipe(Effect.mapError(storeUnavailable));

    const cases: TriageCase[] = [];

    for (const row of rows) {
      const id = `pecunia:invoice-human:${row.transaction_id}`;

      if (ctx.dismissed.has(id)) {
        continue;
      }

      const merchant =
        row.raw_merchant.trim().length > 0 ? row.raw_merchant.trim() : "Vendor";
      const amount = formatMinor(row.source_currency, row.source_minor);
      const portalSuffix =
        row.portal_url !== null && row.portal_url.trim().length > 0
          ? ` Portal: ${row.portal_url.trim()}`
          : "";

      cases.push({
        account: row.profile_name,
        body: `${merchant} (${amount} on ${row.value_date}) needs human invoice retrieval (${row.blocker_kind}): ${row.action_note}.${portalSuffix}`,
        due: null,
        id,
        occurred_at: isoTimestampOf(row.flagged_at),
        tag: "invoice",
        title: `Missing invoice: ${merchant} (${amount})`,
        urgency: "soon",
        url: `${ctx.base}/app/invoices`,
      });
    }

    return cases;
  });

const loadSyncCases = (
  ctx: TriageContext
): Effect.Effect<readonly TriageCase[], ResearchFailure, SqliteClient> =>
  Effect.gen(function* querySyncCases() {
    const sql = yield* SqliteClient;
    const rows = yield* sql
      .query(
        "SELECT p.id, p.name, (SELECT MAX(t.value_date) FROM transactions t WHERE t.profile_id = p.id AND t.status = 'posted') AS last_value_date FROM profiles p WHERE p.kind = 'business' ORDER BY p.id ASC",
        [],
        ProfileSyncRowSchema
      )
      .pipe(Effect.mapError(storeUnavailable));

    const cases: TriageCase[] = [];

    for (const row of rows) {
      if (row.last_value_date === null) {
        continue;
      }

      const staleDays = dayDiff(row.last_value_date, ctx.todayIso);
      const id = `pecunia:sync-stale:${row.id}:${row.last_value_date}`;

      if (staleDays <= SYNC_STALE_DAYS || ctx.dismissed.has(id)) {
        continue;
      }

      cases.push({
        account: row.name,
        body: `Newest posted transaction for ${row.name} is ${row.last_value_date} (${staleDays}d ago). Check Wise sync or bank feed connection.`,
        due: ctx.todayIso,
        id,
        occurred_at: ctx.nowIso,
        tag: "sync",
        title: `Bank sync stale (${staleDays}d) for ${row.name}`,
        urgency: "now",
        url: `${ctx.base}/app/transactions`,
      });
    }

    return cases;
  });

const loadLargeOutflowCases = (
  ctx: TriageContext
): Effect.Effect<readonly TriageCase[], ResearchFailure, SqliteClient> =>
  Effect.gen(function* queryLargeOutflows() {
    const sql = yield* SqliteClient;
    const windowStartIso = DateTime.formatIsoDateUtc(
      DateTime.makeUnsafe(ctx.nowMs - LARGE_OUTFLOW_WINDOW_DAYS * MS_PER_DAY)
    );
    const rows = yield* sql
      .query(
        "SELECT t.id, t.profile_id, p.name AS profile_name, t.raw_merchant, t.raw_description, t.source_currency, t.source_minor, t.value_date, t.occurred_at FROM transactions t INNER JOIN profiles p ON p.id = t.profile_id WHERE t.status = 'posted' AND t.direction = 'out' AND t.classification = 'none' AND t.categorization IN ('none', 'suggested') AND abs(t.source_minor) >= ? AND t.value_date >= ? ORDER BY t.value_date DESC, t.occurred_at DESC LIMIT ?",
        [LARGE_OUTFLOW_MIN_MINOR, windowStartIso, LARGE_OUTFLOW_LIMIT],
        LargeOutflowRowSchema
      )
      .pipe(Effect.mapError(storeUnavailable));

    const cases: TriageCase[] = [];

    for (const row of rows) {
      const id = `pecunia:large-outflow:${row.id}`;

      if (ctx.dismissed.has(id)) {
        continue;
      }

      const counterparty = counterpartyOf(
        row.raw_merchant,
        row.raw_description
      );
      const amount = formatMinor(row.source_currency, row.source_minor);

      cases.push({
        account: row.profile_name,
        body: `Large unreviewed outflow to ${counterparty} (${amount} on ${row.value_date}). Confirm category and attach receipt in Pecunia.`,
        due: null,
        id,
        occurred_at: isoTimestampOf(row.occurred_at),
        tag: "cashflow",
        title: `Large unreviewed payment: ${counterparty} (${amount})`,
        urgency: "soon",
        url: `${ctx.base}/app/transactions`,
      });
    }

    return cases;
  });

export const readTriageCases = (
  origin: string
): Effect.Effect<TriageCasesResponse, ResearchFailure, SqliteClient> =>
  Effect.gen(function* loadTriageCases() {
    const sql = yield* SqliteClient;
    const nowMs = yield* Clock.currentTimeMillis;
    const dismissedRows = yield* sql
      .query(
        "SELECT case_id FROM triage_dismissals",
        [],
        DismissalRowSchema
      )
      .pipe(Effect.mapError(storeUnavailable));

    const ctx: TriageContext = {
      base: cleanOrigin(origin),
      dismissed: new Set(dismissedRows.map((row) => row.case_id)),
      nowIso: isoTimestampOf(nowMs),
      nowMs,
      todayIso: DateTime.formatIsoDateUtc(DateTime.makeUnsafe(nowMs)),
    };

    const taxCases = yield* loadTaxCases(ctx);
    const rentCases = yield* loadRentCases(ctx);
    const needsHumanCases = yield* loadNeedsHumanCases(ctx);
    const syncCases = yield* loadSyncCases(ctx);
    const largeOutflowCases = yield* loadLargeOutflowCases(ctx);

    const items = [
      ...taxCases,
      ...rentCases,
      ...needsHumanCases,
      ...syncCases,
      ...largeOutflowCases,
    ];

    items.sort((left, right) => {
      const rankDiff = urgencyRank(left.urgency) - urgencyRank(right.urgency);

      if (rankDiff !== 0) {
        return rankDiff;
      }

      const leftKey = left.due ?? left.occurred_at;
      const rightKey = right.due ?? right.occurred_at;

      return leftKey.localeCompare(rightKey);
    });

    return { items };
  });

export const dismissTriageCase = (
  rawCaseId: string
): Effect.Effect<TriageDismissResult, ResearchFailure, SqliteClient> =>
  Effect.gen(function* storeTriageDismissal() {
    const id = rawCaseId.trim();

    if (id.length === 0 || id.length > MAX_CASE_ID_LENGTH) {
      return yield* Effect.fail(
        new ResearchFailure({ error: "InvalidCaseId", status: 400 })
      );
    }

    const sql = yield* SqliteClient;
    const now = yield* Clock.currentTimeMillis;

    yield* sql
      .execute(
        "INSERT INTO triage_dismissals (case_id, dismissed_at) VALUES (?, ?) ON CONFLICT(case_id) DO NOTHING",
        [id, now]
      )
      .pipe(Effect.mapError(storeUnavailable));

    return { dismissed: true, id };
  });
