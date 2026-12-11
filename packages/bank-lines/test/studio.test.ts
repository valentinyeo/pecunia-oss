import { describe, expect, it } from "@effect/vitest";
import { CurrentPerson, PersonSchema } from "@pecunia/access";
import { openDemoSqliteLayer } from "@pecunia/database/node-sqlite";
import { SqliteClient } from "@pecunia/database/sqlite-client";
import { Effect, Layer, Option, Predicate, Schema } from "effect";

import {
  acceptAllSuggestions,
  categorizeAndRemember,
  deleteAlias,
  deleteRule,
  listBankLines,
  readCategorizationStudio,
  reapplyRules,
  reassignVendorCategory,
  saveAlias,
  saveCategory,
  saveRule,
} from "../src/capabilities.js";
import { d1BankLineStoreLayer } from "../src/d1.js";
import {
  demoBankLines,
  demoCategories,
  demoPerson,
  demoProfileId,
} from "../src/demo.js";
import { memoryBankLineStoreLayer } from "../src/memory.js";
import {
  AliasIdSchema,
  BankLineIdSchema,
  CategoryFilterSchema,
  CategoryIdSchema,
  ReviewFilterSchema,
  RuleIdSchema,
  SearchTextSchema,
} from "../src/model.js";
import type { BankLine, BankLineId, SaveRuleRequest } from "../src/model.js";
import { BankLineService } from "../src/service.js";

type RuleBase = Omit<SaveRuleRequest, "categoryId" | "kind" | "pattern">;

const lineId = Schema.decodeSync(BankLineIdSchema);

const categoryId = Schema.decodeSync(CategoryIdSchema);

const ruleId = Schema.decodeSync(RuleIdSchema);

const meals = categoryId("0192f0c1-0011-79f9-8c9a-c9af5a7eff0d");

const cloud = categoryId("0192f0c1-000e-7d8a-8a87-a87dd2b6c1ba");

const software = categoryId("0192f0c1-000d-75e9-8fd7-fd7e43c901ee");

const cloudRule = ruleId("0192f0c1-0015-727a-8b92-b929ac9448a7");

const refundRule = ruleId("0192f0c1-0017-72f6-81cb-1cbeb192e0d9");

const taxRule = ruleId("0192f0c1-001b-78c0-80c7-0c76dc083c34");

const suggestedCoffee = lineId("0192f0c1-0031-7ab6-8c3b-c3bb339364f8");

const hostedLine = lineId("0192f0c1-0028-7018-8357-3578945c907b");

const pendingHostedLine = lineId("0192f0c1-0032-754e-8db8-db8922229d3c");

const refundedLine = lineId("0192f0c1-0030-7085-8d2f-d2f021323f32");

const demoAccount = "0192f0c1-0006-7b7b-8ffd-ffde623dd8df";

const viewerPerson = Schema.decodeSync(PersonSchema)({
  email: "finance@example.com",
  memberships: [{ profileId: demoProfileId, role: "viewer" }],
  personId: "person-viewer",
});

const strangerPerson = Schema.decodeSync(PersonSchema)({
  email: "stranger@example.com",
  memberships: [],
  personId: "person-stranger",
});

const demoStudioLayer = () =>
  Layer.mergeAll(
    BankLineService.layer.pipe(
      Layer.provide(d1BankLineStoreLayer),
      Layer.provideMerge(openDemoSqliteLayer())
    ),
    Layer.succeed(CurrentPerson, demoPerson)
  );

const LineStateSchema = Schema.Struct({
  applied_rule_id: Schema.NullOr(Schema.String),
  categorization: Schema.String,
  category_id: Schema.NullOr(Schema.String),
  classification: Schema.String,
});

const lineStateOf = (id: BankLineId) =>
  Effect.gen(function* readLineState() {
    const client = yield* SqliteClient;

    const rows = yield* client.query(
      "SELECT categorization, category_id, applied_rule_id, classification FROM transactions WHERE id = ?",
      [id],
      LineStateSchema
    );

    return rows.at(0);
  });

const insertSpend = (
  id: string,
  merchant: string,
  reference: string,
  occurredAt: number
) =>
  Effect.gen(function* insertSpendLine() {
    const client = yield* SqliteClient;

    yield* client.execute(
      "INSERT INTO transactions (id, profile_id, provider_account_id, external_id, status, direction, occurred_at, value_date, source_minor, source_currency, base_minor, base_currency, raw_merchant, raw_reference, raw_description, note, categorization, classification, created_at, updated_at) VALUES (?, ?, ?, ?, 'posted', 'out', ?, '2026-01-05', 1200, 'EUR', 1200, 'EUR', ?, ?, '', '', 'none', 'none', ?, ?)",
      [
        id,
        demoProfileId,
        demoAccount,
        `studio-${id}`,
        occurredAt,
        merchant,
        reference,
        occurredAt,
        occurredAt,
      ]
    );

    return lineId(id);
  });

const readStudio = readCategorizationStudio.handler({
  profileId: demoProfileId,
});

describe("categorization studio over the migrated demo D1 book", () => {
  it.effect(
    "lists the profile's categories, rules and aliases and puts only the suggested spend line in the inbox",
    () =>
      Effect.gen(function* studioOfDemo() {
        const studio = yield* readStudio;

        expect(studio.categories).toHaveLength(7);
        expect(studio.rules).toHaveLength(7);
        const payees = studio.aliases.map((alias) => alias.payeeName);

        expect(payees).toContain("Demo Coffee");

        expect(studio.inboxCounts).toStrictEqual({
          suggestedCount: 1,
          totalNeedsAction: 1,
          uncategorizedCount: 0,
        });

        expect(studio.inbox[0]?.id).toBe(suggestedCoffee);
        expect(studio.inbox[0]?.suggestedCategoryName).toBe("Meals");
        expect(studio.inbox[0]?.confidence).toBeNull();
      }).pipe(Effect.provide(demoStudioLayer()))
  );

  it.effect(
    "remembering a category confirms the line, adds one rule, and sorts only the lines whose merchant matches",
    () =>
      Effect.gen(function* rememberAndBackfill() {
        const first = yield* insertSpend(
          "0192f0c1-0900-7000-8000-000000000001",
          "Demo Bakery",
          "",
          1_767_000_000_000
        );

        const spaced = yield* insertSpend(
          "0192f0c1-0900-7000-8000-000000000002",
          "demo   BAKERY",
          "",
          1_767_000_100_000
        );

        const longer = yield* insertSpend(
          "0192f0c1-0900-7000-8000-000000000003",
          "Demo Bakery Market 22",
          "",
          1_767_000_200_000
        );

        const unrelated = yield* insertSpend(
          "0192f0c1-0900-7000-8000-000000000004",
          "Demo Garage",
          "",
          1_767_000_300_000
        );

        const before = yield* readStudio;

        const similar = new Map(
          before.inbox.map((item) => [item.id, item.similarUncategorizedCount])
        );

        expect(similar.get(first)).toBe(1);
        expect(similar.get(spaced)).toBe(1);
        expect(similar.get(longer)).toBe(0);
        expect(before.inboxCounts.uncategorizedCount).toBe(4);

        const result = yield* categorizeAndRemember.handler({
          bankLineId: first,
          categoryId: meals,
          createRule: true,
          matchPattern: null,
          profileId: demoProfileId,
        });

        expect(result.updatedLineId).toBe(first);
        expect(result.backfilledCount).toBe(2);
        expect(result.createdRuleId).not.toBeNull();

        const confirmed = yield* lineStateOf(first);
        const backfilled = yield* lineStateOf(longer);
        const untouched = yield* lineStateOf(unrelated);

        expect(confirmed?.categorization).toBe("confirmed");
        expect(confirmed?.applied_rule_id).toBeNull();
        expect(backfilled?.categorization).toBe("applied");
        expect(backfilled?.category_id).toBe(meals);
        expect(backfilled?.applied_rule_id).toBe(result.createdRuleId);
        expect(untouched?.categorization).toBe("none");

        const after = yield* readStudio;

        const remembered = after.rules.find(
          (rule) => rule.id === result.createdRuleId
        );

        expect(after.rules).toHaveLength(8);
        expect(remembered?.pattern).toBe("Demo Bakery");
        expect(remembered?.priority).toBe(100);
        expect(remembered?.direction).toBe("out");
        expect(after.inboxCounts.uncategorizedCount).toBe(1);

        const again = yield* categorizeAndRemember.handler({
          bankLineId: first,
          categoryId: meals,
          createRule: true,
          matchPattern: "demo bakery",
          profileId: demoProfileId,
        });

        expect(again.createdRuleId).toBeNull();
        expect(again.backfilledCount).toBe(0);
        expect((yield* readStudio).rules).toHaveLength(8);
      }).pipe(Effect.provide(demoStudioLayer()))
  );

  it.effect(
    "a viewer reads the studio but every write is refused and stores nothing",
    () =>
      Effect.gen(function* viewerIsReadOnly() {
        const studio = yield* readStudio;

        expect(studio.inboxCounts.totalNeedsAction).toBe(1);

        const refusals = [
          yield* categorizeAndRemember
            .handler({
              bankLineId: suggestedCoffee,
              categoryId: meals,
              createRule: true,
              matchPattern: null,
              profileId: demoProfileId,
            })
            .pipe(Effect.flip),
          yield* reassignVendorCategory
            .handler({
              categoryId: software,
              profileId: demoProfileId,
              vendor: "Demo Coffee",
            })
            .pipe(Effect.flip),
          yield* acceptAllSuggestions
            .handler({ profileId: demoProfileId })
            .pipe(Effect.flip),
          yield* reapplyRules
            .handler({ profileId: demoProfileId })
            .pipe(Effect.flip),
          yield* deleteRule
            .handler({ profileId: demoProfileId, ruleId: cloudRule })
            .pipe(Effect.flip),
        ];

        for (const refusal of refusals) {
          expect(Predicate.isTagged(refusal, "Forbidden")).toBe(true);
        }

        const state = yield* lineStateOf(suggestedCoffee);

        expect(state?.categorization).toBe("suggested");
      }).pipe(
        Effect.provideService(CurrentPerson, viewerPerson),
        Effect.provide(demoStudioLayer())
      )
  );

  it.effect(
    "moving a vendor confirms every past outgoing line in the new category, even one confirmed elsewhere, and outranks the rule that sorted it wrongly so later lines follow",
    () =>
      Effect.gen(function* moveVendor() {
        const base: RuleBase = {
          direction: "out",
          enabled: true,
          matchField: "merchant",
          matchType: "contains",
          priority: 500,
          profileId: demoProfileId,
          ruleId: null,
        };

        const wrongRule = yield* saveRule.handler({
          ...base,
          categoryId: meals,
          kind: "categorize",
          pattern: "Cloud Hosting",
        });

        const uncategorised = yield* insertSpend(
          "0192f0c1-0900-7000-8000-000000000021",
          "DEMO CLOUD HOSTING EU",
          "",
          1_767_200_000_000
        );

        expect((yield* lineStateOf(hostedLine))?.categorization).toBe(
          "applied"
        );

        expect((yield* lineStateOf(pendingHostedLine))?.category_id).toBe(
          cloud
        );

        const rulesBefore = (yield* readStudio).rules.length;

        const result = yield* reassignVendorCategory.handler({
          categoryId: software,
          profileId: demoProfileId,
          vendor: "Demo Cloud Hosting",
        });

        expect(result.movedCount).toBe(3);

        for (const id of [hostedLine, pendingHostedLine, uncategorised]) {
          const state = yield* lineStateOf(id);

          expect(state?.categorization).toBe("confirmed");
          expect(state?.category_id).toBe(software);
          expect(state?.applied_rule_id).toBeNull();
        }

        expect((yield* lineStateOf(suggestedCoffee))?.categorization).toBe(
          "suggested"
        );

        const studio = yield* readStudio;
        const saved = studio.rules.find((rule) => rule.id === result.ruleId);

        expect(studio.rules).toHaveLength(rulesBefore + 1);
        expect(saved?.categoryId).toBe(software);
        expect(saved?.pattern).toBe("Demo Cloud Hosting");
        expect(saved?.direction).toBe("out");
        expect(saved?.priority).toBeGreaterThan(wrongRule.priority);

        const later = yield* insertSpend(
          "0192f0c1-0900-7000-8000-000000000022",
          "Demo Cloud Hosting Q1",
          "",
          1_767_300_000_000
        );

        yield* reapplyRules.handler({ profileId: demoProfileId });

        const laterState = yield* lineStateOf(later);

        expect(laterState?.category_id).toBe(software);
        expect(laterState?.applied_rule_id).toBe(result.ruleId);

        const again = yield* reassignVendorCategory.handler({
          categoryId: software,
          profileId: demoProfileId,
          vendor: "demo  cloud hosting",
        });

        expect(again.ruleId).toBe(result.ruleId);
        expect(again.movedCount).toBe(1);
        expect((yield* readStudio).rules).toHaveLength(rulesBefore + 1);
      }).pipe(Effect.provide(demoStudioLayer()))
  );

  it.effect(
    "moving a merged vendor card moves every descriptor variant it shows and leaves a different brand alone",
    () =>
      Effect.gen(function* moveMergedVendor() {
        const shopping = [
          yield* insertSpend(
            "0192f0c1-0900-7000-8000-000000000031",
            "AMAZON* 1A2B3C",
            "",
            1_767_200_000_000
          ),
          yield* insertSpend(
            "0192f0c1-0900-7000-8000-000000000032",
            "Amazon UK",
            "",
            1_767_200_100_000
          ),
          yield* insertSpend(
            "0192f0c1-0900-7000-8000-000000000033",
            "Amazon.uk",
            "",
            1_767_200_200_000
          ),
        ];

        const cloudSpend = yield* insertSpend(
          "0192f0c1-0900-7000-8000-000000000034",
          "Amazon Web Services",
          "",
          1_767_200_300_000
        );

        const social = yield* insertSpend(
          "0192f0c1-0900-7000-8000-000000000035",
          "X.com - Paid Features",
          "",
          1_767_200_400_000
        );

        const amazon = yield* reassignVendorCategory.handler({
          categoryId: software,
          profileId: demoProfileId,
          vendor: "Amazon",
        });

        expect(amazon.movedCount).toBe(3);

        for (const id of shopping) {
          expect((yield* lineStateOf(id))?.category_id).toBe(software);
        }

        expect((yield* lineStateOf(cloudSpend))?.categorization).toBe("none");

        const aws = yield* reassignVendorCategory.handler({
          categoryId: cloud,
          profileId: demoProfileId,
          vendor: "AWS",
        });

        expect(aws.movedCount).toBe(1);
        expect((yield* lineStateOf(cloudSpend))?.category_id).toBe(cloud);

        const twitter = yield* reassignVendorCategory.handler({
          categoryId: software,
          profileId: demoProfileId,
          vendor: "X (Twitter)",
        });

        const studio = yield* readStudio;
        const saved = studio.rules.find((rule) => rule.id === twitter.ruleId);

        expect(twitter.movedCount).toBe(1);
        expect((yield* lineStateOf(social))?.category_id).toBe(software);
        expect(saved?.pattern).toBe("X.com - Paid Features");
      }).pipe(Effect.provide(demoStudioLayer()))
  );

  it.effect(
    "moving a vendor refuses text no outgoing line carries, a category the profile does not own, and a person outside the profile",
    () =>
      Effect.gen(function* refuseVendorMoves() {
        const unknownVendor = yield* reassignVendorCategory
          .handler({
            categoryId: software,
            profileId: demoProfileId,
            vendor: "Unknown vendor",
          })
          .pipe(Effect.flip);

        expect(Predicate.isTagged(unknownVendor, "StudioInputRejected")).toBe(
          true
        );

        const foreignCategory = yield* reassignVendorCategory
          .handler({
            categoryId: categoryId("0192f0c1-0999-7000-8000-000000000999"),
            profileId: demoProfileId,
            vendor: "Demo Coffee",
          })
          .pipe(Effect.flip);

        expect(Predicate.isTagged(foreignCategory, "UnknownCategory")).toBe(
          true
        );

        const stranger = yield* reassignVendorCategory
          .handler({
            categoryId: software,
            profileId: demoProfileId,
            vendor: "Demo Coffee",
          })
          .pipe(
            Effect.provideService(CurrentPerson, strangerPerson),
            Effect.flip
          );

        expect(Predicate.isTagged(stranger, "Forbidden")).toBe(true);

        const studio = yield* readStudio;

        expect(studio.rules).toHaveLength(7);
        expect((yield* lineStateOf(suggestedCoffee))?.categorization).toBe(
          "suggested"
        );
      }).pipe(Effect.provide(demoStudioLayer()))
  );

  it.effect("accepting all suggestions confirms each suggested line once", () =>
    Effect.gen(function* acceptSuggestions() {
      const first = yield* acceptAllSuggestions.handler({
        profileId: demoProfileId,
      });

      const second = yield* acceptAllSuggestions.handler({
        profileId: demoProfileId,
      });

      expect(first.acceptedCount).toBe(1);
      expect(second.acceptedCount).toBe(0);

      const state = yield* lineStateOf(suggestedCoffee);

      expect(state?.categorization).toBe("confirmed");
      expect(state?.category_id).toBe(meals);
      expect((yield* readStudio).inbox).toHaveLength(0);
    }).pipe(Effect.provide(demoStudioLayer()))
  );

  it.effect(
    "reapplying rules sorts new lines once, never touches a confirmed category, and is idempotent",
    () =>
      Effect.gen(function* reapply() {
        const hosted = yield* insertSpend(
          "0192f0c1-0900-7000-8000-000000000011",
          "DEMO CLOUD HOSTING EU",
          "",
          1_767_100_000_000
        );

        const internal = yield* insertSpend(
          "0192f0c1-0900-7000-8000-000000000012",
          "Demo Mover",
          "REF 0000-77",
          1_767_100_100_000
        );

        const first = yield* reapplyRules.handler({ profileId: demoProfileId });

        const second = yield* reapplyRules.handler({
          profileId: demoProfileId,
        });

        expect(first.matchedCount).toBe(2);
        expect(second.matchedCount).toBe(0);

        const hostedState = yield* lineStateOf(hosted);
        const internalState = yield* lineStateOf(internal);
        const suggested = yield* lineStateOf(suggestedCoffee);

        expect(hostedState?.category_id).toBe(cloud);
        expect(hostedState?.applied_rule_id).toBe(cloudRule);
        expect(internalState?.classification).toBe("excluded");
        expect(internalState?.categorization).toBe("none");
        expect(suggested?.categorization).toBe("suggested");
      }).pipe(Effect.provide(demoStudioLayer()))
  );

  it.effect(
    "saving rules checks the target, refuses a duplicate match, and keeps a tax rule's obligation on edit",
    () =>
      Effect.gen(function* saveRules() {
        const base: RuleBase = {
          direction: "any",
          enabled: true,
          matchField: "merchant",
          matchType: "contains",
          priority: 5,
          profileId: demoProfileId,
          ruleId: null,
        };

        const excluded = yield* saveRule.handler({
          ...base,
          categoryId: null,
          kind: "exclude",
          pattern: "Demo Casino",
        });

        expect(excluded.kind).toBe("exclude");

        const missingCategory = yield* saveRule
          .handler({
            ...base,
            categoryId: null,
            kind: "categorize",
            pattern: "Demo Books",
          })
          .pipe(Effect.flip);

        const newTax = yield* saveRule
          .handler({
            ...base,
            categoryId: null,
            kind: "tax_payment",
            pattern: "Demo Duty",
          })
          .pipe(Effect.flip);

        const duplicate = yield* saveRule
          .handler({
            ...base,
            categoryId: null,
            kind: "exclude",
            pattern: "Demo Casino",
          })
          .pipe(Effect.flip);

        for (const failure of [missingCategory, newTax, duplicate]) {
          expect(Predicate.isTagged(failure, "StudioInputRejected")).toBe(true);
        }

        const paused = yield* saveRule.handler({
          ...base,
          categoryId: null,
          kind: "tax_payment",
          matchField: "reference",
          enabled: false,
          pattern: "TAX",
          priority: 10,
          ruleId: taxRule,
        });

        expect(paused.enabled).toBe(false);
        expect(paused.kind).toBe("tax_payment");

        const unknown = yield* saveRule
          .handler({
            ...base,
            categoryId: null,
            kind: "exclude",
            pattern: "Demo Nothing",
            ruleId: ruleId("rule-missing"),
          })
          .pipe(Effect.flip);

        expect(Predicate.isTagged(unknown, "UnknownRule")).toBe(true);
      }).pipe(Effect.provide(demoStudioLayer()))
  );

  it.effect(
    "deleting a rule keeps its categories as confirmed and unclassifies its lines",
    () =>
      Effect.gen(function* deleteRules() {
        const cloudDeleted = yield* deleteRule.handler({
          profileId: demoProfileId,
          ruleId: cloudRule,
        });

        const refundDeleted = yield* deleteRule.handler({
          profileId: demoProfileId,
          ruleId: refundRule,
        });

        const repeat = yield* deleteRule.handler({
          profileId: demoProfileId,
          ruleId: cloudRule,
        });

        expect([cloudDeleted, refundDeleted, repeat]).toStrictEqual([
          { deleted: true },
          { deleted: true },
          { deleted: false },
        ]);

        const hosted = yield* lineStateOf(hostedLine);
        const refunded = yield* lineStateOf(refundedLine);

        expect(hosted?.categorization).toBe("confirmed");
        expect(hosted?.category_id).toBe(cloud);
        expect(refunded?.classification).toBe("none");
        expect((yield* readStudio).rules).toHaveLength(5);
      }).pipe(Effect.provide(demoStudioLayer()))
  );

  it.effect("saving categories refuses a taken name and a parent loop", () =>
    Effect.gen(function* saveCategories() {
      const groceries = yield* saveCategory.handler({
        archived: false,
        categoryId: null,
        color: null,
        name: "Groceries",
        parentId: null,
        profileId: demoProfileId,
        spendingType: "personal",
      });

      expect(groceries.color).toBe("ink");

      const taken = yield* saveCategory
        .handler({
          archived: false,
          categoryId: null,
          color: null,
          name: "groceries",
          parentId: null,
          profileId: demoProfileId,
          spendingType: "personal",
        })
        .pipe(Effect.flip);

      const loop = yield* saveCategory
        .handler({
          archived: false,
          categoryId: software,
          color: null,
          name: "Software",
          parentId: cloud,
          profileId: demoProfileId,
          spendingType: "business",
        })
        .pipe(Effect.flip);

      expect(Predicate.isTagged(taken, "StudioInputRejected")).toBe(true);
      expect(Predicate.isTagged(loop, "StudioInputRejected")).toBe(true);

      const archived = yield* saveCategory.handler({
        archived: true,
        categoryId: groceries.id,
        color: null,
        name: "Groceries",
        parentId: null,
        profileId: demoProfileId,
        spendingType: "mixed",
      });

      expect(archived.archived).toBe(true);
      expect(archived.spendingType).toBe("mixed");
    }).pipe(Effect.provide(demoStudioLayer()))
  );

  it.effect(
    "saving aliases reuses a payee by name and refuses a duplicate match",
    () =>
      Effect.gen(function* saveAliases() {
        const first = yield* saveAlias.handler({
          aliasId: null,
          matchType: "contains",
          pattern: "BAKERY",
          payeeName: "Demo Bakery",
          profileId: demoProfileId,
        });

        const second = yield* saveAlias.handler({
          aliasId: null,
          matchType: "prefix",
          pattern: "DMO BKRY",
          payeeName: "demo bakery",
          profileId: demoProfileId,
        });

        expect(second.payeeId).toBe(first.payeeId);
        expect(second.payeeName).toBe("Demo Bakery");

        const duplicate = yield* saveAlias
          .handler({
            aliasId: null,
            matchType: "contains",
            pattern: "BAKERY",
            payeeName: "Demo Other",
            profileId: demoProfileId,
          })
          .pipe(Effect.flip);

        expect(Predicate.isTagged(duplicate, "StudioInputRejected")).toBe(true);

        const removed = yield* deleteAlias.handler({
          aliasId: first.id,
          profileId: demoProfileId,
        });

        const missingAliasId =
          yield* Schema.decodeEffect(AliasIdSchema)("alias-missing");

        const missing = yield* deleteAlias.handler({
          aliasId: missingAliasId,
          profileId: demoProfileId,
        });

        expect(removed.deleted).toBe(true);
        expect(missing.deleted).toBe(false);
        expect((yield* readStudio).aliases).toHaveLength(5);
      }).pipe(Effect.provide(demoStudioLayer()))
  );
});

const withoutCategory = (line: BankLine): BankLine => ({
  ...line,
  category: Option.none(),
});

const memoryLines = demoBankLines.map(withoutCategory);

const coffeeLines = memoryLines.filter(
  (line) =>
    line.raw.merchant === "Demo Coffee" &&
    line.direction === "out" &&
    line.status === "posted"
);

const memoryStudioLayer = Layer.mergeAll(
  BankLineService.layer.pipe(
    Layer.provide(
      memoryBankLineStoreLayer({
        categories: demoCategories,
        lines: memoryLines,
      })
    )
  ),
  Layer.succeed(CurrentPerson, demoPerson)
);

it.effect(
  "the memory store remembers a category the same way: one rule, matching lines sorted, the target reviewed",
  () =>
    Effect.gen(function* memoryRemember() {
      const [target, other] = coffeeLines;

      expect(other).toBeDefined();

      if (target === undefined || other === undefined) {
        return;
      }

      const result = yield* categorizeAndRemember.handler({
        bankLineId: target.id,
        categoryId: meals,
        createRule: true,
        matchPattern: null,
        profileId: demoProfileId,
      });

      expect(result.backfilledCount).toBe(1);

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
        search: yield* Schema.decodeEffect(SearchTextSchema)("Demo Coffee"),
      });

      const byId = new Map(page.lines.map((line) => [line.id, line]));
      const reviewed = byId.get(target.id);
      const sorted = byId.get(other.id);

      expect(reviewed?.category).toStrictEqual(Option.some(meals));
      expect(sorted?.category).toStrictEqual(Option.some(meals));
      expect(Predicate.isTagged(reviewed?.review, "Reviewed")).toBe(true);
      expect(Predicate.isTagged(sorted?.review, "Awaiting")).toBe(true);

      const studio = yield* readCategorizationStudio.handler({
        profileId: demoProfileId,
      });

      expect(studio.rules).toHaveLength(1);
      expect(studio.inbox.map((item) => item.id)).not.toContain(other.id);
    }).pipe(Effect.provide(memoryStudioLayer))
);
