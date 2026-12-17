import { describe, expect, it } from "@effect/vitest";
import { CurrentPerson } from "@pecunia/access";
import { openDemoSqliteLayer } from "@pecunia/database/node-sqlite";
import { SqliteClient } from "@pecunia/database/sqlite-client";
import { Effect, Layer, Option, Predicate, Ref, Schema } from "effect";

import {
  editBankLine,
  listBankLines,
  reviewBankLine,
} from "../src/capabilities.js";
import { d1BankLineStoreLayer } from "../src/d1.js";
import { demoPerson, demoProfileId } from "../src/demo.js";
import {
  AmountRangeSchema,
  BankLineIdSchema,
  CategoryChangeSchema,
  CategoryFilterSchema,
  CategoryIdSchema,
  DirectionSchema,
  NoteChangeSchema,
  OccurredRangeSchema,
  ProviderAccountIdSchema,
  ReviewFilterSchema,
  SearchTextSchema,
} from "../src/model.js";
import type {
  BankLineFilter,
  BankLinePage,
  ListBankLinesRequest,
  ProfileId,
} from "../src/model.js";
import { BankLineService } from "../src/service.js";
import { BankLineStore } from "../src/store.js";

const demoD1Layer = () =>
  Layer.mergeAll(
    BankLineService.layer.pipe(
      Layer.provide(d1BankLineStoreLayer),
      Layer.provideMerge(openDemoSqliteLayer())
    ),
    Layer.succeed(CurrentPerson, demoPerson)
  );

const LINK_DOCUMENT_SQL =
  "UPDATE invoice_documents SET transaction_id = ? WHERE id = ?";

const PERSONAL_CATEGORY_SQL =
  "UPDATE categories SET spending_type = 'personal' WHERE id = ?";

const SPENDING_OVERRIDE_SQL =
  "UPDATE transactions SET spending_override = ? WHERE id = ?";

const PERSONAL_PROFILE_SQL =
  "UPDATE profiles SET kind = 'personal' WHERE id = ?";

const runSql = (sql: string, params: readonly (number | string)[]) =>
  Effect.gen(function* runStatement() {
    const client = yield* SqliteClient;

    yield* client.execute(sql, params);
  });

const demoBookLines = Effect.gen(function* listDemoBookLines() {
  const search = yield* Schema.decodeEffect(SearchTextSchema)("");

  const page = yield* listBankLines.handler({
    cursor: Option.none(),
    filter: {
      account: Option.none(),
      amount: Option.none(),
      category: CategoryFilterSchema.cases.Any.make({}),
      direction: Option.none(),
      occurred: Option.none(),
      review: ReviewFilterSchema.cases.Any.make({}),
    },
    limit: 50,
    profileId: demoProfileId,
    search,
  });

  return page.lines;
});

const invoiceStatesOfDemoBook = demoBookLines.pipe(
  Effect.map((lines) =>
    Object.fromEntries(
      lines.map((line) => [
        line.id,
        {
          document: line.invoiceDocumentId ?? null,
          status: line.invoiceStatus ?? null,
        },
      ])
    )
  )
);

const noInvoiceState = { document: null, status: null };

const designToolId = "0192f0c1-0029-768c-8adb-adbefc188d19";

const coffeeExceptedId = "0192f0c1-002a-7549-8811-8111b948c159";

const coffeeMissingId = "0192f0c1-0031-7ab6-8c3b-c3bb339364f8";

const archivedInvoiceId = "0192f0c1-0037-7a04-8ca7-ca71e8a2c121";

const unlinkedReceiptId = "0192f0c1-0038-7d36-85ce-5ceb83cb9775";

const mealsCategoryId = "0192f0c1-0011-79f9-8c9a-c9af5a7eff0d";

describe("invoice state on D1 bank lines", () => {
  it.effect(
    "gives every posted business payment the state Invoices shows and leaves income, transfers, excluded lines, tax and pending payments without one",
    () =>
      Effect.gen(function* testInvoiceStates() {
        const states = yield* invoiceStatesOfDemoBook;

        expect(states).toEqual({
          "0192f0c1-0027-7c11-8261-2619d29e6868": noInvoiceState,
          "0192f0c1-0028-7018-8357-3578945c907b": {
            document: archivedInvoiceId,
            status: "archived",
          },
          "0192f0c1-0029-768c-8adb-adbefc188d19": {
            document: null,
            status: "missing",
          },
          "0192f0c1-002a-7549-8811-8111b948c159": {
            document: null,
            status: "excepted",
          },
          "0192f0c1-002b-79a6-8b1a-b1ab7e790030": {
            document: null,
            status: "missing",
          },
          "0192f0c1-002c-7e06-8db2-db29cc906e10": noInvoiceState,
          "0192f0c1-002d-72a8-8fd3-fd3ae1482dc5": noInvoiceState,
          "0192f0c1-002e-70b6-8abf-abfcf0a3117a": noInvoiceState,
          "0192f0c1-002f-7574-8f47-f477afee2375": noInvoiceState,
          "0192f0c1-0030-7085-8d2f-d2f021323f32": noInvoiceState,
          "0192f0c1-0031-7ab6-8c3b-c3bb339364f8": {
            document: null,
            status: "missing",
          },
          "0192f0c1-0032-754e-8db8-db8922229d3c": noInvoiceState,
        });
      }).pipe(Effect.provide(demoD1Layer()))
  );

  it.effect(
    "a linked document not yet archived to Drive reads as attached and names the document to open",
    () =>
      Effect.gen(function* testAttachedInvoice() {
        yield* runSql(LINK_DOCUMENT_SQL, [designToolId, unlinkedReceiptId]);

        const states = yield* invoiceStatesOfDemoBook;

        expect(states[designToolId]).toEqual({
          document: unlinkedReceiptId,
          status: "attached",
        });
      }).pipe(Effect.provide(demoD1Layer()))
  );

  it.effect(
    "personal spend and a personal book never ask for an invoice, so their rows stay free of invoice badges",
    () =>
      Effect.gen(function* testPersonalLines() {
        yield* runSql(PERSONAL_CATEGORY_SQL, [mealsCategoryId]);

        const personalSpend = yield* invoiceStatesOfDemoBook;

        expect(personalSpend[coffeeExceptedId]).toEqual(noInvoiceState);
        expect(personalSpend[coffeeMissingId]).toEqual(noInvoiceState);
        expect(personalSpend[designToolId]?.status).toBe("missing");

        yield* runSql(PERSONAL_PROFILE_SQL, [demoProfileId]);

        const personalBook = Object.values(yield* invoiceStatesOfDemoBook);

        expect(personalBook).toHaveLength(12);

        for (const state of personalBook) {
          expect(state).toEqual(noInvoiceState);
        }
      }).pipe(Effect.provide(demoD1Layer()))
  );

  it.effect(
    "a payment marked private stops asking for an invoice, and one marked business asks again even inside a personal category",
    () =>
      Effect.gen(function* testSpendingOverride() {
        yield* runSql(PERSONAL_CATEGORY_SQL, [mealsCategoryId]);
        yield* runSql(SPENDING_OVERRIDE_SQL, ["personal", designToolId]);
        yield* runSql(SPENDING_OVERRIDE_SQL, ["business", coffeeMissingId]);

        const states = yield* invoiceStatesOfDemoBook;

        expect(states[designToolId]).toEqual(noInvoiceState);
        expect(states[coffeeMissingId]).toEqual({
          document: null,
          status: "missing",
        });
        expect(states[coffeeExceptedId]).toEqual(noInvoiceState);

        const lines = yield* demoBookLines;

        const overrides = Object.fromEntries(
          lines.map((line) => [line.id, line.spendingOverride ?? null])
        );

        expect(overrides[designToolId]).toBe("personal");
        expect(overrides[coffeeMissingId]).toBe("business");
        expect(overrides[coffeeExceptedId]).toBeNull();
      }).pipe(Effect.provide(demoD1Layer()))
  );
});

describe("d1BankLineStoreLayer against migrated demo D1 schema", () => {
  it.effect(
    "lists all 12 demo lines, edits note and category, and persists review state",
    () =>
      Effect.gen(function* testBankLinesRoundTrip() {
        const emptySearch = yield* Schema.decodeEffect(SearchTextSchema)("");

        const initial = yield* listBankLines.handler({
          cursor: Option.none(),
          filter: {
            account: Option.none(),
            amount: Option.none(),
            category: CategoryFilterSchema.cases.Any.make({}),
            direction: Option.none(),
            occurred: Option.none(),
            review: ReviewFilterSchema.cases.Any.make({}),
          },
          limit: 50,
          profileId: demoProfileId,
          search: emptySearch,
        });

        expect(initial.lines).toHaveLength(12);

        const coffeeLineId = yield* Schema.decodeEffect(BankLineIdSchema)(
          "0192f0c1-0031-7ab6-8c3b-c3bb339364f8"
        );

        const mealsCategory = yield* Schema.decodeEffect(CategoryIdSchema)(
          "0192f0c1-0011-79f9-8c9a-c9af5a7eff0d"
        );

        const reviewed = yield* reviewBankLine.handler({
          lineId: coffeeLineId,
          profileId: demoProfileId,
        });

        expect(Predicate.isTagged(reviewed.review, "Reviewed")).toBe(true);

        const edited = yield* editBankLine.handler({
          category: CategoryChangeSchema.cases.Assigned.make({
            categoryId: mealsCategory,
          }),
          lineId: coffeeLineId,
          note: NoteChangeSchema.cases.Set.make({ text: "Saved in D1" }),
          profileId: demoProfileId,
        });

        expect(edited.note).toBe("Saved in D1");

        const search =
          yield* Schema.decodeEffect(SearchTextSchema)("Team breakfast");

        const reread = yield* listBankLines.handler({
          cursor: Option.none(),
          filter: {
            account: Option.none(),
            amount: Option.none(),
            category: CategoryFilterSchema.cases.Any.make({}),
            direction: Option.none(),
            occurred: Option.none(),
            review: ReviewFilterSchema.cases.Reviewed.make({}),
          },
          limit: 10,
          profileId: demoProfileId,
          search,
        });

        expect(reread.lines).toHaveLength(1);
        expect(reread.lines[0]?.note).toBe("Saved in D1");
        expect(
          reread.lines[0] !== undefined &&
            Predicate.isTagged(reread.lines[0].review, "Reviewed")
        ).toBe(true);
      }).pipe(Effect.provide(demoD1Layer()))
  );

  it.effect(
    "clears category without violating D1 categorization CHECK constraints",
    () =>
      Effect.gen(function* testClearCategory() {
        const lineId = yield* Schema.decodeEffect(BankLineIdSchema)(
          "0192f0c1-0028-7018-8357-3578945c907b"
        );

        const cleared = yield* editBankLine.handler({
          category: CategoryChangeSchema.cases.Cleared.make({}),
          lineId,
          note: NoteChangeSchema.cases.Unchanged.make({}),
          profileId: demoProfileId,
        });

        expect(Option.isNone(cleared.category)).toBe(true);
      }).pipe(Effect.provide(demoD1Layer()))
  );
});

const parityLayer = () =>
  Layer.mergeAll(
    d1BankLineStoreLayer.pipe(Layer.provideMerge(openDemoSqliteLayer())),
    Layer.succeed(CurrentPerson, demoPerson)
  );

const decode = Schema.decodeSync;

const anyFilter: BankLineFilter = {
  account: Option.none(),
  amount: Option.none(),
  category: CategoryFilterSchema.cases.Any.make({}),
  direction: Option.none(),
  occurred: Option.none(),
  review: ReviewFilterSchema.cases.Any.make({}),
};

const requestOf = (
  filter: Partial<BankLineFilter>,
  search = "",
  limit = 2
): ListBankLinesRequest => ({
  cursor: Option.none(),
  filter: { ...anyFilter, ...filter },
  limit,
  profileId: demoProfileId,
  search,
});

const TIE_SQL = "UPDATE transactions SET occurred_at = ? WHERE id = ?";

const MOVE_ACCOUNT_SQL =
  "UPDATE transactions SET provider_account_id = ? WHERE id = ?";

const tiedAt = 1_754_298_000_000;

const tiedLineIds = [
  "0192f0c1-0029-768c-8adb-adbefc188d19",
  "0192f0c1-002e-70b6-8abf-abfcf0a3117a",
  "0192f0c1-002f-7574-8f47-f477afee2375",
  "0192f0c1-0030-7085-8d2f-d2f021323f32",
  "0192f0c1-0031-7ab6-8c3b-c3bb339364f8",
];

const brokerAccountId = "0192f0c1-0007-7058-803d-03d3e50ee168";

const brokerLineIds = [
  "0192f0c1-002b-79a6-8b1a-b1ab7e790030",
  "0192f0c1-0031-7ab6-8c3b-c3bb339364f8",
];

const arrangeBook = Effect.gen(function* arrangeDemoBook() {
  for (const lineId of tiedLineIds) {
    yield* runSql(TIE_SQL, [tiedAt, lineId]);
  }

  for (const lineId of brokerLineIds) {
    yield* runSql(MOVE_ACCOUNT_SQL, [brokerAccountId, lineId]);
  }
});

interface ParityStores {
  readonly fast: BankLineStore["Service"];
  readonly fastReads: Ref.Ref<number>;
  readonly whole: BankLineStore["Service"];
  readonly wholeReads: Ref.Ref<number>;
}

const countingLines =
  (store: BankLineStore["Service"], reads: Ref.Ref<number>) =>
  (profileId: ProfileId) =>
    Effect.gen(function* countLineRead() {
      yield* Ref.update(reads, (count) => count + 1);

      return yield* store.lines(profileId);
    });

const parityStores = Effect.gen(function* makeParityStores() {
  const store = yield* BankLineStore;
  const fastReads = yield* Ref.make(0);
  const wholeReads = yield* Ref.make(0);
  const { categories, commit, patch, studio } = store;

  const stores: ParityStores = {
    fast: { ...store, lines: countingLines(store, fastReads) },
    fastReads,
    whole: {
      categories,
      commit,
      lines: countingLines(store, wholeReads),
      patch,
      studio,
    },
    wholeReads,
  };

  return stores;
});

const serviceOver = (store: BankLineStore["Service"]) =>
  BankLineService.layer.pipe(
    Layer.provide(Layer.succeed(BankLineStore, store))
  );

const listWith = (
  store: BankLineStore["Service"],
  request: ListBankLinesRequest
) => Effect.provide(listBankLines.handler(request), serviceOver(store));

const samePage = (stores: ParityStores, request: ListBankLinesRequest) =>
  Effect.gen(function* compareOnePage() {
    const fast = yield* listWith(stores.fast, request);
    const whole = yield* listWith(stores.whole, request);

    expect(fast).toEqual(whole);

    return fast;
  });

const MAX_PAGES = 20;

const walkPages = (stores: ParityStores, first: ListBankLinesRequest) =>
  Effect.gen(function* compareEveryPage() {
    const pages: BankLinePage[] = [];
    let { cursor } = first;

    do {
      const page = yield* samePage(stores, { ...first, cursor });

      pages.push(page);
      cursor = page.next;
    } while (Option.isSome(cursor) && pages.length < MAX_PAGES);

    return pages;
  });

const outgoingOnly: Partial<BankLineFilter> = {
  direction: Option.some(decode(DirectionSchema)("out")),
};

interface FilterCase {
  readonly filter: Partial<BankLineFilter>;
  readonly total: number;
}

const filterCases: readonly FilterCase[] = [
  {
    filter: {
      account: Option.some(decode(ProviderAccountIdSchema)(brokerAccountId)),
    },
    total: 2,
  },
  {
    filter: {
      amount: Option.some(
        decode(AmountRangeSchema)({ currency: "EUR", max: 100_000, min: 3000 })
      ),
    },
    total: 6,
  },
  {
    filter: { category: CategoryFilterSchema.cases.Uncategorised.make({}) },
    total: 5,
  },
  {
    filter: {
      category: CategoryFilterSchema.cases.Of.make({
        categoryId: decode(CategoryIdSchema)(mealsCategoryId),
      }),
    },
    total: 2,
  },
  { filter: outgoingOnly, total: 8 },
  {
    filter: {
      occurred: Option.some(
        decode(OccurredRangeSchema)({ from: 1_746_781_200_000, to: tiedAt })
      ),
    },
    total: 8,
  },
  { filter: { review: ReviewFilterSchema.cases.Awaiting.make({}) }, total: 7 },
  { filter: { review: ReviewFilterSchema.cases.Reviewed.make({}) }, total: 5 },
];

describe("listBankLines pages straight from D1 SQL", () => {
  it.effect(
    "walks the whole book page by page exactly like the whole-book read, breaks same-moment ties by id, and never loads every line",
    () =>
      Effect.gen(function* testUnfilteredWalk() {
        yield* arrangeBook;

        const stores = yield* parityStores;

        expect(stores.fast.page).toBeDefined();

        const pages = yield* walkPages(stores, requestOf({}));

        const ids = pages.flatMap((page) => page.lines.map((line) => line.id));
        const tiedOrder = ids.filter((id) => tiedLineIds.includes(id));

        expect(pages).toHaveLength(6);
        expect(new Set(ids).size).toBe(12);
        expect(pages.every((page) => page.total === 12)).toBe(true);
        expect(tiedOrder).toEqual(tiedLineIds);
        expect(yield* Ref.get(stores.fastReads)).toBe(0);
        expect(yield* Ref.get(stores.wholeReads)).toBe(pages.length);
      }).pipe(Effect.provide(parityLayer()))
  );

  it.effect(
    "every filter narrows in SQL to the same lines, totals and cursors as the whole-book read",
    () =>
      Effect.gen(function* testFilterParity() {
        yield* arrangeBook;

        const stores = yield* parityStores;

        for (const { filter, total } of filterCases) {
          const pages = yield* walkPages(stores, requestOf(filter));

          expect(pages.at(0)?.total).toBe(total);
        }

        expect(yield* Ref.get(stores.fastReads)).toBe(0);
      }).pipe(Effect.provide(parityLayer()))
  );

  it.effect(
    "search still matches statement text after SQL narrows by filter, with the same pages as the whole-book read",
    () =>
      Effect.gen(function* testSearchParity() {
        yield* arrangeBook;

        const stores = yield* parityStores;

        const coffee = yield* walkPages(stores, requestOf({}, "coffee", 1));

        expect(coffee.length).toBeGreaterThan(1);

        const reviewedCoffee = yield* walkPages(
          stores,
          requestOf(
            { review: ReviewFilterSchema.cases.Reviewed.make({}) },
            " COFFEE ",
            1
          )
        );

        const coffeeTotal = coffee.at(0)?.total ?? 0;

        expect(reviewedCoffee.at(0)?.total).toBeGreaterThan(0);
        expect(reviewedCoffee.at(0)?.total).toBeLessThan(coffeeTotal);

        const lunch = yield* walkPages(
          stores,
          requestOf(outgoingOnly, "lunch")
        );

        expect(lunch.at(0)?.total).toBeGreaterThan(0);
        expect(yield* Ref.get(stores.fastReads)).toBe(0);
      }).pipe(Effect.provide(parityLayer()))
  );

  it.effect(
    "a cursor carried into a different filter fails the same way on both paths",
    () =>
      Effect.gen(function* testCursorMismatch() {
        const stores = yield* parityStores;

        const outgoing = yield* samePage(stores, requestOf(outgoingOnly));

        expect(Option.isSome(outgoing.next)).toBe(true);

        const incomingDirection =
          yield* Schema.decodeEffect(DirectionSchema)("in");

        const incoming = requestOf({
          direction: Option.some(incomingDirection),
        });

        const moved = { ...incoming, cursor: outgoing.next };

        const fastError = yield* Effect.flip(listWith(stores.fast, moved));
        const wholeError = yield* Effect.flip(listWith(stores.whole, moved));

        const mismatch = Predicate.isTagged(fastError, "CursorFilterMismatch");

        expect(mismatch).toBe(true);
        expect(fastError).toEqual(wholeError);
      }).pipe(Effect.provide(parityLayer()))
  );
});
