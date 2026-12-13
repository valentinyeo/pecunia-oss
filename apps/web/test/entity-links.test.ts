import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";
import * as Arbitrary from "effect/Arbitrary";

import {
  categoryOverviewHref,
  counterpartyHref,
  externalHrefOf,
  transactionsSearchHref,
  vendorHistoryHref,
  vendorNameOf,
} from "../src/features/pecunia-ui/entity-links.js";
import { fixedCostsStateFromUrl } from "../src/features/pecunia-ui/fixed-costs.js";

const wellFormedText = Arbitrary.schema(
  Schema.NonEmptyString.check(
    Schema.makeFilter((text) => !/\p{Cs}/u.test(text))
  )
);

const linkOf = (href: string) => {
  const url = new URL(href, "https://demo.test");

  return { params: url.searchParams, path: url.pathname };
};

describe("entity links", () => {
  it.prop(
    "a vendor link opens that vendor's all-time history on All expenses",
    {
      lineId: wellFormedText,
      vendor: wellFormedText,
    },
    ({ lineId, vendor }) => {
      const { params, path } = linkOf(
        vendorHistoryHref(vendor, { lineId, profile: "demo-business" })
      );

      const state = fixedCostsStateFromUrl(params);

      expect(path).toBe("/app/fixed-costs");
      expect(params.get("profile")).toBe("demo-business");
      expect(params.get("line")).toBe(lineId);
      expect(state.selectedVendor).toBe(vendor);
      expect(state.historyRange).toBe("AllDates");
      expect(state.preset).toBe("LastMonth");
    }
  );

  it("leaves out the profile and line when there are none", () => {
    const { params } = linkOf(
      vendorHistoryHref("Demo Cloud", { profile: null })
    );

    expect(params.has("profile")).toBe(false);
    expect(params.has("line")).toBe(false);
    expect(params.get("vendor")).toBe("Demo Cloud");
  });

  it.prop(
    "a category link opens Spending filtered to that category",
    {
      categoryId: wellFormedText,
      name: wellFormedText,
    },
    ({ categoryId, name }) => {
      const { params, path } = linkOf(
        categoryOverviewHref(categoryId, name, { profile: "demo-business" })
      );

      expect(path).toBe("/app/spending");
      expect(params.get("profile")).toBe("demo-business");
      expect(params.get("category")).toBe(categoryId);
      expect(params.get("categoryName")).toBe(name);
    }
  );

  it.prop(
    "only outgoing payments open vendor history, because it lists spend only",
    { name: wellFormedText },
    ({ name }) => {
      const out = linkOf(counterpartyHref(name, "out", { profile: null }));
      const incoming = linkOf(counterpartyHref(name, "in", { profile: null }));

      const transfer = linkOf(
        counterpartyHref(name, "neutral", { profile: null })
      );

      expect(out.path).toBe("/app/fixed-costs");
      expect(out.params.get("vendor")).toBe(name);
      expect(incoming.path).toBe("/app/transactions");
      expect(incoming.params.get("q")).toBe(name);
      expect(incoming.params.get("window")).toBe("all");
      expect(transfer.path).toBe("/app/transactions");
      expect(
        linkOf(transactionsSearchHref(name, { profile: null })).params.get("q")
      ).toBe(name);
    }
  );

  it("names a vendor the way All expenses groups it", () => {
    expect(vendorNameOf("Demo Cloud", "Example Ltd")).toBe("Example Ltd");
    expect(vendorNameOf("Demo Cloud", "  ")).toBe(vendorNameOf("Demo Cloud"));
    expect(vendorNameOf("")).toBe("");
  });

  it("never links a stored website that could run script", () => {
    expect(externalHrefOf(["javascript", "alert(1)"].join(":"))).toBeNull();
    expect(externalHrefOf(["JavaScript", "alert(1)"].join(":"))).toBeNull();
    expect(externalHrefOf("data:text/html,<b>demo</b>")).toBeNull();
    // oxlint-disable-next-line unicorn/no-useless-undefined -- externalHrefOf takes a required string | undefined; the test passes the missing value on purpose.
    expect(externalHrefOf(undefined)).toBeNull();
    expect(externalHrefOf("https://example.com")).toBe("https://example.com");
    expect(externalHrefOf("http://example.com/billing")).toBe(
      "http://example.com/billing"
    );
  });
});
