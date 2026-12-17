import { Effect, Option, Redacted, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import {
  CategoryIdSchema,
  CategoryNameSchema,
  ConfidenceSchema,
  ProviderNameSchema,
} from "./model.js";
import type { CategoryId, Confidence, SortableLine } from "./model.js";
import type { SortingProviderPort } from "./provider.js";
import { SortingProviderError } from "./sorting-provider-error.js";
import { SuggestionSchema } from "./suggestion.js";

export const JEV_MODEL = "typesafe/jev-router";

export const JevModelSchema = Schema.Literal(JEV_MODEL);

export type JevModel = typeof JevModelSchema.Type;

export const DEFAULT_OPENROUTER_MODEL: JevModel = JEV_MODEL;

export const DEFAULT_OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

export const DEFAULT_OPENROUTER_REFERER = "https://pecunia.example.com";

export const DEFAULT_OPENROUTER_TITLE = "Pecunia Jev Sorting";

export const DEFAULT_OPENROUTER_MIN_CONFIDENCE = 0.75;

export interface OpenRouterConfig {
  readonly apiKey: Redacted.Redacted;
  readonly baseUrl?: string | undefined;
  readonly model?: JevModel | undefined;
  readonly referer?: string | undefined;
  readonly title?: string | undefined;
}

export const OpenRouterCategoryChoiceSchema = Schema.Struct({
  id: CategoryIdSchema,
  name: CategoryNameSchema,
  parentName: Schema.optional(Schema.String),
  spendingType: Schema.optional(
    Schema.Literals(["business", "mixed", "personal"])
  ),
});

export type OpenRouterCategoryChoice =
  typeof OpenRouterCategoryChoiceSchema.Type;

export interface OpenRouterHistoryExample {
  readonly categoryId: string;
  readonly categoryName: string;
  readonly merchant: string;
}

export interface OpenRouterBatchItem {
  readonly amountMinor: number;
  readonly count: number;
  readonly currency: string;
  readonly description: string;
  readonly direction: "in" | "neutral" | "out";
  readonly key: string;
  readonly merchant: string;
}

export interface OpenRouterBatchRequest {
  readonly categories: readonly OpenRouterCategoryChoice[];
  readonly examples?: readonly OpenRouterHistoryExample[] | undefined;
  readonly items: readonly OpenRouterBatchItem[];
  readonly minConfidence?: number | undefined;
  readonly profileName: string;
}

export interface OpenRouterBatchSuggestion {
  readonly categoryId: CategoryId;
  readonly confidence: Confidence;
  readonly key: string;
}

const markdownFence = "```";

const leadingJsonTag = /^json/iu;

const trailingSlashes = /\/+$/u;

const SuggestionEnvelopeSchema = Schema.Struct({
  suggestions: Schema.Array(Schema.Unknown),
});

const RawSuggestionSchema = Schema.Struct({
  categoryId: Schema.optional(Schema.NullOr(Schema.String)),
  confidence: Schema.optional(Schema.NullOr(Schema.Finite)),
  key: Schema.String,
});

const decodeEnvelope = Schema.decodeUnknownOption(
  Schema.fromJsonString(SuggestionEnvelopeSchema)
);

const decodeRawSuggestion = Schema.decodeUnknownOption(RawSuggestionSchema);

const decodeConfidence = Schema.decodeUnknownOption(ConfidenceSchema);

const unfenced = (content: string): string => {
  const trimmed = content.trim();

  if (!(trimmed.startsWith(markdownFence) && trimmed.endsWith(markdownFence))) {
    return trimmed;
  }

  const body = trimmed.slice(markdownFence.length, -markdownFence.length);

  return body.replace(leadingJsonTag, "").trim();
};

type RawSuggestion = typeof RawSuggestionSchema.Type;

const acceptedSuggestion = (
  raw: RawSuggestion,
  categories: readonly OpenRouterCategoryChoice[],
  minConfidence: number
): Option.Option<OpenRouterBatchSuggestion> => {
  const known = categories.find((category) => category.id === raw.categoryId);

  if (known === undefined) {
    return Option.none();
  }

  return decodeConfidence(raw.confidence).pipe(
    Option.filter((confidence) => confidence >= minConfidence),
    Option.map((confidence) => ({
      categoryId: known.id,
      confidence,
      key: raw.key,
    }))
  );
};

export const parseOpenRouterBatchContent = (
  content: string,
  categories: readonly OpenRouterCategoryChoice[],
  minConfidence: number
): readonly OpenRouterBatchSuggestion[] => {
  const envelope = decodeEnvelope(unfenced(content));

  if (Option.isNone(envelope)) {
    return [];
  }

  const seen = new Set<string>();

  return envelope.value.suggestions.flatMap((entry) => {
    const accepted = decodeRawSuggestion(entry).pipe(
      Option.flatMap((raw) =>
        acceptedSuggestion(raw, categories, minConfidence)
      )
    );

    if (Option.isNone(accepted) || seen.has(accepted.value.key)) {
      return [];
    }

    seen.add(accepted.value.key);

    return [accepted.value];
  });
};

const systemPrompt = [
  "You are Jev, the bookkeeping assistant inside Pecunia.",
  "You sort bank transactions into the categories of one profile.",
  "Read the profile name to decide whose books these are.",
  "A name ending in Ltd or Limited is a UK limited company:",
  "its spending is business spending unless plainly personal.",
  "A sole trader profile holds a UK self-employed person's",
  "business books: prefer business categories for trade costs.",
  "Any other profile is a personal account: prefer personal",
  "categories. Use each category's spendingType to match.",
  "Confirmed history from the same profile is the best guide.",
  "UK HMRC rules (BIM37000, BIM47820) bar a sole trader from deducting",
  "private spending. On a mixed business account, never put everyday",
  "personal costs in Software & SaaS, Marketing, Bank Fees or Tax.",
  "Personal costs are council tax, music or video streaming such as",
  "Spotify or Netflix, video games such as Epic Games or Steam,",
  "supermarkets and groceries, everyday snacks, cafes and inflight",
  "food such as SSP or BA inflight, health, beauty and barbers, and",
  "gyms or sports. Map each to the matching personal category when",
  "the profile has one, otherwise return categoryId null.",
  "Answer with JSON only, in exactly this shape:",
  '{"suggestions":[{"key":"...","categoryId":"<exact id or null>",',
  '"confidence":0.0}]}',
  "Use only category ids from the allowed list. Never invent one.",
  "Return categoryId null when the merchant is unclear, ambiguous,",
  "or an internal or self transfer. Confidence is between 0 and 1.",
].join("\n");

const userPromptOf = (request: OpenRouterBatchRequest): string =>
  JSON.stringify({
    allowedCategories: request.categories.map((category) => ({
      id: category.id,
      name: category.name,
      parentName: category.parentName ?? null,
      spendingType: category.spendingType ?? null,
    })),
    confirmedHistory: request.examples ?? [],
    items: request.items.map((item) => ({
      amountMinor: item.amountMinor,
      count: item.count,
      currency: item.currency,
      description: item.description,
      direction: item.direction,
      key: item.key,
      merchant: item.merchant,
    })),
    profileName: request.profileName,
  });

const ChatCompletionSchema = Schema.Struct({
  choices: Schema.Array(
    Schema.Struct({
      message: Schema.Struct({
        content: Schema.optional(Schema.NullOr(Schema.String)),
      }),
    })
  ),
});

const decodeChatCompletion =
  HttpClientResponse.schemaBodyJson(ChatCompletionSchema);

const providerError = (message: string): SortingProviderError =>
  new SortingProviderError({ message });

const unreachable = (): SortingProviderError =>
  providerError("OpenRouter could not be reached");

const unreadable = (): SortingProviderError =>
  providerError("OpenRouter answered in an unexpected shape");

const baseUrlOf = (config: OpenRouterConfig): string =>
  (config.baseUrl ?? DEFAULT_OPENROUTER_BASE_URL).replace(trailingSlashes, "");

export const suggestBatchWithOpenRouter = (
  config: OpenRouterConfig,
  request: OpenRouterBatchRequest
): Effect.Effect<
  readonly OpenRouterBatchSuggestion[],
  SortingProviderError,
  HttpClient.HttpClient
> =>
  Effect.gen(function* suggestBatch() {
    if (request.items.length === 0 || request.categories.length === 0) {
      return [];
    }

    const http = yield* HttpClient.HttpClient;

    const httpRequest = HttpClientRequest.post(
      `${baseUrlOf(config)}/chat/completions`
    ).pipe(
      HttpClientRequest.bearerToken(Redacted.value(config.apiKey)),
      HttpClientRequest.setHeaders({
        Accept: "application/json",
        "HTTP-Referer": config.referer ?? DEFAULT_OPENROUTER_REFERER,
        "X-Title": config.title ?? DEFAULT_OPENROUTER_TITLE,
      }),
      HttpClientRequest.bodyJsonUnsafe({
        messages: [
          { content: systemPrompt, role: "system" },
          { content: userPromptOf(request), role: "user" },
        ],
        model: config.model ?? JEV_MODEL,
        response_format: { type: "json_object" },
        temperature: 0,
      })
    );

    const sent = http.execute(httpRequest);

    const response = yield* sent.pipe(Effect.mapError(unreachable));

    if (response.status < 200 || response.status >= 300) {
      return yield* providerError(
        `OpenRouter answered with HTTP ${response.status}`
      );
    }

    const completion = yield* decodeChatCompletion(response).pipe(
      Effect.mapError(unreadable)
    );

    const content = completion.choices.at(0)?.message.content ?? "";

    return parseOpenRouterBatchContent(
      content,
      request.categories,
      request.minConfidence ?? DEFAULT_OPENROUTER_MIN_CONFIDENCE
    );
  });

const openRouterProviderName =
  Schema.decodeSync(ProviderNameSchema)("openrouter");

const directionOf = (amountMinor: number): OpenRouterBatchItem["direction"] => {
  if (amountMinor < 0) {
    return "out";
  }

  return amountMinor > 0 ? "in" : "neutral";
};

const batchItemOf = (line: SortableLine): OpenRouterBatchItem => ({
  amountMinor: Math.abs(line.amountMinor),
  count: 1,
  currency: line.currency,
  description: line.description,
  direction: directionOf(line.amountMinor),
  key: line.id,
  merchant: line.description,
});

export const makeOpenRouterSorter = (
  config: OpenRouterConfig
): Effect.Effect<SortingProviderPort, never, HttpClient.HttpClient> =>
  Effect.gen(function* makeSorter() {
    const http = yield* HttpClient.HttpClient;

    const sorter: SortingProviderPort = {
      name: openRouterProviderName,
      suggest: (line, categories) =>
        suggestBatchWithOpenRouter(config, {
          categories,
          items: [batchItemOf(line)],
          minConfidence: 0,
          profileName: "Unnamed profile",
        }).pipe(
          Effect.provideService(HttpClient.HttpClient, http),
          Effect.map((suggestions) => {
            const match = suggestions.find(
              (suggestion) => suggestion.key === line.id
            );

            return match === undefined
              ? SuggestionSchema.cases.NoSuggestion.make({
                  reason: "no-answer",
                })
              : SuggestionSchema.cases.Suggested.make({
                  categoryId: match.categoryId,
                  confidence: match.confidence,
                });
          })
        ),
    };

    return sorter;
  });
