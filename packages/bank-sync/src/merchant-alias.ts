import { Schema } from "effect";

import type { IngestStatement } from "./ingest-rules.js";

export const MerchantAliasRowSchema = Schema.Struct({
  match_type: Schema.Literals(["contains", "exact", "prefix"]),
  pattern: Schema.String,
  payee_id: Schema.String,
});

export type MerchantAliasRow = typeof MerchantAliasRowSchema.Type;

type AliasMatchType = MerchantAliasRow["match_type"];

const ALIAS_MATCH_ORDER: readonly AliasMatchType[] = [
  "exact",
  "prefix",
  "contains",
];

const normalizeText = (text: string): string =>
  text.normalize("NFKC").toLowerCase().replaceAll(/\s+/gu, " ").trim();

const aliasMatchers: Readonly<
  Record<AliasMatchType, (value: string, pattern: string) => boolean>
> = {
  contains: (value, pattern) => value.includes(pattern),
  exact: (value, pattern) => value === pattern,
  prefix: (value, pattern) => value.startsWith(pattern),
};

const byLongestPattern = (
  left: MerchantAliasRow,
  right: MerchantAliasRow
): number => {
  const lengthGap =
    normalizeText(right.pattern).length - normalizeText(left.pattern).length;

  if (lengthGap !== 0) {
    return lengthGap;
  }

  if (left.pattern !== right.pattern) {
    return left.pattern < right.pattern ? -1 : 1;
  }

  if (left.payee_id === right.payee_id) {
    return 0;
  }

  return left.payee_id < right.payee_id ? -1 : 1;
};

export const orderAliases = (
  aliases: readonly MerchantAliasRow[]
): readonly MerchantAliasRow[] => aliases.toSorted(byLongestPattern);

export const aliasPayeeIdOf = (
  ordered: readonly MerchantAliasRow[],
  rawMerchant: string,
  rawDescription: string
): string | null => {
  const merchant = normalizeText(rawMerchant);
  const value = merchant === "" ? normalizeText(rawDescription) : merchant;

  if (value === "") {
    return null;
  }

  for (const matchType of ALIAS_MATCH_ORDER) {
    const hit = ordered.find((alias) => {
      const pattern = normalizeText(alias.pattern);

      return (
        alias.match_type === matchType &&
        pattern !== "" &&
        aliasMatchers[matchType](value, pattern)
      );
    });

    if (hit !== undefined) {
      return hit.payee_id;
    }
  }

  return null;
};

export const UnlinkedLineRowSchema = Schema.Struct({
  id: Schema.String,
  raw_description: Schema.String,
  raw_merchant: Schema.String,
});

export type UnlinkedLineRow = typeof UnlinkedLineRowSchema.Type;

export const aliasLinkStatementsOf = (
  ordered: readonly MerchantAliasRow[],
  lines: readonly UnlinkedLineRow[],
  profileId: string
): readonly IngestStatement[] =>
  lines.flatMap((line) => {
    const payeeId = aliasPayeeIdOf(
      ordered,
      line.raw_merchant,
      line.raw_description
    );

    return payeeId === null
      ? []
      : [
          {
            params: [payeeId, profileId, line.id],
            sql: "UPDATE transactions SET payee_id = ? WHERE profile_id = ? AND id = ? AND payee_id IS NULL",
          },
        ];
  });
