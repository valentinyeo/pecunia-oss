import type {
  AliasMatchType,
  Classification,
  RuleKind,
  RuleMatchType,
  RuleRow,
  StudioLine,
} from "./studio-model.js";

export const normalizeText = (text: string): string =>
  text.normalize("NFKC").toLowerCase().replaceAll(/\s+/gu, " ").trim();

export const normalizeName = (name: string): string =>
  normalizeText(name)
    .replaceAll(/[^\p{L}\p{N}]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "");

const digitsOf = (text: string): string => text.replaceAll(/\D/gu, "");

const textMatchers: Readonly<
  Record<RuleMatchType, (value: string, pattern: string) => boolean>
> = {
  contains: (value, pattern) =>
    normalizeText(value).includes(normalizeText(pattern)),
  digits_only: (value, pattern) => {
    const digits = digitsOf(pattern);

    return digits.length > 0 && digitsOf(value).includes(digits);
  },
  exact: (value, pattern) => normalizeText(value) === normalizeText(pattern),
  prefix: (value, pattern) =>
    normalizeText(value).startsWith(normalizeText(pattern)),
};

export const aliasMatches = (
  matchType: AliasMatchType,
  value: string,
  pattern: string
): boolean => textMatchers[matchType](value, pattern);

const fieldOf = (rule: RuleRow, line: StudioLine): string => {
  if (rule.matchField === "merchant") {
    return line.merchant;
  }

  if (rule.matchField === "description") {
    return line.description;
  }

  return line.reference;
};

export const ruleMatches = (rule: RuleRow, line: StudioLine): boolean => {
  if (!rule.enabled) {
    return false;
  }

  if (rule.direction !== "any" && rule.direction !== line.direction) {
    return false;
  }

  const amount = Math.abs(line.amount.minor);

  if (rule.minAmountMinor !== null && amount < rule.minAmountMinor) {
    return false;
  }

  if (rule.maxAmountMinor !== null && amount > rule.maxAmountMinor) {
    return false;
  }

  return textMatchers[rule.matchType](fieldOf(rule, line), rule.pattern);
};

export const byPriority = (left: RuleRow, right: RuleRow): number => {
  if (left.priority !== right.priority) {
    return right.priority - left.priority;
  }

  if (left.id === right.id) {
    return 0;
  }

  return left.id < right.id ? -1 : 1;
};

export const enabledRulesInOrder = (
  rules: readonly RuleRow[]
): readonly RuleRow[] =>
  rules.filter((rule) => rule.enabled).toSorted(byPriority);

const classificationByKind: Readonly<
  Record<Exclude<RuleKind, "categorize">, Classification>
> = {
  exclude: "excluded",
  income_client: "income",
  internal_transfer: "internal_transfer",
  refund: "refund",
  self_transfer: "self_transfer",
  tax_payment: "tax_payment",
};

export const classificationOfKind = (
  kind: Exclude<RuleKind, "categorize">
): Classification => classificationByKind[kind];
