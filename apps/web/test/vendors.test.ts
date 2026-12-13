import { describe, expect, it } from "@effect/vitest";
import { CategoryReferenceSchema } from "@pecunia/reporting";
import { Effect, Schema } from "effect";
import * as Arbitrary from "effect/Arbitrary";

import { TimeframeSchema } from "../src/features/pecunia-ui/timeframe.js";
import type {
  VendorRow,
  VendorSort,
  VendorSource,
} from "../src/features/pecunia-ui/vendors.js";
import {
  SortDirSchema,
  VendorScopeSchema,
  VendorSortSchema,
  nextSortOf,
  searchVendorRows,
  sortVendorRows,
  vendorRowsOf,
  vendorsStateFromUrl,
  vendorsUrlParams,
} from "../src/features/pecunia-ui/vendors.js";

const UrlStateSchema = Schema.Struct({
  dir: SortDirSchema,
  preset: TimeframeSchema,
  scope: VendorScopeSchema,
  search: Schema.String.check(
    Schema.makeFilter((text) => !/\p{Cs}/u.test(text))
  ),
  sort: VendorSortSchema,
});

const defaults = {
  dir: "desc",
  preset: "LastMonth",
  scope: "all",
  search: "",
  sort: "spend",
};

const paramsOf = (entries: Readonly<Record<string, string | null>>) => {
  const params = new URLSearchParams();

  for (const [key, value] of Object.entries(entries)) {
    if (value !== null) {
      params.set(key, value);
    }
  }

  return params;
};

const rowOf = (
  vendor: string,
  spendMinor: number,
  count: number
): VendorRow => ({
  avgMinor: Math.round(spendMinor / count),
  categoryId: null,
  categoryLabel: "Uncategorised",
  recurring: false,
  spendBucket: "mixed",
  spendMinor,
  transactionCount: count,
  vendor,
});

const leaderboard: readonly VendorRow[] = [
  rowOf("Alpha Hosting", 9000, 3),
  rowOf("Beta Fonts", 500, 5),
  rowOf("Gamma Ads", 4000, 1),
  rowOf("Delta Phone", 2400, 12),
];

const namesOf = (rows: readonly VendorRow[]) => rows.map((row) => row.vendor);

interface SortCase {
  readonly desc: readonly string[];
  readonly sort: VendorSort;
}

const sortCases: readonly SortCase[] = [
  {
    desc: ["Alpha Hosting", "Gamma Ads", "Delta Phone", "Beta Fonts"],
    sort: "spend",
  },
  {
    desc: ["Delta Phone", "Beta Fonts", "Alpha Hosting", "Gamma Ads"],
    sort: "count",
  },
  {
    desc: ["Gamma Ads", "Alpha Hosting", "Delta Phone", "Beta Fonts"],
    sort: "avg",
  },
  {
    desc: ["Gamma Ads", "Delta Phone", "Beta Fonts", "Alpha Hosting"],
    sort: "name",
  },
];

const paid = (vendor: string, spendMinor: number, count: number) => ({
  recurring: false,
  spendMinor,
  transactionCount: count,
  vendor,
});

const subscribed = (vendor: string, spendMinor: number, count: number) => ({
  ...paid(vendor, spendMinor, count),
  recurring: true,
});

const categorisedCase = CategoryReferenceSchema.cases.Categorised;

const demoSources = Effect.sync(() => {
  const software = categorisedCase.make({
    categoryId: categorisedCase.fields.categoryId.make("demo-software"),
    name: "Software",
  });

  const groceries = categorisedCase.make({
    categoryId: categorisedCase.fields.categoryId.make("demo-groceries"),
    name: "Groceries",
  });

  const uncategorised = CategoryReferenceSchema.cases.Uncategorised.make({});

  const sources: readonly VendorSource[] = [
    {
      category: software,
      spendBucket: "business",
      vendors: [
        subscribed("Demo Cloud", 3000, 3),
        paid("Demo Editor", 1000, 1),
      ],
    },
    {
      category: groceries,
      spendBucket: "personal",
      vendors: [
        paid("Corner Shop", 2000, 4),
        subscribed("PP*DEMOTUNES", 999, 1),
      ],
    },
    {
      category: uncategorised,
      spendBucket: "mixed",
      vendors: [paid("demo cloud", 500, 1)],
    },
  ];

  return sources;
});

describe("vendors page", () => {
  it.prop(
    "a shared link restores the exact view the sender had",
    { state: Arbitrary.schema(UrlStateSchema) },
    ({ state }) => {
      const restored = vendorsStateFromUrl(paramsOf(vendorsUrlParams(state)));

      expect(restored).toEqual(state);
    }
  );

  it("a bare link opens last month's leaderboard, biggest first", () => {
    expect(vendorsStateFromUrl(new URLSearchParams())).toEqual(defaults);
  });

  it("unknown link values fall back to the defaults", () => {
    const state = vendorsStateFromUrl(
      new URLSearchParams("scope=nope&sort=size&dir=up&window=forever")
    );

    expect(state).toEqual(defaults);
  });

  it("clicking the active sort flips it; a new sort starts fresh", () => {
    const flipped = nextSortOf({ dir: "desc", sort: "spend" }, "spend");
    const named = nextSortOf({ dir: "desc", sort: "spend" }, "name");
    const counted = nextSortOf({ dir: "asc", sort: "name" }, "count");

    expect(flipped).toEqual({ dir: "asc", sort: "spend" });
    expect(named).toEqual({ dir: "asc", sort: "name" });
    expect(counted).toEqual({ dir: "desc", sort: "count" });
  });

  for (const { desc, sort } of sortCases) {
    it(`sorting by ${sort} ranks vendors both ways`, () => {
      const down = namesOf(sortVendorRows(leaderboard, sort, "desc"));
      const up = namesOf(sortVendorRows(leaderboard, sort, "asc"));

      expect(down).toEqual(desc);
      expect(up).toEqual(desc.toReversed());
    });
  }

  it("equal totals fall back to the vendor name so rows never jump", () => {
    const tied = [rowOf("Zulu", 1000, 1), rowOf("Echo", 1000, 1)];
    const down = namesOf(sortVendorRows(tied, "spend", "desc"));
    const up = namesOf(sortVendorRows(tied, "spend", "asc"));

    expect(down).toEqual(["Echo", "Zulu"]);
    expect(up).toEqual(["Echo", "Zulu"]);
  });

  it.effect("a vendor paid from two categories is one row", () =>
    Effect.gen(function* mergeAcrossCategories() {
      const sources = yield* demoSources;
      const rows = vendorRowsOf(sources, "all");
      const cloud = rows.find((row) => row.vendor === "Demo Cloud");

      expect(rows).toHaveLength(4);
      expect(cloud).toEqual({
        avgMinor: 875,
        categoryId: "demo-software",
        categoryLabel: "Software",
        recurring: true,
        spendBucket: "business",
        spendMinor: 3500,
        transactionCount: 4,
        vendor: "Demo Cloud",
      });
    })
  );

  it.effect("Business and Private keep only that side's spend", () =>
    Effect.gen(function* splitByBucket() {
      const sources = yield* demoSources;
      const business = vendorRowsOf(sources, "business");
      const personal = vendorRowsOf(sources, "private");

      expect(namesOf(business)).toEqual(["Demo Cloud", "Demo Editor"]);
      expect(business[0]?.spendMinor).toBe(3000);
      expect(namesOf(personal)).toEqual(["Corner Shop", "PP*DEMOTUNES"]);
    })
  );

  it.effect("Recurring keeps only repeat payments", () =>
    Effect.gen(function* keepRecurring() {
      const sources = yield* demoSources;
      const recurring = vendorRowsOf(sources, "recurring");

      expect(namesOf(recurring)).toEqual(["Demo Cloud", "PP*DEMOTUNES"]);
      expect(recurring[0]?.spendMinor).toBe(3000);
    })
  );

  it.effect("search matches vendor, category, or payment processor", () =>
    Effect.gen(function* searchRows() {
      const sources = yield* demoSources;
      const rows = vendorRowsOf(sources, "all");

      const byVendor = namesOf(searchVendorRows(rows, "EDITOR"));
      const byCategory = namesOf(searchVendorRows(rows, " grocer "));
      const byProcessor = namesOf(searchVendorRows(rows, "paypal"));
      const blank = searchVendorRows(rows, "   ");

      expect(byVendor).toEqual(["Demo Editor"]);
      expect(byCategory).toEqual(["Corner Shop", "PP*DEMOTUNES"]);
      expect(byProcessor).toEqual(["PP*DEMOTUNES"]);
      expect(blank).toHaveLength(4);
    })
  );
});
