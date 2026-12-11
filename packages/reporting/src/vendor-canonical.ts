export type MerchantAliasMatchType = "contains" | "exact" | "prefix";

export interface MerchantAliasRule {
  readonly matchType: MerchantAliasMatchType;
  readonly pattern: string;
  readonly payeeId: string;
}

const ALIAS_MATCH_ORDER: readonly MerchantAliasMatchType[] = [
  "exact",
  "prefix",
  "contains",
];

const normalizeVendorText = (text: string): string =>
  text.normalize("NFKC").toLowerCase().replaceAll(/\s+/gu, " ").trim();

const aliasMatchers: Readonly<
  Record<MerchantAliasMatchType, (value: string, pattern: string) => boolean>
> = {
  contains: (value, pattern) => value.includes(pattern),
  exact: (value, pattern) => value === pattern,
  prefix: (value, pattern) => value.startsWith(pattern),
};

const byLongestPattern = (
  left: MerchantAliasRule,
  right: MerchantAliasRule
): number => {
  const lengthGap =
    normalizeVendorText(right.pattern).length -
    normalizeVendorText(left.pattern).length;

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

export const resolveAliasPayeeId = (
  rawMerchant: string,
  rawDescription: string,
  aliases: readonly MerchantAliasRule[]
): string | undefined => {
  const merchant = normalizeVendorText(rawMerchant);

  const value =
    merchant === "" ? normalizeVendorText(rawDescription) : merchant;

  if (value === "" || aliases.length === 0) {
    return undefined;
  }

  const ordered = aliases.toSorted(byLongestPattern);

  for (const matchType of ALIAS_MATCH_ORDER) {
    const hit = ordered.find((alias) => {
      const pattern = normalizeVendorText(alias.pattern);

      return (
        alias.matchType === matchType &&
        pattern !== "" &&
        aliasMatchers[matchType](value, pattern)
      );
    });

    if (hit !== undefined) {
      return hit.payeeId;
    }
  }

  return undefined;
};

const PROCESSOR_PREFIX =
  /^(?:paypal\s*\*|sq\s*\*|sumup\s*\*|bt\s*=|www\.|www\s|ppoint_\*?)\s*/iu;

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

const stripRepeatedly = (text: string, pattern: RegExp): string => {
  let current = text;

  for (let pass = 0; pass < MAX_STRIP_PASSES; pass += 1) {
    const next = current.replace(pattern, "").trim();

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

  const unprefixed = stripRepeatedly(collapsed, PROCESSOR_PREFIX);
  const subject = unprefixed === "" ? collapsed : unprefixed;
  const family = BRAND_FAMILIES.find((brand) => brand.pattern.test(subject));

  if (family !== undefined) {
    return family.name;
  }

  const stripped = stripTrailing(subject);

  return stripped === "" ? subject : stripped;
};
