import { describe, expect, it } from "@effect/vitest";
import { openDemoSqliteLayer } from "@pecunia/database/node-sqlite";
import { SqliteClient } from "@pecunia/database/sqlite-client";
import type { SqlStatement, SqlValue } from "@pecunia/database/sqlite-client";
import { Effect, Layer, Predicate, Redacted, Ref, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";

import { categorizePendingInD1 } from "../src/live-categorize.js";
import type { CategorizeD1Options } from "../src/live-categorize.js";

const now = 1_765_000_000_000;

const profiles = [
  { base_currency: "GBP", id: "profile-person", name: "Demo Person" },
  { base_currency: "GBP", id: "profile-ltd", name: "Example Ltd" },
];

const categories = [
  {
    id: "category-groceries",
    name: "Groceries",
    parent_id: null,
    profile_id: "profile-person",
    spending_type: "personal",
  },
  {
    id: "category-hosting",
    name: "Hosting",
    parent_id: "category-software",
    profile_id: "profile-ltd",
    spending_type: "business",
  },
  {
    id: "category-software",
    name: "Software",
    parent_id: null,
    profile_id: "profile-ltd",
    spending_type: "business",
  },
  {
    id: "category-income",
    name: " Income ",
    parent_id: null,
    profile_id: "profile-ltd",
    spending_type: "business",
  },
];

const examples = [
  {
    category_id: "category-software",
    cnt: 4,
    profile_id: "profile-ltd",
    raw_merchant: "Demo Editor",
  },
];

const pendingRow = (
  id: string,
  profileId: string,
  merchant: string,
  description: string,
  valueDate: string
) => ({
  direction: "out",
  id,
  profile_id: profileId,
  raw_description: description,
  raw_merchant: merchant,
  source_currency: "GBP",
  source_minor: 1200,
  value_date: valueDate,
});

const pending = [
  pendingRow("tx-market", "profile-person", "Demo Market", "", "2026-11-04"),
  pendingRow("tx-cloud-1", "profile-ltd", "Demo Cloud", "", "2026-11-03"),
  pendingRow("tx-print", "profile-ltd", "", "Example Print", "2026-10-20"),
  pendingRow("tx-blank", "profile-ltd", "  ", " ", "2026-10-15"),
  pendingRow("tx-payout", "profile-ltd", "Demo Payout", "", "2026-10-12"),
  pendingRow("tx-mystery", "profile-ltd", "Mystery Shop", "", "2026-10-10"),
  pendingRow("tx-cloud-2", "profile-ltd", " demo cloud ", "", "2026-10-03"),
];

const isString = Schema.is(Schema.String);

const byProfile = <Row extends { readonly profile_id: string }>(
  rows: readonly Row[],
  profileId: SqlValue | undefined
): readonly Row[] => rows.filter((row) => row.profile_id === profileId);

const rowsFor = (
  sql: string,
  params: readonly SqlValue[]
): readonly object[] => {
  const [profileId, since] = params;

  if (sql.includes("FROM profiles")) {
    return profileId === undefined
      ? profiles
      : profiles.filter((profile) => profile.id === profileId);
  }

  if (sql.includes("FROM categories")) {
    return byProfile(categories, profileId);
  }

  if (sql.includes("COUNT(*)")) {
    return byProfile(examples, profileId);
  }

  return byProfile(pending, profileId).filter(
    (row) => !isString(since) || row.value_date >= since
  );
};

interface FakeDatabase {
  readonly layer: Layer.Layer<SqliteClient>;
  readonly writes: Effect.Effect<readonly SqlStatement[]>;
}

const fakeDatabase = (): Effect.Effect<FakeDatabase> =>
  Effect.gen(function* fakeDatabaseServer() {
    const writes = yield* Ref.make<readonly SqlStatement[]>([]);

    const layer = Layer.succeed(
      SqliteClient,
      SqliteClient.of({
        batch: (statements) =>
          Effect.gen(function* recordBatch() {
            yield* Ref.update(writes, (all) => [...all, ...statements]);

            return statements.map((statement) => ({
              changes: statement.params.filter(
                (param) => isString(param) && param.startsWith("tx-")
              ).length,
            }));
          }),
        execute: () => Effect.succeed({ changes: 0 }),
        query: (sql, params, rowSchema) =>
          // oxlint-disable-next-line unicorn/no-array-method-this-argument -- Effect.forEach is not Array#forEach; the callback is an effectful mapper.
          Effect.forEach(rowsFor(sql, params), (row) => {
            // @effect-diagnostics-next-line preferTypedSchemaDecoder:off -- The fake driver hands back plain rows and decodes them against rowSchema like the D1 client.
            const decoded = Schema.decodeUnknownEffect(rowSchema)(row);

            return Effect.orDie(decoded);
          }),
      })
    );

    return { layer, writes: Ref.get(writes) };
  });

const SentBodySchema = Schema.Struct({
  messages: Schema.Array(
    Schema.Struct({ content: Schema.String, role: Schema.String })
  ),
  model: Schema.String,
});

const PromptSchema = Schema.Struct({
  allowedCategories: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      parentName: Schema.NullOr(Schema.String),
    })
  ),
  confirmedHistory: Schema.Array(Schema.Struct({ merchant: Schema.String })),
  items: Schema.Array(
    Schema.Struct({ count: Schema.Finite, key: Schema.String })
  ),
  profileName: Schema.String,
});

type Prompt = typeof PromptSchema.Type;

const decodeSentBody = Schema.decodeEffect(
  Schema.fromJsonString(SentBodySchema)
);

const decodePrompt = Schema.decodeEffect(Schema.fromJsonString(PromptSchema));

interface FakeOpenRouter {
  readonly client: HttpClient.HttpClient;
  readonly prompts: Effect.Effect<readonly Prompt[]>;
}

const fakeOpenRouter = (
  respond: (prompt: Prompt) => Response
): Effect.Effect<FakeOpenRouter> =>
  Effect.gen(function* fakeOpenRouterServer() {
    const prompts = yield* Ref.make<readonly Prompt[]>([]);

    const client = HttpClient.make((request) =>
      Effect.gen(function* serve() {
        const text = Predicate.isTagged(request.body, "Uint8Array")
          ? new TextDecoder().decode(request.body.body)
          : "";

        const sent = yield* decodeSentBody(text).pipe(Effect.orDie);

        const userContent = sent.messages.at(1)?.content ?? "";

        const prompt = yield* decodePrompt(userContent).pipe(Effect.orDie);

        yield* Ref.update(prompts, (all) => [...all, prompt]);

        return HttpClientResponse.fromWeb(request, respond(prompt));
      })
    );

    return { client, prompts: Ref.get(prompts) };
  });

const completion = (suggestions: readonly object[]): Response =>
  Response.json({
    choices: [{ message: { content: JSON.stringify({ suggestions }) } }],
  });

const suggestion = (key: string, categoryId: string, confidence: number) => ({
  categoryId,
  confidence,
  key,
});

const answerEveryProfile = (prompt: Prompt): Response => {
  if (prompt.profileName === "Demo Person") {
    return completion([suggestion("demo market", "category-groceries", 0.65)]);
  }

  return completion([
    suggestion("demo cloud", "category-hosting", 0.85),
    suggestion("example print", "category-invented", 0.99),
    suggestion("demo payout", "category-income", 0.97),
    suggestion("mystery shop", "category-software", 0.64),
  ]);
};

const failPersonProfile = (prompt: Prompt): Response => {
  if (prompt.profileName === "Demo Person") {
    return new Response("upstream unavailable", { status: 503 });
  }

  return answerEveryProfile(prompt);
};

const options: CategorizeD1Options = {
  config: {
    apiKey: Redacted.make("demo-openrouter-key-not-a-real-credential"),
  },
};

const categorize = (
  database: FakeDatabase,
  openRouter: FakeOpenRouter,
  overrides: Partial<CategorizeD1Options> = {}
) =>
  categorizePendingInD1({ ...options, ...overrides }).pipe(
    Effect.provide(database.layer),
    Effect.provideService(HttpClient.HttpClient, openRouter.client)
  );

interface ExpectedWrite {
  readonly params: readonly unknown[];
  readonly sql: unknown;
}

const suggestedWrite = (
  categoryId: string,
  profileId: string,
  ids: readonly string[]
): ExpectedWrite => ({
  params: [categoryId, "jev:typesafe/jev-router", now, now, profileId, ...ids],
  sql: expect.stringContaining(
    "categorization = 'suggested', suggestion_model = ?, suggested_at = ?"
  ),
});

const confirmedWrite = (
  categoryId: string,
  profileId: string,
  ids: readonly string[]
): ExpectedWrite => ({
  params: [categoryId, "jev:typesafe/jev-router", now, profileId, ...ids],
  sql: expect.stringContaining(
    "categorization = 'confirmed', auto_confirmed_model = ?, suggestion_model = NULL, suggested_at = NULL"
  ),
});

const demoProfileId = "0192f0c1-0001-702d-8484-48490b729601";

const demoSoftwareCategoryId = "0192f0c1-000d-75e9-8fd7-fd7e43c901ee";

const insertPendingLine = (id: string, merchant: string) =>
  Effect.gen(function* insertDemoPendingLine() {
    const sqlite = yield* SqliteClient;

    yield* sqlite.execute(
      "INSERT INTO transactions (id, profile_id, provider_account_id, external_id, status, direction, occurred_at, value_date, source_minor, source_currency, base_minor, base_currency, raw_merchant, raw_reference, raw_description, note, categorization, classification, created_at, updated_at) VALUES (?, ?, '0192f0c1-0006-7b7b-8ffd-ffde623dd8df', ?, 'posted', 'out', 1765270800000, '2025-12-09', 1200, 'EUR', 1200, 'EUR', ?, '', '', '', 'none', 'none', 1765270800000, 1765270800000)",
      [id, demoProfileId, id, merchant]
    );
  });

const SortedLineSchema = Schema.Struct({
  auto_confirmed_model: Schema.NullOr(Schema.String),
  categorization: Schema.String,
  category_id: Schema.NullOr(Schema.String),
  suggestion_model: Schema.NullOr(Schema.String),
});

const readSortedLine = (id: string) =>
  Effect.gen(function* readDemoSortedLine() {
    const sqlite = yield* SqliteClient;

    return yield* sqlite.query(
      "SELECT auto_confirmed_model, categorization, category_id, suggestion_model FROM transactions WHERE id = ?",
      [id],
      SortedLineSchema
    );
  });

const answerPrintShop = (prompt: Prompt): Response =>
  completion(
    prompt.items.flatMap((item) =>
      item.key === "demo print shop"
        ? [suggestion(item.key, demoSoftwareCategoryId, 0.95)]
        : []
    )
  );

describe("categorizePendingInD1", () => {
  it.effect(
    "confirms sure answers, sends uncertain ones to review, and leaves untrusted or outgoing Income answers untouched",
    () =>
      Effect.gen(function* sortEveryProfile() {
        yield* TestClock.setTime(now);

        const database = yield* fakeDatabase();
        const openRouter = yield* fakeOpenRouter(answerEveryProfile);

        const summary = yield* categorize(database, openRouter);

        expect(yield* database.writes).toEqual([
          suggestedWrite("category-groceries", "profile-person", ["tx-market"]),
          confirmedWrite("category-hosting", "profile-ltd", [
            "tx-cloud-1",
            "tx-cloud-2",
          ]),
        ]);

        expect(summary).toEqual({
          model: "typesafe/jev-router",
          profiles: [
            {
              autoConfirmed: 0,
              categorized: 1,
              evaluatedMerchants: 1,
              failures: 0,
              pendingBefore: 1,
              profileId: "profile-person",
              suggested: 1,
            },
            {
              autoConfirmed: 2,
              categorized: 2,
              evaluatedMerchants: 4,
              failures: 0,
              pendingBefore: 6,
              profileId: "profile-ltd",
              suggested: 0,
            },
          ],
          totalAutoConfirmed: 2,
          totalCategorized: 3,
          totalEvaluatedMerchants: 5,
          totalFailures: 0,
          totalPendingBefore: 7,
          totalSuggested: 1,
        });

        const [personPrompt, ltdPrompt] = yield* openRouter.prompts;

        expect(personPrompt?.profileName).toBe("Demo Person");
        expect(personPrompt?.allowedCategories).toEqual([
          { id: "category-groceries", parentName: null },
        ]);
        expect(ltdPrompt?.profileName).toBe("Example Ltd");
        expect(ltdPrompt?.allowedCategories).toEqual([
          { id: "category-hosting", parentName: "Software" },
          { id: "category-software", parentName: null },
          { id: "category-income", parentName: null },
        ]);
        expect(ltdPrompt?.confirmedHistory).toEqual([
          { merchant: "Demo Editor" },
        ]);
        expect(ltdPrompt?.items).toEqual([
          { count: 2, key: "demo cloud" },
          { count: 1, key: "example print" },
          { count: 1, key: "demo payout" },
          { count: 1, key: "mystery shop" },
        ]);
      })
  );

  it.effect("keeps sorting other profiles when one batch fails", () =>
    Effect.gen(function* survivePartialOutage() {
      yield* TestClock.setTime(now);

      const database = yield* fakeDatabase();
      const openRouter = yield* fakeOpenRouter(failPersonProfile);

      const summary = yield* categorize(database, openRouter);

      expect(yield* database.writes).toEqual([
        confirmedWrite("category-hosting", "profile-ltd", [
          "tx-cloud-1",
          "tx-cloud-2",
        ]),
      ]);
      const failures = summary.profiles.map((profile) => profile.failures);

      expect(failures).toEqual([1, 0]);
      expect(summary.totalFailures).toBe(1);
      expect(summary.totalCategorized).toBe(2);
    })
  );

  it.effect(
    "limits the run to one profile and recent transactions and honours a stricter auto-confirm bar",
    () =>
      Effect.gen(function* sortOneProfileSince() {
        yield* TestClock.setTime(now);

        const database = yield* fakeDatabase();
        const openRouter = yield* fakeOpenRouter(answerEveryProfile);

        const summary = yield* categorize(database, openRouter, {
          autoConfirmConfidence: 0.9,
          profileId: "profile-ltd",
          sinceDate: "2026-11-01",
        });

        const prompts = yield* openRouter.prompts;

        expect(prompts.map((prompt) => prompt.items)).toEqual([
          [{ count: 1, key: "demo cloud" }],
        ]);
        expect(yield* database.writes).toEqual([
          suggestedWrite("category-hosting", "profile-ltd", ["tx-cloud-1"]),
        ]);
        const sorted = summary.profiles.map((profile) => profile.profileId);

        expect(sorted).toEqual(["profile-ltd"]);
      })
  );

  it.effect(
    "records which model auto-confirmed a line and never feeds that guess back to Jev as confirmed history",
    () =>
      Effect.gen(function* keepAiProvenanceOutOfHistory() {
        yield* TestClock.setTime(now);

        const openRouter = yield* fakeOpenRouter(answerPrintShop);

        const runJev = categorizePendingInD1({
          ...options,
          profileId: demoProfileId,
        }).pipe(
          Effect.provideService(HttpClient.HttpClient, openRouter.client)
        );

        yield* insertPendingLine("tx-demo-print-shop", "Demo Print Shop");

        const first = yield* runJev;

        expect(first.totalAutoConfirmed).toBe(1);
        expect(yield* readSortedLine("tx-demo-print-shop")).toEqual([
          {
            auto_confirmed_model: "jev:typesafe/jev-router",
            categorization: "confirmed",
            category_id: demoSoftwareCategoryId,
            suggestion_model: null,
          },
        ]);

        yield* insertPendingLine("tx-demo-lunch-spot", "Demo Lunch Spot");
        yield* runJev;

        const prompts = yield* openRouter.prompts;

        const history = (prompts.at(-1)?.confirmedHistory ?? []).map(
          (example) => example.merchant
        );

        expect(history).toContain("Demo Coffee");
        expect(history).not.toContain("Demo Print Shop");
      }).pipe(Effect.provide(openDemoSqliteLayer()))
  );
});
