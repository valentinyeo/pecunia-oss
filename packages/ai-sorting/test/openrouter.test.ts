import { describe, expect, it } from "@effect/vitest";
import { Effect, Predicate, Redacted, Ref, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";

import {
  DEFAULT_OPENROUTER_MODEL,
  makeOpenRouterSorter,
  OpenRouterCategoryChoiceSchema,
  parseOpenRouterBatchContent,
  suggestBatchWithOpenRouter,
  SuggestionSchema,
} from "../src/index.js";
import type {
  OpenRouterBatchRequest,
  OpenRouterCategoryChoice,
  OpenRouterConfig,
} from "../src/index.js";
import { categoryId, confidence, makeLine, unsorted } from "./fixtures.js";

const demoKey = "demo-openrouter-key-not-a-real-credential";

const choice = (
  id: string,
  name: string,
  spendingType: "business" | "mixed" | "personal"
): OpenRouterCategoryChoice =>
  Schema.decodeSync(OpenRouterCategoryChoiceSchema)({ id, name, spendingType });

const categories: readonly OpenRouterCategoryChoice[] = [
  choice("category-software", "Software", "business"),
  choice("category-groceries", "Groceries", "personal"),
];

const answer = (suggestions: readonly object[]): string =>
  JSON.stringify({ suggestions });

const accepted = (key: string, id: string, value: number) => ({
  categoryId: categoryId(id),
  confidence: confidence(value),
  key,
});

describe("parseOpenRouterBatchContent", () => {
  it("keeps every suggestion that names an offered category", () => {
    const content = answer([
      { categoryId: "category-software", confidence: 0.9, key: "demo cloud" },
      { categoryId: "category-groceries", confidence: 0.8, key: "demo shop" },
    ]);

    expect(parseOpenRouterBatchContent(content, categories, 0.75)).toEqual([
      accepted("demo cloud", "category-software", 0.9),
      accepted("demo shop", "category-groceries", 0.8),
    ]);
  });

  it("reads JSON wrapped in a markdown fence", () => {
    const content = [
      "```json",
      answer([
        { categoryId: "category-software", confidence: 0.9, key: "demo cloud" },
      ]),
      "```",
    ].join("\n");

    expect(parseOpenRouterBatchContent(content, categories, 0.75)).toEqual([
      accepted("demo cloud", "category-software", 0.9),
    ]);
  });

  it("drops a category id the profile does not have", () => {
    const content = answer([
      { categoryId: "category-invented", confidence: 0.99, key: "demo cloud" },
      { categoryId: null, confidence: 0.99, key: "demo transfer" },
    ]);

    expect(parseOpenRouterBatchContent(content, categories, 0.75)).toEqual([]);
  });

  it("drops a confidence below the floor or above one", () => {
    const content = answer([
      { categoryId: "category-software", confidence: 0.74, key: "demo low" },
      { categoryId: "category-software", confidence: 1.2, key: "demo high" },
      { categoryId: "category-software", confidence: 0.75, key: "demo edge" },
    ]);

    expect(parseOpenRouterBatchContent(content, categories, 0.75)).toEqual([
      accepted("demo edge", "category-software", 0.75),
    ]);
  });

  it("returns nothing for malformed or partial JSON", () => {
    for (const content of [
      "",
      "not json",
      '{"suggestions":[{"key":"demo cloud",',
      '{"suggestions":"none"}',
      "[]",
    ]) {
      const parsed = parseOpenRouterBatchContent(content, categories, 0.75);

      expect(parsed).toEqual([]);
    }
  });

  it("keeps the first valid answer when a key repeats", () => {
    const content = answer([
      { categoryId: "category-invented", confidence: 0.99, key: "demo cloud" },
      { categoryId: "category-software", confidence: 0.9, key: "demo cloud" },
      { categoryId: "category-groceries", confidence: 0.95, key: "demo cloud" },
      { confidence: 0.9, key: 42 },
    ]);

    expect(parseOpenRouterBatchContent(content, categories, 0.75)).toEqual([
      accepted("demo cloud", "category-software", 0.9),
    ]);
  });
});

interface SeenRequest {
  readonly authorization: string | undefined;
  readonly body: string;
  readonly referer: string | undefined;
  readonly title: string | undefined;
  readonly url: string;
}

interface FakeOpenRouter {
  readonly client: HttpClient.HttpClient;
  readonly seen: Effect.Effect<readonly SeenRequest[]>;
}

const fakeOpenRouter = (
  respond: () => Response
): Effect.Effect<FakeOpenRouter> =>
  Effect.gen(function* fakeOpenRouterServer() {
    const seen = yield* Ref.make<readonly SeenRequest[]>([]);

    const client = HttpClient.make((request) =>
      Effect.gen(function* serve() {
        const entry: SeenRequest = {
          authorization: request.headers.authorization,
          body: Predicate.isTagged(request.body, "Uint8Array")
            ? new TextDecoder().decode(request.body.body)
            : "",
          referer: request.headers["http-referer"],
          title: request.headers["x-title"],
          url: request.url,
        };

        yield* Ref.update(seen, (all) => [...all, entry]);

        return HttpClientResponse.fromWeb(request, respond());
      })
    );

    return { client, seen: Ref.get(seen) };
  });

const completion = (content: string, status = 200): Response =>
  Response.json(
    { choices: [{ message: { content, role: "assistant" } }] },
    { status }
  );

const config: OpenRouterConfig = {
  apiKey: Redacted.make(demoKey),
  baseUrl: "https://openrouter.test/api/v1/",
};

const batch: OpenRouterBatchRequest = {
  categories,
  examples: [
    {
      categoryId: "category-software",
      categoryName: "Software",
      merchant: "Demo Hosting",
    },
  ],
  items: [
    {
      amountMinor: 1200,
      count: 3,
      currency: "GBP",
      description: "Demo Cloud monthly",
      direction: "out",
      key: "demo cloud",
      merchant: "Demo Cloud",
    },
  ],
  profileName: "Example Ltd",
};

const SentBodySchema = Schema.Struct({
  messages: Schema.Array(
    Schema.Struct({ content: Schema.String, role: Schema.String })
  ),
  model: Schema.String,
  response_format: Schema.Struct({ type: Schema.String }),
  temperature: Schema.Finite,
});

const decodeSentBody = Schema.decodeEffect(
  Schema.fromJsonString(SentBodySchema)
);

describe("suggestBatchWithOpenRouter", () => {
  it.effect("sends the redacted key and reads the structured answer", () =>
    Effect.gen(function* sendBatch() {
      const server = yield* fakeOpenRouter(() =>
        completion(
          [
            "```json",
            answer([
              {
                categoryId: "category-software",
                confidence: 0.91,
                key: "demo cloud",
              },
            ]),
            "```",
          ].join("\n")
        )
      );

      const suggestions = yield* suggestBatchWithOpenRouter(config, batch).pipe(
        Effect.provideService(HttpClient.HttpClient, server.client)
      );

      expect(suggestions).toEqual([
        accepted("demo cloud", "category-software", 0.91),
      ]);

      const [seen, ...rest] = yield* server.seen;

      expect(rest).toEqual([]);
      expect(seen?.url).toBe("https://openrouter.test/api/v1/chat/completions");
      expect(seen?.authorization).toBe(`Bearer ${demoKey}`);
      expect(seen?.referer).toBe("https://pecunia.example.com");
      expect(seen?.title).toBe("Pecunia Jev Sorting");

      const sent = yield* decodeSentBody(seen?.body ?? "");

      expect(sent.model).toBe(DEFAULT_OPENROUTER_MODEL);
      expect(sent.temperature).toBe(0);
      expect(sent.response_format).toEqual({ type: "json_object" });
      expect(sent.messages.map((message) => message.role)).toEqual([
        "system",
        "user",
      ]);

      const prompt = sent.messages.at(1)?.content ?? "";

      expect(prompt).toContain("Example Ltd");
      expect(prompt).toContain("category-software");
      expect(prompt).toContain("Demo Hosting");
      expect(prompt).toContain("demo cloud");
      expect(prompt).not.toContain(demoKey);
    })
  );

  it.effect("maps a refused request to SortingProviderError", () =>
    Effect.gen(function* refuseBatch() {
      const server = yield* fakeOpenRouter(() => completion(answer([]), 429));

      const failure = yield* Effect.flip(
        suggestBatchWithOpenRouter(config, batch).pipe(
          Effect.provideService(HttpClient.HttpClient, server.client)
        )
      );

      expect(failure._tag).toBe("SortingProviderError");
      expect(failure.message).toContain("429");
    })
  );

  it.effect("maps an unreadable response body to SortingProviderError", () =>
    Effect.gen(function* unreadableBatch() {
      const server = yield* fakeOpenRouter(() =>
        Response.json({ error: "demo" })
      );

      const failure = yield* Effect.flip(
        suggestBatchWithOpenRouter(config, batch).pipe(
          Effect.provideService(HttpClient.HttpClient, server.client)
        )
      );

      expect(failure._tag).toBe("SortingProviderError");
    })
  );

  it.effect("skips the call when there is nothing to sort", () =>
    Effect.gen(function* emptyBatch() {
      const server = yield* fakeOpenRouter(() => completion(answer([])));

      const empty: OpenRouterBatchRequest = { ...batch, items: [] };

      const suggestions = yield* suggestBatchWithOpenRouter(config, empty).pipe(
        Effect.provideService(HttpClient.HttpClient, server.client)
      );

      expect(suggestions).toEqual([]);
      expect(yield* server.seen).toEqual([]);
    })
  );
});

describe("makeOpenRouterSorter", () => {
  it.effect("answers one line through the captured client", () =>
    Effect.gen(function* sortOneLine() {
      const server = yield* fakeOpenRouter(() =>
        completion(
          answer([
            { categoryId: "category-software", confidence: 0.6, key: "line-1" },
          ])
        )
      );

      const sorter = yield* makeOpenRouterSorter(config).pipe(
        Effect.provideService(HttpClient.HttpClient, server.client)
      );

      const line = makeLine({
        categorization: unsorted(),
        description: "Demo Cloud monthly",
        id: "line-1",
      });

      const suggestion = yield* sorter.suggest(line, categories);

      expect(suggestion).toEqual(
        SuggestionSchema.cases.Suggested.make({
          categoryId: categoryId("category-software"),
          confidence: confidence(0.6),
        })
      );
    })
  );

  it.effect("reports no answer when the model returns null", () =>
    Effect.gen(function* sortUnclearLine() {
      const server = yield* fakeOpenRouter(() =>
        completion(
          answer([{ categoryId: null, confidence: 0.2, key: "line-1" }])
        )
      );

      const sorter = yield* makeOpenRouterSorter(config).pipe(
        Effect.provideService(HttpClient.HttpClient, server.client)
      );

      const suggestion = yield* sorter.suggest(
        makeLine({
          categorization: unsorted(),
          description: "Transfer to Demo Person",
          id: "line-1",
        }),
        categories
      );

      expect(suggestion).toEqual(
        SuggestionSchema.cases.NoSuggestion.make({ reason: "no-answer" })
      );
    })
  );
});
