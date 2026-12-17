import { codecs } from "@pecunia/core/model";
import { SqliteClient } from "@pecunia/database/sqlite-client";
import type {
  SqliteClientError,
  SqliteRunResult,
  SqlValue,
} from "@pecunia/database/sqlite-client";
import { Clock, Effect, Match, Result, Schema } from "effect";
import type { HttpClient } from "effect/http";

import { declarationKey } from "./dues.js";
import type { FreeAgentLiveError } from "./freeagent-live-error.js";
import { fetchLiveFreeAgentDues } from "./freeagent-live.js";
import type {
  FreeAgentLiveConfig,
  FreeAgentLiveSnapshot,
} from "./freeagent-live.js";
import type { DueDeclaration } from "./model.js";
import { TaxDueStoreError } from "./tax-due-store-error.js";

export type FreeAgentProfileKind = "business" | "personal";

export interface FreeAgentD1SyncOptions {
  readonly config: FreeAgentLiveConfig;
  readonly nowMs?: number;
  readonly profileKind?: FreeAgentProfileKind;
}

export interface FreeAgentD1SyncSummary {
  readonly inserted: number;
  readonly profileKind: string;
  readonly removed: number;
  readonly returnsCount: number;
  readonly totalObligations: number;
  readonly unchanged: number;
  readonly updated: number;
}

export type FreeAgentD1SyncError = FreeAgentLiveError | TaxDueStoreError;

const ProfileRowSchema = Schema.Struct({
  id: Schema.String,
  kind: Schema.String,
});

type ProfileRow = typeof ProfileRowSchema.Type;

const TaxProfileRowSchema = Schema.Struct({
  id: Schema.String,
  jurisdiction: Schema.String,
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
  write_off_reason: Schema.NullOr(Schema.String),
});

type ObligationRow = typeof ObligationRowSchema.Type;

interface ObligationColumns {
  readonly booksStatus: string;
  readonly status: "estimated" | "written_off";
  readonly writeOffReason: string | null;
}

interface Tally {
  inserted: number;
  removed: number;
  unchanged: number;
  updated: number;
}

const settledStatus = "paid";

const manualBooksStatus = "manual";

const causeText = (error: SqliteClientError): string =>
  error.cause instanceof Error ? error.cause.message : "unknown error";

const storeFailed = (error: SqliteClientError): TaxDueStoreError =>
  new TaxDueStoreError({
    message: `FreeAgent sync could not ${error.operation} D1: ${causeText(error)}.`,
    repair:
      "Apply every migration in `packages/database/migrations/d1`, then rerun `POST /app/sync/freeagent`.",
  });

const execute = (
  sql: string,
  params: readonly SqlValue[]
): Effect.Effect<SqliteRunResult, TaxDueStoreError, SqliteClient> =>
  Effect.gen(function* executeSql() {
    const client = yield* SqliteClient;

    return yield* Effect.mapError(client.execute(sql, params), storeFailed);
  });

const query = <Row>(
  sql: string,
  params: readonly SqlValue[],
  rowSchema: Schema.Decoder<Row>
): Effect.Effect<readonly Row[], TaxDueStoreError, SqliteClient> =>
  Effect.gen(function* querySql() {
    const client = yield* SqliteClient;

    return yield* Effect.mapError(
      client.query(sql, params, rowSchema),
      storeFailed
    );
  });

const FREEAGENT_ENTITY_EPOCH_MS = 1_700_000_000_000;

const UUID_TIMESTAMP_BYTES = 6;

const UUID_SEED_BYTES = 10;

const textEncoder = new TextEncoder();

const hexOf = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

const uuidTimestampOf = (millis: number): bigint =>
  BigInt(Math.max(0, Math.trunc(millis))) % 2n ** 48n;

const deterministicUuidV7 = (seed: string): Effect.Effect<string> =>
  Effect.gen(function* makeDeterministicUuidV7() {
    const digest = yield* Effect.promise(() =>
      globalThis.crypto.subtle.digest("SHA-256", textEncoder.encode(seed))
    );

    const bytes = new Uint8Array(16);

    bytes.set(new Uint8Array(digest, 0, UUID_SEED_BYTES), UUID_TIMESTAMP_BYTES);

    const stamp = uuidTimestampOf(FREEAGENT_ENTITY_EPOCH_MS);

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

const targetProfile = (
  kind: FreeAgentProfileKind
): Effect.Effect<ProfileRow, TaxDueStoreError, SqliteClient> =>
  Effect.gen(function* findProfile() {
    const profiles = yield* query(
      "SELECT id, kind FROM profiles WHERE archived_at IS NULL ORDER BY created_at ASC, id ASC",
      [],
      ProfileRowSchema
    );

    const target =
      profiles.find((profile) => profile.kind === kind) ?? profiles[0];

    if (target === undefined) {
      return yield* new TaxDueStoreError({
        message: "FreeAgent sync found no profile in D1 to hold the tax dues.",
        repair:
          "Run `POST /app/sync/wise` or create a profile first, then rerun `POST /app/sync/freeagent`.",
      });
    }

    return target;
  });

const ensureTaxProfile = (
  profileId: string,
  snapshot: FreeAgentLiveSnapshot,
  now: number
): Effect.Effect<string, TaxDueStoreError, SqliteClient> =>
  Effect.gen(function* ensureStoredTaxProfile() {
    const existing = yield* query(
      'SELECT id, jurisdiction FROM tax_profiles WHERE profile_id = ? ORDER BY "primary" DESC, created_at ASC, id ASC',
      [profileId],
      TaxProfileRowSchema
    );

    const reused =
      existing.find((row) => row.jurisdiction === snapshot.jurisdiction) ??
      existing[0];

    if (reused !== undefined) {
      return reused.id;
    }

    const taxProfileId = yield* deterministicUuidV7(
      `freeagent:tax-profile:${profileId}:${snapshot.jurisdiction}`
    );

    yield* execute(
      'INSERT INTO tax_profiles (id, profile_id, jurisdiction, year_start_month, year_start_day, "primary", created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [
        taxProfileId,
        profileId,
        snapshot.jurisdiction,
        snapshot.yearStart.month,
        snapshot.yearStart.day,
        existing.length === 0 ? 1 : 0,
        now,
      ]
    );

    return taxProfileId;
  });

const writtenOffColumns = (reason: string): ObligationColumns => ({
  booksStatus: "",
  status: "written_off",
  writeOffReason: reason,
});

const estimatedColumns = (booksStatus: string): ObligationColumns => ({
  booksStatus,
  status: "estimated",
  writeOffReason: null,
});

const columnsOf = (declaration: DueDeclaration): ObligationColumns =>
  Match.value(declaration.status).pipe(
    Match.tag("WrittenOff", (status) => writtenOffColumns(status.reason)),
    Match.tag("Estimated", (status) => estimatedColumns(status.booksStatus)),
    Match.orElse(() => estimatedColumns(""))
  );

const storedKeyOf = (
  row: ObligationRow
): Effect.Effect<string, TaxDueStoreError> =>
  Effect.gen(function* keyOfStoredRow() {
    const dueOn = codecs.dateOnly.decode(row.due_on);

    const periodEndsOn = codecs.dateOnly.decode(row.period_ends_on);

    if (Result.isFailure(dueOn) || Result.isFailure(periodEndsOn)) {
      return yield* new TaxDueStoreError({
        message: `Tax obligation ${row.id} has a date D1 cannot read.`,
        repair:
          "Fix `due_on` and `period_ends_on` on that `tax_obligations` row, then rerun the sync.",
      });
    }

    return declarationKey({
      dueOn: dueOn.success,
      kind: row.kind,
      label: row.label,
      periodEndsOn: periodEndsOn.success,
    });
  });

const sameColumns = (
  row: ObligationRow,
  declaration: DueDeclaration,
  columns: ObligationColumns
): boolean =>
  row.amount_minor === declaration.amount.minor &&
  row.amount_currency === declaration.amount.currency &&
  row.status === columns.status &&
  row.books_status === columns.booksStatus &&
  row.write_off_reason === columns.writeOffReason;

const writeDeclaration = (
  declaration: DueDeclaration,
  stored: ObligationRow | undefined,
  owner: { readonly profileId: string; readonly taxProfileId: string },
  now: number,
  tally: Tally
): Effect.Effect<void, TaxDueStoreError, SqliteClient> =>
  Effect.gen(function* writeDue() {
    const columns = columnsOf(declaration);

    if (stored !== undefined) {
      if (
        stored.status === settledStatus ||
        stored.books_status === manualBooksStatus ||
        sameColumns(stored, declaration, columns)
      ) {
        tally.unchanged += 1;

        return;
      }

      yield* execute(
        "UPDATE tax_obligations SET amount_minor = ?, amount_currency = ?, status = ?, books_status = ?, write_off_reason = ?, synced_at = ? WHERE id = ?",
        [
          declaration.amount.minor,
          declaration.amount.currency,
          columns.status,
          columns.booksStatus,
          columns.writeOffReason,
          now,
          stored.id,
        ]
      );

      tally.updated += 1;

      return;
    }

    const id = yield* deterministicUuidV7(
      `freeagent:obligation:${owner.taxProfileId}:${declaration.kind}:${declaration.periodEndsOn}:${declaration.dueOn}:${declaration.label}`
    );

    yield* execute(
      "INSERT INTO tax_obligations (id, profile_id, tax_profile_id, kind, period_ends_on, due_on, label, amount_minor, amount_currency, status, settled_transaction_id, books_status, write_off_reason, synced_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)",
      [
        id,
        owner.profileId,
        owner.taxProfileId,
        declaration.kind,
        declaration.periodEndsOn,
        declaration.dueOn,
        declaration.label,
        declaration.amount.minor,
        declaration.amount.currency,
        columns.status,
        columns.booksStatus,
        columns.writeOffReason,
        now,
        now,
      ]
    );

    tally.inserted += 1;
  });

export const syncFreeAgentToD1 = (
  options: FreeAgentD1SyncOptions
): Effect.Effect<
  FreeAgentD1SyncSummary,
  FreeAgentD1SyncError,
  HttpClient.HttpClient | SqliteClient
> =>
  Effect.gen(function* syncFreeAgent() {
    const snapshot = yield* fetchLiveFreeAgentDues(options.config);

    const now = options.nowMs ?? (yield* Clock.currentTimeMillis);

    const profile = yield* targetProfile(options.profileKind ?? "business");

    const profileId = profile.id;

    const taxProfileId = yield* ensureTaxProfile(profileId, snapshot, now);

    const rows = yield* query(
      "SELECT id, kind, label, period_ends_on, due_on, amount_minor, amount_currency, status, books_status, write_off_reason FROM tax_obligations WHERE profile_id = ? AND tax_profile_id = ?",
      [profileId, taxProfileId],
      ObligationRowSchema
    );

    const storedByKey = new Map<string, ObligationRow>();

    for (const row of rows) {
      storedByKey.set(yield* storedKeyOf(row), row);
    }

    const tally: Tally = { inserted: 0, removed: 0, unchanged: 0, updated: 0 };

    const incoming = new Set<string>();

    for (const declaration of snapshot.declarations) {
      const key = declarationKey(declaration);

      incoming.add(key);

      yield* writeDeclaration(
        declaration,
        storedByKey.get(key),
        { profileId, taxProfileId },
        now,
        tally
      );
    }

    for (const [key, row] of storedByKey) {
      if (
        snapshot.reportedKinds.includes(row.kind) &&
        row.status !== settledStatus &&
        row.books_status !== manualBooksStatus &&
        !incoming.has(key)
      ) {
        yield* execute("DELETE FROM tax_obligations WHERE id = ?", [row.id]);

        tally.removed += 1;
      }
    }

    return {
      inserted: tally.inserted,
      profileKind: profile.kind,
      removed: tally.removed,
      returnsCount: snapshot.returnsCount,
      totalObligations: snapshot.declarations.length,
      unchanged: tally.unchanged,
      updated: tally.updated,
    };
  });
