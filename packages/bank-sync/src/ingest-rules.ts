import { Schema } from "effect";

export const IngestRuleRowSchema = Schema.Struct({
  category_id: Schema.NullOr(Schema.String),
  client_payee_id: Schema.NullOr(Schema.String),
  counterpart_profile_id: Schema.NullOr(Schema.String),
  direction: Schema.Literals(["any", "in", "out"]),
  id: Schema.String,
  kind: Schema.Literals([
    "categorize",
    "exclude",
    "income_client",
    "internal_transfer",
    "refund",
    "self_transfer",
    "tax_payment",
  ]),
  match_field: Schema.Literals(["description", "merchant", "reference"]),
  match_type: Schema.Literals(["contains", "digits_only", "exact", "prefix"]),
  max_amount_minor: Schema.NullOr(Schema.Finite),
  min_amount_minor: Schema.NullOr(Schema.Finite),
  pattern: Schema.String,
});

export type IngestRuleRow = typeof IngestRuleRowSchema.Type;

export const IngestLineRowSchema = Schema.Struct({
  direction: Schema.String,
  id: Schema.String,
  raw_description: Schema.String,
  raw_merchant: Schema.String,
  raw_reference: Schema.String,
  source_minor: Schema.Finite,
});

export type IngestLineRow = typeof IngestLineRowSchema.Type;

export interface IngestStatement {
  readonly params: readonly (number | string | null)[];
  readonly sql: string;
}

const normalizeText = (text: string): string =>
  text.normalize("NFKC").toLowerCase().replaceAll(/\s+/gu, " ").trim();

const digitsOf = (text: string): string => text.replaceAll(/\D/gu, "");

const textMatchers: Readonly<
  Record<
    IngestRuleRow["match_type"],
    (value: string, pattern: string) => boolean
  >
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

const fieldOf = (rule: IngestRuleRow, line: IngestLineRow): string => {
  if (rule.match_field === "merchant") {
    return line.raw_merchant;
  }

  if (rule.match_field === "description") {
    return line.raw_description;
  }

  return line.raw_reference;
};

export const ingestRuleMatches = (
  rule: IngestRuleRow,
  line: IngestLineRow
): boolean => {
  if (rule.direction !== "any" && rule.direction !== line.direction) {
    return false;
  }

  const amount = Math.abs(line.source_minor);

  if (rule.min_amount_minor !== null && amount < rule.min_amount_minor) {
    return false;
  }

  if (rule.max_amount_minor !== null && amount > rule.max_amount_minor) {
    return false;
  }

  return textMatchers[rule.match_type](fieldOf(rule, line), rule.pattern);
};

const classificationOf: Readonly<
  Record<Exclude<IngestRuleRow["kind"], "categorize">, string>
> = {
  exclude: "excluded",
  income_client: "income",
  internal_transfer: "internal_transfer",
  refund: "refund",
  self_transfer: "self_transfer",
  tax_payment: "tax_payment",
};

const categorizeStatementOf = (
  rules: readonly IngestRuleRow[],
  line: IngestLineRow,
  now: number
): IngestStatement | undefined => {
  const rule = rules.find(
    (candidate) =>
      candidate.kind === "categorize" &&
      candidate.category_id !== null &&
      ingestRuleMatches(candidate, line)
  );

  if (rule === undefined) {
    return undefined;
  }

  return {
    params: [rule.category_id, rule.id, now, line.id],
    sql: "UPDATE transactions SET category_id = ?, categorization = 'applied', applied_rule_id = ?, updated_at = ? WHERE id = ? AND categorization = 'none'",
  };
};

const classifyStatementOf = (
  rules: readonly IngestRuleRow[],
  line: IngestLineRow,
  now: number
): IngestStatement | undefined => {
  const rule = rules.find(
    (candidate) =>
      candidate.kind !== "categorize" &&
      (candidate.kind !== "income_client" ||
        candidate.client_payee_id !== null) &&
      ingestRuleMatches(candidate, line)
  );

  if (rule === undefined || rule.kind === "categorize") {
    return undefined;
  }

  return {
    params: [
      classificationOf[rule.kind],
      rule.id,
      rule.kind === "income_client" ? rule.client_payee_id : null,
      rule.kind === "self_transfer" ? rule.counterpart_profile_id : null,
      now,
      line.id,
    ],
    sql: "UPDATE transactions SET classification = ?, classification_rule_id = ?, client_payee_id = ?, counterpart_profile_id = ?, updated_at = ? WHERE id = ? AND classification = 'none'",
  };
};

export const ingestStatementsOf = (
  rules: readonly IngestRuleRow[],
  lines: readonly IngestLineRow[],
  now: number
): readonly IngestStatement[] =>
  lines.flatMap((line) => {
    const statements: IngestStatement[] = [];
    const categorize = categorizeStatementOf(rules, line, now);
    const classify = classifyStatementOf(rules, line, now);

    if (categorize !== undefined) {
      statements.push(categorize);
    }

    if (classify !== undefined) {
      statements.push(classify);
    }

    return statements;
  });
