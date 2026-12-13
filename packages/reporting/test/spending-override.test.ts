import { expect, it } from "@effect/vitest";
import type { Transaction } from "@pecunia/core/model";
import { Effect } from "effect";

import {
  categoryTreeOf,
  effectiveSpendingTypeOf,
  spendSplitOf,
} from "../src/categories.js";
import { fixedCostsOf } from "../src/fixed-costs.js";
import { countedFlows, flowsOf } from "../src/flows.js";
import { BoundSchema } from "../src/model.js";
import {
  categoryOf,
  currencyOf,
  dateOf,
  transactionOf,
  uuidOf,
} from "./fixtures.js";

const toolsId = uuidOf(900);

const softwareId = uuidOf(901);

const broadbandId = uuidOf(902);

const categories = [
  categoryOf(toolsId, "Business tools", "business", null),
  categoryOf(softwareId, "Software", "business", toolsId),
  categoryOf(broadbandId, "Home broadband", "personal", toolsId),
];

const businessSeat = transactionOf({
  categoryId: softwareId,
  id: 1,
  merchant: "Demo Design Tool",
  minor: 1000,
  valueDate: "2025-03-03",
});

const privateSeat: Transaction = {
  ...transactionOf({
    categoryId: softwareId,
    id: 2,
    merchant: "Demo Music App",
    minor: 2000,
    valueDate: "2025-03-04",
  }),
  spendingOverride: "personal",
};

const homeBroadband = transactionOf({
  categoryId: broadbandId,
  id: 3,
  merchant: "Demo Broadband",
  minor: 500,
  valueDate: "2025-03-05",
});

const book = [businessSeat, privateSeat, homeBroadband];

const totalsByBucket = (
  rows: readonly { readonly bucket: string; readonly minor: number }[]
): ReadonlyMap<string, number> => {
  const totals = new Map<string, number>();

  for (const row of rows) {
    totals.set(row.bucket, (totals.get(row.bucket) ?? 0) + row.minor);
  }

  return totals;
};

it.effect(
  "puts a business Software payment marked private, and a private leaf under a business parent, into personal spend on the spend split and Fixed Costs alike",
  () =>
    Effect.gen(function* testSpendingOverrideAgreement() {
      const tree = yield* categoryTreeOf(categories);

      const flows = countedFlows(yield* flowsOf(book, currencyOf("EUR")));

      const split = yield* spendSplitOf(tree, flows);

      const fixedCosts = yield* fixedCostsOf({
        allFlows: flows,
        bound: BoundSchema.cases.All.make({}),
        currency: currencyOf("EUR"),
        payees: new Map<string, string>(),
        recurringCharges: [],
        today: dateOf("2025-03-31"),
        tree,
      });

      const splitTotals = totalsByBucket(
        split.map((row) => ({ bucket: row.bucket, minor: row.spendMinor }))
      );

      const fixedCostTotals = totalsByBucket(
        fixedCosts.categories.map((row) => ({
          bucket: row.spendBucket,
          minor: row.spendMinor,
        }))
      );

      expect(
        book.map((transaction) =>
          effectiveSpendingTypeOf(transaction, tree.byId)
        )
      ).toEqual(["business", "personal", "personal"]);
      expect(splitTotals.get("business")).toBe(1000);
      expect(splitTotals.get("personal")).toBe(2500);
      expect(fixedCostTotals.get("business")).toBe(1000);
      expect(fixedCostTotals.get("personal")).toBe(2500);
    })
);
