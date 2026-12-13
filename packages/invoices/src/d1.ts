import { SqliteClient } from "@pecunia/database/sqlite-client";
import type { SqliteClientError } from "@pecunia/database/sqlite-client";
import { Clock, Effect, Layer, Match, Option, Schema } from "effect";

import { InvoiceStoreError } from "./invoice-store-error.js";
import {
  AmountSchema,
  ArchiveFileIdSchema,
  ArchivePlaceIdSchema,
  ArchiveProviderSchema,
  ArchiveReasonSchema,
  ArchiveStateSchema,
  BlocklistSchema,
  ContentTypeSchema,
  CurrencyCodeSchema,
  DateOnlySchema,
  DirectionSchema,
  DocumentIdSchema,
  DocumentSourceSchema,
  DocumentTypeSchema,
  ExceptionReasonSchema,
  FilenameSchema,
  InvoiceSourceIdSchema,
  LoginHintSchema,
  MerchantSchema,
  MinorUnitsSchema,
  NeedsHumanBlockerKindSchema,
  PayeeIdSchema,
  PortalUrlSchema,
  ProfileIdSchema,
  Sha256Schema,
  SizeBytesSchema,
  SourceNotesSchema,
  SourcePatternSchema,
  StorageKeySchema,
  TimestampMillisSchema,
  TransactionIdSchema,
} from "./model.js";
import type {
  ArchivePlace,
  ArchivePlaceDraft,
  ArchivePlaceId,
  ArchiveState,
  DocumentId,
  InvoiceDocument,
  InvoiceException,
  InvoiceFile,
  InvoiceSource,
  InvoiceSourceDraft,
  InvoiceSourceId,
  NeedsHuman,
  Payment,
  ProfileId,
  SpendingType,
  TransactionId,
} from "./model.js";
import { InvoiceStore } from "./store.js";

const StoredArchiveStateSchema = Schema.Literals([
  "archived",
  "failed",
  "reserved",
  "unarchived",
]);

const CategorySpendingTypeSchema = Schema.Literals([
  "business",
  "mixed",
  "personal",
]);

const TransactionClassificationSchema = Schema.Literals([
  "excluded",
  "income",
  "internal_transfer",
  "none",
  "refund",
  "self_transfer",
  "tax_payment",
]);

const TransactionRowSchema = Schema.Struct({
  category_spending_type: Schema.NullOr(CategorySpendingTypeSchema),
  direction: DirectionSchema,
  id: TransactionIdSchema,
  needs_human_action_note: Schema.NullOr(Schema.String),
  needs_human_blocker_kind: Schema.NullOr(NeedsHumanBlockerKindSchema),
  needs_human_flagged_at: Schema.NullOr(Schema.Int),
  needs_human_portal_url: Schema.NullOr(Schema.String),
  payee_id: Schema.NullOr(PayeeIdSchema),
  payee_name: Schema.NullOr(Schema.String),
  profile_id: ProfileIdSchema,
  raw_description: Schema.String,
  raw_merchant: Schema.String,
  raw_reference: Schema.String,
  source_currency: CurrencyCodeSchema,
  source_minor: MinorUnitsSchema,
  tx_classification: TransactionClassificationSchema,
  value_date: DateOnlySchema,
});

type TransactionRow = typeof TransactionRowSchema.Type;

const DocumentRowSchema = Schema.Struct({
  amount_currency: Schema.NullOr(CurrencyCodeSchema),
  amount_minor: Schema.NullOr(MinorUnitsSchema),
  archive_failure_reason: Schema.NullOr(Schema.String),
  archive_file_id: Schema.NullOr(Schema.String),
  archive_state: StoredArchiveStateSchema,
  archive_target_id: Schema.NullOr(ArchivePlaceIdSchema),
  archived_at: Schema.NullOr(TimestampMillisSchema),
  content_type: ContentTypeSchema,
  document_date: DateOnlySchema,
  document_type: DocumentTypeSchema,
  id: DocumentIdSchema,
  original_filename: FilenameSchema,
  profile_id: ProfileIdSchema,
  r2_key: StorageKeySchema,
  sha256: Sha256Schema,
  size_bytes: SizeBytesSchema,
  source: DocumentSourceSchema,
  source_ref: Schema.NullOr(Schema.String),
  transaction_id: Schema.NullOr(TransactionIdSchema),
  vendor_payee_id: Schema.NullOr(PayeeIdSchema),
});

type DocumentRow = typeof DocumentRowSchema.Type;

const ArchivePlaceRowSchema = Schema.Struct({
  blocklist: Schema.String,
  id: ArchivePlaceIdSchema,
  profile_id: ProfileIdSchema,
  provider: ArchiveProviderSchema,
  root_ref: Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(1024)),
});

type ArchivePlaceRow = typeof ArchivePlaceRowSchema.Type;

const PlaceIdRowSchema = Schema.Struct({
  id: ArchivePlaceIdSchema,
});

const ExceptionRowSchema = Schema.Struct({
  profile_id: ProfileIdSchema,
  reason: ExceptionReasonSchema,
  recorded_at: TimestampMillisSchema,
  transaction_id: TransactionIdSchema,
});

type ExceptionRow = typeof ExceptionRowSchema.Type;

const SourceRowSchema = Schema.Struct({
  id: InvoiceSourceIdSchema,
  login_hint: Schema.NullOr(Schema.String),
  notes: Schema.NullOr(Schema.String),
  pattern: SourcePatternSchema,
  portal_url: Schema.NullOr(Schema.String),
  profile_id: ProfileIdSchema,
  retrieval_bookkeeper: Schema.Int,
  retrieval_email: Schema.Int,
  retrieval_portal: Schema.Int,
  retrieval_two_factor: Schema.Int,
  vendor_payee_id: Schema.NullOr(PayeeIdSchema),
});

type SourceRow = typeof SourceRowSchema.Type;

const SourceIdRowSchema = Schema.Struct({
  id: InvoiceSourceIdSchema,
});

const BlocklistJsonSchema = Schema.fromJsonString(BlocklistSchema);

const SELECT_PAYMENT_COLUMNS =
  "t.id, t.profile_id, t.direction, t.value_date, t.source_minor, t.source_currency, t.raw_merchant, t.raw_description, t.raw_reference, t.payee_id, p.name AS payee_name, COALESCE(t.spending_override, c.spending_type) AS category_spending_type, t.classification AS tx_classification, nh.blocker_kind AS needs_human_blocker_kind, nh.action_note AS needs_human_action_note, nh.portal_url AS needs_human_portal_url, nh.flagged_at AS needs_human_flagged_at";

const PAYMENT_JOINS =
  "LEFT JOIN categories c ON c.id = t.category_id AND c.profile_id = t.profile_id LEFT JOIN payees p ON p.id = t.payee_id AND p.profile_id = t.profile_id LEFT JOIN invoice_needs_human nh ON nh.transaction_id = t.id AND nh.profile_id = t.profile_id";

const CLEAR_NEEDS_HUMAN =
  "DELETE FROM invoice_needs_human WHERE profile_id = ? AND transaction_id = ?";

const SELECT_DOCUMENT_COLUMNS =
  "id, profile_id, transaction_id, vendor_payee_id, document_type, document_date, amount_minor, amount_currency, original_filename, content_type, size_bytes, sha256, r2_key, source, source_ref, archive_state, archive_target_id, archive_file_id, archived_at, archive_failure_reason";

const SELECT_SOURCE_COLUMNS =
  "id, profile_id, vendor_payee_id, pattern, retrieval_portal, retrieval_email, retrieval_bookkeeper, retrieval_two_factor, portal_url, login_hint, notes";

const storeError = (
  operation: InvoiceStoreError["operation"],
  message: string
): InvoiceStoreError =>
  new InvoiceStoreError({
    message,
    operation,
    repair:
      "Check that the D1 invoice migrations are applied and the database binding is reachable, then retry.",
  });

const sqlFailed =
  (operation: InvoiceStoreError["operation"], action: string) =>
  (cause: SqliteClientError): InvoiceStoreError =>
    storeError(
      operation,
      `Could not ${action} in the D1 invoice store: ${cause.message}`
    );

const decodeFailed =
  (operation: InvoiceStoreError["operation"], context: string) =>
  (cause: Schema.SchemaError): InvoiceStoreError =>
    storeError(
      operation,
      `Stored ${context} failed validation: ${cause.message}`
    );

const nonBlankOrNull = (value: string | null): string | null => {
  if (value === null) {
    return null;
  }

  const trimmed = value.trim();

  return trimmed.length > 0 ? trimmed : null;
};

const merchantOf = (row: TransactionRow): string => {
  const candidate =
    row.raw_merchant.trim() ||
    row.raw_description.trim() ||
    row.raw_reference.trim();

  return candidate.slice(0, 200).trim();
};

const spendingTypeOf = (row: TransactionRow): Option.Option<SpendingType> => {
  if (
    row.tx_classification === "self_transfer" ||
    row.tx_classification === "internal_transfer" ||
    row.tx_classification === "excluded" ||
    row.tx_classification === "tax_payment"
  ) {
    return Option.some("transfer");
  }

  return Option.fromNullishOr(row.category_spending_type);
};

const needsHumanOf = (row: TransactionRow): NeedsHuman | null =>
  row.needs_human_blocker_kind === null ||
  row.needs_human_action_note === null ||
  row.needs_human_flagged_at === null
    ? null
    : {
        actionNote: row.needs_human_action_note,
        blockerKind: row.needs_human_blocker_kind,
        flaggedAt: row.needs_human_flagged_at,
        portalUrl: row.needs_human_portal_url,
      };

const toPayment = (
  operation: "payment" | "payments",
  row: TransactionRow
): Effect.Effect<Payment, InvoiceStoreError> =>
  Effect.gen(function* decodePaymentRow() {
    const amount = yield* Schema.decodeEffect(AmountSchema)({
      currency: row.source_currency,
      minor: row.source_minor,
    }).pipe(Effect.mapError(decodeFailed(operation, `payment ${row.id}`)));

    const merchant = yield* Schema.decodeEffect(MerchantSchema)(
      merchantOf(row)
    ).pipe(
      Effect.mapError(decodeFailed(operation, `merchant for payment ${row.id}`))
    );

    const base: Payment = {
      amount,
      direction: row.direction,
      id: row.id,
      merchant,
      paidOn: row.value_date,
      payeeId: Option.fromNullishOr(row.payee_id),
      profileId: row.profile_id,
    };

    const payeeName = nonBlankOrNull(row.payee_name);
    const rawDescription = nonBlankOrNull(row.raw_description);
    const needsHuman = needsHumanOf(row);

    const withNeedsHuman: Payment =
      needsHuman === null ? base : { ...base, needsHuman };

    const withPayeeName: Payment =
      payeeName === null ? withNeedsHuman : { ...withNeedsHuman, payeeName };

    const named: Payment =
      rawDescription === null
        ? withPayeeName
        : { ...withPayeeName, rawDescription };

    return spendingTypeOf(row).pipe(
      Option.match({
        onNone: () => named,
        onSome: (spendingType) => ({ ...named, spendingType }),
      })
    );
  });

const decodeArchiveState = (
  operation: "document" | "documents",
  row: DocumentRow
): Effect.Effect<ArchiveState, InvoiceStoreError> =>
  Match.value(row.archive_state).pipe(
    Match.when("unarchived", () =>
      Effect.succeed(ArchiveStateSchema.cases.Unarchived.make({}))
    ),
    Match.when("reserved", () =>
      Effect.gen(function* decodeReserved() {
        if (row.archive_file_id === null || row.archive_target_id === null) {
          return yield* storeError(
            operation,
            `Reserved document ${row.id} is missing archive file id or target id.`
          );
        }

        const fileId = yield* Schema.decodeEffect(ArchiveFileIdSchema)(
          row.archive_file_id
        ).pipe(
          Effect.mapError(
            decodeFailed(operation, `archive file id on document ${row.id}`)
          )
        );

        return ArchiveStateSchema.cases.Reserved.make({
          fileId,
          placeId: row.archive_target_id,
        });
      })
    ),
    Match.when("archived", () =>
      Effect.gen(function* decodeArchived() {
        if (
          row.archive_file_id === null ||
          row.archive_target_id === null ||
          row.archived_at === null
        ) {
          return yield* storeError(
            operation,
            `Archived document ${row.id} is missing archive metadata.`
          );
        }

        const fileId = yield* Schema.decodeEffect(ArchiveFileIdSchema)(
          row.archive_file_id
        ).pipe(
          Effect.mapError(
            decodeFailed(operation, `archive file id on document ${row.id}`)
          )
        );

        return ArchiveStateSchema.cases.Archived.make({
          archivedAt: row.archived_at,
          fileId,
          placeId: row.archive_target_id,
        });
      })
    ),
    Match.when("failed", () =>
      Effect.gen(function* decodeFailedArchive() {
        if (row.archive_failure_reason === null) {
          return yield* storeError(
            operation,
            `Failed archive document ${row.id} is missing its failure reason.`
          );
        }

        const reason = yield* Schema.decodeEffect(ArchiveReasonSchema)(
          row.archive_failure_reason
        ).pipe(
          Effect.mapError(
            decodeFailed(
              operation,
              `archive failure reason on document ${row.id}`
            )
          )
        );

        return ArchiveStateSchema.cases.Failed.make({ reason });
      })
    ),
    Match.exhaustive
  );

const toDocument = (
  operation: "document" | "documents",
  row: DocumentRow
): Effect.Effect<InvoiceDocument, InvoiceStoreError> =>
  Effect.gen(function* decodeDocumentRow() {
    const amount =
      row.amount_minor !== null && row.amount_currency !== null
        ? Option.some(
            yield* Schema.decodeEffect(AmountSchema)({
              currency: row.amount_currency,
              minor: row.amount_minor,
            }).pipe(
              Effect.mapError(
                decodeFailed(operation, `amount on document ${row.id}`)
              )
            )
          )
        : Option.none();

    const archive = yield* decodeArchiveState(operation, row);

    return {
      amount,
      archive,
      contentType: row.content_type,
      documentDate: row.document_date,
      documentType: row.document_type,
      id: row.id,
      originalFilename: row.original_filename,
      profileId: row.profile_id,
      r2Key: row.r2_key,
      sha256: row.sha256,
      sizeBytes: row.size_bytes,
      source: row.source,
      sourceRef: Option.fromNullishOr(nonBlankOrNull(row.source_ref)),
      transactionId: Option.fromNullishOr(row.transaction_id),
      vendorPayeeId: Option.fromNullishOr(row.vendor_payee_id),
    };
  });

const toPlace = (
  row: ArchivePlaceRow
): Effect.Effect<ArchivePlace, InvoiceStoreError> =>
  Schema.decodeEffect(BlocklistJsonSchema)(row.blocklist).pipe(
    Effect.mapError(decodeFailed("places", `archive place ${row.id}`)),
    Effect.map((blocklist) => ({
      blocklist,
      id: row.id,
      profileId: row.profile_id,
      provider: row.provider,
      rootRef: row.root_ref,
    }))
  );

const toException = (row: ExceptionRow): InvoiceException => ({
  profileId: row.profile_id,
  reason: row.reason,
  recordedAt: row.recorded_at,
  transactionId: row.transaction_id,
});

const toSource = (
  row: SourceRow
): Effect.Effect<InvoiceSource, InvoiceStoreError> =>
  Effect.gen(function* decodeSourceRow() {
    const rawLoginHint = nonBlankOrNull(row.login_hint);
    const rawNotes = nonBlankOrNull(row.notes);
    const rawPortalUrl = nonBlankOrNull(row.portal_url);

    const loginHint =
      rawLoginHint === null
        ? Option.none()
        : Option.some(
            yield* Schema.decodeEffect(LoginHintSchema)(rawLoginHint).pipe(
              Effect.mapError(
                decodeFailed("sources", `login hint on source ${row.id}`)
              )
            )
          );

    const notes =
      rawNotes === null
        ? Option.none()
        : Option.some(
            yield* Schema.decodeEffect(SourceNotesSchema)(rawNotes).pipe(
              Effect.mapError(
                decodeFailed("sources", `notes on source ${row.id}`)
              )
            )
          );

    const portalUrl =
      rawPortalUrl === null
        ? Option.none()
        : Option.some(
            yield* Schema.decodeEffect(PortalUrlSchema)(rawPortalUrl).pipe(
              Effect.mapError(
                decodeFailed("sources", `portal url on source ${row.id}`)
              )
            )
          );

    return {
      id: row.id,
      loginHint,
      notes,
      pattern: row.pattern,
      portalUrl,
      profileId: row.profile_id,
      retrieval: {
        bookkeeper: row.retrieval_bookkeeper === 1,
        email: row.retrieval_email === 1,
        portal: row.retrieval_portal === 1,
        twoFactor: row.retrieval_two_factor === 1,
      },
      vendorPayeeId: Option.fromNullishOr(row.vendor_payee_id),
    };
  });

interface ArchiveColumns {
  readonly archivedAt: number | null;
  readonly failureReason: string | null;
  readonly fileId: string | null;
  readonly state: "archived" | "failed" | "reserved" | "unarchived";
  readonly targetId: string | null;
}

const archiveColumnsOf = (archive: ArchiveState): ArchiveColumns =>
  Match.value(archive).pipe(
    Match.tagsExhaustive({
      Archived: ({ archivedAt, fileId, placeId }) => ({
        archivedAt,
        failureReason: null,
        fileId,
        state: "archived" as const,
        targetId: placeId,
      }),
      Failed: ({ reason }) => ({
        archivedAt: null,
        failureReason: reason,
        fileId: null,
        state: "failed" as const,
        targetId: null,
      }),
      Reserved: ({ fileId, placeId }) => ({
        archivedAt: null,
        failureReason: null,
        fileId,
        state: "reserved" as const,
        targetId: placeId,
      }),
      Unarchived: () => ({
        archivedAt: null,
        failureReason: null,
        fileId: null,
        state: "unarchived" as const,
        targetId: null,
      }),
    })
  );

const patternHashHex = (text: string): string => {
  let hash = 2_166_136_261;

  for (const character of text) {
    hash = (hash * 31 + (character.codePointAt(0) ?? 0)) % 4_294_967_296;
  }

  return hash.toString(16).padStart(8, "0");
};

const documentIdFor = (
  profileId: ProfileId,
  sha256: string
): Effect.Effect<DocumentId, InvoiceStoreError> =>
  Schema.decodeEffect(DocumentIdSchema)(
    `doc-${profileId.slice(0, 12)}-${sha256.slice(0, 24)}`
  ).pipe(Effect.mapError(decodeFailed("createDocument", "new document id")));

const placeIdFor = (
  profileId: ProfileId,
  provider: ArchivePlaceDraft["provider"]
): Effect.Effect<ArchivePlaceId, InvoiceStoreError> =>
  Schema.decodeEffect(ArchivePlaceIdSchema)(
    `place-${profileId.slice(0, 20)}-${provider}`
  ).pipe(Effect.mapError(decodeFailed("savePlace", "new archive place id")));

const sourceIdFor = (
  profileId: ProfileId,
  pattern: string
): Effect.Effect<InvoiceSourceId, InvoiceStoreError> => {
  const normalized = pattern.trim().toLowerCase();

  const slug =
    normalized
      .replaceAll(/[^a-z0-9]+/gu, "-")
      .replaceAll(/^-+|-+$/gu, "")
      .slice(0, 20) || "source";

  return Schema.decodeEffect(InvoiceSourceIdSchema)(
    `src-${profileId.slice(0, 12)}-${slug}-${patternHashHex(normalized)}`
  ).pipe(Effect.mapError(decodeFailed("saveSource", "new invoice source id")));
};

export const d1InvoiceStoreLayer = Layer.effect(
  InvoiceStore,
  Effect.gen(function* makeD1InvoiceStore() {
    const client = yield* SqliteClient;

    const payments = Effect.fn("D1InvoiceStore.payments")(function* payments(
      profileId: ProfileId
    ) {
      const rows = yield* client
        .query(
          `SELECT ${SELECT_PAYMENT_COLUMNS} FROM transactions t ${PAYMENT_JOINS} WHERE t.profile_id = ? AND t.status != 'reversed' AND (t.direction != 'out' OR t.source_minor > 0 OR EXISTS (SELECT 1 FROM invoice_documents d WHERE d.profile_id = t.profile_id AND d.transaction_id = t.id)) ORDER BY t.value_date DESC, t.id ASC`,
          [profileId],
          TransactionRowSchema
        )
        .pipe(Effect.mapError(sqlFailed("payments", "read payments")));

      const decoded: Payment[] = [];

      for (const row of rows) {
        decoded.push(yield* toPayment("payments", row));
      }

      return decoded;
    });

    const payment = Effect.fn("D1InvoiceStore.payment")(function* payment(
      profileId: ProfileId,
      transactionId: TransactionId
    ) {
      const rows = yield* client
        .query(
          `SELECT ${SELECT_PAYMENT_COLUMNS} FROM transactions t ${PAYMENT_JOINS} WHERE t.profile_id = ? AND t.id = ? AND t.status != 'reversed'`,
          [profileId, transactionId],
          TransactionRowSchema
        )
        .pipe(Effect.mapError(sqlFailed("payment", "read payment")));

      const first = rows.at(0);

      if (first === undefined) {
        return Option.none<Payment>();
      }

      return Option.some(yield* toPayment("payment", first));
    });

    const documents = Effect.fn("D1InvoiceStore.documents")(function* documents(
      profileId: ProfileId
    ) {
      const rows = yield* client
        .query(
          `SELECT ${SELECT_DOCUMENT_COLUMNS} FROM invoice_documents WHERE profile_id = ? ORDER BY document_date DESC, id ASC`,
          [profileId],
          DocumentRowSchema
        )
        .pipe(
          Effect.mapError(sqlFailed("documents", "read invoice documents"))
        );

      const decoded: InvoiceDocument[] = [];

      for (const row of rows) {
        decoded.push(yield* toDocument("documents", row));
      }

      return decoded;
    });

    const document = Effect.fn("D1InvoiceStore.document")(function* document(
      profileId: ProfileId,
      documentId: DocumentId
    ) {
      const rows = yield* client
        .query(
          `SELECT ${SELECT_DOCUMENT_COLUMNS} FROM invoice_documents WHERE profile_id = ? AND id = ?`,
          [profileId, documentId],
          DocumentRowSchema
        )
        .pipe(Effect.mapError(sqlFailed("document", "read invoice document")));

      const first = rows.at(0);

      if (first === undefined) {
        return Option.none<InvoiceDocument>();
      }

      return Option.some(yield* toDocument("document", first));
    });

    const createDocument = Effect.fn("D1InvoiceStore.createDocument")(
      function* createDocument(profileId: ProfileId, file: InvoiceFile) {
        const id = yield* documentIdFor(profileId, file.sha256);
        const now = yield* Clock.currentTimeMillis;

        const amountMinor = file.amount.pipe(
          Option.map((value) => value.minor),
          Option.getOrNull
        );

        const amountCurrency = file.amount.pipe(
          Option.map((value) => value.currency),
          Option.getOrNull
        );

        yield* client
          .execute(
            "INSERT INTO invoice_documents (id, profile_id, transaction_id, vendor_payee_id, document_type, document_date, amount_minor, amount_currency, original_filename, content_type, size_bytes, sha256, r2_key, source, source_ref, archive_state, archive_target_id, archive_file_id, archived_at, archive_failure_reason, created_at) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unarchived', NULL, NULL, NULL, NULL, ?)",
            [
              id,
              profileId,
              Option.getOrNull(file.vendorPayeeId),
              file.documentType,
              file.documentDate,
              amountMinor,
              amountCurrency,
              file.originalFilename,
              file.contentType,
              file.sizeBytes,
              file.sha256,
              file.r2Key,
              file.source,
              Option.getOrNull(file.sourceRef),
              now,
            ]
          )
          .pipe(
            Effect.mapError(
              sqlFailed("createDocument", "create invoice document")
            )
          );

        const created: InvoiceDocument = {
          amount: file.amount,
          archive: ArchiveStateSchema.cases.Unarchived.make({}),
          contentType: file.contentType,
          documentDate: file.documentDate,
          documentType: file.documentType,
          id,
          originalFilename: file.originalFilename,
          profileId,
          r2Key: file.r2Key,
          sha256: file.sha256,
          sizeBytes: file.sizeBytes,
          source: file.source,
          sourceRef: file.sourceRef,
          transactionId: Option.none(),
          vendorPayeeId: file.vendorPayeeId,
        };

        return created;
      }
    );

    const saveDocument = Effect.fn("D1InvoiceStore.saveDocument")(
      function* saveDocument(profileId: ProfileId, invoice: InvoiceDocument) {
        if (invoice.profileId !== profileId) {
          return yield* storeError(
            "saveDocument",
            `Invoice ${invoice.id} belongs to another profile, not ${profileId}.`
          );
        }

        const archive = archiveColumnsOf(invoice.archive);

        const amountMinor = invoice.amount.pipe(
          Option.map((value) => value.minor),
          Option.getOrNull
        );

        const amountCurrency = invoice.amount.pipe(
          Option.map((value) => value.currency),
          Option.getOrNull
        );

        yield* client
          .execute(
            "UPDATE invoice_documents SET transaction_id = ?, vendor_payee_id = ?, document_type = ?, document_date = ?, amount_minor = ?, amount_currency = ?, original_filename = ?, content_type = ?, size_bytes = ?, r2_key = ?, source = ?, source_ref = ?, archive_state = ?, archive_target_id = ?, archive_file_id = ?, archived_at = ?, archive_failure_reason = ? WHERE profile_id = ? AND id = ?",
            [
              Option.getOrNull(invoice.transactionId),
              Option.getOrNull(invoice.vendorPayeeId),
              invoice.documentType,
              invoice.documentDate,
              amountMinor,
              amountCurrency,
              invoice.originalFilename,
              invoice.contentType,
              invoice.sizeBytes,
              invoice.r2Key,
              invoice.source,
              Option.getOrNull(invoice.sourceRef),
              archive.state,
              archive.targetId,
              archive.fileId,
              archive.archivedAt,
              archive.failureReason,
              profileId,
              invoice.id,
            ]
          )
          .pipe(
            Effect.mapError(sqlFailed("saveDocument", "save invoice document"))
          );

        if (Option.isSome(invoice.transactionId)) {
          yield* client
            .execute(CLEAR_NEEDS_HUMAN, [
              profileId,
              invoice.transactionId.value,
            ])
            .pipe(
              Effect.mapError(
                sqlFailed("saveDocument", "clear the needs human flag")
              )
            );
        }

        return invoice;
      }
    );

    const deleteDocument = Effect.fn("D1InvoiceStore.deleteDocument")(
      function* deleteDocument(profileId: ProfileId, documentId: DocumentId) {
        yield* client
          .execute(
            "DELETE FROM invoice_documents WHERE profile_id = ? AND id = ?",
            [profileId, documentId]
          )
          .pipe(
            Effect.mapError(
              sqlFailed("deleteDocument", "delete invoice document")
            )
          );
      }
    );

    const places = Effect.fn("D1InvoiceStore.places")(function* places(
      profileId: ProfileId
    ) {
      const rows = yield* client
        .query(
          "SELECT id, profile_id, provider, root_ref, blocklist FROM archive_targets WHERE profile_id = ? ORDER BY id ASC",
          [profileId],
          ArchivePlaceRowSchema
        )
        .pipe(Effect.mapError(sqlFailed("places", "read archive places")));

      const decoded: ArchivePlace[] = [];

      for (const row of rows) {
        decoded.push(yield* toPlace(row));
      }

      return decoded;
    });

    const savePlace = Effect.fn("D1InvoiceStore.savePlace")(function* savePlace(
      profileId: ProfileId,
      draft: ArchivePlaceDraft
    ) {
      const existingRows = yield* client
        .query(
          "SELECT id FROM archive_targets WHERE profile_id = ? AND provider = ?",
          [profileId, draft.provider],
          PlaceIdRowSchema
        )
        .pipe(
          Effect.mapError(sqlFailed("savePlace", "read existing archive place"))
        );

      const existingId = existingRows.at(0)?.id;
      const id = existingId ?? (yield* placeIdFor(profileId, draft.provider));

      const now = yield* Clock.currentTimeMillis;

      yield* client
        .execute(
          "INSERT INTO archive_targets (id, profile_id, provider, root_ref, blocklist, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (profile_id, provider) DO UPDATE SET root_ref = excluded.root_ref, blocklist = excluded.blocklist",
          [
            id,
            profileId,
            draft.provider,
            draft.rootRef,
            JSON.stringify(draft.blocklist),
            now,
          ]
        )
        .pipe(Effect.mapError(sqlFailed("savePlace", "save archive place")));

      return {
        blocklist: draft.blocklist,
        id,
        profileId,
        provider: draft.provider,
        rootRef: draft.rootRef,
      };
    });

    const exceptions = Effect.fn("D1InvoiceStore.exceptions")(
      function* exceptions(profileId: ProfileId) {
        const rows = yield* client
          .query(
            "SELECT transaction_id, profile_id, reason, recorded_at FROM invoice_exceptions WHERE profile_id = ? ORDER BY transaction_id ASC",
            [profileId],
            ExceptionRowSchema
          )
          .pipe(
            Effect.mapError(sqlFailed("exceptions", "read invoice exceptions"))
          );

        return rows.map(toException);
      }
    );

    const saveException = Effect.fn("D1InvoiceStore.saveException")(
      function* saveException(
        profileId: ProfileId,
        exception: InvoiceException
      ) {
        if (exception.profileId !== profileId) {
          return yield* storeError(
            "saveException",
            `Exception for ${exception.transactionId} belongs to another profile, not ${profileId}.`
          );
        }

        yield* client
          .execute(
            "INSERT INTO invoice_exceptions (transaction_id, profile_id, reason, recorded_at) VALUES (?, ?, ?, ?) ON CONFLICT (transaction_id) DO UPDATE SET reason = excluded.reason, recorded_at = excluded.recorded_at WHERE invoice_exceptions.profile_id = excluded.profile_id",
            [
              exception.transactionId,
              profileId,
              exception.reason,
              exception.recordedAt,
            ]
          )
          .pipe(
            Effect.mapError(
              sqlFailed("saveException", "save invoice exception")
            )
          );

        yield* client
          .execute(CLEAR_NEEDS_HUMAN, [profileId, exception.transactionId])
          .pipe(
            Effect.mapError(
              sqlFailed("saveException", "clear the needs human flag")
            )
          );

        return exception;
      }
    );

    const sources = Effect.fn("D1InvoiceStore.sources")(function* sources(
      profileId: ProfileId
    ) {
      const rows = yield* client
        .query(
          `SELECT ${SELECT_SOURCE_COLUMNS} FROM invoice_sources WHERE profile_id = ? ORDER BY id ASC`,
          [profileId],
          SourceRowSchema
        )
        .pipe(Effect.mapError(sqlFailed("sources", "read invoice sources")));

      const decoded: InvoiceSource[] = [];

      for (const row of rows) {
        decoded.push(yield* toSource(row));
      }

      return decoded;
    });

    const saveSource = Effect.fn("D1InvoiceStore.saveSource")(
      function* saveSource(profileId: ProfileId, draft: InvoiceSourceDraft) {
        const existingRows = yield* client
          .query(
            "SELECT id FROM invoice_sources WHERE profile_id = ? AND lower(trim(pattern)) = lower(trim(?))",
            [profileId, draft.pattern],
            SourceIdRowSchema
          )
          .pipe(
            Effect.mapError(
              sqlFailed("saveSource", "read existing invoice source")
            )
          );

        const now = yield* Clock.currentTimeMillis;
        const existing = existingRows.at(0);

        if (existing !== undefined) {
          yield* client
            .execute(
              "UPDATE invoice_sources SET vendor_payee_id = ?, pattern = ?, retrieval_portal = ?, retrieval_email = ?, retrieval_bookkeeper = ?, retrieval_two_factor = ?, portal_url = ?, login_hint = ?, notes = ?, updated_at = ? WHERE profile_id = ? AND id = ?",
              [
                Option.getOrNull(draft.vendorPayeeId),
                draft.pattern,
                draft.retrieval.portal ? 1 : 0,
                draft.retrieval.email ? 1 : 0,
                draft.retrieval.bookkeeper ? 1 : 0,
                draft.retrieval.twoFactor ? 1 : 0,
                Option.getOrNull(draft.portalUrl),
                Option.getOrNull(draft.loginHint),
                Option.getOrNull(draft.notes),
                now,
                profileId,
                existing.id,
              ]
            )
            .pipe(
              Effect.mapError(sqlFailed("saveSource", "update invoice source"))
            );

          return {
            id: existing.id,
            loginHint: draft.loginHint,
            notes: draft.notes,
            pattern: draft.pattern,
            portalUrl: draft.portalUrl,
            profileId,
            retrieval: draft.retrieval,
            vendorPayeeId: draft.vendorPayeeId,
          };
        }

        const id = yield* sourceIdFor(profileId, draft.pattern);

        yield* client
          .execute(
            "INSERT INTO invoice_sources (id, profile_id, vendor_payee_id, pattern, retrieval_portal, retrieval_email, retrieval_bookkeeper, retrieval_two_factor, portal_url, login_hint, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [
              id,
              profileId,
              Option.getOrNull(draft.vendorPayeeId),
              draft.pattern,
              draft.retrieval.portal ? 1 : 0,
              draft.retrieval.email ? 1 : 0,
              draft.retrieval.bookkeeper ? 1 : 0,
              draft.retrieval.twoFactor ? 1 : 0,
              Option.getOrNull(draft.portalUrl),
              Option.getOrNull(draft.loginHint),
              Option.getOrNull(draft.notes),
              now,
              now,
            ]
          )
          .pipe(
            Effect.mapError(sqlFailed("saveSource", "insert invoice source"))
          );

        return {
          id,
          loginHint: draft.loginHint,
          notes: draft.notes,
          pattern: draft.pattern,
          portalUrl: draft.portalUrl,
          profileId,
          retrieval: draft.retrieval,
          vendorPayeeId: draft.vendorPayeeId,
        };
      }
    );

    const deleteSource = Effect.fn("D1InvoiceStore.deleteSource")(
      function* deleteSource(profileId: ProfileId, sourceId: InvoiceSourceId) {
        const existingRows = yield* client
          .query(
            "SELECT id FROM invoice_sources WHERE profile_id = ? AND id = ?",
            [profileId, sourceId],
            SourceIdRowSchema
          )
          .pipe(
            Effect.mapError(
              sqlFailed("deleteSource", "check invoice source before delete")
            )
          );

        if (existingRows.length === 0) {
          return false;
        }

        yield* client
          .execute(
            "DELETE FROM invoice_sources WHERE profile_id = ? AND id = ?",
            [profileId, sourceId]
          )
          .pipe(
            Effect.mapError(sqlFailed("deleteSource", "delete invoice source"))
          );

        return true;
      }
    );

    return InvoiceStore.of({
      createDocument,
      deleteDocument,
      deleteSource,
      document,
      documents,
      exceptions,
      payment,
      payments,
      places,
      saveDocument,
      saveException,
      savePlace,
      saveSource,
      sources,
    });
  })
);
