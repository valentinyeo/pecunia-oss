import { DateTime, Effect, Option, Redacted, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import { CurrencyCodeSchema } from "./model.js";
import type { RawProviderLine, RawProviderPage } from "./model.js";
import { ProviderUnavailable } from "./provider-unavailable.js";
import type { BankProviderService } from "./provider.js";

export const wiseApiBaseUrl = "https://api.wise.com";

export const wiseActivitiesPageSize = 100;

export interface WiseLiveConfig {
  readonly baseUrl?: string;
  readonly token: Redacted.Redacted;
}

export const WiseProfileKindSchema = Schema.Literals(["personal", "business"]);

export type WiseProfileKind = typeof WiseProfileKindSchema.Type;

export const WiseProfileSchema = Schema.Struct({
  id: Schema.Int.check(Schema.isGreaterThan(0)),
  kind: WiseProfileKindSchema,
  name: Schema.String,
});

export type WiseProfile = typeof WiseProfileSchema.Type;

export const WiseBalanceSchema = Schema.Struct({
  amountMinor: Schema.Int,
  balanceId: Schema.Int,
  currency: CurrencyCodeSchema,
  name: Schema.NullOr(Schema.String),
});

export type WiseBalance = typeof WiseBalanceSchema.Type;

export const WiseDirectionSchema = Schema.Literals(["in", "out"]);

export type WiseDirection = typeof WiseDirectionSchema.Type;

export const WiseParsedAmountSchema = Schema.Struct({
  currency: CurrencyCodeSchema,
  direction: WiseDirectionSchema,
  minor: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  signedMinor: Schema.Int,
});

export type WiseParsedAmount = typeof WiseParsedAmountSchema.Type;

export const WiseActivityKindSchema = Schema.Literals([
  "payment",
  "transfer",
  "fee",
  "distribution",
  "other",
]);

export type WiseActivityKind = typeof WiseActivityKindSchema.Type;

export const WiseActivityStatusSchema = Schema.Literals([
  "posted",
  "pending",
  "skipped",
]);

export type WiseActivityStatus = typeof WiseActivityStatusSchema.Type;

export const WiseNormalizedActivitySchema = Schema.Struct({
  baseAmount: Schema.NullOr(WiseParsedAmountSchema),
  description: Schema.String,
  id: Schema.NonEmptyString,
  kind: WiseActivityKindSchema,
  merchant: Schema.String,
  occurredAt: Schema.String,
  occurredOn: Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u)),
  rawType: Schema.String,
  sourceAmount: WiseParsedAmountSchema,
  status: WiseActivityStatusSchema,
});

export type WiseNormalizedActivity = typeof WiseNormalizedActivitySchema.Type;

const OptionalTextSchema = Schema.optional(Schema.NullOr(Schema.String));

const WiseRawProfileSchema = Schema.Struct({
  businessName: OptionalTextSchema,
  details: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        firstName: OptionalTextSchema,
        lastName: OptionalTextSchema,
        name: OptionalTextSchema,
      })
    )
  ),
  firstName: OptionalTextSchema,
  fullName: OptionalTextSchema,
  id: Schema.Int.check(Schema.isGreaterThan(0)),
  lastName: OptionalTextSchema,
  type: Schema.String,
});

type WiseRawProfile = typeof WiseRawProfileSchema.Type;

const WiseRawBalanceSchema = Schema.Struct({
  amount: Schema.Struct({
    currency: Schema.String,
    value: Schema.Union([Schema.Finite, Schema.String]),
  }),
  currency: Schema.String,
  id: Schema.Int,
  name: OptionalTextSchema,
});

type WiseRawBalance = typeof WiseRawBalanceSchema.Type;

export const WiseRawActivitySchema = Schema.Struct({
  createdOn: Schema.String,
  description: OptionalTextSchema,
  id: OptionalTextSchema,
  primaryAmount: OptionalTextSchema,
  resource: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        id: Schema.optional(
          Schema.NullOr(Schema.Union([Schema.String, Schema.Finite]))
        ),
        type: OptionalTextSchema,
      })
    )
  ),
  secondaryAmount: OptionalTextSchema,
  status: Schema.String,
  title: OptionalTextSchema,
  type: Schema.String,
  updatedOn: OptionalTextSchema,
});

export type WiseRawActivity = typeof WiseRawActivitySchema.Type;

const WiseRawActivitiesPageSchema = Schema.Struct({
  activities: Schema.Array(WiseRawActivitySchema),
  cursor: OptionalTextSchema,
});

export interface WiseActivitiesRequest {
  readonly cursor?: string | null;
  readonly profileId: number;
  readonly since?: string;
  readonly size?: number;
  readonly until?: string;
}

export interface WiseActivitiesPage {
  readonly activities: readonly WiseNormalizedActivity[];
  readonly nextCursor: string | null;
  readonly unreadable: readonly WiseRawActivity[];
}

const minorUnitExponents = new Map([
  ["BHD", 3],
  ["BIF", 0],
  ["CLF", 4],
  ["CLP", 0],
  ["DJF", 0],
  ["GNF", 0],
  ["IQD", 3],
  ["ISK", 0],
  ["JOD", 3],
  ["JPY", 0],
  ["KMF", 0],
  ["KRW", 0],
  ["KWD", 3],
  ["LYD", 3],
  ["OMR", 3],
  ["PYG", 0],
  ["RWF", 0],
  ["TND", 3],
  ["UGX", 0],
  ["UYI", 0],
  ["UYW", 4],
  ["VND", 0],
  ["VUV", 0],
  ["XAF", 0],
  ["XOF", 0],
  ["XPF", 0],
]);

const kindsByType = new Map<string, WiseActivityKind>([
  ["ASSETS_DISTRIBUTION", "distribution"],
  ["BALANCE_ASSET_FEE", "fee"],
  ["BALANCE_DEPOSIT", "transfer"],
  ["CARD_PAYMENT", "payment"],
  ["CONVERSION", "transfer"],
  ["DIRECT_DEBIT_TRANSACTION", "payment"],
  ["INTERBALANCE", "transfer"],
  ["TRANSFER", "transfer"],
]);

const statusesByWiseStatus = new Map<string, WiseActivityStatus>([
  ["CANCELLED", "skipped"],
  ["COMPLETED", "posted"],
  ["DECLINED", "skipped"],
]);

const statusHints = new Map([
  [401, "Wise rejected the API token"],
  [
    403,
    "Wise refused access; the token may lack this permission or the call needs strong customer authentication",
  ],
  [429, "Wise rate limit reached"],
]);

const markupTag = /<[^>]*>/gu;

const markupEntity = /&(?:amp|lt|gt|quot|#39|nbsp);/gu;

const entityText = new Map([
  ["&#39;", "'"],
  ["&amp;", "&"],
  ["&gt;", ">"],
  ["&lt;", "<"],
  ["&nbsp;", " "],
  ["&quot;", '"'],
]);

const whitespace = /\s+/gu;

const positiveTag = /<positive>/iu;

const displayed = /^(?<sign>[+-]?)\s*(?<digits>[\d,.]+)\s+(?<code>[A-Z]{3})$/u;

const displayedDecimal =
  /^(?<whole>\d+|\d{1,3}(?:,\d{3})+)(?:\.(?<fraction>\d+))?$/u;

const plainDecimal = /^(?<sign>-?)(?<whole>\d+)(?:\.(?<fraction>\d+))?$/u;

const trailingZeros = /0+$/u;

const trailingSlashes = /\/+$/u;

const exponentOf = (currency: string): number =>
  minorUnitExponents.get(currency) ?? 2;

const safeNumber = (value: bigint): Option.Option<number> =>
  value > BigInt(Number.MAX_SAFE_INTEGER) ||
  value < BigInt(Number.MIN_SAFE_INTEGER)
    ? Option.none()
    : Option.some(Number(value));

const magnitudeOf = (
  whole: string,
  fraction: string,
  currency: string
): Option.Option<bigint> => {
  const exponent = exponentOf(currency);

  const digits =
    fraction.length > exponent ? fraction.replace(trailingZeros, "") : fraction;

  if (digits.length > exponent) {
    return Option.none();
  }

  return Option.some(
    BigInt(`${whole.replaceAll(",", "")}${digits.padEnd(exponent, "0")}`)
  );
};

export const stripWiseMarkup = (text: string): string =>
  text
    .replaceAll(markupTag, "")
    .replaceAll(markupEntity, (entity) => entityText.get(entity) ?? entity)
    .replaceAll(whitespace, " ")
    .trim();

export const parseWiseDisplayAmount = (
  raw: string
): Option.Option<WiseParsedAmount> => {
  const tagged = positiveTag.test(raw);
  const match = displayed.exec(stripWiseMarkup(raw));
  const { code = "", digits = "", sign = "" } = match?.groups ?? {};
  const parts = displayedDecimal.exec(digits);

  if (match === null || parts === null || (tagged && sign === "-")) {
    return Option.none();
  }

  const { fraction = "", whole = "" } = parts.groups ?? {};
  const direction: WiseDirection = tagged || sign === "+" ? "in" : "out";

  return Option.flatMap(magnitudeOf(whole, fraction, code), (magnitude) =>
    Option.flatMap(safeNumber(magnitude), (minor) =>
      Schema.decodeOption(WiseParsedAmountSchema)({
        currency: code,
        direction,
        minor,
        signedMinor: Number(direction === "in" ? magnitude : -magnitude),
      })
    )
  );
};

export const decimalToMinorUnits = (
  value: number | string,
  currency: string
): Option.Option<number> => {
  const match = plainDecimal.exec(String(value).trim());

  if (match === null) {
    return Option.none();
  }

  const { fraction = "", sign = "", whole = "" } = match.groups ?? {};

  return Option.flatMap(magnitudeOf(whole, fraction, currency), (magnitude) =>
    safeNumber(sign === "-" ? -magnitude : magnitude)
  );
};

const presentText = (text: string | null | undefined): Option.Option<string> =>
  Option.filter(Option.fromNullishOr(text), (value) => value !== "");

const activityIdOf = (raw: WiseRawActivity): string =>
  Option.getOrElse(presentText(raw.id), () => String(raw.resource?.id ?? ""));

const statusOf = (wiseStatus: string): WiseActivityStatus =>
  statusesByWiseStatus.get(wiseStatus.toUpperCase()) ?? "pending";

const kindOf = (wiseType: string): WiseActivityKind =>
  kindsByType.get(wiseType.toUpperCase()) ?? "other";

const baseAmountOf = (
  secondary: string | null | undefined
): Option.Option<WiseParsedAmount | null> =>
  Option.match(presentText(secondary), {
    onNone: () => Option.some(null),
    onSome: parseWiseDisplayAmount,
  });

export const normalizeWiseActivity = (
  raw: WiseRawActivity
): Option.Option<WiseNormalizedActivity> =>
  Option.flatMap(
    Option.flatMap(presentText(raw.primaryAmount), parseWiseDisplayAmount),
    (sourceAmount) =>
      Option.flatMap(baseAmountOf(raw.secondaryAmount), (baseAmount) =>
        Option.flatMap(DateTime.make(raw.createdOn), (createdOn) =>
          Schema.decodeOption(WiseNormalizedActivitySchema)({
            baseAmount,
            description: stripWiseMarkup(raw.description ?? ""),
            id: activityIdOf(raw),
            kind: kindOf(raw.type),
            merchant: stripWiseMarkup(raw.title ?? ""),
            occurredAt: raw.createdOn,
            occurredOn: DateTime.formatIsoDateUtc(createdOn),
            rawType: raw.type,
            sourceAmount,
            status: statusOf(raw.status),
          })
        )
      )
  );

const firstPresent = (
  candidates: readonly (string | null | undefined)[]
): string => {
  for (const candidate of candidates) {
    const trimmed = candidate?.trim() ?? "";

    if (trimmed !== "") {
      return trimmed;
    }
  }

  return "";
};

const profileNameOf = (raw: WiseRawProfile): string => {
  const combinedName = [
    raw.firstName ?? raw.details?.firstName ?? "",
    raw.lastName ?? raw.details?.lastName ?? "",
  ]
    .join(" ")
    .trim();

  return raw.type.toLowerCase() === "business"
    ? firstPresent([
        raw.businessName,
        raw.details?.name,
        raw.fullName,
        combinedName,
      ])
    : firstPresent([
        raw.fullName,
        combinedName,
        raw.details?.name,
        raw.businessName,
      ]);
};

const normalizeProfile = (raw: WiseRawProfile): Option.Option<WiseProfile> =>
  Schema.decodeUnknownOption(WiseProfileSchema)({
    id: raw.id,
    kind: raw.type.toLowerCase(),
    name: profileNameOf(raw),
  });

const normalizeBalance = (raw: WiseRawBalance): Option.Option<WiseBalance> =>
  Option.flatMap(
    decimalToMinorUnits(raw.amount.value, raw.currency),
    (amountMinor) =>
      Schema.decodeOption(WiseBalanceSchema)({
        amountMinor,
        balanceId: raw.id,
        currency: raw.currency,
        name: raw.name ?? null,
      })
  );

const unavailable = (reason: string): ProviderUnavailable =>
  new ProviderUnavailable({ reason });

const statusReason = (what: string, status: number): string => {
  const hint = statusHints.get(status) ?? "Wise answered with an error";

  return `${what}: ${hint} (HTTP ${status})`;
};

const baseUrlOf = (config: WiseLiveConfig): string =>
  (config.baseUrl ?? wiseApiBaseUrl).replace(trailingSlashes, "");

const decodeProfiles = HttpClientResponse.schemaBodyJson(
  Schema.Array(WiseRawProfileSchema)
);

const decodeBalances = HttpClientResponse.schemaBodyJson(
  Schema.Array(WiseRawBalanceSchema)
);

const decodeActivitiesPage = HttpClientResponse.schemaBodyJson(
  WiseRawActivitiesPageSchema
);

const getWise = <A, E>(
  config: WiseLiveConfig,
  what: string,
  url: string,
  decode: (
    response: HttpClientResponse.HttpClientResponse
  ) => Effect.Effect<A, E>
): Effect.Effect<A, ProviderUnavailable, HttpClient.HttpClient> =>
  Effect.gen(function* requestWise() {
    const http = yield* HttpClient.HttpClient;

    const request = HttpClientRequest.get(url).pipe(
      HttpClientRequest.bearerToken(Redacted.value(config.token)),
      HttpClientRequest.setHeader("Accept", "application/json")
    );

    const response = yield* Effect.mapError(http.execute(request), () =>
      unavailable(`${what}: Wise could not be reached`)
    );

    if (response.status < 200 || response.status > 299) {
      return yield* unavailable(statusReason(what, response.status));
    }

    return yield* Effect.mapError(decode(response), () =>
      unavailable(`${what}: response does not match the expected schema`)
    );
  });

export const fetchWiseProfiles = (
  config: WiseLiveConfig
): Effect.Effect<
  readonly WiseProfile[],
  ProviderUnavailable,
  HttpClient.HttpClient
> =>
  Effect.gen(function* fetchProfiles() {
    const what = "Wise profiles";

    const profiles = yield* getWise(
      config,
      what,
      `${baseUrlOf(config)}/v2/profiles`,
      decodeProfiles
    );

    const normalized: WiseProfile[] = [];

    for (const profile of profiles) {
      const parsed = normalizeProfile(profile);

      if (Option.isNone(parsed)) {
        return yield* unavailable(
          `${what}: profile type is not personal or business`
        );
      }

      normalized.push(parsed.value);
    }

    return normalized;
  });

export const fetchWiseBalances = (
  config: WiseLiveConfig,
  profileId: number
): Effect.Effect<
  readonly WiseBalance[],
  ProviderUnavailable,
  HttpClient.HttpClient
> =>
  Effect.gen(function* fetchBalances() {
    const what = "Wise balances";

    const balances = yield* getWise(
      config,
      what,
      `${baseUrlOf(config)}/v4/profiles/${profileId}/balances?types=STANDARD`,
      decodeBalances
    );

    const normalized: WiseBalance[] = [];

    for (const balance of balances) {
      const parsed = normalizeBalance(balance);

      if (Option.isNone(parsed)) {
        return yield* unavailable(
          `${what}: a balance amount is not an exact decimal`
        );
      }

      normalized.push(parsed.value);
    }

    return normalized;
  });

const activitiesUrl = (
  config: WiseLiveConfig,
  request: WiseActivitiesRequest
): string => {
  const url = new URL(
    `${baseUrlOf(config)}/v1/profiles/${request.profileId}/activities`
  );

  url.searchParams.set("size", String(request.size ?? wiseActivitiesPageSize));

  if (request.since !== undefined) {
    url.searchParams.set("since", request.since);
  }

  if (request.until !== undefined) {
    url.searchParams.set("until", request.until);
  }

  const cursor = Option.getOrNull(presentText(request.cursor));

  if (cursor !== null) {
    url.searchParams.set("nextCursor", cursor);
  }

  return url.toString();
};

export const fetchWiseActivitiesPage = (
  config: WiseLiveConfig,
  request: WiseActivitiesRequest
): Effect.Effect<
  WiseActivitiesPage,
  ProviderUnavailable,
  HttpClient.HttpClient
> =>
  Effect.gen(function* fetchActivitiesPage() {
    const page = yield* getWise(
      config,
      "Wise activities",
      activitiesUrl(config, request),
      decodeActivitiesPage
    );

    const activities: WiseNormalizedActivity[] = [];
    const unreadable: WiseRawActivity[] = [];

    for (const raw of page.activities) {
      const normalized = normalizeWiseActivity(raw);

      if (Option.isSome(normalized)) {
        activities.push(normalized.value);
      } else {
        unreadable.push(raw);
      }
    }

    return {
      activities,
      nextCursor: Option.getOrNull(presentText(page.cursor)),
      unreadable,
    };
  });

const postedLine = (activity: WiseNormalizedActivity): RawProviderLine => ({
  amountMinor: activity.sourceAmount.signedMinor,
  bookedOn: activity.occurredOn,
  currency: activity.sourceAmount.currency,
  description:
    activity.merchant === "" ? activity.description : activity.merchant,
  providerLineId: activity.id,
});

const unreadableLine = (raw: WiseRawActivity): RawProviderLine => ({
  amountMinor: null,
  bookedOn: Option.getOrElse(
    Option.map(DateTime.make(raw.createdOn), DateTime.formatIsoDateUtc),
    () => raw.createdOn
  ),
  currency: null,
  description: stripWiseMarkup(raw.title ?? ""),
  providerLineId: activityIdOf(raw),
});

export const wiseActivitiesToRawPage = (
  page: WiseActivitiesPage
): RawProviderPage => ({
  lines: [
    ...page.activities.flatMap((activity) =>
      activity.status === "posted" ? [postedLine(activity)] : []
    ),
    ...page.unreadable.flatMap((raw) =>
      statusOf(raw.status) === "posted" ? [unreadableLine(raw)] : []
    ),
  ],
  nextCursor: page.nextCursor,
});

export const wiseLiveBankProvider = (
  config: WiseLiveConfig,
  profileId: number
): Effect.Effect<BankProviderService, never, HttpClient.HttpClient> =>
  Effect.gen(function* wiseLiveProvider() {
    const http = yield* HttpClient.HttpClient;

    return {
      fetchPage: (request) =>
        fetchWiseActivitiesPage(config, {
          cursor: request.cursor,
          profileId,
        }).pipe(
          Effect.map(wiseActivitiesToRawPage),
          Effect.provideService(HttpClient.HttpClient, http)
        ),
    };
  });
