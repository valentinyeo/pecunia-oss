import { Predicate } from "effect";

import type { BankLineId, ProfileId, TimestampMillis } from "./model.js";
import {
  byPriority,
  classificationOfKind,
  enabledRulesInOrder,
  normalizeText,
  ruleMatches,
} from "./rule-match.js";
import { INBOX_LIMIT, StudioWriteSchema } from "./studio-model.js";
import type {
  AliasItem,
  CategorizationStudio,
  CategoryItem,
  CategoryRow,
  InboxItem,
  RuleItem,
  RuleRow,
  StudioBook,
  StudioLine,
  StudioWrite,
} from "./studio-model.js";

const compareText = (left: string, right: string): number => {
  const leftKey = left.toLowerCase();
  const rightKey = right.toLowerCase();

  if (leftKey === rightKey) {
    return 0;
  }

  return leftKey < rightKey ? -1 : 1;
};

export const isInboxLine = (line: StudioLine): boolean =>
  line.status === "posted" &&
  line.direction === "out" &&
  line.classification === "none" &&
  (line.categorization === "none" || line.categorization === "suggested");

const awaitsCategory = (line: StudioLine): boolean =>
  line.categorization === "none" || line.categorization === "suggested";

const newestFirst = (left: StudioLine, right: StudioLine): number => {
  if (left.occurredAt !== right.occurredAt) {
    return right.occurredAt - left.occurredAt;
  }

  if (left.id === right.id) {
    return 0;
  }

  return left.id < right.id ? 1 : -1;
};

const categoryItemOf = (row: CategoryRow): CategoryItem => ({
  archived: row.archived,
  color: row.color,
  id: row.id,
  name: row.name,
  parentId: row.parentId,
  spendingType: row.spendingType,
});

export const ruleItemOf = (row: RuleRow): RuleItem => ({
  categoryId: row.categoryId,
  direction: row.direction,
  enabled: row.enabled,
  id: row.id,
  kind: row.kind,
  matchField: row.matchField,
  matchType: row.matchType,
  pattern: row.pattern,
  priority: row.priority,
});

export const aliasItemsOf = (book: StudioBook): readonly AliasItem[] => {
  const payeeNames = new Map(book.payees.map((payee) => [payee.id, payee]));

  return book.aliases
    .map((alias) => ({
      id: alias.id,
      matchType: alias.matchType,
      pattern: alias.pattern,
      payeeId: alias.payeeId,
      payeeName: payeeNames.get(alias.payeeId)?.name ?? "",
    }))
    .toSorted(
      (left, right) =>
        compareText(left.pattern, right.pattern) ||
        compareText(left.id, right.id)
    );
};

const merchantKeyOf = (line: StudioLine): string =>
  normalizeText(line.merchant);

export const studioOf = (
  profileId: ProfileId,
  book: StudioBook
): CategorizationStudio => {
  const categoryNames = new Map(
    book.categories.map((category) => [category.id, category.name])
  );

  const waiting = book.lines.filter(isInboxLine).toSorted(newestFirst);
  const merchantCounts = new Map<string, number>();

  for (const line of waiting) {
    const key = merchantKeyOf(line);

    merchantCounts.set(key, (merchantCounts.get(key) ?? 0) + 1);
  }

  const inbox: InboxItem[] = waiting.slice(0, INBOX_LIMIT).map((line) => {
    const key = merchantKeyOf(line);
    const suggested = line.categorization === "suggested";
    const suggestedCategoryId = suggested ? line.categoryId : null;
    const similar = key === "" ? 0 : (merchantCounts.get(key) ?? 1) - 1;

    return {
      amountMinor: line.amount.minor,
      baseAmountMinor: line.baseAmount.minor,
      baseCurrency: line.baseAmount.currency,
      categorizationState: suggested ? "suggested" : "none",
      confidence: null,
      currency: line.amount.currency,
      description: line.description,
      id: line.id,
      merchant: line.merchant,
      occurredOn: line.valueDate,
      similarUncategorizedCount: similar,
      suggestedCategoryId,
      suggestedCategoryName:
        suggestedCategoryId === null
          ? null
          : (categoryNames.get(suggestedCategoryId) ?? null),
    };
  });

  const suggestedCount = waiting.filter(
    (line) => line.categorization === "suggested"
  ).length;

  return {
    aliases: aliasItemsOf(book),
    categories: book.categories
      .map(categoryItemOf)
      .toSorted(
        (left, right) =>
          compareText(left.name, right.name) || compareText(left.id, right.id)
      ),
    inbox,
    inboxCounts: {
      suggestedCount,
      totalNeedsAction: waiting.length,
      uncategorizedCount: waiting.length - suggestedCount,
    },
    profileId,
    rules: book.rules.toSorted(byPriority).map(ruleItemOf),
  };
};

const categorizeWriteOf = (
  rules: readonly RuleRow[],
  line: StudioLine
): StudioWrite | undefined => {
  if (!awaitsCategory(line)) {
    return undefined;
  }

  const rule = rules.find(
    (candidate) =>
      candidate.kind === "categorize" &&
      candidate.categoryId !== null &&
      ruleMatches(candidate, line)
  );

  if (rule === undefined || rule.categoryId === null) {
    return undefined;
  }

  return StudioWriteSchema.cases.Applied.make({
    categoryId: rule.categoryId,
    lineId: line.id,
    ruleId: rule.id,
  });
};

const classifiable = (rule: RuleRow): boolean =>
  rule.kind !== "categorize" &&
  (rule.kind !== "income_client" || rule.clientPayeeId !== null);

const classifyWriteOf = (
  rules: readonly RuleRow[],
  line: StudioLine
): StudioWrite | undefined => {
  if (line.classification !== "none") {
    return undefined;
  }

  const rule = rules.find(
    (candidate) => classifiable(candidate) && ruleMatches(candidate, line)
  );

  if (rule === undefined || rule.kind === "categorize") {
    return undefined;
  }

  return StudioWriteSchema.cases.Classified.make({
    classification: classificationOfKind(rule.kind),
    clientPayeeId: rule.kind === "income_client" ? rule.clientPayeeId : null,
    counterpartProfileId:
      rule.kind === "self_transfer" ? rule.counterpartProfileId : null,
    lineId: line.id,
    ruleId: rule.id,
  });
};

export interface RulePass {
  readonly matchedLineIds: readonly BankLineId[];
  readonly writes: readonly StudioWrite[];
}

export const rulePassOf = (
  rules: readonly RuleRow[],
  lines: readonly StudioLine[]
): RulePass => {
  const ordered = enabledRulesInOrder(rules);
  const writes: StudioWrite[] = [];
  const matchedLineIds: BankLineId[] = [];

  for (const line of lines) {
    if (line.status !== "posted") {
      continue;
    }

    const changes = [
      categorizeWriteOf(ordered, line),
      classifyWriteOf(ordered, line),
    ].filter(Predicate.isNotUndefined);

    if (changes.length > 0) {
      matchedLineIds.push(line.id);
      writes.push(...changes);
    }
  }

  return { matchedLineIds, writes };
};

export const backfillOf = (
  rules: readonly RuleRow[],
  lines: readonly StudioLine[],
  ruleId: RuleRow["id"]
): readonly StudioWrite[] =>
  rulePassOf(rules, lines).writes.filter(
    (write) =>
      Predicate.isTagged(write, "Applied") && write.ruleId === ruleId
  );

export const acceptAllOf = (
  lines: readonly StudioLine[],
  at: TimestampMillis
): readonly StudioWrite[] =>
  lines.flatMap((line) =>
    line.categorization === "suggested" && line.categoryId !== null
      ? [
          StudioWriteSchema.cases.Confirmed.make({
            at,
            categoryId: line.categoryId,
            lineId: line.id,
          }),
        ]
      : []
  );

export const detachRuleOf = (
  lines: readonly StudioLine[],
  ruleId: RuleRow["id"],
  at: TimestampMillis
): readonly StudioWrite[] =>
  lines.flatMap((line) => {
    const writes: StudioWrite[] = [];

    if (line.appliedRuleId === ruleId && line.categoryId !== null) {
      writes.push(
        StudioWriteSchema.cases.Confirmed.make({
          at,
          categoryId: line.categoryId,
          lineId: line.id,
        })
      );
    }

    if (line.classificationRuleId === ruleId) {
      writes.push(
        StudioWriteSchema.cases.Classified.make({
          classification: "none",
          clientPayeeId: null,
          counterpartProfileId: null,
          lineId: line.id,
          ruleId: null,
        })
      );
    }

    return writes;
  });

export const parentMakesLoop = (
  categories: readonly CategoryRow[],
  categoryId: CategoryRow["id"],
  parentId: CategoryRow["id"]
): boolean => {
  const parents = new Map(
    categories.map((category) => [category.id, category.parentId])
  );

  const seen = new Set<CategoryRow["id"]>();
  let cursor: CategoryRow["id"] | null = parentId;

  while (cursor !== null) {
    if (cursor === categoryId || seen.has(cursor)) {
      return true;
    }

    seen.add(cursor);
    cursor = parents.get(cursor) ?? null;
  }

  return false;
};

export const sameRuleMatch = (left: RuleRow, right: RuleRow): boolean =>
  left.kind === right.kind &&
  left.matchField === right.matchField &&
  left.matchType === right.matchType &&
  left.pattern === right.pattern &&
  left.direction === right.direction &&
  left.minAmountMinor === right.minAmountMinor &&
  left.maxAmountMinor === right.maxAmountMinor;
