import { describe, expect, it } from "@effect/vitest";
import { DateOnlySchema, FixedCostsWindowSchema } from "@pecunia/reporting";
import { Schema } from "effect";
import * as Arbitrary from "effect/Arbitrary";
import { afterEach, vi } from "vitest";

import {
  hrefWithProfile,
  matchProfileParam,
  patchUrlParams,
  profileParamOf,
  profileSlugOf,
  profileSwitchUrlParams,
  pushUrlParamsNow,
  withUrlParams,
} from "../src/client/pecunia-ui/url-state.js";
import {
  fixedCostsStateFromUrl,
  fixedCostsUrlParams,
} from "../src/features/pecunia-ui/fixed-costs.js";
import {
  allPeriodPresets,
  initialPeriodOf,
  periodFromUrlParam,
  periodToUrlParam,
  reportPeriodPresets,
} from "../src/features/pecunia-ui/period.js";
import { spendingStateFromUrl } from "../src/features/pecunia-ui/spending.js";

const businessId = "0192f0c1-0001-702d-8484-48490b729601";

const companyId = "0192f0c1-0001-702d-8484-48490b729602";

const profiles = [
  { id: businessId, name: "Demo Business" },
  { id: companyId, name: "Example Ltd" },
];

const stubBrowserHistory = (href: string) => {
  const pushState = vi.fn();
  const replaceState = vi.fn();

  vi.stubGlobal("location", { href, search: new URL(href).search });
  vi.stubGlobal("history", { pushState, replaceState, state: { seq: 7 } });

  return { pushState, replaceState };
};

const stubBrowserUrl = (href: string) => stubBrowserHistory(href).replaceState;

const fixedCostsParamsOf = (query: string) =>
  fixedCostsUrlParams(fixedCostsStateFromUrl(new URLSearchParams(query)));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("profile in the URL", () => {
  it("names a profile by a readable slug so a shared link reads like the account", () => {
    expect(profileSlugOf("Demo Business")).toBe("demo-business");
    expect(profileSlugOf("  Example Ltd. ")).toBe("example-ltd");
  });

  it.prop(
    "a slug is lowercase kebab-case and stable when slugged again",
    { name: Arbitrary.schema(Schema.String) },
    ({ name }) => {
      const slug = profileSlugOf(name);

      expect(slug).toMatch(/^(?:[a-z0-9]+(?:-[a-z0-9]+)*)?$/u);
      expect(profileSlugOf(slug)).toBe(slug);
    }
  );

  it("opens the account a link names, by id or by slug in any case", () => {
    expect(matchProfileParam(profiles, businessId)).toBe(businessId);
    expect(matchProfileParam(profiles, "demo-business")).toBe(businessId);
    expect(matchProfileParam(profiles, "EXAMPLE-LTD")).toBe(companyId);
  });

  it("ignores a profile the book does not hold so the saved account still wins", () => {
    expect(matchProfileParam(profiles, "unknown-account")).toBeNull();
    expect(matchProfileParam(profiles, "")).toBeNull();
    expect(matchProfileParam(profiles, null)).toBeNull();
  });

  it.prop(
    "the parameter written for a profile always opens that same profile",
    {
      names: Arbitrary.array(Arbitrary.schema(Schema.String), {
        maxLength: 6,
        minLength: 1,
      }),
    },
    ({ names }) => {
      const book = names.map((name, index) => ({
        id: `profile-${index}`,
        name,
      }));

      for (const profile of book) {
        const param = profileParamOf(book, profile.id);

        expect(matchProfileParam(book, param)).toBe(profile.id);
      }
    }
  );

  it("keeps the account on sidebar links so moving screens keeps the profile", () => {
    expect(hrefWithProfile("/app/spending", "demo-business")).toBe(
      "/app/spending?profile=demo-business"
    );
    expect(hrefWithProfile("/app/spending", null)).toBe("/app/spending");
    expect(hrefWithProfile("/app/spending", "")).toBe("/app/spending");
  });
});

describe("patching the URL", () => {
  it("sets new values, drops empty ones, and keeps unrelated parameters", () => {
    const href = "https://demo.test/app/fixed-costs?profile=demo&q=old";
    const updates = { q: "", scope: "recurring", vendor: null };

    expect(withUrlParams(href, updates)).toBe(
      "https://demo.test/app/fixed-costs?profile=demo&scope=recurring"
    );
  });

  it("replaces the history entry in place and keeps the router's state", () => {
    const replaceState = stubBrowserUrl(
      "https://demo.test/app/fixed-costs?profile=demo-business"
    );

    expect(patchUrlParams({ window: "3m" })).toBe(true);
    expect(replaceState).toHaveBeenCalledWith(
      { seq: 7 },
      "",
      "https://demo.test/app/fixed-costs?profile=demo-business&window=3m"
    );
  });

  it("drops another account's drill-down on a profile switch and keeps the account and period", () => {
    const href =
      "https://demo.test/app/fixed-costs?profile=demo-business&period=last-month&vendor=Demo+Cloud&category=cat-demo&line=line-demo&history=12m";

    expect(withUrlParams(href, profileSwitchUrlParams)).toBe(
      "https://demo.test/app/fixed-costs?profile=demo-business&period=last-month"
    );
  });

  it("leaves history alone when the URL already says the same thing", () => {
    const replaceState = stubBrowserUrl(
      "https://demo.test/app/fixed-costs?window=3m"
    );

    expect(patchUrlParams({ q: null, window: "3m" })).toBe(false);
    expect(replaceState).not.toHaveBeenCalled();
  });

  it("does nothing on the server, where there is no location", () => {
    expect(patchUrlParams({ window: "3m" })).toBe(false);
  });

  it("adds a history entry for a drill-in so browser Back returns to the list", () => {
    const { pushState, replaceState } = stubBrowserHistory(
      "https://demo.test/app/fixed-costs?window=3m"
    );

    expect(
      pushUrlParamsNow({ history: "all-dates", vendor: "Demo Cloud" })
    ).toBe(true);
    expect(pushState).toHaveBeenCalledWith(
      { seq: 7 },
      "",
      "https://demo.test/app/fixed-costs?window=3m&history=all-dates&vendor=Demo+Cloud"
    );
    expect(replaceState).not.toHaveBeenCalled();
  });
});

describe("All expenses in the URL", () => {
  it("opens with the defaults when the URL carries no state", () => {
    const state = fixedCostsStateFromUrl(new URLSearchParams());

    expect(state.preset).toBe("LastMonth");
    expect(state.scope).toBe("All");
    expect(state.scale).toBe("Proportional");
    expect(state.historyRange).toBe("Timeframe");
    expect(state.selectedVendor).toBeNull();
  });

  it("restores a shared window, scope and search exactly", () => {
    const state = fixedCostsStateFromUrl(
      new URLSearchParams("window=3m&scope=recurring&q=cloud")
    );

    expect(state.preset).toBe("Months3");
    expect(state.window).toEqual(
      FixedCostsWindowSchema.cases.Months.make({ count: 3 })
    );
    expect(state.scope).toBe("Recurring");
    expect(state.search).toBe("cloud");
    expect(fixedCostsUrlParams(state)).toEqual({
      category: null,
      from: null,
      history: null,
      q: "cloud",
      scale: "proportional",
      scope: "recurring",
      to: null,
      vendor: null,
      window: "3m",
    });
  });

  it("restores a custom date range and an open vendor drilldown", () => {
    const state = fixedCostsStateFromUrl(
      new URLSearchParams(
        "from=2025-01-01&to=2025-03-31&category=Software&vendor=Demo+Cloud&history=all-dates&scale=full"
      )
    );

    expect(state.preset).toBeNull();
    expect(state.window).toEqual(
      FixedCostsWindowSchema.cases.Between.make({
        from: DateOnlySchema.make("2025-01-01"),
        to: DateOnlySchema.make("2025-03-31"),
      })
    );
    expect(state.selectedCategory).toBe("Software");
    expect(state.selectedVendor).toBe("Demo Cloud");
    expect(fixedCostsUrlParams(state)).toEqual({
      category: "Software",
      from: "2025-01-01",
      history: "all-dates",
      q: null,
      scale: "full",
      scope: "all",
      to: "2025-03-31",
      vendor: "Demo Cloud",
      window: "custom",
    });
  });

  it("closes the vendor and keeps the list filters when Back pops the drill-in", () => {
    const list = "window=3m&scope=recurring&q=cloud";

    const drilled = fixedCostsStateFromUrl(
      new URLSearchParams(
        `${list}&category=Software&vendor=Demo+Cloud&history=all-dates`
      )
    );

    expect(drilled.selectedVendor).toBe("Demo Cloud");
    expect(fixedCostsStateFromUrl(new URLSearchParams(list))).toEqual({
      ...drilled,
      historyRange: "Timeframe",
      selectedCategory: null,
      selectedVendor: null,
    });
  });

  it("falls back to the window when a custom range runs backwards", () => {
    const state = fixedCostsStateFromUrl(
      new URLSearchParams("from=2025-03-31&to=2025-01-01&window=12m")
    );

    expect(state.preset).toBe("Months12");
  });

  it("writes back the same parameters it reads for every window", () => {
    for (const window of [
      "this-month",
      "last-month",
      "3m",
      "6m",
      "uk-tax-year",
      "12m",
      "all",
    ]) {
      expect(fixedCostsParamsOf(`window=${window}`).window).toBe(window);
    }
  });
});

describe("report period in the URL", () => {
  it("reads every period the screens offer back from its own parameter", () => {
    for (const option of allPeriodPresets) {
      expect(periodFromUrlParam(periodToUrlParam(option.id))).toBe(option.id);
    }
  });

  it("ignores a period it cannot show instead of guessing", () => {
    expect(periodFromUrlParam("2025-01")).toBeNull();
    expect(periodFromUrlParam(null)).toBeNull();
  });

  it("opens the period a link names only when the screen offers it", () => {
    stubBrowserUrl("https://demo.test/app/spending?period=week");

    expect(initialPeriodOf(allPeriodPresets, "LastMonth")).toBe("Week");
    expect(initialPeriodOf(reportPeriodPresets, "LastMonth")).toBe("LastMonth");
  });
});

describe("Spending in the URL", () => {
  it("closes the category and keeps the period when Back pops the drill-in", () => {
    const drilled = spendingStateFromUrl(
      new URLSearchParams("period=year&category=cat-1&categoryName=Software")
    );

    expect(drilled).toEqual({
      preset: "Year",
      selectedCategoryId: "cat-1",
      selectedCategoryName: "Software",
    });
    expect(spendingStateFromUrl(new URLSearchParams("period=year"))).toEqual({
      preset: "Year",
      selectedCategoryId: null,
      selectedCategoryName: null,
    });
  });
});
