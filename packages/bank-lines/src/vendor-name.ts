import { aliasMatches, normalizeText } from "./rule-match.js";
import type { AliasMatchType, AliasRow, PayeeRow } from "./studio-model.js";

const ALIAS_MATCH_ORDER: readonly AliasMatchType[] = [
  "exact",
  "prefix",
  "contains",
];

const STATEMENT_PREFIX = /^(?:bt\s*=|www\.|www\s|ppoint_\*?)\s*/iu;

interface ProcessorPrefix {
  readonly pattern: RegExp;
  readonly processor: string;
}

const PROCESSOR_PREFIXES: readonly ProcessorPrefix[] = [
  { pattern: /^(?:paypal|pp)\s*\*(?<service>.*)$/iu, processor: "PayPal" },
  { pattern: /^sqr?\s*\*(?<service>.*)$/iu, processor: "Square" },
  { pattern: /^sumup\s*\*(?<service>.*)$/iu, processor: "SumUp" },
  { pattern: /^(?:iz|zettle_?)\s*\*(?<service>.*)$/iu, processor: "Zettle" },
  {
    pattern: /^paddle(?:\.com|\.net)?\s*\*(?<service>.*)$/iu,
    processor: "Paddle",
  },
  {
    pattern: /^(?:fs|fastspring)\s*\*(?<service>.*)$/iu,
    processor: "FastSpring",
  },
  {
    pattern: /^paypro(?:\s+global)?(?:\s+inc)?\.?\s*\*(?<service>.*)$/iu,
    processor: "PayPro Global",
  },
  { pattern: /^stripe\s*\*(?<service>.*)$/iu, processor: "Stripe" },
  {
    pattern: /^gocardless(?:\s+ltd)?\s*\*(?<service>.*)$/iu,
    processor: "GoCardless",
  },
];

const TRAILING_DOMAIN = /\.(?:co\.uk|com|ai|io|net|uk|de|eu)$/iu;

const TRAILING_NOISE = /\s+(?:payment|online gmbh)$/iu;

const MAX_STRIP_PASSES = 4;

interface BrandFamily {
  readonly name: string;
  readonly pattern: RegExp;
}

const BRAND_FAMILIES: readonly BrandFamily[] = [
  { name: "AWS", pattern: /^(?:aws\b|amazon web services\b)/iu },
  {
    name: "Amazon",
    pattern: /^amazon(?:\s*\*|\s+uk|\s+eu|\s+de|\.co\.uk|\.uk|\.de|\.com)?\b/iu,
  },
  { name: "Hetzner", pattern: /^hetzner\b/iu },
  { name: "Contabo", pattern: /^contabo\b/iu },
  {
    name: "Google One",
    pattern: /^google\s*\*?\s*(?:google\s*\*?\s*one|g1sk)\b/iu,
  },
  {
    name: "X (Twitter)",
    pattern: /^x(?:\.com)?\s*(?:\(twitter\)|-?\s*paid features\b)/iu,
  },
  { name: "WHSmith", pattern: /^wh\s*smith\b/iu },
  { name: "OpenAI", pattern: /^openai\b/iu },
  { name: "Anthropic", pattern: /^anthropic\b/iu },
];

const collapseSpaces = (text: string): string =>
  text.replaceAll(/\s+/gu, " ").trim();

const serviceOf = (text: string): string => {
  for (const { pattern, processor } of PROCESSOR_PREFIXES) {
    const match = pattern.exec(text);

    if (match !== null) {
      const service = collapseSpaces(match.groups?.service ?? "");

      const hidden =
        service === "" || service.toLowerCase() === processor.toLowerCase();

      return hidden ? text : service;
    }
  }

  return text;
};

const stripPrefixes = (text: string): string => {
  let current = text;

  for (let pass = 0; pass < MAX_STRIP_PASSES; pass += 1) {
    const next = serviceOf(current.replace(STATEMENT_PREFIX, "").trim());

    if (next === current) {
      return current;
    }

    current = next;
  }

  return current;
};

const stripTrailing = (text: string): string => {
  let current = text;

  for (let pass = 0; pass < MAX_STRIP_PASSES; pass += 1) {
    const next = current
      .replace(TRAILING_NOISE, "")
      .replace(TRAILING_DOMAIN, "")
      .trim();

    if (next === current) {
      return current;
    }

    current = next;
  }

  return current;
};

export const canonicalVendorName = (raw: string): string => {
  const collapsed = collapseSpaces(raw);

  if (collapsed === "") {
    return "";
  }

  const unprefixed = stripPrefixes(collapsed);
  const subject = unprefixed === "" ? collapsed : unprefixed;
  const family = BRAND_FAMILIES.find((brand) => brand.pattern.test(subject));

  if (family !== undefined) {
    return family.name;
  }

  const stripped = stripTrailing(subject);

  return stripped === "" ? subject : stripped;
};

const byLongestPattern = (left: AliasRow, right: AliasRow): number => {
  const lengthGap =
    normalizeText(right.pattern).length - normalizeText(left.pattern).length;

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

export interface VendorText {
  readonly description: string;
  readonly merchant: string;
  readonly payeeId: PayeeRow["id"] | null;
}

const statementTextOf = (line: VendorText): string =>
  line.merchant.trim() === "" ? line.description : line.merchant;

const aliasPayeeIdOf = (
  ordered: readonly AliasRow[],
  line: VendorText
): AliasRow["payeeId"] | undefined => {
  const value = statementTextOf(line);

  if (normalizeText(value) === "") {
    return undefined;
  }

  for (const matchType of ALIAS_MATCH_ORDER) {
    const hit = ordered.find(
      (alias) =>
        alias.matchType === matchType &&
        normalizeText(alias.pattern) !== "" &&
        aliasMatches(matchType, value, alias.pattern)
    );

    if (hit !== undefined) {
      return hit.payeeId;
    }
  }

  return undefined;
};

export const vendorNamer = (
  aliases: readonly AliasRow[],
  payees: readonly PayeeRow[]
): ((line: VendorText) => string) => {
  const names = new Map(payees.map((payee) => [payee.id, payee.name.trim()]));
  const ordered = aliases.toSorted(byLongestPattern);

  const nameOf = (payeeId: PayeeRow["id"] | null): string =>
    payeeId === null ? "" : (names.get(payeeId) ?? "");

  return (line) => {
    const linked = nameOf(line.payeeId);

    if (linked !== "") {
      return linked;
    }

    const aliased = nameOf(aliasPayeeIdOf(ordered, line) ?? null);

    return aliased === ""
      ? canonicalVendorName(statementTextOf(line))
      : aliased;
  };
};
