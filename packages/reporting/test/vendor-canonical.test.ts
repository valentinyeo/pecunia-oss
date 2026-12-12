import { describe, expect, it } from "@effect/vitest";
import { CurrentPerson } from "@pecunia/access";
import type { Transaction } from "@pecunia/core/model";
import { Effect, Layer, Option, Predicate, Schema } from "effect";
import * as Arbitrary from "effect/Arbitrary";

import { readFixedCosts } from "../src/capabilities.js";
import {
  demoBook,
  demoPerson,
  demoProfileId,
  demoReportSeed,
  demoTransactions,
} from "../src/demo.js";
import { UNKNOWN_VENDOR, vendorNameOf } from "../src/fixed-costs.js";
import { memoryReportSourceLayer } from "../src/memory.js";
import type { FixedCostsReport, FixedCostVendor } from "../src/model.js";
import { FixedCostsWindowSchema } from "../src/model.js";
import { ReportService } from "../src/service.js";
import type {
  MerchantAliasMatchType,
  MerchantAliasRule,
} from "../src/vendor-canonical.js";
import {
  canonicalVendorName,
  compileMerchantAliases,
  resolveAliasPayeeId,
  resolveCompiledAliasPayeeId,
} from "../src/vendor-canonical.js";

const alias = (
  matchType: MerchantAliasRule["matchType"],
  pattern: string,
  payeeId: string
): MerchantAliasRule => ({ matchType, pattern, payeeId });

const families: readonly (readonly [string, readonly string[]])[] = [
  [
    "Amazon",
    [
      "Amazon",
      "AMAZON* 1A2B3C4D5",
      "Amazon*2X9Y8",
      "Amazon UK",
      "Amazon.uk",
      "AMAZON.CO.UK",
      "amazon.com",
      "Amazon EU",
      "PAYPAL *AMAZON UK",
    ],
  ],
  ["AWS", ["AWS", "Amazon Web Services", "AWS EMEA"]],
  ["Hetzner", ["Hetzner", "Hetzner Online Gmbh", "HETZNER ONLINE GMBH"]],
  ["Contabo", ["Contabo", "Contabo GmbH", "CONTABO.COM"]],
  ["Google One", ["Google *Google One", "GOOGLE *G1SK", "Google One"]],
  ["X (Twitter)", ["X (Twitter)", "X.com - Paid Features", "X Paid Features"]],
  ["WHSmith", ["WHSmith", "WH Smith", "WH SMITH TRAVEL"]],
  ["OpenAI", ["OpenAI", "OPENAI *CHATGPT SUBSCR", "Openai LLC"]],
  ["Anthropic", ["Anthropic", "ANTHROPIC PBC"]],
];

const suffixFamilies: readonly (readonly [string, readonly string[]])[] = [
  ["fireflies", ["Fireflies", "Fireflies.ai", "WWW.FIREFLIES.AI"]],
  ["typefully", ["Typefully", "Typefully.com", "Typefully payment"]],
  ["beeper", ["Beeper", "Beeper.com", "Paypal *Beeper"]],
];

describe("canonicalVendorName", () => {
  it("names every known descriptor variant of a brand with one vendor", () => {
    for (const [name, variants] of families) {
      for (const variant of variants) {
        expect(canonicalVendorName(variant)).toBe(name);
      }
    }
  });

  it("keeps AWS apart from Amazon so cloud spend never joins shopping", () => {
    expect(canonicalVendorName("Amazon Web Services EMEA")).toBe("AWS");
    expect(canonicalVendorName("Amazon UK Marketplace")).toBe("Amazon");
  });

  it("strips processor prefixes, domains and payment noise", () => {
    for (const [key, variants] of suffixFamilies) {
      for (const variant of variants) {
        expect(canonicalVendorName(variant).toLowerCase()).toBe(key);
      }
    }

    expect(canonicalVendorName("SQ *Demo Coffee")).toBe("Demo Coffee");
    expect(canonicalVendorName("SumUp *Demo Market")).toBe("Demo Market");
    expect(canonicalVendorName("Demo Cloud Hosting")).toBe(
      "Demo Cloud Hosting"
    );
  });

  it("leaves a word that only starts like a brand alone", () => {
    expect(canonicalVendorName("Amazonas Cafe")).toBe("Amazonas Cafe");
    expect(canonicalVendorName("Xero")).toBe("Xero");
    expect(canonicalVendorName("Contaboard")).toBe("Contaboard");
  });

  it("never turns text into an empty vendor", () => {
    expect(canonicalVendorName("")).toBe("");
    expect(canonicalVendorName("   ")).toBe("");
    expect(canonicalVendorName("PAYPAL *")).toBe("PAYPAL *");
    expect(canonicalVendorName(".com")).toBe(".com");
  });

  it.prop(
    "naming a vendor twice gives the same vendor, so card keys stay stable",
    {
      body: Arbitrary.schema(
        Schema.Literals([
          "Amazon",
          "amazon web services",
          "Demo Cloud Hosting",
          "fireflies",
          "Hetzner Online Gmbh",
          "WH Smith",
          "X.com - Paid Features",
        ])
      ),
      prefix: Arbitrary.schema(
        Schema.Literals(["", "PAYPAL *", "Sq *", "SumUp *", "www."])
      ),
      suffix: Arbitrary.schema(
        Schema.Literals(["", ".ai", ".co.uk", ".com", " payment"])
      ),
    },
    ({ body, prefix, suffix }) => {
      const once = canonicalVendorName(`${prefix}${body}${suffix}`);

      expect(once).not.toBe("");
      expect(canonicalVendorName(once)).toBe(once);
    }
  );
});

const oracleText = (text: string): string =>
  text.normalize("NFKC").toLowerCase().replaceAll(/\s+/gu, " ").trim();

const oracleRank = (
  left: MerchantAliasRule,
  right: MerchantAliasRule
): number => {
  const lengthGap =
    oracleText(right.pattern).length - oracleText(left.pattern).length;

  if (lengthGap !== 0) {
    return lengthGap;
  }

  if (left.pattern !== right.pattern) {
    return left.pattern < right.pattern ? -1 : 1;
  }

  if (left.payeeId === right.payeeId) {
    return 0;
  }

  return left.payeeId < right.payeeId ? -1 : 1;
};

const ORACLE_ORDER: readonly MerchantAliasMatchType[] = [
  "exact",
  "prefix",
  "contains",
];

const oracleMatches: Readonly<
  Record<MerchantAliasMatchType, (value: string, pattern: string) => boolean>
> = {
  contains: (value, pattern) => value.includes(pattern),
  exact: (value, pattern) => value === pattern,
  prefix: (value, pattern) => value.startsWith(pattern),
};

const oraclePayeeId = (
  rawMerchant: string,
  rawDescription: string,
  aliases: readonly MerchantAliasRule[]
): string | undefined => {
  const merchant = oracleText(rawMerchant);
  const value = merchant === "" ? oracleText(rawDescription) : merchant;

  if (value === "") {
    return undefined;
  }

  const ordered = aliases.toSorted(oracleRank);

  for (const matchType of ORACLE_ORDER) {
    const hit = ordered.find((rule) => {
      const pattern = oracleText(rule.pattern);

      return (
        rule.matchType === matchType &&
        pattern !== "" &&
        oracleMatches[matchType](value, pattern)
      );
    });

    if (hit !== undefined) {
      return hit.payeeId;
    }
  }

  return undefined;
};

describe("resolveAliasPayeeId", () => {
  const rules = [
    alias("contains", "cloud", "payee-contains"),
    alias("prefix", "demo cloud", "payee-prefix"),
    alias("exact", "demo cloud hosting eu", "payee-exact"),
  ];

  it("prefers an exact alias, then a prefix, then a contains alias", () => {
    expect(resolveAliasPayeeId("DEMO  CLOUD HOSTING EU", "", rules)).toBe(
      "payee-exact"
    );

    expect(resolveAliasPayeeId("Demo Cloud Storage", "", rules)).toBe(
      "payee-prefix"
    );

    expect(resolveAliasPayeeId("Example Cloud", "", rules)).toBe(
      "payee-contains"
    );

    expect(resolveAliasPayeeId("Demo Coffee", "", rules)).toBeUndefined();
  });

  it("takes the longest pattern when two aliases of one kind match", () => {
    const nested = [
      alias("prefix", "demo", "payee-short"),
      alias("prefix", "demo cloud hosting", "payee-long"),
    ];

    expect(resolveAliasPayeeId("Demo Cloud Hosting EU", "", nested)).toBe(
      "payee-long"
    );

    expect(
      resolveAliasPayeeId("Demo Cloud Hosting EU", "", nested.toReversed())
    ).toBe("payee-long");
  });

  it("reads the description only when the line has no merchant", () => {
    const described = [alias("contains", "hosting", "payee-hosting")];

    expect(resolveAliasPayeeId("", "Card demo hosting", described)).toBe(
      "payee-hosting"
    );

    expect(
      resolveAliasPayeeId("Demo Coffee", "Card demo hosting", described)
    ).toBeUndefined();
  });

  it.prop(
    "a compiled alias set picks the payee a rule-by-rule scan picks",
    {
      aliases: Arbitrary.schema(
        Schema.Array(
          Schema.Struct({
            matchType: Schema.Literals(["contains", "exact", "prefix"]),
            pattern: Schema.Literals([
              "",
              "  ",
              "Demo",
              "demo",
              "DEMO  CLOUD",
              "demo cloud",
              "demo cloud hosting",
              "Cloud",
              "cloud",
              "hosting",
              "\uFF44\uFF45\uFF4D\uFF4F",
            ]),
            payeeId: Schema.Literals(["payee-a", "payee-b", "payee-c"]),
          })
        )
      ),
      description: Arbitrary.schema(
        Schema.Literals(["", "Card demo hosting", "Cloud"])
      ),
      merchant: Arbitrary.schema(
        Schema.Literals([
          "",
          " ",
          "Demo",
          "Demo Cloud Hosting",
          "DEMO CLOUD",
          "Example Cloud",
          "\uFF44\uFF45\uFF4D\uFF4F cloud",
          "Demo Coffee",
        ])
      ),
    },
    ({ aliases, description, merchant }) => {
      const expected = oraclePayeeId(merchant, description, aliases);
      const compiled = compileMerchantAliases(aliases);

      expect(resolveCompiledAliasPayeeId(merchant, description, compiled)).toBe(
        expected
      );

      expect(resolveAliasPayeeId(merchant, description, aliases)).toBe(
        expected
      );
    }
  );
});

const template = demoTransactions.find(
  (transaction) =>
    transaction.direction === "out" &&
    transaction.status === "posted" &&
    Predicate.isTagged(transaction.classification, "None")
);

const withMerchants = (merchants: readonly string[]): Transaction[] =>
  demoTransactions.slice(0, merchants.length).flatMap((slot, index) => {
    const merchant = merchants.at(index);

    return template === undefined || merchant === undefined
      ? []
      : [
          {
            ...template,
            externalId: slot.externalId,
            id: slot.id,
            payeeId: Option.none(),
            raw: { ...template.raw, description: merchant, merchant },
          },
        ];
  });

const layerWith = (
  transactions: readonly Transaction[],
  merchantAliases: readonly MerchantAliasRule[]
) =>
  Layer.mergeAll(
    ReportService.layer.pipe(
      Layer.provide(
        memoryReportSourceLayer({
          ...demoReportSeed,
          books: [{ ...demoBook, merchantAliases, transactions }],
        })
      )
    ),
    Layer.succeed(CurrentPerson, demoPerson)
  );

const vendorsOf = (report: FixedCostsReport): readonly FixedCostVendor[] =>
  report.categories.flatMap((category) => category.vendors);

const readAll = (
  transactions: readonly Transaction[],
  merchantAliases: readonly MerchantAliasRule[] = []
) =>
  Effect.provide(
    readFixedCosts.handler({
      profileId: demoProfileId,
      window: FixedCostsWindowSchema.cases.All.make({}),
    }),
    layerWith(transactions, merchantAliases)
  );

describe("fixed costs vendor blocks", () => {
  it("the demo book still has an outgoing spend line to vary", () => {
    expect(template).toBeDefined();
  });

  it.effect("folds every descriptor of one brand into one vendor block", () =>
    Effect.gen(function* oneBlockPerBrand() {
      const merchants = [
        "AMAZON* 1A2B3C4D5",
        "Amazon UK",
        "Amazon.uk",
        "Hetzner",
        "Hetzner Online Gmbh",
        "Fireflies",
        "Fireflies.ai",
        "Amazon Web Services",
      ];

      const report = yield* readAll(withMerchants(merchants));
      const vendors = vendorsOf(report);

      const counts = new Map(
        vendors.map((vendor) => [vendor.vendor, vendor.transactionCount])
      );

      expect(vendors).toHaveLength(4);
      expect(report.vendorCount).toBe(4);
      expect(counts.get("Amazon")).toBe(3);
      expect(counts.get("Hetzner")).toBe(2);
      expect(counts.get("Fireflies")).toBe(2);
      expect(counts.get("AWS")).toBe(1);
    })
  );

  it.effect("a saved alias puts every matching line under its payee", () =>
    Effect.gen(function* aliasedBlock() {
      const [payee] = demoBook.payees;

      expect(payee).toBeDefined();

      if (payee === undefined) {
        return;
      }

      const report = yield* readAll(
        withMerchants(["DEMO HOSTING 001", "Demo Hosting EU", "Demo Coffee"]),
        [alias("prefix", "demo hosting", payee.id)]
      );

      const counts = new Map(
        vendorsOf(report).map((vendor) => [
          vendor.vendor,
          vendor.transactionCount,
        ])
      );

      expect(counts.get(payee.name)).toBe(2);
      expect(counts.get("Demo Coffee")).toBe(1);
    })
  );
});

describe("vendorNameOf", () => {
  it("falls back to the canonical name when no alias matches", () => {
    const [line] = withMerchants(["Hetzner Online Gmbh"]);

    expect(line).toBeDefined();

    if (line === undefined) {
      return;
    }

    const payees = new Map([["payee-other", "Demo Other"]]);
    const rules = [alias("exact", "demo coffee", "payee-other")];

    expect(vendorNameOf(line, payees, rules)).toBe("Hetzner");
    expect(vendorNameOf(line, payees)).toBe("Hetzner");
  });

  it("names the service behind a processor, never the processor", () => {
    const names = withMerchants([
      "SQ *Demo Dojo Academy",
      "Demo Dojo Academy",
      "Paddle.net* Demo Editor",
      "Paddle.net* Demo Tracker",
      "PayPro Global",
    ]).map((line) => vendorNameOf(line, new Map()));

    expect(names).toStrictEqual([
      "Demo Dojo Academy",
      "Demo Dojo Academy",
      "Demo Editor",
      "Demo Tracker",
      "PayPro Global",
    ]);
  });

  it("names a line with no merchant and no description as unknown", () => {
    const [line] = withMerchants([""]);

    expect(line === undefined ? "" : vendorNameOf(line, new Map())).toBe(
      UNKNOWN_VENDOR
    );
  });
});
