import { describe, expect, it } from "@effect/vitest";

import {
  AttachInvoiceCommand,
  BankLinesTag,
  ChangeSubscriptionStatusCommand,
  ControlRoomTag,
  DashboardTag,
  RecordInvoiceExceptionCommand,
  UpsertSubscriptionCommand,
} from "../src/client/pecunia-ui/queries.js";

describe("writes refresh every screen that shows what they changed", () => {
  it("redraws the invoice icons on transactions and vendors after an invoice is attached or excused", () => {
    const attach = AttachInvoiceCommand.make({
      documentId: "document-demo",
      profileId: "profile-demo",
      transactionId: "line-demo",
    });

    const excuse = RecordInvoiceExceptionCommand.make({
      profileId: "profile-demo",
      reason: "Demo receipt not needed",
      transactionId: "line-demo",
    });

    expect(attach.invalidates).toContain(BankLinesTag);
    expect(excuse.invalidates).toContain(BankLinesTag);
  });

  it("redraws Dashboard and Control Room recurring totals after a subscription is cancelled or saved", () => {
    const cancel = ChangeSubscriptionStatusCommand.make({
      action: "Cancel",
      profileId: "profile-demo",
      subscriptionId: "subscription-demo",
    });

    const save = UpsertSubscriptionCommand.make({
      baseCurrency: "EUR",
      payeeName: "Demo Cloud",
      profileId: "profile-demo",
      status: "confirmed",
      typicalBaseMinor: 1200,
      typicalCurrency: "EUR",
      typicalMinor: 1200,
    });

    for (const write of [cancel, save]) {
      expect(write.invalidates).toContain(DashboardTag);
      expect(write.invalidates).toContain(ControlRoomTag);
    }
  });
});
