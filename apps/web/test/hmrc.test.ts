import { describe, expect, it } from "@effect/vitest";

import {
  hmrcClassificationOf,
  hmrcProfileKindOf,
} from "../src/features/pecunia-ui/hmrc.js";

const boxOf = (
  categoryName: string | null,
  profileKind: string | null,
  spendingType: string | null = "business"
) => hmrcClassificationOf({ categoryName, profileKind, spendingType }).box;

describe("hmrcClassificationOf", () => {
  it("files a sole trader's software spend in SA103 box 23 so it lands on the self-employment pages", () => {
    expect(
      hmrcClassificationOf({
        categoryName: "Software & SaaS",
        profileKind: "sole_trader",
        spendingType: "business",
      })
    ).toStrictEqual({
      allowability: "Allowable",
      box: "SA103 Box 23 · Office & software",
      note: "Wholly and exclusively for the business; claim in full.",
    });
  });

  it("files a limited company's spend under CT600, never under the sole-trader SA103 boxes", () => {
    expect(boxOf("AI tools", "company")).toBe("CT600 · Software & office");
    expect(boxOf("Marketing", "company")).toBe("CT600 · Marketing");
    expect(boxOf("Flights", "company")).toBe("CT600 · Business travel");
    expect(boxOf("Contractors", "company")).toBe("CT600 · Staff & contractors");
    expect(boxOf("Accountancy", "company")).toBe("CT600 · Professional fees");
    expect(boxOf("Training", "company")).toBe("CT600 · Training & development");
    expect(boxOf("Packaging", "company")).toBe("CT600 · Allowable expense");
  });

  it("keeps personal spend out of business profit and sends investments to CGT", () => {
    expect(
      hmrcClassificationOf({
        categoryName: "Groceries",
        profileKind: "personal",
      })
    ).toStrictEqual({
      allowability: "Personal / Drawings",
      box: "Non-business",
      note: "Personal spend or owner drawings; excluded from business profit.",
    });
    expect(
      hmrcClassificationOf({
        categoryName: "Investments",
        profileKind: "personal",
      }).allowability
    ).toBe("Capital / CGT");
    expect(
      hmrcClassificationOf({
        categoryName: "Pension",
        profileKind: "business",
        spendingType: "personal",
      }).box
    ).toBe("Self Assessment CGT / ISA");
  });

  it("asks for a use-of-home proportion on rent and other mixed categories", () => {
    expect(
      hmrcClassificationOf({
        categoryName: "Rent",
        profileKind: "sole_trader",
      })
    ).toStrictEqual({
      allowability: "Mixed",
      box: "SA103 Box 21 · Premises / Use of home",
      note: "Claim only the business use-of-home proportion; keep standing tenancy/bill.",
    });
    expect(boxOf("Phone & internet", "company")).toBe(
      "CT600 · Use of home / mixed"
    );
    expect(boxOf("Packaging", "business", "mixed")).toBe(
      "SA103 Box 21 · Premises / Use of home"
    );
  });

  it("marks client entertaining and penalties disallowable for both taxes", () => {
    expect(
      hmrcClassificationOf({
        categoryName: "Client entertaining",
        profileKind: "sole_trader",
      }).allowability
    ).toBe("Disallowable");
    expect(boxOf("Client entertaining", "sole_trader")).toBe(
      "SA103 · Disallowable"
    );
    expect(boxOf("Penalties", "company")).toBe("CT600 · Disallowable");
  });

  it("excludes transfers, tax payments and disputed charges from expenses", () => {
    expect(boxOf("Transfers", "sole_trader")).toBe("Excluded");
    expect(boxOf("Tax payments", "company")).toBe("Excluded");
    expect(boxOf("HMRC", "sole_trader")).toBe("Excluded");
    expect(boxOf("Disputed", "company")).toBe("Excluded");
    expect(
      hmrcClassificationOf({ categoryName: "Fraud", profileKind: "company" })
        .allowability
    ).toBe("Not taxable");
  });

  it("matches whole words, so a taxi is travel and training is not AI software", () => {
    expect(boxOf("Taxi", "sole_trader")).toBe(
      "SA103 Box 20 · Travel & subsistence"
    );
    expect(boxOf("Rail", "sole_trader")).toBe(
      "SA103 Box 20 · Travel & subsistence"
    );
    expect(boxOf("Training", "sole_trader")).toBe(
      "SA103 Box 30 · Other allowable"
    );
    expect(boxOf("Current account fees", "sole_trader")).toBe(
      "SA103 Box 30 · Other allowable"
    );
  });

  it("asks for a category before naming a tax treatment", () => {
    expect(
      hmrcClassificationOf({ categoryName: null, profileKind: "company" })
    ).toStrictEqual({
      allowability: "Not taxable",
      box: "Uncategorised",
      note: "Assign a category to determine HMRC tax treatment.",
    });
    expect(boxOf("Uncategorised", "sole_trader")).toBe("Uncategorised");
  });

  it("never gives a personal profile a business tax box, whatever the category", () => {
    const names = [
      "Software",
      "Marketing",
      "Rent",
      "Client entertaining",
      "Transfers",
      "Travel",
      null,
    ];

    for (const name of names) {
      const { box } = hmrcClassificationOf({
        categoryName: name,
        profileKind: "personal",
      });

      expect(box.startsWith("SA103") || box.startsWith("CT600")).toBe(false);
    }
  });
});

describe("hmrcProfileKindOf", () => {
  it.each([
    {
      expected: "company",
      profile: {
        kind: "business",
        name: "Example Studio",
        taxEntity: "company",
      },
    },
    {
      expected: "sole_trader",
      profile: {
        kind: "business",
        name: "Example Ltd",
        taxEntity: "sole_trader",
      },
    },
    {
      expected: "personal",
      profile: {
        kind: "business",
        name: "Example Ltd",
        taxEntity: "personal",
      },
    },
    {
      expected: "sole_trader",
      profile: {
        kind: "business",
        name: "Example Ltd",
        taxEntity: null,
      },
    },
    {
      expected: "sole_trader",
      profile: {
        kind: "business",
        name: "Example Studio",
      },
    },
    {
      expected: "personal",
      profile: {
        kind: "personal",
        name: "Household",
      },
    },
  ] as const)(
    "reads the stored tax entity before the profile kind, never the name: $profile.name ($profile.kind, $profile.taxEntity) is $expected",
    ({ expected, profile }) => {
      expect(hmrcProfileKindOf(profile)).toBe(expected);
    }
  );

  it("names no tax entity while the profile is still loading", () => {
    expect(hmrcProfileKindOf()).toBeNull();
  });

  it("files a company without Ltd in its name under CT600 once its tax entity says company", () => {
    const profileKind = hmrcProfileKindOf({
      kind: "business",
      name: "Example Studio",
      taxEntity: "company",
    });

    expect(boxOf("Software", profileKind)).toBe("CT600 · Software & office");
  });
});

describe("hmrcClassificationOf rule order", () => {
  it.each([
    {
      box: "CT600 · Professional fees",
      category: "Accountancy & Tax",
      profileKind: "company",
    },
    {
      box: "SA103 Box 28 · Professional & bank fees",
      category: "Accountancy & Tax",
      profileKind: "sole_trader",
    },
    {
      box: "SA103 Box 28 · Professional & bank fees",
      category: "Accounting & Tax",
      profileKind: "sole_trader",
    },
    { box: "Excluded", category: "Tax", profileKind: "company" },
    { box: "Excluded", category: "Corporation tax", profileKind: "company" },
    {
      box: "Excluded",
      category: "Self assessment",
      profileKind: "sole_trader",
    },
    { box: "Excluded", category: "VAT payments", profileKind: "company" },
    { box: "Excluded", category: "Internal transfer", profileKind: "company" },
  ] as const)(
    "treats $category on a $profileKind as $box, so only real tax remittances are excluded",
    ({ box, category, profileKind }) => {
      expect(boxOf(category, profileKind)).toBe(box);
    }
  );

  it.each([
    { category: "Drawings", profileKind: "sole_trader" },
    { category: "Owner draw", profileKind: "sole_trader" },
    { category: "Dividends", profileKind: "company" },
    { category: "Dividend", profileKind: "sole_trader" },
    { category: "Loan repayment", profileKind: "company" },
    { category: "Director loan", profileKind: "company" },
    { category: "Pension", profileKind: "sole_trader" },
  ] as const)(
    "never claims $category on a $profileKind as a business expense",
    ({ category, profileKind }) => {
      const hmrc = hmrcClassificationOf({
        categoryName: category,
        profileKind,
        spendingType: "business",
      });

      expect(hmrc.allowability).toBe("Not an expense");
      expect(hmrc.box).not.toContain("Other allowable");
      expect(hmrc.box).not.toContain("Allowable expense");
    }
  );

  it("files a company's pension contributions as an employer cost, not as other allowable spend", () => {
    expect(boxOf("Pension", "company")).toBe(
      "CT600 · Employer pension contributions"
    );
  });

  it.each([
    {
      box: "CT600 · Capital allowances (AIA)",
      category: "Hardware",
      profileKind: "company",
    },
    {
      box: "SA103 · Capital allowances (AIA)",
      category: "Hardware",
      profileKind: "sole_trader",
    },
    {
      box: "SA103 · Capital allowances (AIA)",
      category: "Laptop",
      profileKind: "sole_trader",
    },
    {
      box: "CT600 · Capital allowances (AIA)",
      category: "Computer equipment",
      profileKind: "company",
    },
    {
      box: "CT600 · Capital allowances (AIA)",
      category: "Office hardware",
      profileKind: "company",
    },
  ] as const)(
    "claims $category on a $profileKind through capital allowances, not as office running costs",
    ({ box, category, profileKind }) => {
      const hmrc = hmrcClassificationOf({
        categoryName: category,
        profileKind,
        spendingType: "business",
      });

      expect(hmrc.allowability).toBe("Capital allowance");
      expect(hmrc.box).toBe(box);
    }
  );
});
