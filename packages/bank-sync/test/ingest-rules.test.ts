import { describe, expect, it } from "@effect/vitest";

import {
  VENDOR_HISTORY_MODEL,
  ingestStatementsOf,
  isWiseFxConversion,
  vendorHistoryOf,
  wiseFxPatternsOf,
} from "../src/ingest-rules.js";
import type {
  IngestLineRow,
  IngestRuleRow,
  VendorHistoryRow,
} from "../src/ingest-rules.js";

const softwareId = "0192f0c1-0b00-7000-8000-000000000001";

const groceriesId = "0192f0c1-0b00-7000-8000-000000000002";

const officeId = "0192f0c1-0b00-7000-8000-000000000003";

const grocerRuleId = "0192f0c1-0b00-7000-8000-000000000004";

const fxRuleId = "0192f0c1-0b00-7000-8000-000000000005";

const userRuleId = "0192f0c1-0b00-7000-8000-000000000006";

const rowOf = (
  merchant: string,
  categoryId: string,
  count: number
): VendorHistoryRow => ({
  category_id: categoryId,
  confirmed_count: count,
  raw_merchant: merchant,
});

const lineOf = (merchant: string, id = "line-1"): IngestLineRow => ({
  direction: "out",
  id,
  raw_description: "",
  raw_merchant: merchant,
  raw_reference: "",
  source_minor: 5200,
});

const ruleOf = (overrides: Partial<IngestRuleRow>): IngestRuleRow => ({
  category_id: null,
  client_payee_id: null,
  counterpart_profile_id: null,
  direction: "any",
  id: grocerRuleId,
  kind: "categorize",
  match_field: "merchant",
  match_type: "contains",
  max_amount_minor: null,
  min_amount_minor: null,
  pattern: "demo grocer",
  ...overrides,
});

const grocerRule = ruleOf({ category_id: groceriesId });

describe("vendor history", () => {
  it("keeps a vendor whose confirmed lines sit at least 80% in one category, merging spelling variants", () => {
    const history = vendorHistoryOf([
      rowOf("Demo Host", softwareId, 3),
      rowOf("DEMO  HOST", softwareId, 1),
      rowOf("demo host", officeId, 1),
    ]);

    expect(history.get("demo host")).toBe(softwareId);
  });

  it("refuses to guess for a vendor split across categories", () => {
    const history = vendorHistoryOf([
      rowOf("Demo Shop", softwareId, 3),
      rowOf("Demo Shop", officeId, 1),
      rowOf(" ", groceriesId, 1),
    ]);

    expect(history.has("demo shop")).toBe(false);
    expect(history.size).toBe(0);
  });

  it("lets an explicit categorize rule win over the vendor's history", () => {
    const history = new Map([["demo grocer market", softwareId]]);

    const [statement] = ingestStatementsOf(
      [grocerRule],
      [lineOf("Demo Grocer Market")],
      1000,
      history
    );

    expect(statement?.params).toEqual([
      groceriesId,
      grocerRuleId,
      1000,
      "line-1",
    ]);
    expect(statement?.sql).toContain("categorization = 'applied'");
  });

  it("suggests the historical category when no rule matches, and only for an uncategorised line", () => {
    const history = new Map([["demo host", softwareId]]);

    const statements = ingestStatementsOf(
      [grocerRule],
      [lineOf(" Demo  HOST ", "line-host"), lineOf("Demo Kiosk", "line-kiosk")],
      1000,
      history
    );

    expect(statements).toEqual([
      {
        params: [softwareId, VENDOR_HISTORY_MODEL, 1000, 1000, "line-host"],
        sql: "UPDATE transactions SET category_id = ?, categorization = 'suggested', suggestion_model = ?, suggested_at = ?, updated_at = ? WHERE id = ? AND categorization = 'none'",
      },
    ]);
  });

  it("changes nothing for callers that pass no history", () => {
    expect(ingestStatementsOf([], [lineOf("Demo Host")], 1000)).toEqual([]);
  });
});

describe("Wise currency conversions", () => {
  it("recognises a Wise conversion only by its exact 'To <currency>' merchant", () => {
    for (const merchant of ["To EUR", "to gbp", "  To   USD "]) {
      expect(isWiseFxConversion(lineOf(merchant))).toBe(true);
    }

    for (const merchant of ["To GBP balance", "Tony EUR", "To EURO", "EUR"]) {
      expect(isWiseFxConversion(lineOf(merchant))).toBe(false);
    }
  });

  it("names one canonical rule pattern per currency", () => {
    const patterns = wiseFxPatternsOf([
      lineOf("To EUR", "a"),
      lineOf("to eur", "b"),
      lineOf("To GBP", "c"),
      lineOf("Demo Host", "d"),
    ]);

    expect(patterns).toEqual(["To EUR", "To GBP"]);
  });

  it("classifies a conversion as an internal transfer through its rule, after any higher-priority user rule", () => {
    const fxRule = ruleOf({
      id: fxRuleId,
      kind: "internal_transfer",
      match_type: "exact",
      pattern: "To EUR",
    });

    const userRule = ruleOf({
      id: userRuleId,
      kind: "exclude",
      pattern: "to eur",
    });

    const [byFx] = ingestStatementsOf([fxRule], [lineOf("to  eur")], 1000);

    expect(byFx?.params).toEqual([
      "internal_transfer",
      fxRuleId,
      null,
      null,
      1000,
      "line-1",
    ]);

    const [byUser] = ingestStatementsOf(
      [userRule, fxRule],
      [lineOf("To EUR")],
      1000
    );

    expect(byUser?.params).toEqual([
      "excluded",
      userRuleId,
      null,
      null,
      1000,
      "line-1",
    ]);
  });
});
