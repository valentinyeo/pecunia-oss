import { describe, expect, it } from "@effect/vitest";
import { CurrentPerson } from "@pecunia/access";
import { openDemoSqliteLayer } from "@pecunia/database/node-sqlite";
import { SqliteClient } from "@pecunia/database/sqlite-client";
import { Effect, Layer, Option, Predicate, Schema } from "effect";

import {
  attachInvoice,
  countInvoiceCoverage,
  deleteInvoiceSource,
  listArchivedDocuments,
  listInvoiceDocuments,
  listInvoiceStatus,
  matchInvoices,
  readArchivePlaces,
  readInvoiceDocument,
  readInvoiceSources,
  recordInvoiceArchive,
  recordInvoiceException,
  registerLegacyInvoices,
  removeInvoiceDocument,
  reserveInvoiceArchive,
  saveArchivePlace,
  saveInvoiceFile,
  saveInvoiceSource,
} from "../src/capabilities.js";
import { d1InvoiceStoreLayer } from "../src/d1.js";
import { demoPerson, demoProfileId } from "../src/demo.js";
import type {
  DateOnly,
  InvoiceStatusRow,
  ProfileId,
} from "../src/model.js";
import {
  ArchiveOutcomeSchema,
  DateOnlySchema,
  DocumentIdSchema,
  MonthSchema,
  PayeeIdSchema,
  TransactionIdSchema,
} from "../src/model.js";
import { InvoiceService } from "../src/service.js";
import { missingCountOf } from "../src/status.js";
import { InvoiceStore } from "../src/store.js";

const demoD1Layer = () =>
  Layer.mergeAll(
    InvoiceService.layer.pipe(Layer.provide(d1InvoiceStoreLayer)),
    Layer.succeed(CurrentPerson, demoPerson)
  ).pipe(Layer.provideMerge(openDemoSqliteLayer()));

describe("d1InvoiceStoreLayer against migrated demo D1 schema", () => {
  it.effect(
    "drives all 18 invoice capabilities end-to-end against migrated SQLite",
    () =>
      Effect.gen(function* testAllCapabilities() {
        const status = yield* listInvoiceStatus.handler({
          month: Option.none(),
          profileId: demoProfileId,
        });

        expect(status.rows).toHaveLength(7);
        expect(status.missingCount).toBe(3);

        const february = yield* Schema.decodeEffect(MonthSchema)("2025-02");

        const februaryStatus = yield* listInvoiceStatus.handler({
          month: Option.some(february),
          profileId: demoProfileId,
        });

        expect(februaryStatus.rows).toHaveLength(1);
        expect(februaryStatus.rows[0]?.merchant).toBe("Demo Cloud Hosting");
        expect(
          Predicate.isTagged(februaryStatus.rows[0]?.status, "Archived")
        ).toBe(true);

        const allDocs = yield* listInvoiceDocuments.handler({
          profileId: demoProfileId,
        });

        expect(allDocs.documents).toHaveLength(2);
        expect(allDocs.documents[0]?.originalFilename).toBe(
          "demo-design-tool-2025-03.pdf"
        );
        expect(allDocs.documents[1]?.originalFilename).toBe(
          "demo-cloud-hosting-2025-02.pdf"
        );

        const coverage = yield* countInvoiceCoverage.handler({
          profileId: demoProfileId,
        });

        expect(coverage.months.length).toBeGreaterThanOrEqual(3);

        for (const month of coverage.months) {
          expect(month.invoiced + month.excepted + month.missing).toBe(
            month.payments
          );
        }

        const places = yield* readArchivePlaces.handler({
          profileId: demoProfileId,
        });

        expect(places.places).toHaveLength(1);
        expect(places.places[0]?.rootRef).toBe("demo-archive");

        const savedPlace = yield* saveArchivePlace.handler({
          blocklist: ["*.tmp", "drafts"],
          profileId: demoProfileId,
          provider: "local",
          rootRef: "  demo-archive-d1  ",
        });

        expect(savedPlace.id).toBe(places.places[0]?.id);
        expect(savedPlace.rootRef).toBe("demo-archive-d1");

        const drivePlace = yield* saveArchivePlace.handler({
          blocklist: [],
          profileId: demoProfileId,
          provider: "drive",
          rootRef: "drive-folder-demo",
        });

        expect(drivePlace.provider).toBe("drive");

        const proposals = yield* matchInvoices.handler({
          profileId: demoProfileId,
        });

        expect(proposals.proposals).toHaveLength(1);

        const receiptId = yield* Schema.decodeEffect(DocumentIdSchema)(
          "0192f0c1-0038-7d36-85ce-5ceb83cb9775"
        );

        const designPaymentId = yield* Schema.decodeEffect(TransactionIdSchema)(
          "0192f0c1-0029-768c-8adb-adbefc188d19"
        );

        const attached = yield* attachInvoice.handler({
          documentId: receiptId,
          profileId: demoProfileId,
          transactionId: designPaymentId,
        });

        expect(Option.getOrNull(attached.transactionId)).toBe(designPaymentId);

        const readBack = yield* readInvoiceDocument.handler({
          documentId: receiptId,
          profileId: demoProfileId,
        });

        expect(Option.getOrNull(readBack.document.transactionId)).toBe(
          designPaymentId
        );

        const reserved = yield* reserveInvoiceArchive.handler({
          documentId: receiptId,
          fileId: "demo-d1-file-2",
          placeId: savedPlace.id,
          profileId: demoProfileId,
        });

        expect(Predicate.isTagged(reserved.archive, "Reserved")).toBe(true);

        const archived = yield* recordInvoiceArchive.handler({
          documentId: receiptId,
          outcome: ArchiveOutcomeSchema.cases.Archived.make({}),
          profileId: demoProfileId,
        });

        expect(Predicate.isTagged(archived.archive, "Archived")).toBe(true);

        const archivedPage = yield* listArchivedDocuments.handler({
          cursor: Option.none(),
          limit: 10,
          profileId: demoProfileId,
        });

        expect(archivedPage.total).toBe(2);
        expect(archivedPage.documents).toHaveLength(2);

        const railPaymentId = yield* Schema.decodeEffect(TransactionIdSchema)(
          "0192f0c1-002b-79a6-8b1a-b1ab7e790030"
        );

        const exception = yield* recordInvoiceException.handler({
          profileId: demoProfileId,
          reason: "  Rail ticket paid in cash.  ",
          transactionId: railPaymentId,
        });

        expect(exception.reason).toBe("Rail ticket paid in cash.");

        const sources = yield* readInvoiceSources.handler({
          profileId: demoProfileId,
        });

        expect(sources.sources).toHaveLength(1);

        const designPayeeId = yield* Schema.decodeEffect(PayeeIdSchema)(
          "0192f0c1-000b-7839-88f7-8f744744f3e0"
        );

        const updatedSource = yield* saveInvoiceSource.handler({
          loginHint: Option.some("demo@example.com"),
          notes: Option.some("Updated in D1 test."),
          pattern: "demo design tool",
          portalUrl: Option.some("https://portal.example.com/billing"),
          profileId: demoProfileId,
          retrieval: {
            bookkeeper: false,
            email: true,
            portal: true,
            twoFactor: false,
          },
          vendorPayeeId: Option.some(designPayeeId),
        });

        expect(updatedSource.id).toBe(sources.sources[0]?.id);

        const newSource = yield* saveInvoiceSource.handler({
          loginHint: Option.none(),
          notes: Option.none(),
          pattern: "Demo Rail",
          portalUrl: Option.some("https://rail.example.com"),
          profileId: demoProfileId,
          retrieval: {
            bookkeeper: false,
            email: true,
            portal: false,
            twoFactor: false,
          },
          vendorPayeeId: Option.none(),
        });

        const deletedSource = yield* deleteInvoiceSource.handler({
          profileId: demoProfileId,
          sourceId: newSource.id,
        });

        expect(deletedSource.sourceId).toBe(newSource.id);

        const coffeePaymentId = yield* Schema.decodeEffect(TransactionIdSchema)(
          "0192f0c1-0031-7ab6-8c3b-c3bb339364f8"
        );

        const savedFile = yield* saveInvoiceFile.handler({
          amount: Option.none(),
          contentType: "application/pdf",
          documentDate:
            yield* Schema.decodeEffect(DateOnlySchema)("2025-11-03"),
          documentType: "receipt",
          originalFilename: "demo-coffee-2025-11.pdf",
          profileId: demoProfileId,
          r2Key: "archive/demo-coffee-2025-11.pdf",
          sha256: "a".repeat(64),
          sizeBytes: 4096,
          source: "upload",
          sourceRef: Option.none(),
          transactionId: coffeePaymentId,
          vendorPayeeId: Option.none(),
        });

        expect(Option.getOrNull(savedFile.transactionId)).toBe(coffeePaymentId);

        const legacy = yield* registerLegacyInvoices.handler({
          files: [
            {
              amount: Option.none(),
              contentType: "application/pdf",
              documentDate:
                yield* Schema.decodeEffect(DateOnlySchema)("2024-12-01"),
              documentType: "invoice",
              originalFilename: "demo-legacy-2024-12.pdf",
              r2Key: "archive/demo-legacy-2024-12.pdf",
              sha256: "b".repeat(64),
              sizeBytes: 8192,
              source: "legacy_upload",
              sourceRef: Option.none(),
              vendorPayeeId: Option.none(),
            },
          ],
          profileId: demoProfileId,
        });

        expect(legacy.files).toHaveLength(1);
        expect(Predicate.isTagged(legacy.files[0]?.outcome, "Stored")).toBe(
          true
        );

        const removed = yield* removeInvoiceDocument.handler({
          documentId: receiptId,
          profileId: demoProfileId,
        });

        expect(removed.documentId).toBe(receiptId);

        const afterRemove = yield* listInvoiceDocuments.handler({
          profileId: demoProfileId,
        });

        expect(afterRemove.documents.some((doc) => doc.id === receiptId)).toBe(
          false
        );
      }).pipe(Effect.provide(demoD1Layer()))
  );

  it.effect(
    "decodes legacy invoice_sources rows with blank portal_url, login_hint, and notes as Option.none()",
    () =>
      Effect.gen(function* testLegacyBlankSourceColumns() {
        const client = yield* SqliteClient;

        yield* client.execute(
          "INSERT INTO invoice_sources (id, profile_id, vendor_payee_id, pattern, retrieval_portal, retrieval_email, retrieval_bookkeeper, retrieval_two_factor, portal_url, login_hint, notes, created_at, updated_at) VALUES (?, ?, NULL, ?, 1, 0, 0, 0, '', '', '   ', ?, ?)",
          [
            "src-legacy-blank-1",
            demoProfileId,
            "Demo Legacy Blank Vendor",
            1_740_000_000_000,
            1_740_000_000_000,
          ]
        );

        const sources = yield* readInvoiceSources.handler({
          profileId: demoProfileId,
        });

        const legacy = sources.sources.find(
          (source) => source.id === "src-legacy-blank-1"
        );

        expect(legacy).toBeDefined();

        if (legacy !== undefined) {
          expect(Option.isNone(legacy.portalUrl)).toBe(true);
          expect(Option.isNone(legacy.loginHint)).toBe(true);
          expect(Option.isNone(legacy.notes)).toBe(true);
        }

        const status = yield* listInvoiceStatus.handler({
          month: Option.none(),
          profileId: demoProfileId,
        });

        expect(status.rows).toHaveLength(7);
      }).pipe(Effect.provide(demoD1Layer()))
  );

  it.effect(
    "carries spendingType from category spending_type and transfer classifications on invoice status rows",
    () =>
      Effect.gen(function* testSpendingTypeMapping() {
        const client = yield* SqliteClient;
        const personalCategoryId = "0192f0c1-0094-7000-8000-000000000001";
        const personalTxId = "0192f0c1-0095-7000-8000-000000000001";
        const transferTxId = "0192f0c1-0096-7000-8000-000000000002";
        const uncategorizedTxId = "0192f0c1-0097-7000-8000-000000000003";

        yield* client.execute(
          "INSERT INTO categories (id, profile_id, name, parent_id, color, spending_type, created_at, archived_at) VALUES (?, ?, 'Personal Groceries', NULL, 'ink', 'personal', 1735722000000, NULL)",
          [personalCategoryId, demoProfileId]
        );

        yield* client.execute(
          "INSERT INTO transactions (id, profile_id, provider_account_id, external_id, status, direction, occurred_at, value_date, source_minor, source_currency, fee_minor, fee_currency, base_minor, base_currency, rate, rate_as_of, raw_merchant, raw_reference, raw_description, note, payee_id, category_id, categorization, suggestion_model, suggested_at, applied_rule_id, classification, classification_rule_id, client_payee_id, counterpart_profile_id, import_run_id, created_at, updated_at) VALUES (?, ?, '0192f0c1-0006-7b7b-8ffd-ffde623dd8df', 'tx-d1-personal-01', 'posted', 'out', 1765270800000, '2025-12-09', 3450, 'EUR', NULL, NULL, 3450, 'EUR', NULL, NULL, 'Demo Supermarket', '', 'Personal shopping', '', NULL, ?, 'confirmed', NULL, NULL, NULL, 'none', NULL, NULL, NULL, NULL, 1765270800000, 1765270800000)",
          [personalTxId, demoProfileId, personalCategoryId]
        );

        yield* client.execute(
          "INSERT INTO transactions (id, profile_id, provider_account_id, external_id, status, direction, occurred_at, value_date, source_minor, source_currency, fee_minor, fee_currency, base_minor, base_currency, rate, rate_as_of, raw_merchant, raw_reference, raw_description, note, payee_id, category_id, categorization, suggestion_model, suggested_at, applied_rule_id, classification, classification_rule_id, client_payee_id, counterpart_profile_id, import_run_id, created_at, updated_at) VALUES (?, ?, '0192f0c1-0006-7b7b-8ffd-ffde623dd8df', 'tx-d1-transfer-01', 'posted', 'out', 1765274400000, '2025-12-09', 50000, 'EUR', NULL, NULL, 50000, 'EUR', NULL, NULL, 'Demo Owner Transfer', '', 'Transfer to Demo Person', '', NULL, NULL, 'none', NULL, NULL, NULL, 'self_transfer', '0192f0c1-0016-7311-8199-19910f9eacd3', NULL, '0192f0c1-0002-7f50-85ff-5ffb4c3ef459', NULL, 1765274400000, 1765274400000)",
          [transferTxId, demoProfileId]
        );

        yield* client.execute(
          "INSERT INTO transactions (id, profile_id, provider_account_id, external_id, status, direction, occurred_at, value_date, source_minor, source_currency, fee_minor, fee_currency, base_minor, base_currency, rate, rate_as_of, raw_merchant, raw_reference, raw_description, note, payee_id, category_id, categorization, suggestion_model, suggested_at, applied_rule_id, classification, classification_rule_id, client_payee_id, counterpart_profile_id, import_run_id, created_at, updated_at) VALUES (?, ?, '0192f0c1-0006-7b7b-8ffd-ffde623dd8df', 'tx-d1-uncategorized-01', 'posted', 'out', 1765278000000, '2025-12-09', 1800, 'EUR', NULL, NULL, 1800, 'EUR', NULL, NULL, 'Demo Uncategorized Vendor', '', 'Pending category', '', NULL, NULL, 'none', NULL, NULL, NULL, 'none', NULL, NULL, NULL, NULL, 1765278000000, 1765278000000)",
          [uncategorizedTxId, demoProfileId]
        );

        const status = yield* listInvoiceStatus.handler({
          month: Option.none(),
          profileId: demoProfileId,
        });

        const byId = new Map<string, InvoiceStatusRow>(
          status.rows.map((row) => [row.transactionId, row] as const)
        );

        const cloudTxId = "0192f0c1-0028-7018-8357-3578945c907b";
        const coffeeTxId = "0192f0c1-002a-7549-8811-8111b948c159";

        expect(byId.get(personalTxId)?.spendingType).toBe("personal");
        expect(byId.get(transferTxId)?.spendingType).toBe("transfer");
        expect(byId.get(uncategorizedTxId)?.spendingType).toBeUndefined();
        expect(byId.get(cloudTxId)?.spendingType).toBe("business");
        expect(byId.get(coffeeTxId)?.spendingType).toBe("mixed");
      }).pipe(Effect.provide(demoD1Layer()))
  );

  it.effect(
    "excludes zero-amount outgoing card authorisations unless a document is already attached",
    () =>
      Effect.gen(function* testZeroAmountExclusion() {
        const client = yield* SqliteClient;
        const holdTxId = "0192f0c1-0098-7000-8000-000000000001";
        const attachedZeroTxId = "0192f0c1-0098-7000-8000-000000000002";
        const zeroDocId = "0192f0c1-0099-7000-8000-000000000001";

        yield* client.execute(
          "INSERT INTO transactions (id, profile_id, provider_account_id, external_id, status, direction, occurred_at, value_date, source_minor, source_currency, fee_minor, fee_currency, base_minor, base_currency, rate, rate_as_of, raw_merchant, raw_reference, raw_description, note, payee_id, category_id, categorization, suggestion_model, suggested_at, applied_rule_id, classification, classification_rule_id, client_payee_id, counterpart_profile_id, import_run_id, created_at, updated_at) VALUES (?, ?, '0192f0c1-0006-7b7b-8ffd-ffde623dd8df', 'tx-d1-zero-hold-01', 'posted', 'out', 1765281600000, '2025-12-09', 0, 'EUR', NULL, NULL, 0, 'EUR', NULL, NULL, 'Google *Temporary Hold', '', 'Card authorisation hold', '', NULL, NULL, 'none', NULL, NULL, NULL, 'none', NULL, NULL, NULL, NULL, 1765281600000, 1765281600000)",
          [holdTxId, demoProfileId]
        );

        yield* client.execute(
          "INSERT INTO transactions (id, profile_id, provider_account_id, external_id, status, direction, occurred_at, value_date, source_minor, source_currency, fee_minor, fee_currency, base_minor, base_currency, rate, rate_as_of, raw_merchant, raw_reference, raw_description, note, payee_id, category_id, categorization, suggestion_model, suggested_at, applied_rule_id, classification, classification_rule_id, client_payee_id, counterpart_profile_id, import_run_id, created_at, updated_at) VALUES (?, ?, '0192f0c1-0006-7b7b-8ffd-ffde623dd8df', 'tx-d1-zero-attached-01', 'posted', 'out', 1765285200000, '2025-12-09', 0, 'EUR', NULL, NULL, 0, 'EUR', NULL, NULL, 'Zero Credit Invoice', '', 'Settled with credit', '', NULL, NULL, 'none', NULL, NULL, NULL, 'none', NULL, NULL, NULL, NULL, 1765285200000, 1765285200000)",
          [attachedZeroTxId, demoProfileId]
        );

        yield* client.execute(
          "INSERT INTO invoice_documents (id, profile_id, transaction_id, vendor_payee_id, document_type, document_date, amount_minor, amount_currency, original_filename, content_type, size_bytes, sha256, r2_key, source, source_ref, archive_state, archive_target_id, archive_file_id, archived_at, archive_failure_reason, created_at) VALUES (?, ?, ?, NULL, 'invoice', '2025-12-09', 0, 'EUR', 'zero-credit-invoice.pdf', 'application/pdf', 1024, ?, 'archive/zero-credit-invoice.pdf', 'upload', NULL, 'unarchived', NULL, NULL, NULL, NULL, 1765285200000)",
          [zeroDocId, demoProfileId, attachedZeroTxId, "c".repeat(64)]
        );

        const status = yield* listInvoiceStatus.handler({
          month: Option.none(),
          profileId: demoProfileId,
        });

        expect(status.rows.some((row) => row.transactionId === holdTxId)).toBe(
          false
        );
        expect(
          status.rows.some((row) => row.transactionId === attachedZeroTxId)
        ).toBe(true);
        expect(status.missingCount).toBe(3);
      }).pipe(Effect.provide(demoD1Layer()))
  );

  it.effect(
    "counts the UK tax year's missing invoices from 6 April, leaves out transfers, private, pending and earlier payments, and agrees with the status list",
    () =>
      Effect.gen(function* testTaxYearMissingInvoices() {
        const client = yield* SqliteClient;
        const softwareCategoryId = "0192f0c1-000d-75e9-8fd7-fd7e43c901ee";
        const selfTransferTxId = "0192f0c1-00a0-7000-8000-000000000001";
        const privateTxId = "0192f0c1-00a0-7000-8000-000000000002";
        const pendingTxId = "0192f0c1-00a0-7000-8000-000000000003";
        const earlyAprilTxId = "0192f0c1-00a0-7000-8000-000000000004";
        const businessTxId = "0192f0c1-00a0-7000-8000-000000000005";

        const insertPayment = (payment: {
          readonly classification: string;
          readonly counterpartProfileId: string | null;
          readonly id: string;
          readonly ruleId: string | null;
          readonly spendingOverride: string | null;
          readonly status: string;
          readonly valueDate: string;
        }) =>
          client.execute(
            "INSERT INTO transactions (id, profile_id, provider_account_id, external_id, status, direction, occurred_at, value_date, source_minor, source_currency, fee_minor, fee_currency, base_minor, base_currency, rate, rate_as_of, raw_merchant, raw_reference, raw_description, note, payee_id, category_id, categorization, suggestion_model, suggested_at, applied_rule_id, classification, classification_rule_id, client_payee_id, counterpart_profile_id, import_run_id, created_at, updated_at, spending_override) VALUES (?, ?, '0192f0c1-0006-7b7b-8ffd-ffde623dd8df', ?, ?, 'out', 1749600000000, ?, 2500, 'EUR', NULL, NULL, 2500, 'EUR', NULL, NULL, 'Demo Software', '', 'Demo software seat', '', NULL, ?, 'confirmed', NULL, NULL, NULL, ?, ?, NULL, ?, NULL, 1749600000000, 1749600000000, ?)",
            [
              payment.id,
              demoProfileId,
              `external-${payment.id}`,
              payment.status,
              payment.valueDate,
              softwareCategoryId,
              payment.classification,
              payment.ruleId,
              payment.counterpartProfileId,
              payment.spendingOverride,
            ]
          );

        const plainPayment = {
          classification: "none",
          counterpartProfileId: null,
          ruleId: null,
          spendingOverride: null,
          status: "posted",
        };

        yield* insertPayment({
          classification: "self_transfer",
          counterpartProfileId: "0192f0c1-0002-7f50-85ff-5ffb4c3ef459",
          id: selfTransferTxId,
          ruleId: "0192f0c1-0016-7311-8199-19910f9eacd3",
          spendingOverride: null,
          status: "posted",
          valueDate: "2025-06-10",
        });

        yield* insertPayment({
          ...plainPayment,
          id: privateTxId,
          spendingOverride: "personal",
          valueDate: "2025-06-11",
        });

        yield* insertPayment({
          ...plainPayment,
          id: pendingTxId,
          status: "pending",
          valueDate: "2025-06-12",
        });

        yield* insertPayment({
          ...plainPayment,
          id: earlyAprilTxId,
          valueDate: "2025-04-03",
        });

        yield* insertPayment({
          ...plainPayment,
          id: businessTxId,
          valueDate: "2025-06-13",
        });

        const fromDate =
          yield* Schema.decodeEffect(DateOnlySchema)("2025-04-06");

        const taxYear = yield* countInvoiceCoverage.handler({
          fromDate,
          profileId: demoProfileId,
        });

        const allTime = yield* countInvoiceCoverage.handler({
          profileId: demoProfileId,
        });

        const status = yield* listInvoiceStatus.handler({
          month: Option.none(),
          profileId: demoProfileId,
        });

        const missingIn = (coverage: typeof taxYear) =>
          coverage.months.reduce((total, month) => total + month.missing, 0);

        const rowOf = (transactionId: string) =>
          status.rows.find((row) => row.transactionId === transactionId);

        const taxYearRows = status.rows.filter((row) => row.paidOn >= fromDate);

        expect(missingIn(taxYear)).toBe(3);
        expect(missingCountOf(taxYearRows)).toBe(missingIn(taxYear));
        expect(missingIn(allTime)).toBe(5);
        expect(status.missingCount).toBe(missingIn(allTime));
        expect(rowOf(pendingTxId)).toBeUndefined();
        expect(rowOf(selfTransferTxId)?.spendingType).toBe("transfer");
        expect(rowOf(privateTxId)?.spendingType).toBe("personal");
        expect(rowOf(earlyAprilTxId)?.paidOn).toBe("2025-04-03");
        expect(rowOf(businessTxId)?.spendingType).toBe("business");
        expect(
          taxYear.months.find((month) => month.month === "2025-04")
        ).toBeUndefined();
        expect(
          allTime.months.find((month) => month.month === "2025-04")?.missing
        ).toBe(1);
      }).pipe(Effect.provide(demoD1Layer()))
  );

  it.effect(
    "names the resolved payee on invoice status rows while keeping the raw statement merchant for the processor badge",
    () =>
      Effect.gen(function* testPayeeNameJoin() {
        const client = yield* SqliteClient;
        const payeeId = "0192f0c1-009a-7000-8000-000000000001";
        const namedTxId = "0192f0c1-009b-7000-8000-000000000001";
        const bareTxId = "0192f0c1-009b-7000-8000-000000000002";

        yield* client.execute(
          "INSERT INTO payees (id, profile_id, name, normalized_name, kind, default_category_id, created_at, archived_at) VALUES (?, ?, 'Example Ledger Tools', 'example-ledger-tools', 'merchant', NULL, 0, NULL)",
          [payeeId, demoProfileId]
        );

        yield* client.execute(
          "INSERT INTO transactions (id, profile_id, provider_account_id, external_id, status, direction, occurred_at, value_date, source_minor, source_currency, fee_minor, fee_currency, base_minor, base_currency, rate, rate_as_of, raw_merchant, raw_reference, raw_description, note, payee_id, category_id, categorization, suggestion_model, suggested_at, applied_rule_id, classification, classification_rule_id, client_payee_id, counterpart_profile_id, import_run_id, created_at, updated_at) VALUES (?, ?, '0192f0c1-0006-7b7b-8ffd-ffde623dd8df', 'tx-d1-processor-named-01', 'posted', 'out', 1765288800000, '2025-12-10', 4900, 'EUR', NULL, NULL, 4900, 'EUR', NULL, NULL, 'PAYPRO*EXAMPLELEDGER', '', 'Card payment PAYPRO*EXAMPLELEDGER', '', ?, NULL, 'none', NULL, NULL, NULL, 'none', NULL, NULL, NULL, NULL, 1765288800000, 1765288800000)",
          [namedTxId, demoProfileId, payeeId]
        );

        yield* client.execute(
          "INSERT INTO transactions (id, profile_id, provider_account_id, external_id, status, direction, occurred_at, value_date, source_minor, source_currency, fee_minor, fee_currency, base_minor, base_currency, rate, rate_as_of, raw_merchant, raw_reference, raw_description, note, payee_id, category_id, categorization, suggestion_model, suggested_at, applied_rule_id, classification, classification_rule_id, client_payee_id, counterpart_profile_id, import_run_id, created_at, updated_at) VALUES (?, ?, '0192f0c1-0006-7b7b-8ffd-ffde623dd8df', 'tx-d1-processor-bare-01', 'posted', 'out', 1765288800000, '2025-12-10', 1200, 'EUR', NULL, NULL, 1200, 'EUR', NULL, NULL, 'Example Corner Kiosk', '', '', '', NULL, NULL, 'none', NULL, NULL, NULL, 'none', NULL, NULL, NULL, NULL, 1765288800000, 1765288800000)",
          [bareTxId, demoProfileId]
        );

        const status = yield* listInvoiceStatus.handler({
          month: Option.none(),
          profileId: demoProfileId,
        });

        const byId = new Map<string, InvoiceStatusRow>(
          status.rows.map((row) => [row.transactionId, row] as const)
        );

        const named = byId.get(namedTxId);

        expect(named?.payeeName).toBe("Example Ledger Tools");
        expect(named?.merchant).toBe("PAYPRO*EXAMPLELEDGER");
        expect(named?.rawDescription).toBe("Card payment PAYPRO*EXAMPLELEDGER");

        const bare = byId.get(bareTxId);

        expect(bare?.merchant).toBe("Example Corner Kiosk");
        expect(bare?.payeeName).toBeUndefined();
        expect(bare?.rawDescription).toBeUndefined();
      }).pipe(Effect.provide(demoD1Layer()))
  );

  it.effect(
    "shows the collector's needs-human flag on a missing payment without moving coverage, then drops it once a PDF or an exception resolves the payment",
    () =>
      Effect.gen(function* testNeedsHumanFlag() {
        const client = yield* SqliteClient;

        const coffeePaymentId = yield* Schema.decodeEffect(TransactionIdSchema)(
          "0192f0c1-0031-7ab6-8c3b-c3bb339364f8"
        );

        const railPaymentId = yield* Schema.decodeEffect(TransactionIdSchema)(
          "0192f0c1-002b-79a6-8b1a-b1ab7e790030"
        );

        const receiptId = yield* Schema.decodeEffect(DocumentIdSchema)(
          "0192f0c1-0038-7d36-85ce-5ceb83cb9775"
        );

        const allMonths = { month: Option.none(), profileId: demoProfileId };
        const before = yield* listInvoiceStatus.handler(allMonths);

        const coverageBefore = yield* countInvoiceCoverage.handler({
          profileId: demoProfileId,
        });

        yield* client.execute(
          "INSERT INTO invoice_needs_human (transaction_id, profile_id, blocker_kind, action_note, portal_url, flagged_at, updated_at) VALUES (?, ?, 'sms_2fa', 'Approve the sign-in code sent to the owner phone.', 'https://rail.example.com/receipts', 1765000000000, 1765000000000)",
          [railPaymentId, demoProfileId]
        );

        const flagged = yield* listInvoiceStatus.handler(allMonths);

        const coverageFlagged = yield* countInvoiceCoverage.handler({
          profileId: demoProfileId,
        });

        const railRow = flagged.rows.find(
          (row) => row.transactionId === railPaymentId
        );

        const coffeeRow = flagged.rows.find(
          (row) => row.transactionId === coffeePaymentId
        );

        expect(railRow?.needsHuman).toEqual({
          actionNote: "Approve the sign-in code sent to the owner phone.",
          blockerKind: "sms_2fa",
          flaggedAt: 1_765_000_000_000,
          portalUrl: "https://rail.example.com/receipts",
        });
        expect(Predicate.isTagged(railRow?.status, "Missing")).toBe(true);
        expect(coffeeRow?.needsHuman?.blockerKind).toBe("in_store_or_rent");
        expect(Predicate.isTagged(coffeeRow?.status, "Missing")).toBe(true);
        expect(flagged.missingCount).toBe(before.missingCount);
        expect(coverageFlagged).toEqual(coverageBefore);
        expect(flagged.rows.map((row) => row.status)).toEqual(
          before.rows.map((row) => row.status)
        );

        yield* recordInvoiceException.handler({
          profileId: demoProfileId,
          reason: "Rail ticket paid in cash.",
          transactionId: railPaymentId,
        });

        yield* attachInvoice.handler({
          documentId: receiptId,
          profileId: demoProfileId,
          transactionId: coffeePaymentId,
        });

        const resolved = yield* listInvoiceStatus.handler(allMonths);

        expect(
          resolved.rows.filter((row) => row.needsHuman !== undefined)
        ).toEqual([]);

        const remaining = yield* client.query(
          "SELECT transaction_id FROM invoice_needs_human",
          [],
          Schema.Struct({ transaction_id: Schema.String })
        );

        expect(remaining).toEqual([]);
      }).pipe(Effect.provide(demoD1Layer()))
  );
});

const parityD1Layer = () =>
  Layer.mergeAll(
    d1InvoiceStoreLayer,
    Layer.succeed(CurrentPerson, demoPerson)
  ).pipe(Layer.provideMerge(openDemoSqliteLayer()));

describe("SQL fast paths match whole-book invoice computation", () => {
  it.effect(
    "counts coverage and lists monthly status in SQL with the same results as the whole-book path, without loading every payment",
    () =>
      Effect.gen(function* testSqlFastPathParity() {
        const client = yield* SqliteClient;
        const base = yield* InvoiceStore;
        const personalCategoryId = "0192f0c1-00b0-7000-8000-000000000001";
        const personalDocTxId = "0192f0c1-00b1-7000-8000-000000000001";
        const personalOverrideTxId = "0192f0c1-00b1-7000-8000-000000000002";
        const exceptedTxId = "0192f0c1-00b1-7000-8000-000000000003";
        const docAndExceptionTxId = "0192f0c1-00b1-7000-8000-000000000004";
        const transferDocTxId = "0192f0c1-00b1-7000-8000-000000000005";
        const cloudTxId = "0192f0c1-0028-7018-8357-3578945c907b";

        const insertPayment = (payment: {
          readonly categoryId: string | null;
          readonly classification: string;
          readonly counterpartProfileId: string | null;
          readonly id: string;
          readonly minor: number;
          readonly ruleId: string | null;
          readonly spendingOverride: string | null;
          readonly valueDate: string;
        }) =>
          client.execute(
            "INSERT INTO transactions (id, profile_id, provider_account_id, external_id, status, direction, occurred_at, value_date, source_minor, source_currency, fee_minor, fee_currency, base_minor, base_currency, rate, rate_as_of, raw_merchant, raw_reference, raw_description, note, payee_id, category_id, categorization, suggestion_model, suggested_at, applied_rule_id, classification, classification_rule_id, client_payee_id, counterpart_profile_id, import_run_id, created_at, updated_at, spending_override) VALUES (?, ?, '0192f0c1-0006-7b7b-8ffd-ffde623dd8df', ?, 'posted', 'out', 1738368000000, ?, ?, 'EUR', NULL, NULL, ?, 'EUR', NULL, NULL, 'Demo Edge Vendor', '', 'Demo edge payment', '', NULL, ?, ?, NULL, NULL, NULL, ?, ?, NULL, ?, NULL, 1738368000000, 1738368000000, ?)",
            [
              payment.id,
              demoProfileId,
              `external-${payment.id}`,
              payment.valueDate,
              payment.minor,
              payment.minor,
              payment.categoryId,
              payment.categoryId === null ? "none" : "confirmed",
              payment.classification,
              payment.ruleId,
              payment.counterpartProfileId,
              payment.spendingOverride,
            ]
          );

        const attachDocument = (transactionId: string, sha: string) =>
          client.execute(
            "INSERT INTO invoice_documents (id, profile_id, transaction_id, vendor_payee_id, document_type, document_date, amount_minor, amount_currency, original_filename, content_type, size_bytes, sha256, r2_key, source, source_ref, archive_state, archive_target_id, archive_file_id, archived_at, archive_failure_reason, created_at) VALUES (?, ?, ?, NULL, 'invoice', '2025-02-01', 2500, 'EUR', ?, 'application/pdf', 1024, ?, ?, 'upload', NULL, 'unarchived', NULL, NULL, NULL, NULL, 1738368000000)",
            [
              `doc-${transactionId}`,
              demoProfileId,
              transactionId,
              `edge-${sha}.pdf`,
              sha.repeat(64),
              `archive/edge-${sha}.pdf`,
            ]
          );

        const recordException = (transactionId: string) =>
          client.execute(
            "INSERT INTO invoice_exceptions (transaction_id, profile_id, reason, recorded_at) VALUES (?, ?, 'Demo edge exception', 1738368000000)",
            [transactionId, demoProfileId]
          );

        const businessPayment = {
          categoryId: null,
          classification: "none",
          counterpartProfileId: null,
          minor: 2500,
          ruleId: null,
          spendingOverride: null,
        };

        yield* client.execute(
          "INSERT INTO categories (id, profile_id, name, parent_id, color, spending_type, created_at, archived_at) VALUES (?, ?, 'Personal Edge', NULL, 'ink', 'personal', 1735722000000, NULL)",
          [personalCategoryId, demoProfileId]
        );

        yield* insertPayment({
          ...businessPayment,
          categoryId: personalCategoryId,
          id: personalDocTxId,
          valueDate: "2025-02-01",
        });

        yield* attachDocument(personalDocTxId, "d");

        yield* insertPayment({
          ...businessPayment,
          id: personalOverrideTxId,
          spendingOverride: "personal",
          valueDate: "2025-02-28",
        });

        yield* insertPayment({
          ...businessPayment,
          id: exceptedTxId,
          valueDate: "2025-01-31",
        });

        yield* recordException(exceptedTxId);

        yield* insertPayment({
          ...businessPayment,
          id: docAndExceptionTxId,
          valueDate: "2025-03-01",
        });

        yield* attachDocument(docAndExceptionTxId, "e");
        yield* recordException(docAndExceptionTxId);

        yield* insertPayment({
          ...businessPayment,
          classification: "self_transfer",
          counterpartProfileId: "0192f0c1-0002-7f50-85ff-5ffb4c3ef459",
          id: transferDocTxId,
          minor: 0,
          ruleId: "0192f0c1-0016-7311-8199-19910f9eacd3",
          valueDate: "2025-02-15",
        });

        yield* attachDocument(transferDocTxId, "f");

        const calls = { fast: 0, wholeBook: 0 };

        const fastPayments = (profileId: ProfileId) =>
          Effect.suspend(() => {
            calls.fast += 1;

            return base.payments(profileId);
          });

        const wholeBookPayments = (profileId: ProfileId) =>
          Effect.suspend(() => {
            calls.wholeBook += 1;

            return base.payments(profileId);
          });

        const { coverage, outgoingPayments, ...wholeBookMethods } = base;

        expect(coverage).toBeDefined();
        expect(outgoingPayments).toBeDefined();

        const serviceOn = (store: typeof base) =>
          Layer.provide(
            InvoiceService.layer,
            Layer.succeed(InvoiceStore, store)
          );

        const fastStore = InvoiceStore.of({ ...base, payments: fastPayments });

        const wholeBookStore = InvoiceStore.of({
          ...wholeBookMethods,
          payments: wholeBookPayments,
        });

        const fast = serviceOn(fastStore);
        const wholeBook = serviceOn(wholeBookStore);

        const fromDate =
          yield* Schema.decodeEffect(DateOnlySchema)("2025-03-01");

        const february = yield* Schema.decodeEffect(MonthSchema)("2025-02");
        const allCoverage = { profileId: demoProfileId };
        const coverageFromMarch = { fromDate, profileId: demoProfileId };
        const allStatus = { month: Option.none(), profileId: demoProfileId };

        const februaryStatus = {
          month: Option.some(february),
          profileId: demoProfileId,
        };

        const fastCoverage = yield* Effect.provide(
          countInvoiceCoverage.handler(allCoverage),
          fast
        );

        const fastFromMarch = yield* Effect.provide(
          countInvoiceCoverage.handler(coverageFromMarch),
          fast
        );

        const fastStatus = yield* Effect.provide(
          listInvoiceStatus.handler(allStatus),
          fast
        );

        const fastFebruary = yield* Effect.provide(
          listInvoiceStatus.handler(februaryStatus),
          fast
        );

        expect(calls.fast).toBe(0);

        const wholeBookCoverage = yield* Effect.provide(
          countInvoiceCoverage.handler(allCoverage),
          wholeBook
        );

        const wholeBookFromMarch = yield* Effect.provide(
          countInvoiceCoverage.handler(coverageFromMarch),
          wholeBook
        );

        const wholeBookStatus = yield* Effect.provide(
          listInvoiceStatus.handler(allStatus),
          wholeBook
        );

        const wholeBookFebruary = yield* Effect.provide(
          listInvoiceStatus.handler(februaryStatus),
          wholeBook
        );

        expect(calls.wholeBook).toBe(4);
        expect(fastCoverage).toEqual(wholeBookCoverage);
        expect(fastFromMarch).toEqual(wholeBookFromMarch);
        expect(fastStatus).toEqual(wholeBookStatus);
        expect(fastFebruary).toEqual(wholeBookFebruary);

        expect(fastCoverage.months.slice(-3)).toEqual([
          {
            excepted: 0,
            invoiced: 1,
            missing: 1,
            month: "2025-03",
            payments: 2,
          },
          {
            excepted: 0,
            invoiced: 3,
            missing: 0,
            month: "2025-02",
            payments: 3,
          },
          {
            excepted: 1,
            invoiced: 0,
            missing: 0,
            month: "2025-01",
            payments: 1,
          },
        ]);
        expect(fastFromMarch.months).toEqual(fastCoverage.months.slice(0, -2));
        expect(fastFebruary.rows.map((row) => row.transactionId)).toEqual([
          personalOverrideTxId,
          transferDocTxId,
          cloudTxId,
          personalDocTxId,
        ]);
      }).pipe(Effect.provide(parityD1Layer()))
  );

  it.effect(
    "proposes the same invoice matches from payments near open documents as from the whole book, and reads no payments once every document is attached",
    () =>
      Effect.gen(function* testMatchFastPathParity() {
        const base = yield* InvoiceStore;
        const calls = { inRange: 0, payments: 0, wholeBook: 0 };
        const { paymentsInRange, ...wholeBookMethods } = base;

        const rangeRead = Option.getOrThrow(
          Option.fromUndefinedOr(paymentsInRange)
        );

        const countedPayments = (profileId: ProfileId) =>
          Effect.suspend(() => {
            calls.payments += 1;

            return base.payments(profileId);
          });

        const countedInRange = (
          profileId: ProfileId,
          fromDate: DateOnly,
          toDate: DateOnly
        ) =>
          Effect.suspend(() => {
            calls.inRange += 1;

            return rangeRead(profileId, fromDate, toDate);
          });

        const wholeBookPayments = (profileId: ProfileId) =>
          Effect.suspend(() => {
            calls.wholeBook += 1;

            return base.payments(profileId);
          });

        const serviceOn = (store: typeof base) =>
          Layer.provide(
            InvoiceService.layer,
            Layer.succeed(InvoiceStore, store)
          );

        const fast = serviceOn(
          InvoiceStore.of({
            ...base,
            payments: countedPayments,
            paymentsInRange: countedInRange,
          })
        );

        const wholeBook = serviceOn(
          InvoiceStore.of({ ...wholeBookMethods, payments: wholeBookPayments })
        );

        const request = { profileId: demoProfileId };

        const fastProposals = yield* Effect.provide(
          matchInvoices.handler(request),
          fast
        );

        const wholeBookProposals = yield* Effect.provide(
          matchInvoices.handler(request),
          wholeBook
        );

        expect(fastProposals.proposals).toHaveLength(1);
        expect(fastProposals).toEqual(wholeBookProposals);
        expect(calls).toEqual({ inRange: 1, payments: 0, wholeBook: 1 });

        for (const proposal of fastProposals.proposals) {
          yield* Effect.provide(
            attachInvoice.handler({
              documentId: proposal.documentId,
              profileId: demoProfileId,
              transactionId: proposal.transactionId,
            }),
            fast
          );
        }

        const attachedFast = yield* Effect.provide(
          matchInvoices.handler(request),
          fast
        );

        const attachedWholeBook = yield* Effect.provide(
          matchInvoices.handler(request),
          wholeBook
        );

        expect(attachedFast.proposals).toEqual([]);
        expect(attachedWholeBook.proposals).toEqual([]);
        expect(calls).toEqual({ inRange: 1, payments: 0, wholeBook: 1 });
      }).pipe(Effect.provide(parityD1Layer()))
  );
});
