import { minorUnitExponent } from "@pecunia/core/model";
import { SqliteClient } from "@pecunia/database/sqlite-client";
import type {
  SqlValue,
  SqliteClientError,
} from "@pecunia/database/sqlite-client";
import { Clock, Effect, Option, Result, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import { decimalUnits } from "./decimal.js";
import { InvestmentsUnavailable } from "./investments-unavailable.js";
import { CurrencyCodeSchema } from "./model.js";

const REQUEST_TIMEOUT = "10 seconds";

const MARKET_ASSET_TYPES: ReadonlySet<string> = new Set([
  "bond",
  "etf",
  "fund",
  "other",
  "stock",
]);

const COINGECKO_IDS: ReadonlyMap<string, string> = new Map([
  ["ADA", "cardano"],
  ["AVAX", "avalanche-2"],
  ["BTC", "bitcoin"],
  ["DOGE", "dogecoin"],
  ["DOT", "polkadot"],
  ["ETH", "ethereum"],
  ["LINK", "chainlink"],
  ["MATIC", "matic-network"],
  ["SOL", "solana"],
  ["USDC", "usd-coin"],
  ["USDT", "tether"],
  ["XRP", "ripple"],
]);

const OpenHoldingRowSchema = Schema.Struct({
  asset_type: Schema.String,
  currency: Schema.String,
  id: Schema.String,
  name: Schema.String,
  profile_id: Schema.String,
  state: Schema.String,
  symbol: Schema.String,
});

type OpenHoldingRow = typeof OpenHoldingRowSchema.Type;

const YahooChartSchema = Schema.Struct({
  chart: Schema.Struct({
    result: Schema.Array(
      Schema.Struct({
        meta: Schema.Struct({
          currency: Schema.String,
          regularMarketPrice: Schema.Finite,
        }),
      })
    ),
  }),
});

const CoinGeckoPricesSchema = Schema.Record(
  Schema.String,
  Schema.Struct({ usd: Schema.Finite })
);

const decodeYahooChart = HttpClientResponse.schemaBodyJson(YahooChartSchema);

const decodeCoinGeckoPrices = HttpClientResponse.schemaBodyJson(
  CoinGeckoPricesSchema
);

export interface LivePriceFailure {
  readonly holdingId: string;
  readonly reason: string;
  readonly symbol: string;
}

export interface LivePriceRefreshSummary {
  readonly cashPriced: number;
  readonly cryptoPriced: number;
  readonly failed: readonly LivePriceFailure[];
  readonly marketPriced: number;
  readonly totalOpen: number;
  readonly updated: number;
}

export interface LivePriceRefreshOptions {
  readonly profileId?: string;
}

interface Quote {
  readonly currency: string;
  readonly minor: number;
}

type PriceKind = "cash" | "crypto" | "market";

type Resolution =
  | { readonly kind: "failed"; readonly reason: string }
  | {
      readonly kind: "priced";
      readonly price: Quote;
      readonly source: PriceKind;
    };

const unavailable = (
  cause: SqliteClientError | Error
): InvestmentsUnavailable =>
  new InvestmentsUnavailable({
    cause,
    message: `Could not read open holdings in the D1 investments store: ${cause.message}`,
    operation: "read open holdings",
    repair:
      "Check that the D1 migrations are applied and the database binding is reachable, then retry.",
  });

const positiveQuote = (quote: Quote): Option.Option<Quote> =>
  Number.isSafeInteger(quote.minor) && quote.minor > 0
    ? Option.some(quote)
    : Option.none<Quote>();

const exactQuote = (price: number, currency: string): Option.Option<Quote> =>
  Schema.decodeOption(CurrencyCodeSchema)(currency).pipe(
    Option.flatMap((code) => {
      const exponent = minorUnitExponent(code);

      return decimalUnits(price.toFixed(exponent), exponent).pipe(
        Option.flatMap((units) =>
          positiveQuote({ currency, minor: Number(units) })
        )
      );
    })
  );

const quoteOfChart = (
  chart: typeof YahooChartSchema.Type
): Option.Option<Quote> => {
  const [first] = chart.chart.result;

  if (first === undefined || first.meta.regularMarketPrice <= 0) {
    return Option.none<Quote>();
  }

  const { currency, regularMarketPrice } = first.meta;

  if (currency === "GBp" || currency === "GBX") {
    return positiveQuote({
      currency: "GBP",
      minor: Math.round(regularMarketPrice),
    });
  }

  return exactQuote(regularMarketPrice, currency.toUpperCase());
};

const requestQuote = <E>(
  url: string,
  decode: (
    response: HttpClientResponse.HttpClientResponse
  ) => Effect.Effect<Option.Option<Quote>, E>
): Effect.Effect<Option.Option<Quote>, never, HttpClient.HttpClient> =>
  Effect.gen(function* requestOneQuote() {
    const http = yield* HttpClient.HttpClient;

    const request = HttpClientRequest.get(url).pipe(
      HttpClientRequest.setHeader("User-Agent", "Mozilla/5.0"),
      HttpClientRequest.setHeader("Accept", "application/json")
    );

    const fetched = yield* http.execute(request).pipe(
      Effect.timeout(REQUEST_TIMEOUT),
      Effect.flatMap(
        (response): Effect.Effect<Option.Option<Quote>, E> =>
          response.status >= 200 && response.status <= 299
            ? decode(response)
            : Effect.succeed(Option.none<Quote>())
      ),
      Effect.result
    );

    return Result.isFailure(fetched) ? Option.none<Quote>() : fetched.success;
  });

const yahooQuote = (
  candidate: string
): Effect.Effect<Option.Option<Quote>, never, HttpClient.HttpClient> =>
  requestQuote(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(candidate)}?interval=1d&range=1d`,
    (response) => decodeYahooChart(response).pipe(Effect.map(quoteOfChart))
  );

const coinGeckoQuote = (
  id: string
): Effect.Effect<Option.Option<Quote>, never, HttpClient.HttpClient> =>
  requestQuote(
    `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(id)}&vs_currencies=usd`,
    (response) =>
      decodeCoinGeckoPrices(response).pipe(
        Effect.map((prices) =>
          Option.fromNullishOr(prices[id]).pipe(
            Option.flatMap((entry) => exactQuote(entry.usd, "USD"))
          )
        )
      )
  );

const firstYahooQuote = (
  candidates: readonly string[]
): Effect.Effect<Option.Option<Quote>, never, HttpClient.HttpClient> =>
  Effect.gen(function* tryCandidates() {
    for (const candidate of candidates) {
      const quote = yield* yahooQuote(candidate);

      if (Option.isSome(quote)) {
        return quote;
      }
    }

    return Option.none<Quote>();
  });

const marketCandidatesOf = (row: OpenHoldingRow): readonly string[] => {
  const base = row.symbol.trim().toUpperCase();

  if (base.includes(".")) {
    return [base];
  }

  if (row.currency === "GBP") {
    return [base, `${base}.L`];
  }

  if (row.currency === "EUR") {
    return [base, `${base}.AS`, `${base}.DE`];
  }

  return [base];
};

const failed = (row: OpenHoldingRow, detail: string): Resolution => ({
  kind: "failed",
  reason: `${row.symbol}: ${detail}`,
});

const resolveCash = (row: OpenHoldingRow): Resolution =>
  Schema.decodeOption(CurrencyCodeSchema)(row.currency).pipe(
    Option.match({
      onNone: () => failed(row, "holding currency is not a valid code"),
      onSome: (code): Resolution => ({
        kind: "priced",
        price: { currency: row.currency, minor: 10 ** minorUnitExponent(code) },
        source: "cash",
      }),
    })
  );

const resolveMarket = (
  row: OpenHoldingRow
): Effect.Effect<Resolution, never, HttpClient.HttpClient> =>
  firstYahooQuote(marketCandidatesOf(row)).pipe(
    Effect.map(
      Option.match({
        onNone: () => failed(row, "no usable market quote from Yahoo"),
        onSome: (price): Resolution => ({
          kind: "priced",
          price,
          source: "market",
        }),
      })
    )
  );

const geckoFallback = (
  geckoId: string | undefined
): Effect.Effect<Option.Option<Quote>, never, HttpClient.HttpClient> =>
  geckoId === undefined
    ? Effect.succeed(Option.none<Quote>())
    : coinGeckoQuote(geckoId);

const resolveCrypto = (
  row: OpenHoldingRow
): Effect.Effect<Resolution, never, HttpClient.HttpClient> =>
  Effect.gen(function* resolveCryptoQuote() {
    const base = row.symbol.trim().toUpperCase();

    const yahoo = yield* yahooQuote(`${base}-USD`);

    const geckoId = COINGECKO_IDS.get(base);

    const quote = Option.isSome(yahoo)
      ? yahoo
      : yield* geckoFallback(geckoId);

    return quote.pipe(
      Option.match({
        onNone: () =>
          failed(row, "no usable crypto quote from Yahoo or CoinGecko"),
        onSome: (price): Resolution => ({
          kind: "priced",
          price,
          source: "crypto",
        }),
      })
    );
  });

const resolveRow = (
  row: OpenHoldingRow
): Effect.Effect<Resolution, never, HttpClient.HttpClient> => {
  if (row.state === "pending") {
    return Effect.succeed(
      failed(row, "a pending holding takes no price until it settles")
    );
  }

  if (row.asset_type === "cash") {
    return Effect.succeed(resolveCash(row));
  }

  if (row.asset_type === "crypto") {
    return resolveCrypto(row);
  }

  if (MARKET_ASSET_TYPES.has(row.asset_type)) {
    return resolveMarket(row);
  }

  return Effect.succeed(
    failed(row, `unsupported asset type ${row.asset_type}`)
  );
};

const refreshRow = (
  row: OpenHoldingRow,
  now: number
): Effect.Effect<Resolution, never, HttpClient.HttpClient | SqliteClient> =>
  Effect.gen(function* refreshOneHolding() {
    const client = yield* SqliteClient;

    const resolution = yield* resolveRow(row);

    if (resolution.kind === "failed") {
      return resolution;
    }

    const written = yield* client
      .execute(
        "UPDATE holdings SET last_price_minor = ?, last_price_currency = ?, priced_at = ?, updated_at = ? WHERE id = ?",
        [resolution.price.minor, resolution.price.currency, now, now, row.id]
      )
      .pipe(Effect.result);

    if (Result.isFailure(written)) {
      return failed(row, `could not store price: ${written.failure.message}`);
    }

    return resolution;
  });

export const refreshLivePricesInD1 = Effect.fn("refreshLivePricesInD1")(
  function* refreshLivePricesInD1(options: LivePriceRefreshOptions = {}) {
    const client = yield* SqliteClient;

    const { profileId } = options;

    const params: readonly SqlValue[] =
      profileId === undefined ? [] : [profileId];

    const scope = profileId === undefined ? "" : " AND profile_id = ?";

    const rows = yield* client
      .query(
        `SELECT id, profile_id, symbol, name, asset_type, currency, state FROM holdings WHERE state != 'closed'${scope} ORDER BY id ASC`,
        params,
        OpenHoldingRowSchema
      )
      .pipe(Effect.mapError(unavailable));

    const now = yield* Clock.currentTimeMillis;

    const failures: LivePriceFailure[] = [];

    let cashPriced = 0;
    let marketPriced = 0;
    let cryptoPriced = 0;

    for (const row of rows) {
      const resolution = yield* refreshRow(row, now);

      if (resolution.kind === "failed") {
        failures.push({
          holdingId: row.id,
          reason: resolution.reason,
          symbol: row.symbol,
        });
      } else if (resolution.source === "cash") {
        cashPriced += 1;
      } else if (resolution.source === "crypto") {
        cryptoPriced += 1;
      } else {
        marketPriced += 1;
      }
    }

    const summary: LivePriceRefreshSummary = {
      cashPriced,
      cryptoPriced,
      failed: failures,
      marketPriced,
      totalOpen: rows.length,
      updated: cashPriced + marketPriced + cryptoPriced,
    };

    return summary;
  }
);
