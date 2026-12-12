import { describe, expect, it } from "@effect/vitest";
import type { BankLine, LineInvoiceStatus } from "@pecunia/bank-lines/model";
import { LineInvoiceStatusSchema } from "@pecunia/bank-lines/model";
import * as Arbitrary from "effect/Arbitrary";

import {
  invoiceBadgeOf,
  invoiceFileHref,
  invoiceHrefForLine,
} from "../src/features/pecunia-ui/invoice-badge.js";
import { lineWithMerchant } from "./pecunia-bank-lines-fixture.js";

const invoicesFilterChipOf: Readonly<Record<LineInvoiceStatus, string>> = {
  archived: "archived",
  attached: "invoiced",
  excepted: "excepted",
  missing: "missing",
};

const coffee = lineWithMerchant("Demo Coffee");

const withRaw = (line: BankLine, raw: Partial<BankLine["raw"]>): BankLine => ({
  ...line,
  raw: { ...line.raw, ...raw },
});

const linkOf = (href: string) => {
  const url = new URL(href, "https://demo.test");

  return { params: url.searchParams, path: url.pathname };
};

describe("invoice badge", () => {
  it.prop(
    "a badge opens Invoices on the payment's status chip, across all dates, in the same profile",
    { status: Arbitrary.schema(LineInvoiceStatusSchema) },
    ({ status }) => {
      const { params, path } = linkOf(
        invoiceHrefForLine({ ...coffee, invoiceStatus: status }, "example-ltd")
      );

      expect(path).toBe("/app/invoices");
      expect(params.get("filter")).toBe(invoicesFilterChipOf[status]);
      expect(params.get("window")).toBe("all");
      expect(params.get("profile")).toBe("example-ltd");
      expect(params.get("q")).toBe("Demo Coffee");
    }
  );

  it("searches Invoices by the same statement text Invoices matches on", () => {
    const padded = withRaw(coffee, { merchant: "  Demo Coffee  " });

    const noMerchant = withRaw(coffee, {
      description: "Card payment to a demo bakery",
      merchant: " ",
    });

    const referenceOnly = withRaw(coffee, {
      description: "",
      merchant: "",
      reference: "DEMO-REF-42",
    });

    const paddedLink = linkOf(invoiceHrefForLine(padded, null));
    const descriptionLink = linkOf(invoiceHrefForLine(noMerchant, null));
    const referenceLink = linkOf(invoiceHrefForLine(referenceOnly, null));

    expect(paddedLink.params.get("q")).toBe("Demo Coffee");
    expect(paddedLink.params.has("profile")).toBe(false);
    expect(descriptionLink.params.get("q")).toBe(
      "Card payment to a demo bakery"
    );
    expect(referenceLink.params.get("q")).toBe("DEMO-REF-42");
  });

  it.prop(
    "every badge's accessible name starts with its visible label",
    { status: Arbitrary.schema(LineInvoiceStatusSchema) },
    ({ status }) => {
      const look = invoiceBadgeOf(status);
      const label = look.label.toLowerCase();

      expect(look.title.toLowerCase().startsWith(label)).toBe(true);
    }
  );

  it("marks a missing invoice as a warning and a waived one as quiet", () => {
    expect(invoiceBadgeOf("missing")).toMatchObject({
      label: "Missing invoice",
      tone: "warn",
    });
    expect(invoiceBadgeOf("excepted")).toMatchObject({
      label: "No invoice needed",
      tone: "muted",
    });
    expect(invoiceBadgeOf("attached").tone).toBe("ok");
    expect(invoiceBadgeOf("archived").tone).toBe("ok");
  });

  it("opens the attached document file and offers nothing when no document is linked", () => {
    const attached: BankLine = {
      ...coffee,
      invoiceDocumentId: "doc/with space",
      invoiceStatus: "attached",
    };

    expect(invoiceFileHref(attached)).toBe(
      "/app/invoices/doc%2Fwith%20space/file"
    );
    expect(invoiceFileHref({ ...coffee, invoiceStatus: "missing" })).toBeNull();
  });
});
