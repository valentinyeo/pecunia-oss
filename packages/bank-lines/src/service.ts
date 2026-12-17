import { Clock, Context, DateTime, Effect, Layer, Match, Schema } from "effect";
import type { Option } from "effect";
import * as SecureRandom from "effect/crypto/SecureRandom";

import type { BankLineStoreError } from "./bank-line-store-error.js";
import type { CursorFilterMismatch } from "./cursor-filter-mismatch.js";
import {
  CategoryChangeSchema,
  CategoryIdSchema,
  NoteChangeSchema,
  ReviewChangeSchema,
  TimestampMillisSchema,
} from "./model.js";
import type {
  BankLine,
  BankLineId,
  BankLinePage,
  BankLineQuery,
  CategoryChange,
  CategoryId,
  LineEdit,
  LinePatch,
  LineReview,
  ListBankLinesRequest,
  TimestampMillis,
} from "./model.js";
import { selectBankLines } from "./query.js";
import { normalizeName, normalizeText, ruleMatches } from "./rule-match.js";
import type { ReadScope, WriteScope } from "./scope.js";
import { BankLineStore } from "./store.js";
import { StudioInputRejected } from "./studio-input-rejected.js";
import {
  AliasIdSchema,
  DEFAULT_CATEGORY_COLOR,
  PayeeIdSchema,
  REMEMBERED_RULE_PRIORITY,
  RuleIdSchema,
  StudioWriteSchema,
} from "./studio-model.js";
import type {
  AliasId,
  AliasItem,
  AliasRow,
  CategorizationStudio,
  CategorizeAndRememberRequest,
  CategorizeAndRememberResult,
  CategoryItem,
  CategoryRow,
  MatchField,
  PayeeRow,
  ReassignVendorRequest,
  ReassignVendorResult,
  RuleId,
  RuleItem,
  RuleRow,
  SaveAliasRequest,
  SaveCategoryRequest,
  SaveRuleRequest,
  StudioLine,
  StudioWrite,
} from "./studio-model.js";
import {
  acceptAllOf,
  backfillOf,
  detachRuleOf,
  parentMakesLoop,
  ruleItemOf,
  rulePassOf,
  sameRuleMatch,
  studioOf,
} from "./studio.js";
import { UnknownAlias } from "./unknown-alias.js";
import { UnknownBankLine } from "./unknown-bank-line.js";
import { UnknownCategory } from "./unknown-category.js";
import { UnknownRule } from "./unknown-rule.js";
import { canonicalVendorName, vendorNamer } from "./vendor-name.js";

const untouched = (): LinePatch => ({
  category: CategoryChangeSchema.cases.Unchanged.make({}),
  note: NoteChangeSchema.cases.Unchanged.make({}),
  review: ReviewChangeSchema.cases.Unchanged.make({}),
});

const unknownBankLine = (scope: WriteScope, lineId: BankLineId) =>
  new UnknownBankLine({
    lineId,
    message: `Bank line ${lineId} is not in profile ${scope.profileId}.`,
    profileId: scope.profileId,
    repair: "Pick a line id returned by `listBankLines` for this profile.",
  });

const checkCategory = (
  change: CategoryChange,
  categories: readonly CategoryId[],
  scope: WriteScope
) =>
  Match.value(change).pipe(
    Match.tag("Assigned", ({ categoryId }) =>
      categories.includes(categoryId)
        ? Effect.void
        : Effect.fail(
            new UnknownCategory({
              categoryId,
              message: `Category ${categoryId} is not a live category of profile ${scope.profileId}.`,
              profileId: scope.profileId,
              repair:
                "Assign a category id the profile owns, or clear the category.",
            })
          )
    ),
    Match.tag("Unchanged", () => Effect.void),
    Match.tag("Cleared", () => Effect.void),
    Match.exhaustive
  );

const patchedOrUnknown = (
  patched: Option.Option<BankLine>,
  scope: WriteScope,
  lineId: BankLineId
) => Effect.fromOption(patched, () => unknownBankLine(scope, lineId));

const reviewMark = (at: TimestampMillis) =>
  ReviewChangeSchema.cases.Mark.make({ at });

type CategorizeInput = Omit<CategorizeAndRememberRequest, "profileId">;

type ReassignVendorInput = Omit<ReassignVendorRequest, "profileId">;

type SaveRuleInput = Omit<SaveRuleRequest, "profileId">;

type SaveCategoryInput = Omit<SaveCategoryRequest, "profileId">;

type SaveAliasInput = Omit<SaveAliasRequest, "profileId">;

type RuleTargets = Pick<
  RuleRow,
  "clientPayeeId" | "counterpartProfileId" | "obligationKind"
>;

const nowStamp = Clock.currentTimeMillis.pipe(
  Effect.flatMap(Schema.decodeEffect(TimestampMillisSchema)),
  Effect.orDie
);

const rejected = (scope: WriteScope, message: string, repair: string) =>
  new StudioInputRejected({ message, profileId: scope.profileId, repair });

const unknownCategoryOf = (scope: ReadScope | WriteScope, id: CategoryId) =>
  new UnknownCategory({
    categoryId: id,
    message: `Category ${id} is not a live category of profile ${scope.profileId}.`,
    profileId: scope.profileId,
    repair:
      "Pick a category id `readCategorizationStudio` lists as not archived.",
  });

const requireLiveCategory = (
  scope: WriteScope,
  live: readonly CategoryId[],
  categoryId: CategoryId
) =>
  live.includes(categoryId)
    ? Effect.void
    : Effect.fail(unknownCategoryOf(scope, categoryId));

const unknownRuleOf = (scope: WriteScope, ruleId: RuleId) =>
  new UnknownRule({
    message: `Rule ${ruleId} is not in profile ${scope.profileId}.`,
    profileId: scope.profileId,
    repair:
      "Pick a rule id `readCategorizationStudio` lists, or pass null to create one.",
    ruleId,
  });

const unknownAliasOf = (scope: WriteScope, aliasId: AliasId) =>
  new UnknownAlias({
    aliasId,
    message: `Alias ${aliasId} is not in profile ${scope.profileId}.`,
    profileId: scope.profileId,
    repair:
      "Pick an alias id `readCategorizationStudio` lists, or pass null to create one.",
  });

const rememberedRuleFor = (
  rules: readonly RuleRow[],
  pattern: string,
  matchField: MatchField
): RuleRow | undefined =>
  rules.find(
    (rule) =>
      rule.kind === "categorize" &&
      rule.matchField === matchField &&
      rule.matchType === "contains" &&
      rule.direction === "out" &&
      rule.minAmountMinor === null &&
      rule.maxAmountMinor === null &&
      normalizeText(rule.pattern) === normalizeText(pattern)
  );

const vendorFieldOf = (
  lines: readonly StudioLine[],
  vendor: string
): MatchField | undefined => {
  const needle = normalizeText(vendor);

  if (lines.some((line) => normalizeText(line.merchant).includes(needle))) {
    return "merchant";
  }

  const describedOnly = lines.filter((line) => line.merchant.trim() === "");

  if (
    describedOnly.some((line) =>
      normalizeText(line.description).includes(needle)
    )
  ) {
    return "description";
  }

  return undefined;
};

interface VendorAnchor {
  readonly matchField: MatchField;
  readonly pattern: string;
}

interface CountedAnchor {
  readonly anchor: VendorAnchor;
  readonly count: number;
  readonly key: string;
}

const anchorOfLine = (line: StudioLine): VendorAnchor =>
  line.merchant.trim() === ""
    ? { matchField: "description", pattern: line.description.trim() }
    : { matchField: "merchant", pattern: line.merchant.trim() };

const byCountThenKey = (left: CountedAnchor, right: CountedAnchor): number => {
  if (left.count !== right.count) {
    return right.count - left.count;
  }

  if (left.key === right.key) {
    return 0;
  }

  return left.key < right.key ? -1 : 1;
};

const commonAnchorOf = (
  lines: readonly StudioLine[]
): VendorAnchor | undefined => {
  const counted = new Map<string, CountedAnchor>();

  for (const line of lines) {
    const anchor = anchorOfLine(line);
    const key = `${anchor.matchField}:${normalizeText(anchor.pattern)}`;
    const held = counted.get(key);

    counted.set(key, {
      anchor: held?.anchor ?? anchor,
      count: (held?.count ?? 0) + 1,
      key,
    });
  }

  return [...counted.values()].toSorted(byCountThenKey).at(0)?.anchor;
};

const belongsToVendor = (rule: RuleRow, line: StudioLine): boolean =>
  ruleMatches(rule, line) &&
  (rule.matchField === "merchant" || line.merchant.trim() === "");

const outrankingPriorityOf = (
  rules: readonly RuleRow[],
  rule: RuleRow,
  lines: readonly StudioLine[]
): number =>
  Math.max(
    rule.priority,
    ...rules.flatMap((other) =>
      other.id !== rule.id &&
      other.kind === "categorize" &&
      other.categoryId !== rule.categoryId &&
      lines.some((line) => ruleMatches(other, line))
        ? [other.priority + 1]
        : []
    )
  );

const targetsOf = (
  existing: RuleRow | undefined,
  request: SaveRuleInput
): RuleTargets => {
  if (existing === undefined || existing.kind !== request.kind) {
    return {
      clientPayeeId: null,
      counterpartProfileId: null,
      obligationKind: null,
    };
  }

  return {
    clientPayeeId: existing.clientPayeeId,
    counterpartProfileId: existing.counterpartProfileId,
    obligationKind: existing.obligationKind,
  };
};

const checkRuleTarget = (
  scope: WriteScope,
  existing: RuleRow | undefined,
  request: SaveRuleInput,
  live: readonly CategoryId[]
) => {
  if (
    (request.kind === "income_client" || request.kind === "tax_payment") &&
    existing?.kind !== request.kind
  ) {
    return Effect.fail(
      rejected(
        scope,
        `A new ${request.kind} rule needs a client payee or an obligation kind, which saveRule does not carry.`,
        "Edit an existing rule of that kind, or pick categorize, exclude, internal_transfer, refund or self_transfer."
      )
    );
  }

  if (request.kind !== "categorize") {
    return request.categoryId === null
      ? Effect.void
      : Effect.fail(
          rejected(
            scope,
            `A ${request.kind} rule sets a classification, so it takes no category.`,
            "Pass categoryId null, or use kind categorize."
          )
        );
  }

  return request.categoryId === null
    ? Effect.fail(
        rejected(
          scope,
          "A categorize rule needs the category it sets.",
          "Pass a live categoryId from `readCategorizationStudio`."
        )
      )
    : requireLiveCategory(scope, live, request.categoryId);
};

const itemOfCategory = (row: CategoryRow): CategoryItem => ({
  archived: row.archived,
  color: row.color,
  id: row.id,
  name: row.name,
  parentId: row.parentId,
  spendingType: row.spendingType,
});

export class BankLineService extends Context.Service<
  BankLineService,
  {
    readonly edit: (
      scope: WriteScope,
      edit: LineEdit
    ) => Effect.Effect<
      BankLine,
      BankLineStoreError | UnknownBankLine | UnknownCategory
    >;
    readonly list: (
      scope: ReadScope,
      query: BankLineQuery
    ) => Effect.Effect<BankLinePage, BankLineStoreError | CursorFilterMismatch>;
    readonly review: (
      scope: WriteScope,
      review: LineReview
    ) => Effect.Effect<BankLine, BankLineStoreError | UnknownBankLine>;
    readonly readStudio: (
      scope: ReadScope
    ) => Effect.Effect<CategorizationStudio, BankLineStoreError>;
    readonly categorizeAndRemember: (
      scope: WriteScope,
      request: CategorizeInput
    ) => Effect.Effect<
      CategorizeAndRememberResult,
      | BankLineStoreError
      | StudioInputRejected
      | UnknownBankLine
      | UnknownCategory
    >;
    readonly reassignVendorCategory: (
      scope: WriteScope,
      request: ReassignVendorInput
    ) => Effect.Effect<
      ReassignVendorResult,
      BankLineStoreError | StudioInputRejected | UnknownCategory
    >;
    readonly acceptAllSuggestions: (
      scope: WriteScope
    ) => Effect.Effect<{ readonly acceptedCount: number }, BankLineStoreError>;
    readonly saveRule: (
      scope: WriteScope,
      request: SaveRuleInput
    ) => Effect.Effect<
      RuleItem,
      BankLineStoreError | StudioInputRejected | UnknownCategory | UnknownRule
    >;
    readonly deleteRule: (
      scope: WriteScope,
      ruleId: RuleId
    ) => Effect.Effect<{ readonly deleted: boolean }, BankLineStoreError>;
    readonly reapplyRules: (
      scope: WriteScope
    ) => Effect.Effect<{ readonly matchedCount: number }, BankLineStoreError>;
    readonly saveCategory: (
      scope: WriteScope,
      request: SaveCategoryInput
    ) => Effect.Effect<
      CategoryItem,
      BankLineStoreError | StudioInputRejected | UnknownCategory
    >;
    readonly saveAlias: (
      scope: WriteScope,
      request: SaveAliasInput
    ) => Effect.Effect<
      AliasItem,
      BankLineStoreError | StudioInputRejected | UnknownAlias
    >;
    readonly deleteAlias: (
      scope: WriteScope,
      aliasId: AliasId
    ) => Effect.Effect<{ readonly deleted: boolean }, BankLineStoreError>;
  }
>()("@pecunia/bank-lines/BankLineService", {
  make: Effect.gen(function* makeBankLineService() {
    const store = yield* BankLineStore;
    const random = yield* SecureRandom.SecureRandom;

    const uuid = random.uuidV7();

    const freshRuleId = uuid.pipe(
      Effect.flatMap(Schema.decodeEffect(RuleIdSchema)),
      Effect.orDie
    );

    const freshAliasId = uuid.pipe(
      Effect.flatMap(Schema.decodeEffect(AliasIdSchema)),
      Effect.orDie
    );

    const freshPayeeId = uuid.pipe(
      Effect.flatMap(Schema.decodeEffect(PayeeIdSchema)),
      Effect.orDie
    );

    const freshCategoryId = uuid.pipe(
      Effect.flatMap(Schema.decodeEffect(CategoryIdSchema)),
      Effect.orDie
    );

    const list = Effect.fn("BankLineService.list")(function* list(
      scope: ReadScope,
      query: BankLineQuery
    ) {
      const { page } = store;

      const request: ListBankLinesRequest = {
        ...query,
        profileId: scope.profileId,
      };

      if (page !== undefined) {
        return yield* page(request);
      }

      const lines = yield* store.lines(scope.profileId);

      return yield* selectBankLines(lines, request);
    });

    const edit = Effect.fn("BankLineService.edit")(function* edit(
      scope: WriteScope,
      line: LineEdit
    ) {
      const categories = yield* store.categories(scope.profileId);

      yield* checkCategory(line.category, categories, scope);

      const patched = yield* store.patch(scope.profileId, line.lineId, {
        ...untouched(),
        category: line.category,
        note: line.note,
      });

      return yield* patchedOrUnknown(patched, scope, line.lineId);
    });

    const review = Effect.fn("BankLineService.review")(function* review(
      scope: WriteScope,
      request: LineReview
    ) {
      const at = yield* Schema.decodeEffect(TimestampMillisSchema)(
        DateTime.toEpochMillis(yield* DateTime.now)
      ).pipe(Effect.orDie);

      const patched = yield* store.patch(scope.profileId, request.lineId, {
        ...untouched(),
        review: reviewMark(at),
      });

      return yield* patchedOrUnknown(patched, scope, request.lineId);
    });

    const readStudio = Effect.fn("BankLineService.readStudio")(
      function* readStudio(scope: ReadScope) {
        const book = yield* store.studio(scope.profileId);

        return studioOf(scope.profileId, book);
      }
    );

    const categorizeAndRemember = Effect.fn(
      "BankLineService.categorizeAndRemember"
    )(function* categorizeAndRemember(
      scope: WriteScope,
      request: CategorizeInput
    ) {
      const book = yield* store.studio(scope.profileId);
      const live = yield* store.categories(scope.profileId);

      const line = book.lines.find(
        (candidate) => candidate.id === request.bankLineId
      );

      if (line === undefined) {
        return yield* unknownBankLine(scope, request.bankLineId);
      }

      yield* requireLiveCategory(scope, live, request.categoryId);

      const at = yield* nowStamp;

      const confirmed = StudioWriteSchema.cases.Confirmed.make({
        at,
        categoryId: request.categoryId,
        lineId: line.id,
      });

      if (!request.createRule) {
        yield* store.commit(scope.profileId, [confirmed], at);

        return {
          backfilledCount: 0,
          createdRuleId: null,
          updatedLineId: line.id,
        };
      }

      const pattern = (request.matchPattern ?? line.merchant).trim();

      if (pattern === "") {
        return yield* rejected(
          scope,
          `Bank line ${line.id} has no merchant text to remember.`,
          "Pass matchPattern with the statement text the rule should match, or set createRule to false."
        );
      }

      const existing = rememberedRuleFor(book.rules, pattern, "merchant");

      const rule: RuleRow = {
        categoryId: request.categoryId,
        clientPayeeId: null,
        counterpartProfileId: null,
        createdAt: existing?.createdAt ?? at,
        direction: "out",
        enabled: true,
        id: existing?.id ?? (yield* freshRuleId),
        kind: "categorize",
        matchField: "merchant",
        matchType: "contains",
        maxAmountMinor: null,
        minAmountMinor: null,
        obligationKind: null,
        pattern: existing?.pattern ?? pattern,
        priority: existing?.priority ?? REMEMBERED_RULE_PRIORITY,
        profileId: scope.profileId,
        updatedAt: at,
      };

      const rules = [
        ...book.rules.filter((candidate) => candidate.id !== rule.id),
        rule,
      ];

      const others = book.lines.filter((candidate) => candidate.id !== line.id);

      const backfill = backfillOf(rules, others, rule.id);

      yield* store.commit(
        scope.profileId,
        [
          confirmed,
          StudioWriteSchema.cases.PutRule.make({ rule }),
          ...backfill,
        ],
        at
      );

      return {
        backfilledCount: backfill.length,
        createdRuleId: existing === undefined ? rule.id : null,
        updatedLineId: line.id,
      };
    });

    const reassignVendorCategory = Effect.fn(
      "BankLineService.reassignVendorCategory"
    )(function* reassignVendorCategory(
      scope: WriteScope,
      request: ReassignVendorInput
    ) {
      const book = yield* store.studio(scope.profileId);
      const live = yield* store.categories(scope.profileId);
      const { categoryId, vendor } = request;

      yield* requireLiveCategory(scope, live, categoryId);

      const outgoing = book.lines.filter((line) => line.direction === "out");
      const nameOf = vendorNamer(book.aliases, book.payees);

      const vendorKeys = new Set([
        normalizeText(vendor),
        normalizeText(canonicalVendorName(vendor)),
      ]);

      const namedKeyOf = (line: StudioLine): string =>
        normalizeText(nameOf(line));

      const isNamedVendor = (line: StudioLine): boolean =>
        vendorKeys.has(namedKeyOf(line));

      const namesVendor = (line: StudioLine): boolean => {
        const namedKey = namedKeyOf(line);

        return [...vendorKeys].some((key) => namedKey.includes(key));
      };

      const containedField = vendorFieldOf(outgoing, vendor);

      const anchor =
        containedField === undefined
          ? commonAnchorOf(outgoing.filter((line) => isNamedVendor(line)))
          : { matchField: containedField, pattern: vendor };

      if (anchor === undefined) {
        return yield* rejected(
          scope,
          `No outgoing line in profile ${scope.profileId} has a merchant or description containing "${vendor}", or goes by that vendor name.`,
          "Pass a vendor name `readFixedCosts` returns or statement text from a merchant or description `listBankLines` returns, or map the text to a payee with `saveAlias` first."
        );
      }

      const { matchField } = anchor;
      const at = yield* nowStamp;

      const existing = rememberedRuleFor(
        book.rules,
        anchor.pattern,
        matchField
      );

      const draft: RuleRow = {
        categoryId,
        clientPayeeId: null,
        counterpartProfileId: null,
        createdAt: existing?.createdAt ?? at,
        direction: "out",
        enabled: true,
        id: existing?.id ?? (yield* freshRuleId),
        kind: "categorize",
        matchField,
        matchType: "contains",
        maxAmountMinor: null,
        minAmountMinor: null,
        obligationKind: null,
        pattern: existing?.pattern ?? anchor.pattern,
        priority: existing?.priority ?? REMEMBERED_RULE_PRIORITY,
        profileId: scope.profileId,
        updatedAt: at,
      };

      const vendorLines = outgoing.filter(
        (line) =>
          isNamedVendor(line) ||
          (containedField !== undefined &&
            belongsToVendor(draft, line) &&
            namesVendor(line))
      );

      const rule: RuleRow = {
        ...draft,
        priority: outrankingPriorityOf(book.rules, draft, vendorLines),
      };

      const moved = vendorLines.flatMap((line) =>
        line.categorization === "confirmed" && line.categoryId === categoryId
          ? []
          : [
              StudioWriteSchema.cases.Confirmed.make({
                at,
                categoryId,
                lineId: line.id,
              }),
            ]
      );

      yield* store.commit(
        scope.profileId,
        [StudioWriteSchema.cases.PutRule.make({ rule }), ...moved],
        at
      );

      return { movedCount: moved.length, ruleId: rule.id };
    });

    const acceptAllSuggestions = Effect.fn(
      "BankLineService.acceptAllSuggestions"
    )(function* acceptAllSuggestions(scope: WriteScope) {
      const book = yield* store.studio(scope.profileId);
      const at = yield* nowStamp;
      const writes = acceptAllOf(book.lines, at);

      yield* store.commit(scope.profileId, writes, at);

      return { acceptedCount: writes.length };
    });

    const saveRule = Effect.fn("BankLineService.saveRule")(function* saveRule(
      scope: WriteScope,
      request: SaveRuleInput
    ) {
      const book = yield* store.studio(scope.profileId);
      const live = yield* store.categories(scope.profileId);
      const { ruleId } = request;

      const existing =
        ruleId === null
          ? undefined
          : book.rules.find((candidate) => candidate.id === ruleId);

      if (ruleId !== null && existing === undefined) {
        return yield* unknownRuleOf(scope, ruleId);
      }

      yield* checkRuleTarget(scope, existing, request, live);

      const at = yield* nowStamp;

      const rule: RuleRow = {
        ...targetsOf(existing, request),
        categoryId: request.kind === "categorize" ? request.categoryId : null,
        createdAt: existing?.createdAt ?? at,
        direction: request.direction,
        enabled: request.enabled,
        id: existing?.id ?? (yield* freshRuleId),
        kind: request.kind,
        matchField: request.matchField,
        matchType: request.matchType,
        maxAmountMinor: existing?.maxAmountMinor ?? null,
        minAmountMinor: existing?.minAmountMinor ?? null,
        pattern: request.pattern,
        priority: request.priority,
        profileId: scope.profileId,
        updatedAt: at,
      };

      const clash = book.rules.find(
        (candidate) =>
          candidate.id !== rule.id && sameRuleMatch(candidate, rule)
      );

      if (clash !== undefined) {
        return yield* rejected(
          scope,
          `Rule ${clash.id} already matches ${rule.matchField} ${rule.matchType} "${rule.pattern}" for direction ${rule.direction}.`,
          `Edit rule ${clash.id} instead, or change the pattern, match type or direction.`
        );
      }

      yield* store.commit(
        scope.profileId,
        [StudioWriteSchema.cases.PutRule.make({ rule })],
        at
      );

      return ruleItemOf(rule);
    });

    const deleteRule = Effect.fn("BankLineService.deleteRule")(
      function* deleteRule(scope: WriteScope, ruleId: RuleId) {
        const book = yield* store.studio(scope.profileId);

        if (!book.rules.some((candidate) => candidate.id === ruleId)) {
          return { deleted: false };
        }

        const at = yield* nowStamp;

        yield* store.commit(
          scope.profileId,
          [
            ...detachRuleOf(book.lines, ruleId, at),
            StudioWriteSchema.cases.DeleteRule.make({ ruleId }),
          ],
          at
        );

        return { deleted: true };
      }
    );

    const reapplyRules = Effect.fn("BankLineService.reapplyRules")(
      function* reapplyRules(scope: WriteScope) {
        const book = yield* store.studio(scope.profileId);
        const at = yield* nowStamp;
        const pass = rulePassOf(book.rules, book.lines);

        yield* store.commit(scope.profileId, pass.writes, at);

        return { matchedCount: pass.matchedLineIds.length };
      }
    );

    const saveCategory = Effect.fn("BankLineService.saveCategory")(
      function* saveCategory(scope: WriteScope, request: SaveCategoryInput) {
        const book = yield* store.studio(scope.profileId);
        const live = yield* store.categories(scope.profileId);
        const { categoryId, parentId } = request;

        const existing =
          categoryId === null
            ? undefined
            : book.categories.find((candidate) => candidate.id === categoryId);

        if (categoryId !== null && existing === undefined) {
          return yield* unknownCategoryOf(scope, categoryId);
        }

        const id = existing?.id ?? (yield* freshCategoryId);
        const name = request.name.toLowerCase();

        const taken = book.categories.some(
          (candidate) =>
            candidate.id !== id && candidate.name.toLowerCase() === name
        );

        if (taken) {
          return yield* rejected(
            scope,
            `Profile ${scope.profileId} already has a category named "${request.name}".`,
            "Pick another name, or edit the existing category."
          );
        }

        if (parentId !== null) {
          yield* requireLiveCategory(scope, live, parentId);

          if (parentMakesLoop(book.categories, id, parentId)) {
            return yield* rejected(
              scope,
              `Category ${parentId} cannot be the parent of ${id}: the tree would loop.`,
              "Pick a parent that is not this category or one of its children."
            );
          }
        }

        const at = yield* nowStamp;

        const category: CategoryRow = {
          archived: request.archived,
          color: request.color ?? existing?.color ?? DEFAULT_CATEGORY_COLOR,
          createdAt: existing?.createdAt ?? at,
          id,
          name: request.name,
          parentId,
          profileId: scope.profileId,
          spendingType: request.spendingType,
        };

        yield* store.commit(
          scope.profileId,
          [StudioWriteSchema.cases.PutCategory.make({ category })],
          at
        );

        return itemOfCategory(category);
      }
    );

    const saveAlias = Effect.fn("BankLineService.saveAlias")(
      function* saveAlias(scope: WriteScope, request: SaveAliasInput) {
        const book = yield* store.studio(scope.profileId);
        const { aliasId } = request;

        const existing =
          aliasId === null
            ? undefined
            : book.aliases.find((candidate) => candidate.id === aliasId);

        if (aliasId !== null && existing === undefined) {
          return yield* unknownAliasOf(scope, aliasId);
        }

        const normalizedName = normalizeName(request.payeeName);

        if (normalizedName === "") {
          return yield* rejected(
            scope,
            `Payee name "${request.payeeName}" has no letters or digits.`,
            "Name the payee with at least one letter or digit."
          );
        }

        const id = existing?.id ?? (yield* freshAliasId);

        const clash = book.aliases.find(
          (candidate) =>
            candidate.id !== id &&
            candidate.matchType === request.matchType &&
            candidate.pattern === request.pattern
        );

        if (clash !== undefined) {
          return yield* rejected(
            scope,
            `Alias ${clash.id} already maps ${request.matchType} "${request.pattern}" to a payee.`,
            `Edit alias ${clash.id} instead, or change the text or match kind.`
          );
        }

        const at = yield* nowStamp;

        const known = book.payees.find(
          (candidate) => candidate.normalizedName === normalizedName
        );

        const payee: PayeeRow = known ?? {
          createdAt: at,
          id: yield* freshPayeeId,
          name: request.payeeName,
          normalizedName,
          profileId: scope.profileId,
        };

        const alias: AliasRow = {
          createdAt: existing?.createdAt ?? at,
          id,
          matchType: request.matchType,
          pattern: request.pattern,
          payeeId: payee.id,
          profileId: scope.profileId,
        };

        const writes: StudioWrite[] = [
          ...(known === undefined
            ? [StudioWriteSchema.cases.PutPayee.make({ payee })]
            : []),
          StudioWriteSchema.cases.PutAlias.make({ alias }),
        ];

        yield* store.commit(scope.profileId, writes, at);

        return {
          id: alias.id,
          matchType: alias.matchType,
          pattern: alias.pattern,
          payeeId: payee.id,
          payeeName: payee.name,
        };
      }
    );

    const deleteAlias = Effect.fn("BankLineService.deleteAlias")(
      function* deleteAlias(scope: WriteScope, aliasId: AliasId) {
        const book = yield* store.studio(scope.profileId);

        if (!book.aliases.some((candidate) => candidate.id === aliasId)) {
          return { deleted: false };
        }

        const at = yield* nowStamp;

        yield* store.commit(
          scope.profileId,
          [StudioWriteSchema.cases.DeleteAlias.make({ aliasId })],
          at
        );

        return { deleted: true };
      }
    );

    return {
      acceptAllSuggestions,
      categorizeAndRemember,
      deleteAlias,
      deleteRule,
      edit,
      list,
      readStudio,
      reapplyRules,
      reassignVendorCategory,
      review,
      saveAlias,
      saveCategory,
      saveRule,
    } as const;
  }),
}) {
  static readonly layer = Layer.effect(this, this.make).pipe(
    Layer.provide(SecureRandom.layerWebCrypto)
  );
}
