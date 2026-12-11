#!/usr/bin/env node
import { Effect, Layer, Schema } from "effect";

import {
  CurrentPerson,
  PersonSchema,
} from "../../../../packages/access/dist/index.js";
import {
  acceptAllSuggestions,
  categorizeAndRemember,
  deleteAlias,
  deleteRule,
  readCategorizationStudio,
  reapplyRules,
  reassignVendorCategory,
  saveAlias,
  saveCategory,
  saveRule,
} from "../../../../packages/bank-lines/dist/capabilities.js";
import { d1BankLineStoreLayer } from "../../../../packages/bank-lines/dist/d1.js";
import {
  demoPerson,
  demoProfileId,
} from "../../../../packages/bank-lines/dist/demo.js";
import { CategoryIdSchema } from "../../../../packages/bank-lines/dist/model.js";
import { BankLineService } from "../../../../packages/bank-lines/dist/service.js";
import { BankLineStore } from "../../../../packages/bank-lines/dist/store.js";
import { openDemoSqliteLayer } from "../../../../packages/database/dist/node-sqlite.js";
import { SqliteClient } from "../../../../packages/database/dist/sqlite-client.js";
import { countingLayer, mutationRecorder } from "./lib/mutating-adapter.mjs";
import { observe } from "./lib/observation.mjs";

const recorder = mutationRecorder();

const store = countingLayer({
  layer: d1BankLineStoreLayer,
  mutations: ["commit", "patch"],
  recorder,
  service: BankLineStore,
});

const world = Layer.mergeAll(
  BankLineService.layer.pipe(Layer.provide(store)),
  Layer.succeed(CurrentPerson, demoPerson)
).pipe(Layer.provideMerge(openDemoSqliteLayer()));

const viewer = Schema.decodeSync(PersonSchema)({
  email: "finance@example.com",
  memberships: [{ profileId: demoProfileId, role: "viewer" }],
  personId: "person-viewer",
});

const meals = Schema.decodeSync(CategoryIdSchema)(
  "0192f0c1-0011-79f9-8c9a-c9af5a7eff0d"
);

const software = Schema.decodeSync(CategoryIdSchema)(
  "0192f0c1-000d-75e9-8fd7-fd7e43c901ee"
);

const demoAccount = "0192f0c1-0006-7b7b-8ffd-ffde623dd8df";

const spendLines = [
  ["0192f0c1-0900-7000-8000-000000000001", "Demo Bakery", 1_767_000_000_000],
  ["0192f0c1-0900-7000-8000-000000000002", "demo   BAKERY", 1_767_000_100_000],
  [
    "0192f0c1-0900-7000-8000-000000000003",
    "Demo Bakery Market 22",
    1_767_000_200_000,
  ],
  ["0192f0c1-0900-7000-8000-000000000004", "Demo Garage", 1_767_000_300_000],
];

const insertSpend = ([id, merchant, occurredAt]) =>
  Effect.gen(function* insertSpendLine() {
    const client = yield* SqliteClient;

    yield* client.execute(
      "INSERT INTO transactions (id, profile_id, provider_account_id, external_id, status, direction, occurred_at, value_date, source_minor, source_currency, base_minor, base_currency, raw_merchant, raw_reference, raw_description, note, categorization, classification, created_at, updated_at) VALUES (?, ?, ?, ?, 'posted', 'out', ?, '2026-01-05', 1200, 'EUR', 1200, 'EUR', ?, '', '', '', 'none', 'none', ?, ?)",
      [
        id,
        demoProfileId,
        demoAccount,
        `studio-${id}`,
        occurredAt,
        merchant,
        occurredAt,
        occurredAt,
      ]
    );
  });

const request = { profileId: demoProfileId };

const studioText = (studio) =>
  `categories=${studio.categories.length} rules=${studio.rules.length} aliases=${studio.aliases.length} suggested=${studio.inboxCounts.suggestedCount} uncategorized=${studio.inboxCounts.uncategorizedCount} total=${studio.inboxCounts.totalNeedsAction}`;

const readBack = (id) =>
  Effect.gen(function* readStudioBack() {
    const studio = yield* readCategorizationStudio.handler(request);

    return observe({
      id,
      operation: "readCategorizationStudio",
      value: studioText(studio),
    });
  });

const observations = await Effect.runPromise(
  Effect.gen(function* driveStudio() {
    const before = yield* readCategorizationStudio.handler(request);

    const emitted = [
      observe({
        id: "studio-reads-the-demo-book",
        value: `${studioText(before)} top=${before.inbox[0]?.suggestedCategoryName ?? "none"}`,
      }),
    ];

    const refused = yield* categorizeAndRemember
      .handler({
        bankLineId: before.inbox[0]?.id,
        categoryId: meals,
        createRule: true,
        matchPattern: null,
        profileId: demoProfileId,
      })
      .pipe(Effect.flip, Effect.provideService(CurrentPerson, viewer));

    emitted.push(
      observe({ id: "studio-refuses-a-viewer", value: refused._tag }),
      yield* readBack("studio-viewer-stores-nothing")
    );

    for (const line of spendLines) {
      yield* insertSpend(line);
    }

    const remembered = yield* categorizeAndRemember.handler({
      bankLineId: spendLines[0][0],
      categoryId: meals,
      createRule: true,
      matchPattern: null,
      profileId: demoProfileId,
    });

    emitted.push(
      observe({
        id: "studio-remembers-and-backfills",
        value: `updated=${remembered.updatedLineId === spendLines[0][0]} backfilled=${remembered.backfilledCount} created=${remembered.createdRuleId !== null}`,
      }),
      yield* readBack("studio-remember-reads-back")
    );

    const accepted = yield* acceptAllSuggestions.handler(request);

    emitted.push(
      observe({
        id: "studio-accepts-suggestions",
        value: `accepted=${accepted.acceptedCount}`,
      }),
      yield* readBack("studio-accept-reads-back")
    );

    const exclusion = yield* saveRule.handler({
      categoryId: null,
      direction: "out",
      enabled: true,
      kind: "exclude",
      matchField: "merchant",
      matchType: "contains",
      pattern: "Demo Garage",
      priority: 5,
      profileId: demoProfileId,
      ruleId: null,
    });

    emitted.push(
      observe({
        id: "studio-saves-a-rule",
        value: `kind=${exclusion.kind} enabled=${exclusion.enabled} priority=${exclusion.priority}`,
      })
    );

    const reapplied = yield* reapplyRules.handler(request);

    emitted.push(
      observe({
        id: "studio-reapplies-rules",
        value: `matched=${reapplied.matchedCount}`,
      }),
      yield* readBack("studio-reapply-reads-back")
    );

    const removedRule = yield* deleteRule.handler({
      profileId: demoProfileId,
      ruleId: exclusion.id,
    });

    emitted.push(
      observe({
        id: "studio-deletes-a-rule",
        value: `deleted=${removedRule.deleted}`,
      }),
      yield* readBack("studio-delete-rule-reads-back")
    );

    const groceries = yield* saveCategory.handler({
      archived: false,
      categoryId: null,
      color: null,
      name: "Groceries",
      parentId: null,
      profileId: demoProfileId,
      spendingType: "personal",
    });

    emitted.push(
      observe({
        id: "studio-saves-a-category",
        value: `name=${groceries.name} color=${groceries.color} archived=${groceries.archived}`,
      }),
      yield* readBack("studio-category-reads-back")
    );

    const alias = yield* saveAlias.handler({
      aliasId: null,
      matchType: "contains",
      pattern: "BAKERY",
      payeeName: "Demo Bakery",
      profileId: demoProfileId,
    });

    emitted.push(
      observe({
        id: "studio-saves-an-alias",
        value: `pattern=${alias.pattern} payee=${alias.payeeName}`,
      }),
      yield* readBack("studio-alias-reads-back")
    );

    const removedAlias = yield* deleteAlias.handler({
      aliasId: alias.id,
      profileId: demoProfileId,
    });

    emitted.push(
      observe({
        id: "studio-deletes-an-alias",
        value: `deleted=${removedAlias.deleted}`,
      }),
      yield* readBack("studio-delete-alias-reads-back")
    );

    const moved = yield* reassignVendorCategory.handler({
      categoryId: software,
      profileId: demoProfileId,
      vendor: "Demo Cloud Hosting",
    });

    emitted.push(
      observe({
        id: "studio-moves-a-vendor",
        value: `moved=${moved.movedCount}`,
      }),
      yield* readBack("studio-move-vendor-reads-back")
    );

    return emitted;
  }).pipe(Effect.provide(world))
);

process.stdout.write(
  `${JSON.stringify({ observations, mutatingCalls: recorder.total() }, null, 2)}\n`
);
