import { Match } from "effect";

import { parsePaymentProcessor } from "./payment-processor.js";

export type MerchantAliasMatchType = "contains" | "exact" | "prefix";

export interface MerchantAliasRule {
  readonly matchType: MerchantAliasMatchType;
  readonly pattern: string;
  readonly payeeId: string;
}

const normalizeVendorText = (text: string): string =>
  text.normalize("NFKC").toLowerCase().replaceAll(/\s+/gu, " ").trim();

export interface CompiledAliasEntry {
  readonly pattern: string;
  readonly payeeId: string;
}

export interface CompiledMerchantAliases {
  readonly contains: readonly CompiledAliasEntry[];
  readonly exact: ReadonlyMap<string, string>;
  readonly prefix: readonly CompiledAliasEntry[];
}

interface NormalizedAlias {
  readonly normalized: string;
  readonly rule: MerchantAliasRule;
}

const byLongestPattern = (
  left: NormalizedAlias,
  right: NormalizedAlias
): number => {
  const lengthGap = right.normalized.length - left.normalized.length;

  if (lengthGap !== 0) {
    return lengthGap;
  }

  if (left.rule.pattern !== right.rule.pattern) {
    return left.rule.pattern < right.rule.pattern ? -1 : 1;
  }

  if (left.rule.payeeId === right.rule.payeeId) {
    return 0;
  }

  return left.rule.payeeId < right.rule.payeeId ? -1 : 1;
};

const entriesOf = (
  ordered: readonly NormalizedAlias[],
  matchType: MerchantAliasMatchType
): readonly CompiledAliasEntry[] =>
  ordered.flatMap((alias) =>
    alias.rule.matchType === matchType
      ? [{ pattern: alias.normalized, payeeId: alias.rule.payeeId }]
      : []
  );

export const compileMerchantAliases = (
  aliases: readonly MerchantAliasRule[]
): CompiledMerchantAliases => {
  const ordered = aliases
    .flatMap((rule) => {
      const normalized = normalizeVendorText(rule.pattern);

      return normalized === "" ? [] : [{ normalized, rule }];
    })
    .toSorted(byLongestPattern);

  const exact = new Map<string, string>();

  for (const entry of entriesOf(ordered, "exact")) {
    if (!exact.has(entry.pattern)) {
      exact.set(entry.pattern, entry.payeeId);
    }
  }

  return {
    contains: entriesOf(ordered, "contains"),
    exact,
    prefix: entriesOf(ordered, "prefix"),
  };
};

export const resolveCompiledAliasPayeeId = (
  rawMerchant: string,
  rawDescription: string,
  compiled: CompiledMerchantAliases
): string | undefined => {
  if (
    compiled.exact.size === 0 &&
    compiled.prefix.length === 0 &&
    compiled.contains.length === 0
  ) {
    return undefined;
  }

  const merchant = normalizeVendorText(rawMerchant);

  const value =
    merchant === "" ? normalizeVendorText(rawDescription) : merchant;

  if (value === "") {
    return undefined;
  }

  const exact = compiled.exact.get(value);

  if (exact !== undefined) {
    return exact;
  }

  const prefix = compiled.prefix.find((entry) =>
    value.startsWith(entry.pattern)
  );

  if (prefix !== undefined) {
    return prefix.payeeId;
  }

  const contains = compiled.contains.find((entry) =>
    value.includes(entry.pattern)
  );

  return contains?.payeeId;
};

export const resolveAliasPayeeId = (
  rawMerchant: string,
  rawDescription: string,
  aliases: readonly MerchantAliasRule[]
): string | undefined =>
  resolveCompiledAliasPayeeId(
    rawMerchant,
    rawDescription,
    compileMerchantAliases(aliases)
  );

const STATEMENT_PREFIX = /^(?:bt\s*=|www\.|www\s|ppoint_\*?)\s*/iu;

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

const serviceOf = (text: string): string =>
  Match.value(parsePaymentProcessor(text)).pipe(
    Match.tag("Resolved", ({ serviceName }) => serviceName),
    Match.orElse(() => text)
  );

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
