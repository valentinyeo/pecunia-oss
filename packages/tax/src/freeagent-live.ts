import { codecs, parse } from "@pecunia/core/model";
import type {
  CurrencyCode,
  DateOnly,
  Money,
  TaxObligationStatus,
} from "@pecunia/core/model";
import { Effect, Option, Redacted, Result, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import { parseDecimalAmount } from "./amount.js";
import { declarationKey } from "./dues.js";
import { FreeAgentLiveError } from "./freeagent-live-error.js";
import { TaxObligationStatusSchema } from "./model.js";
import type { DueDeclaration } from "./model.js";

export const freeAgentApiBaseUrl = "https://api.freeagent.com";

export interface FreeAgentLiveConfig {
  readonly baseUrl?: string;
  readonly clientId: Redacted.Redacted;
  readonly clientSecret: Redacted.Redacted;
  readonly refreshToken: Redacted.Redacted;
}

export interface FreeAgentYearStart {
  readonly day: number;
  readonly month: number;
}

export interface FreeAgentLiveSnapshot {
  readonly companyCurrency: CurrencyCode;
  readonly declarations: readonly DueDeclaration[];
  readonly jurisdiction: string;
  readonly reportedKinds: readonly string[];
  readonly returnsCount: number;
  readonly yearStart: FreeAgentYearStart;
}

const selfAssessment = "SelfAssessment";

const selfAssessmentLabel = "Self Assessment";

const ukCountry = "United Kingdom";

const ukJurisdiction = "UK";

const ukYearStart: FreeAgentYearStart = { day: 6, month: 4 };

const userAgent = "pecunia-oss/1.0";

const markedPaidReason = "Marked as paid in FreeAgent";

const unknownBooksStatus = "estimated";

const paidStatuses = new Set(["marked_as_paid", "paid"]);

const trailingSlashes = /\/+$/u;

const OptionalTextSchema = Schema.optional(Schema.NullOr(Schema.String));

const TokenSchema = Schema.Struct({ access_token: Schema.NonEmptyString });

const CompanySchema = Schema.Struct({
  company: Schema.Struct({
    country: OptionalTextSchema,
    currency: Schema.String,
    type: OptionalTextSchema,
  }),
});

const UsersSchema = Schema.Struct({
  users: Schema.Array(
    Schema.Struct({
      hidden: Schema.optional(Schema.NullOr(Schema.Boolean)),
      role: OptionalTextSchema,
      url: Schema.NonEmptyString,
    })
  ),
});

type FreeAgentUser = (typeof UsersSchema.Type)["users"][number];

const PaymentSchema = Schema.Struct({
  amount_due: Schema.optionalKey(Schema.Unknown),
  due_on: Schema.optionalKey(Schema.Unknown),
  label: OptionalTextSchema,
  status: OptionalTextSchema,
});

type FreeAgentPayment = typeof PaymentSchema.Type;

const ReturnsSchema = Schema.Struct({
  self_assessment_returns: Schema.Array(
    Schema.Struct({
      filing_status: OptionalTextSchema,
      payments: Schema.optional(Schema.NullOr(Schema.Array(PaymentSchema))),
      period_ends_on: Schema.optionalKey(Schema.Unknown),
      period_starts_on: Schema.optionalKey(Schema.Unknown),
    })
  ),
});

const decodeToken = HttpClientResponse.schemaBodyJson(TokenSchema);

const decodeCompany = HttpClientResponse.schemaBodyJson(CompanySchema);

const decodeUsers = HttpClientResponse.schemaBodyJson(UsersSchema);

const decodeReturns = HttpClientResponse.schemaBodyJson(ReturnsSchema);

const textOf = Schema.decodeUnknownOption(Schema.String);

const liveError = (reason: string, message: string): FreeAgentLiveError =>
  new FreeAgentLiveError({ message, reason });

const baseUrlOf = (config: FreeAgentLiveConfig): string =>
  (config.baseUrl ?? freeAgentApiBaseUrl).replace(trailingSlashes, "");

const jsonHeaders = {
  Accept: "application/json",
  "User-Agent": userAgent,
};

const send = <A, E>(
  step: string,
  request: HttpClientRequest.HttpClientRequest,
  decode: (
    response: HttpClientResponse.HttpClientResponse
  ) => Effect.Effect<A, E>
): Effect.Effect<A, FreeAgentLiveError, HttpClient.HttpClient> =>
  Effect.gen(function* sendFreeAgent() {
    const http = yield* HttpClient.HttpClient;

    const response = yield* Effect.mapError(http.execute(request), () =>
      liveError(
        "Unreachable",
        `FreeAgent ${step} failed. The FreeAgent API could not be reached. Fix: check the network and \`baseUrl\`, then rerun the sync.`
      )
    );

    if (response.status < 200 || response.status > 299) {
      return yield* liveError(
        `HTTP${response.status}`,
        `FreeAgent ${step} failed. FreeAgent answered HTTP ${response.status}. Fix: renew \`FREEAGENT_REFRESH_TOKEN\` if the status is 400 or 401, otherwise rerun the sync.`
      );
    }

    return yield* Effect.mapError(decode(response), () =>
      liveError(
        "UnexpectedBody",
        `FreeAgent ${step} failed. The response does not match the expected schema. Fix: compare the \`/v2\` response with \`packages/tax/src/freeagent-live.ts\`.`
      )
    );
  });

const getJson = <A, E>(
  config: FreeAgentLiveConfig,
  accessToken: string,
  step: string,
  path: string,
  decode: (
    response: HttpClientResponse.HttpClientResponse
  ) => Effect.Effect<A, E>
): Effect.Effect<A, FreeAgentLiveError, HttpClient.HttpClient> =>
  send(
    step,
    HttpClientRequest.get(`${baseUrlOf(config)}${path}`).pipe(
      HttpClientRequest.setHeaders(jsonHeaders),
      HttpClientRequest.bearerToken(accessToken)
    ),
    decode
  );

const refreshAccessToken = (
  config: FreeAgentLiveConfig
): Effect.Effect<string, FreeAgentLiveError, HttpClient.HttpClient> =>
  Effect.gen(function* refreshToken() {
    const form = new URLSearchParams({
      client_id: Redacted.value(config.clientId),
      client_secret: Redacted.value(config.clientSecret),
      grant_type: "refresh_token",
      refresh_token: Redacted.value(config.refreshToken),
    }).toString();

    const request = HttpClientRequest.post(
      `${baseUrlOf(config)}/v2/token_endpoint`
    ).pipe(
      HttpClientRequest.setHeaders(jsonHeaders),
      HttpClientRequest.bodyText(form, "application/x-www-form-urlencoded")
    );

    const token = yield* send("token refresh", request, decodeToken);

    return token.access_token;
  });

const jurisdictionOf = (country: string | null | undefined): string => {
  const trimmed = (country ?? ukCountry).trim();

  return trimmed === "" || trimmed === ukCountry ? ukJurisdiction : trimmed;
};

const ownerOf = (
  users: readonly FreeAgentUser[]
): FreeAgentUser | undefined => {
  const visible = users.filter((user) => user.hidden !== true);

  return visible.find((user) => user.role === "Owner") ?? visible[0];
};

const userIdOf = (url: string): string =>
  url.replace(trailingSlashes, "").split("/").at(-1) ?? "";

const statusOf = (raw: string | null | undefined): TaxObligationStatus => {
  const normalized = (raw ?? "").trim();

  if (paidStatuses.has(normalized.toLowerCase())) {
    return TaxObligationStatusSchema.cases.WrittenOff.make({
      reason: markedPaidReason,
    });
  }

  return TaxObligationStatusSchema.cases.Estimated.make({
    booksStatus: normalized === "" ? unknownBooksStatus : normalized,
  });
};

const labelOf = (raw: string | null | undefined): string => {
  const trimmed = (raw ?? "").trim();

  return trimmed === "" ? selfAssessmentLabel : trimmed;
};

const placeOf = (returnIndex: number, paymentIndex: number): string =>
  `return ${returnIndex + 1} payment ${paymentIndex + 1}`;

const rejectedPayment = (where: string, why: string): FreeAgentLiveError =>
  liveError(
    "PaymentRejected",
    `FreeAgent ${where} cannot be stored. ${why} Fix: correct the payment in FreeAgent, then rerun \`POST /app/sync/freeagent\`.`
  );

const dateOf = (
  text: Option.Option<string>,
  where: string,
  field: string
): Effect.Effect<DateOnly, FreeAgentLiveError> =>
  Option.match(text, {
    onNone: () =>
      Effect.fail(rejectedPayment(where, `Its \`${field}\` is not text.`)),
    onSome: (value) =>
      Effect.fromResult(
        Result.mapError(codecs.dateOnly.decode(value), () =>
          rejectedPayment(where, `Its \`${field}\` is not a calendar date.`)
        )
      ),
  });

const moneyOf = (
  text: Option.Option<string>,
  currency: CurrencyCode,
  where: string
): Effect.Effect<Money, FreeAgentLiveError> =>
  Option.match(text, {
    onNone: () =>
      Effect.fail(rejectedPayment(where, "Its `amount_due` is not text.")),
    onSome: (value) =>
      Result.match(parseDecimalAmount(value, currency), {
        onFailure: (rejection) =>
          Effect.fail(
            rejectedPayment(
              where,
              `Its \`amount_due\` was refused as ${rejection}.`
            )
          ),
        onSuccess: (minor) =>
          Effect.succeed(parse(codecs.money, { currency, minor })),
      }),
  });

const declarationOf = (
  payment: FreeAgentPayment,
  periodEndsOn: DateOnly,
  currency: CurrencyCode,
  where: string
): Effect.Effect<DueDeclaration, FreeAgentLiveError> =>
  Effect.gen(function* parsePayment() {
    const amount = yield* moneyOf(textOf(payment.amount_due), currency, where);

    const dueOn = yield* dateOf(textOf(payment.due_on), where, "due_on");

    return {
      amount,
      dueOn,
      kind: selfAssessment,
      label: labelOf(payment.label),
      periodEndsOn,
      status: statusOf(payment.status),
    };
  });

export const fetchLiveFreeAgentDues = (
  config: FreeAgentLiveConfig
): Effect.Effect<
  FreeAgentLiveSnapshot,
  FreeAgentLiveError,
  HttpClient.HttpClient
> =>
  Effect.gen(function* fetchDues() {
    const accessToken = yield* refreshAccessToken(config);

    const { company } = yield* getJson(
      config,
      accessToken,
      "company read",
      "/v2/company",
      decodeCompany
    );

    const companyCurrency = yield* Effect.fromResult(
      Result.mapError(codecs.currencyCode.decode(company.currency), () =>
        liveError(
          "CompanyCurrency",
          "FreeAgent company read failed. The company currency is not a three letter code. Fix: set the company currency in FreeAgent settings."
        )
      )
    );

    const { users } = yield* getJson(
      config,
      accessToken,
      "users read",
      "/v2/users",
      decodeUsers
    );

    const owner = ownerOf(users);

    const userId = owner === undefined ? "" : userIdOf(owner.url);

    if (userId === "") {
      return yield* liveError(
        "NoOwner",
        "FreeAgent users read failed. No visible user owns the company. Fix: make the account owner visible in FreeAgent, then rerun the sync."
      );
    }

    const returns = yield* getJson(
      config,
      accessToken,
      "self assessment returns read",
      `/v2/users/${encodeURIComponent(userId)}/self_assessment_returns`,
      decodeReturns
    );

    const declarations: DueDeclaration[] = [];

    const seen = new Set<string>();

    const taxReturns = returns.self_assessment_returns;

    for (const [returnIndex, taxReturn] of taxReturns.entries()) {
      const payments = taxReturn.payments ?? [];

      if (payments.length > 0) {
        const periodEndsOn = yield* dateOf(
          textOf(taxReturn.period_ends_on),
          `return ${returnIndex + 1}`,
          "period_ends_on"
        );

        for (const [paymentIndex, payment] of payments.entries()) {
          const where = placeOf(returnIndex, paymentIndex);

          const declaration = yield* declarationOf(
            payment,
            periodEndsOn,
            companyCurrency,
            where
          );

          const key = declarationKey(declaration);

          if (seen.has(key)) {
            return yield* rejectedPayment(
              where,
              "It repeats the kind, label, period end and due date of an earlier payment."
            );
          }

          seen.add(key);

          declarations.push(declaration);
        }
      }
    }

    return {
      companyCurrency,
      declarations,
      jurisdiction: jurisdictionOf(company.country),
      reportedKinds: [selfAssessment],
      returnsCount: taxReturns.length,
      yearStart: ukYearStart,
    };
  });
