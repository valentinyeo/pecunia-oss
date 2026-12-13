import { describe, expect, it } from "@effect/vitest";
import { CurrentPerson, PersonSchema } from "@pecunia/access";
import type { Person } from "@pecunia/access";
import { codecs, parse } from "@pecunia/core/model";
import { openDemoSqliteLayer } from "@pecunia/database/node-sqlite";
import { SqliteClient } from "@pecunia/database/sqlite-client";
import { Effect, Layer, Schema } from "effect";

import { readControlRoom } from "../src/capabilities.js";
import { d1ReportSourceLayer } from "../src/d1.js";
import { memoryReportSourceLayer } from "../src/memory.js";
import type { MemoryReportBook } from "../src/memory.js";
import {
  CancelledRebillSchema,
  DateOnlySchema,
  PeriodChoiceSchema,
  ProfileIdSchema,
  StaleFeedAccountSchema,
} from "../src/model.js";
import type { ProfileId } from "../src/model.js";
import { ReportService } from "../src/service.js";
import {
  currencyOf,
  dateOf,
  obligationOf,
  transactionOf,
  uuidOf,
} from "./fixtures.js";

const businessId: ProfileId = parse(codecs.profileId, uuidOf(8101));

const gbp = currencyOf("GBP");

const today = dateOf("2025-06-15");

const periodAll = PeriodChoiceSchema.cases.All.make({});

const ownerFor = (profileId: ProfileId): Person =>
  Schema.decodeSync(PersonSchema)({
    email: "owner@example.com",
    memberships: [{ profileId, role: "owner" }],
    personId: "person-watchdogs",
  });

const runMemoryRoom = (book: MemoryReportBook) =>
  readControlRoom
    .handler({ period: periodAll, profileIds: [book.profileId] })
    .pipe(
      Effect.provide(
        Layer.mergeAll(
          ReportService.layer.pipe(
            Layer.provide(
              memoryReportSourceLayer({
                books: [book],
                emptyBaseCurrency: gbp,
                emptyToday: today,
              })
            )
          ),
          Layer.succeed(CurrentPerson, ownerFor(book.profileId))
        )
      )
    );

const baseBusinessBook = (
  incomeMinor: number,
  olderIncomeMinor = 0
): MemoryReportBook => ({
  accounts: [],
  baseCurrency: gbp,
  categories: [],
  obligations: [obligationOf(uuidOf(8201), 150_000, "GBP", "Estimated")],
  payees: [],
  profileId: businessId,
  profileKind: "business",
  profileName: "Example Consulting Ltd",
  rates: [],
  today,
  transactions: [
    transactionOf({
      classification: "Income",
      currency: "GBP",
      direction: "in",
      id: 8301,
      minor: incomeMinor,
      valueDate: "2025-05-01",
    }),
    ...(olderIncomeMinor > 0
      ? [
          transactionOf({
            classification: "Income",
            currency: "GBP",
            direction: "in",
            id: 8302,
            minor: olderIncomeMinor,
            valueDate: "2024-06-01",
          }),
        ]
      : []),
  ],
});

describe("compliance watchdogs", () => {
  it.effect(
    "classifies rolling 12-month UK VAT turnover across ok, warning, and alert thresholds",
    () =>
      Effect.gen(function* testVatThresholds() {
        const okRoom = yield* runMemoryRoom(
          baseBusinessBook(5_000_000, 5_000_000)
        );

        expect(okRoom.watchdogs.vatThreshold).toEqual({
          currency: "GBP",
          percentOfThreshold: 55,
          rolling12mIncomeMinor: 5_000_000,
          status: "ok",
          thresholdMinor: 9_000_000,
        });

        const warnRoom = yield* runMemoryRoom(baseBusinessBook(7_500_000));

        expect(warnRoom.watchdogs.vatThreshold.percentOfThreshold).toBe(83);
        expect(warnRoom.watchdogs.vatThreshold.status).toBe("warning");

        const alertRoom = yield* runMemoryRoom(baseBusinessBook(9_200_000));

        expect(alertRoom.watchdogs.vatThreshold.percentOfThreshold).toBe(102);
        expect(alertRoom.watchdogs.vatThreshold.status).toBe("alert");
      })
  );

  it.effect(
    "surfaces missing invoices, cancelled re-bills, stale feeds, and upcoming filing deadlines",
    () =>
      Effect.gen(function* testAllWatchdogsFromMemory() {
        const rebill = yield* Schema.decodeEffect(CancelledRebillSchema)({
          amountMinor: 4900,
          currency: "GBP",
          merchant: "Demo SaaS Tool",
          occurredOn: "2025-06-10",
          profileId: businessId,
          subscriptionId: "sub-cancelled-1",
        });

        const stale = yield* Schema.decodeEffect(StaleFeedAccountSchema)({
          accountId: "acc-bank-1",
          daysSinceSync: 12,
          label: "Demo Current Account",
          profileId: businessId,
        });

        const room = yield* runMemoryRoom({
          ...baseBusinessBook(2_000_000),
          compliance: {
            cancelledRebills: [rebill],
            missingInvoices90dCount: 4,
            missingInvoicesMonthCount: 2,
            staleAccounts: [stale],
          },
        });

        expect(room.watchdogs.missingInvoices).toEqual({
          currentMonthCount: 2,
          last90DaysCount: 4,
          status: "warning",
        });
        expect(room.watchdogs.cancelledRebills).toEqual([rebill]);
        expect(room.watchdogs.bankFeeds).toEqual({
          nextObligationDueOn: "2024-04-30",
          staleAccounts: [stale],
          staleCount: 1,
          status: "warning",
          upcomingObligationsCount: 1,
        });
      })
  );

  it.effect(
    "detects missing invoices, cancelled subscription re-bills, and stale bank feeds directly in D1",
    () =>
      Effect.gen(function* testD1ComplianceWatchdogs() {
        const seededProfileId = yield* Schema.decodeEffect(ProfileIdSchema)(
          "0192f0c1-0001-702d-8484-48490b729601"
        );

        const d1Today =
          yield* Schema.decodeEffect(DateOnlySchema)("2025-12-15");

        const sql = yield* SqliteClient;

        yield* sql.execute(
          "INSERT INTO transactions (id, profile_id, provider_account_id, external_id, status, direction, occurred_at, value_date, source_minor, source_currency, fee_minor, fee_currency, base_minor, base_currency, rate, rate_as_of, raw_merchant, raw_reference, raw_description, note, payee_id, category_id, categorization, suggestion_model, suggested_at, applied_rule_id, classification, classification_rule_id, client_payee_id, counterpart_profile_id, import_run_id, created_at, updated_at) VALUES (?, ?, ?, ?, 'posted', 'out', 1765357200000, '2025-12-10', 4250, 'EUR', NULL, NULL, 4250, 'EUR', NULL, NULL, 'Demo Coffee', '', 'Re-bill after cancel', '', '0192f0c1-000a-743c-890f-90fb094546ce', NULL, 'none', NULL, NULL, NULL, 'none', NULL, NULL, NULL, NULL, 1765357200000, 1765357200000)",
          [
            "0192f0c1-0092-7ab6-8c3b-c3bb339364f8",
            seededProfileId,
            "0192f0c1-0006-7b7b-8ffd-ffde623dd8df",
            "transaction-demo-rebill-after-cancel",
          ]
        );

        yield* sql.execute(
          "UPDATE provider_accounts SET last_synced_at = ? WHERE id = ?",
          [1_764_547_200_000, "0192f0c1-0006-7b7b-8ffd-ffde623dd8df"]
        );

        const room = yield* readControlRoom
          .handler({ period: periodAll, profileIds: [seededProfileId] })
          .pipe(
            Effect.provide(
              Layer.mergeAll(
                ReportService.layer.pipe(
                  Layer.provide(d1ReportSourceLayer({ today: d1Today }))
                ),
                Layer.succeed(CurrentPerson, ownerFor(seededProfileId))
              )
            )
          );

        const { bankFeeds, cancelledRebills, missingInvoices } = room.watchdogs;

        expect(missingInvoices.currentMonthCount).toBe(1);
        expect(missingInvoices.last90DaysCount).toBeGreaterThanOrEqual(2);
        expect(missingInvoices.status).toBe("warning");

        expect(cancelledRebills).toHaveLength(1);
        expect(cancelledRebills.at(0)?.merchant).toBe("Demo Coffee");
        expect(cancelledRebills.at(0)?.occurredOn).toBe("2025-12-10");
        expect(cancelledRebills.at(0)?.amountMinor).toBe(4250);

        expect(bankFeeds.staleCount).toBe(1);
        expect(bankFeeds.staleAccounts.at(0)?.label).toBe("Demo Bank");
        expect(
          bankFeeds.staleAccounts.at(0)?.daysSinceSync
        ).toBeGreaterThanOrEqual(10);
        expect(bankFeeds.upcomingObligationsCount).toBe(1);
        expect(bankFeeds.nextObligationDueOn).toBe("2025-11-07");
        expect(bankFeeds.status).toBe("warning");
      }).pipe(Effect.provide(openDemoSqliteLayer()))
  );

  it.effect(
    "flags a re-bill only when the charge sits in the cancelled service's usual price band",
    () =>
      Effect.gen(function* testRebillPriceBand() {
        const seededProfileId = yield* Schema.decodeEffect(ProfileIdSchema)(
          "0192f0c1-0001-702d-8484-48490b729601"
        );

        const d1Today =
          yield* Schema.decodeEffect(DateOnlySchema)("2025-12-15");

        const sql = yield* SqliteClient;

        yield* sql.execute(
          "INSERT INTO subscriptions (id, profile_id, payee_id, service_key, frequency, typical_minor, typical_currency, typical_base_minor, base_currency, confidence, status, status_changed_at, last_charged_on, next_expected_on, occurrence_count, amount_cv, category_id, notes, created_at, updated_at) VALUES (?, ?, ?, 'drive', 'monthly', 199, 'EUR', 199, 'EUR', 0.9, 'cancelled', 1762333200000, '2025-10-28', '2025-11-28', 4, 0.01, NULL, '', 1743584400000, 1762333200000)",
          [
            "0192f0c1-0093-7ab6-8c3b-c3bb339364f8",
            seededProfileId,
            "0192f0c1-000a-743c-890f-90fb094546ce",
          ]
        );

        const charges = [
          {
            amountMinor: 27_499,
            externalId: "transaction-demo-other-service",
            id: "0192f0c1-0094-7ab6-8c3b-c3bb339364f8",
            occurredAt: 1_765_357_200_000,
            valueDate: "2025-12-10",
          },
          {
            amountMinor: 209,
            externalId: "transaction-demo-drive-rebill",
            id: "0192f0c1-0095-7ab6-8c3b-c3bb339364f8",
            occurredAt: 1_765_443_600_000,
            valueDate: "2025-12-11",
          },
        ];

        for (const charge of charges) {
          yield* sql.execute(
            "INSERT INTO transactions (id, profile_id, provider_account_id, external_id, status, direction, occurred_at, value_date, source_minor, source_currency, fee_minor, fee_currency, base_minor, base_currency, rate, rate_as_of, raw_merchant, raw_reference, raw_description, note, payee_id, category_id, categorization, suggestion_model, suggested_at, applied_rule_id, classification, classification_rule_id, client_payee_id, counterpart_profile_id, import_run_id, created_at, updated_at) VALUES (?, ?, ?, ?, 'posted', 'out', ?, ?, ?, 'EUR', NULL, NULL, ?, 'EUR', NULL, NULL, 'Demo Coffee', '', 'Charge after cancel', '', '0192f0c1-000a-743c-890f-90fb094546ce', NULL, 'none', NULL, NULL, NULL, 'none', NULL, NULL, NULL, NULL, ?, ?)",
            [
              charge.id,
              seededProfileId,
              "0192f0c1-0006-7b7b-8ffd-ffde623dd8df",
              charge.externalId,
              charge.occurredAt,
              charge.valueDate,
              charge.amountMinor,
              charge.amountMinor,
              charge.occurredAt,
              charge.occurredAt,
            ]
          );
        }

        const room = yield* readControlRoom
          .handler({ period: periodAll, profileIds: [seededProfileId] })
          .pipe(
            Effect.provide(
              Layer.mergeAll(
                ReportService.layer.pipe(
                  Layer.provide(d1ReportSourceLayer({ today: d1Today }))
                ),
                Layer.succeed(CurrentPerson, ownerFor(seededProfileId))
              )
            )
          );

        const rebills = room.watchdogs.cancelledRebills;

        expect(rebills.map((rebill) => rebill.amountMinor)).toEqual([209]);
        expect(rebills.at(0)?.subscriptionId).toBe(
          "0192f0c1-0093-7ab6-8c3b-c3bb339364f8"
        );
      }).pipe(Effect.provide(openDemoSqliteLayer()))
  );

  it.effect(
    "excludes personal-category and transfer outgoing transactions from the D1 missing invoices watchdog while counting business, mixed, and uncategorised ones",
    () =>
      Effect.gen(function* testMissingInvoicesExcludesPersonalAndTransfers() {
        const seededProfileId = yield* Schema.decodeEffect(ProfileIdSchema)(
          "0192f0c1-0001-702d-8484-48490b729601"
        );

        const d1Today =
          yield* Schema.decodeEffect(DateOnlySchema)("2025-12-15");

        const sql = yield* SqliteClient;
        const personalCategoryId = "0192f0c1-0094-7000-8000-000000000010";
        const demoAccountId = "0192f0c1-0006-7b7b-8ffd-ffde623dd8df";

        yield* sql.execute(
          "INSERT INTO categories (id, profile_id, name, parent_id, color, spending_type, created_at, archived_at) VALUES (?, ?, 'Personal Groceries', NULL, 'ink', 'personal', 1735722000000, NULL)",
          [personalCategoryId, seededProfileId]
        );

        yield* sql.execute(
          "INSERT INTO transactions (id, profile_id, provider_account_id, external_id, status, direction, occurred_at, value_date, source_minor, source_currency, fee_minor, fee_currency, base_minor, base_currency, rate, rate_as_of, raw_merchant, raw_reference, raw_description, note, payee_id, category_id, categorization, suggestion_model, suggested_at, applied_rule_id, classification, classification_rule_id, client_payee_id, counterpart_profile_id, import_run_id, created_at, updated_at) VALUES (?, ?, ?, 'tx-watchdog-personal-01', 'posted', 'out', 1765357200000, '2025-12-10', 1500, 'EUR', NULL, NULL, 1500, 'EUR', NULL, NULL, 'Demo Supermarket', '', 'Personal groceries', '', NULL, ?, 'confirmed', NULL, NULL, NULL, 'none', NULL, NULL, NULL, NULL, 1765357200000, 1765357200000)",
          [
            "0192f0c1-0095-7000-8000-000000000011",
            seededProfileId,
            demoAccountId,
            personalCategoryId,
          ]
        );

        yield* sql.execute(
          "INSERT INTO transactions (id, profile_id, provider_account_id, external_id, status, direction, occurred_at, value_date, source_minor, source_currency, fee_minor, fee_currency, base_minor, base_currency, rate, rate_as_of, raw_merchant, raw_reference, raw_description, note, payee_id, category_id, categorization, suggestion_model, suggested_at, applied_rule_id, classification, classification_rule_id, client_payee_id, counterpart_profile_id, import_run_id, created_at, updated_at) VALUES (?, ?, ?, 'tx-watchdog-transfer-01', 'posted', 'out', 1765357200000, '2025-12-10', 50000, 'EUR', NULL, NULL, 50000, 'EUR', NULL, NULL, 'Demo Owner Transfer', '', 'Transfer to Demo Person', '', NULL, NULL, 'none', NULL, NULL, NULL, 'self_transfer', '0192f0c1-0016-7311-8199-19910f9eacd3', NULL, '0192f0c1-0002-7f50-85ff-5ffb4c3ef459', NULL, 1765357200000, 1765357200000)",
          [
            "0192f0c1-0095-7000-8000-000000000012",
            seededProfileId,
            demoAccountId,
          ]
        );

        yield* sql.execute(
          "INSERT INTO transactions (id, profile_id, provider_account_id, external_id, status, direction, occurred_at, value_date, source_minor, source_currency, fee_minor, fee_currency, base_minor, base_currency, rate, rate_as_of, raw_merchant, raw_reference, raw_description, note, payee_id, category_id, categorization, suggestion_model, suggested_at, applied_rule_id, classification, classification_rule_id, client_payee_id, counterpart_profile_id, import_run_id, created_at, updated_at) VALUES (?, ?, ?, 'tx-watchdog-business-01', 'posted', 'out', 1765357200000, '2025-12-10', 2900, 'EUR', NULL, NULL, 2900, 'EUR', NULL, NULL, 'Demo SaaS', '', 'Business software', '', NULL, '0192f0c1-000d-75e9-8fd7-fd7e43c901ee', 'confirmed', NULL, NULL, NULL, 'none', NULL, NULL, NULL, NULL, 1765357200000, 1765357200000)",
          [
            "0192f0c1-0095-7000-8000-000000000013",
            seededProfileId,
            demoAccountId,
          ]
        );

        yield* sql.execute(
          "INSERT INTO transactions (id, profile_id, provider_account_id, external_id, status, direction, occurred_at, value_date, source_minor, source_currency, fee_minor, fee_currency, base_minor, base_currency, rate, rate_as_of, raw_merchant, raw_reference, raw_description, note, payee_id, category_id, categorization, suggestion_model, suggested_at, applied_rule_id, classification, classification_rule_id, client_payee_id, counterpart_profile_id, import_run_id, created_at, updated_at) VALUES (?, ?, ?, 'tx-watchdog-mixed-01', 'posted', 'out', 1765357200000, '2025-12-10', 2100, 'EUR', NULL, NULL, 2100, 'EUR', NULL, NULL, 'Demo Bistro', '', 'Mixed meal', '', NULL, '0192f0c1-0011-79f9-8c9a-c9af5a7eff0d', 'confirmed', NULL, NULL, NULL, 'none', NULL, NULL, NULL, NULL, 1765357200000, 1765357200000)",
          [
            "0192f0c1-0095-7000-8000-000000000014",
            seededProfileId,
            demoAccountId,
          ]
        );

        yield* sql.execute(
          "INSERT INTO transactions (id, profile_id, provider_account_id, external_id, status, direction, occurred_at, value_date, source_minor, source_currency, fee_minor, fee_currency, base_minor, base_currency, rate, rate_as_of, raw_merchant, raw_reference, raw_description, note, payee_id, category_id, categorization, suggestion_model, suggested_at, applied_rule_id, classification, classification_rule_id, client_payee_id, counterpart_profile_id, import_run_id, created_at, updated_at) VALUES (?, ?, ?, 'tx-watchdog-uncat-01', 'posted', 'out', 1765357200000, '2025-12-10', 1800, 'EUR', NULL, NULL, 1800, 'EUR', NULL, NULL, 'Demo Vendor', '', 'Uncategorised charge', '', NULL, NULL, 'none', NULL, NULL, NULL, 'none', NULL, NULL, NULL, NULL, 1765357200000, 1765357200000)",
          [
            "0192f0c1-0095-7000-8000-000000000015",
            seededProfileId,
            demoAccountId,
          ]
        );

        yield* sql.execute(
          "INSERT INTO transactions (id, profile_id, provider_account_id, external_id, status, direction, occurred_at, value_date, source_minor, source_currency, fee_minor, fee_currency, base_minor, base_currency, rate, rate_as_of, raw_merchant, raw_reference, raw_description, note, payee_id, category_id, categorization, suggestion_model, suggested_at, applied_rule_id, classification, classification_rule_id, client_payee_id, counterpart_profile_id, import_run_id, created_at, updated_at) VALUES (?, ?, ?, 'tx-watchdog-zero-hold-01', 'posted', 'out', 1765360800000, '2025-12-10', 0, 'EUR', NULL, NULL, 0, 'EUR', NULL, NULL, 'Google *Temporary Hold', '', 'Card authorisation hold', '', NULL, NULL, 'none', NULL, NULL, NULL, 'none', NULL, NULL, NULL, NULL, 1765360800000, 1765360800000)",
          [
            "0192f0c1-0095-7000-8000-000000000016",
            seededProfileId,
            demoAccountId,
          ]
        );

        const room = yield* readControlRoom
          .handler({ period: periodAll, profileIds: [seededProfileId] })
          .pipe(
            Effect.provide(
              Layer.mergeAll(
                ReportService.layer.pipe(
                  Layer.provide(d1ReportSourceLayer({ today: d1Today }))
                ),
                Layer.succeed(CurrentPerson, ownerFor(seededProfileId))
              )
            )
          );

        const { missingInvoices } = room.watchdogs;

        expect(missingInvoices.currentMonthCount).toBe(3);
        expect(missingInvoices.last90DaysCount).toBe(4);
        expect(missingInvoices.status).toBe("warning");
      }).pipe(Effect.provide(openDemoSqliteLayer()))
  );
});
