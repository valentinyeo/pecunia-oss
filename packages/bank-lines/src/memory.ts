import { Effect, Layer, Match, Option, Predicate, Ref } from "effect";

import { ReviewSchema } from "./model.js";
import type {
  BankLine,
  BankLineId,
  CategoryId,
  LinePatch,
  ProfileId,
  TimestampMillis,
} from "./model.js";
import { applyLinePatch } from "./patch.js";
import { BankLineStore } from "./store.js";
import type {
  AliasRow,
  Categorization,
  CategoryRow,
  Classification,
  PayeeRow,
  RuleId,
  RuleRow,
  StudioBook,
  StudioLine,
  StudioWrite,
} from "./studio-model.js";

export interface MemoryCategory {
  readonly id: CategoryId;
  readonly profileId: ProfileId;
}

export interface MemoryLineState {
  readonly appliedRuleId: RuleId | null;
  readonly categorization: Categorization;
  readonly classification: Classification;
  readonly classificationRuleId: RuleId | null;
  readonly lineId: BankLineId;
}

export interface MemoryStudioSeed {
  readonly aliases: readonly AliasRow[];
  readonly categories: readonly CategoryRow[];
  readonly lineStates: readonly MemoryLineState[];
  readonly payees: readonly PayeeRow[];
  readonly rules: readonly RuleRow[];
}

export interface MemoryBankLineSeed {
  readonly categories: readonly MemoryCategory[];
  readonly lines: readonly BankLine[];
  readonly studio?: MemoryStudioSeed;
}

interface ProfileRow {
  readonly id: string;
  readonly profileId: ProfileId;
}

interface MemoryBook {
  readonly aliases: readonly AliasRow[];
  readonly categories: readonly MemoryCategory[];
  readonly lines: readonly BankLine[];
  readonly payees: readonly PayeeRow[];
  readonly rules: readonly RuleRow[];
  readonly states: ReadonlyMap<BankLineId, MemoryLineState>;
  readonly studioCategories: readonly CategoryRow[];
}

const emptyStudio: MemoryStudioSeed = {
  aliases: [],
  categories: [],
  lineStates: [],
  payees: [],
  rules: [],
};

const replaceLine = (lines: readonly BankLine[], line: BankLine) =>
  lines.map((candidate) =>
    candidate.id === line.id && candidate.profileId === line.profileId
      ? line
      : candidate
  );

const categorizationOf = (line: BankLine): Categorization => {
  if (Option.isNone(line.category)) {
    return "none";
  }

  return Predicate.isTagged(line.review, "Reviewed") ? "confirmed" : "applied";
};

const stateOf = (book: MemoryBook, line: BankLine): MemoryLineState =>
  book.states.get(line.id) ?? {
    appliedRuleId: null,
    categorization: categorizationOf(line),
    classification: "none",
    classificationRuleId: null,
    lineId: line.id,
  };

const studioLineOf = (book: MemoryBook, line: BankLine): StudioLine => {
  const state = stateOf(book, line);
  const categoryId = Option.getOrNull(line.category);

  return {
    amount: line.amount,
    appliedRuleId: state.appliedRuleId,
    baseAmount: line.baseAmount,
    categorization: categoryId === null ? "none" : state.categorization,
    categoryId,
    classification: state.classification,
    classificationRuleId: state.classificationRuleId,
    description: line.raw.description,
    direction: line.direction,
    id: line.id,
    merchant: line.raw.merchant,
    occurredAt: line.occurredAt,
    payeeId: null,
    profileId: line.profileId,
    reference: line.raw.reference,
    status: line.status,
    valueDate: line.valueDate,
  };
};

const inProfile =
  (profileId: ProfileId) =>
  (row: ProfileRow): boolean =>
    row.profileId === profileId;

const upsert = <Row extends ProfileRow>(
  rows: readonly Row[],
  row: Row
): readonly Row[] => {
  const existing = rows.find((candidate) => candidate.id === row.id);

  if (existing === undefined) {
    return [...rows, row];
  }

  return existing.profileId === row.profileId
    ? rows.map((candidate) => (candidate.id === row.id ? row : candidate))
    : rows;
};

const withoutRow = <Row extends ProfileRow>(
  rows: readonly Row[],
  profileId: ProfileId,
  id: string
): readonly Row[] =>
  rows.filter(
    (candidate) => candidate.id !== id || candidate.profileId !== profileId
  );

type LineChange = (
  line: BankLine,
  state: MemoryLineState
) => readonly [BankLine, MemoryLineState];

const updateLine = (
  book: MemoryBook,
  profileId: ProfileId,
  lineId: BankLineId,
  change: LineChange
): MemoryBook => {
  const line = book.lines.find(
    (candidate) => candidate.id === lineId && candidate.profileId === profileId
  );

  if (line === undefined) {
    return book;
  }

  const [nextLine, nextState] = change(line, stateOf(book, line));

  const states = new Map<BankLineId, MemoryLineState>([
    ...book.states,
    [lineId, nextState],
  ]);

  return { ...book, lines: replaceLine(book.lines, nextLine), states };
};

const applyWrite = (
  profileId: ProfileId,
  at: TimestampMillis,
  book: MemoryBook,
  write: StudioWrite
): MemoryBook =>
  Match.value(write).pipe(
    Match.tagsExhaustive({
      Applied: ({ categoryId, lineId, ruleId }) =>
        updateLine(book, profileId, lineId, (line, state) =>
          state.categorization === "none" ||
          state.categorization === "suggested"
            ? [
                {
                  ...line,
                  category: Option.some(categoryId),
                  review: ReviewSchema.cases.Awaiting.make({}),
                },
                { ...state, appliedRuleId: ruleId, categorization: "applied" },
              ]
            : [line, state]
        ),
      Classified: (change) =>
        updateLine(book, profileId, change.lineId, (line, state) => [
          line,
          {
            ...state,
            classification: change.classification,
            classificationRuleId: change.ruleId,
          },
        ]),
      Confirmed: (change) =>
        updateLine(book, profileId, change.lineId, (line, state) => [
          {
            ...line,
            category: Option.some(change.categoryId),
            review: ReviewSchema.cases.Reviewed.make({ at: change.at }),
          },
          { ...state, appliedRuleId: null, categorization: "confirmed" },
        ]),
      DeleteAlias: ({ aliasId }) => ({
        ...book,
        aliases: withoutRow(book.aliases, profileId, aliasId),
      }),
      DeleteRule: ({ ruleId }) => ({
        ...book,
        rules: withoutRow(book.rules, profileId, ruleId),
      }),
      PutAlias: ({ alias }) => ({
        ...book,
        aliases: upsert(book.aliases, { ...alias, profileId }),
      }),
      PutCategory: ({ category }) => ({
        ...book,
        studioCategories: upsert(book.studioCategories, {
          ...category,
          profileId,
        }),
      }),
      PutPayee: ({ payee }) => ({
        ...book,
        payees: book.payees.some((candidate) => candidate.id === payee.id)
          ? book.payees
          : [...book.payees, { ...payee, profileId }],
      }),
      PutRule: ({ rule }) => ({
        ...book,
        rules: upsert(book.rules, { ...rule, profileId, updatedAt: at }),
      }),
    })
  );

const liveCategoryIds = (
  book: MemoryBook,
  profileId: ProfileId
): readonly CategoryId[] => {
  const owned = inProfile(profileId);
  const live = new Set<CategoryId>();
  const archived = new Set<CategoryId>();

  for (const category of book.categories) {
    if (owned(category)) {
      live.add(category.id);
    }
  }

  for (const category of book.studioCategories) {
    if (owned(category)) {
      (category.archived ? archived : live).add(category.id);
    }
  }

  return [...live].filter((id) => !archived.has(id));
};

export const memoryBankLineStoreLayer = (seed: MemoryBankLineSeed) =>
  Layer.effect(
    BankLineStore,
    Effect.gen(function* makeMemoryBankLineStore() {
      const studioSeed = seed.studio ?? emptyStudio;

      const state = yield* Ref.make<MemoryBook>({
        aliases: studioSeed.aliases,
        categories: seed.categories,
        lines: seed.lines,
        payees: studioSeed.payees,
        rules: studioSeed.rules,
        states: new Map(
          studioSeed.lineStates.map((line) => [line.lineId, line])
        ),
        studioCategories: studioSeed.categories,
      });

      const categories = Effect.fn("MemoryBankLineStore.categories")(
        function* categories(profileId: ProfileId) {
          const book = yield* Ref.get(state);

          return liveCategoryIds(book, profileId);
        }
      );

      const lines = Effect.fn("MemoryBankLineStore.lines")(function* lines(
        profileId: ProfileId
      ) {
        const book = yield* Ref.get(state);

        return book.lines.filter((line) => line.profileId === profileId);
      });

      const patch = Effect.fn("MemoryBankLineStore.patch")(function* patch(
        profileId: ProfileId,
        lineId: BankLine["id"],
        change: LinePatch
      ) {
        return yield* Ref.modify(state, (book) => {
          const current = book.lines.find(
            (candidate) =>
              candidate.id === lineId && candidate.profileId === profileId
          );

          if (current === undefined) {
            return [Option.none<BankLine>(), book];
          }

          const next = applyLinePatch(current, change);

          const categoryChanged = !Predicate.isTagged(
            change.category,
            "Unchanged"
          );

          const reviewMarked = Predicate.isTagged(change.review, "Mark");
          const states = new Map(book.states);
          const previous = stateOf(book, current);

          if (Option.isNone(next.category)) {
            states.set(lineId, {
              ...previous,
              appliedRuleId: null,
              categorization: "none",
            });
          } else if (categoryChanged || reviewMarked) {
            states.set(lineId, {
              ...previous,
              appliedRuleId: null,
              categorization: "confirmed",
            });
          }

          return [
            Option.some(next),
            { ...book, lines: replaceLine(book.lines, next), states },
          ];
        });
      });

      const studio = Effect.fn("MemoryBankLineStore.studio")(function* studio(
        profileId: ProfileId
      ) {
        const book = yield* Ref.get(state);
        const owned = inProfile(profileId);

        const studioBook: StudioBook = {
          aliases: book.aliases.filter(owned),
          categories: book.studioCategories.filter(owned),
          lines: book.lines.flatMap((line) =>
            owned(line) ? [studioLineOf(book, line)] : []
          ),
          payees: book.payees.filter(owned),
          rules: book.rules.filter(owned),
        };

        return studioBook;
      });

      const commit = Effect.fn("MemoryBankLineStore.commit")(function* commit(
        profileId: ProfileId,
        writes: readonly StudioWrite[],
        at: TimestampMillis
      ) {
        yield* Ref.update(state, (book) => {
          let next = book;

          for (const write of writes) {
            next = applyWrite(profileId, at, next, write);
          }

          return next;
        });
      });

      return { categories, commit, lines, patch, studio } as const;
    })
  );
