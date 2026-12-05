import { describe, expect, it } from "@effect/vitest";
import { openDemoSqliteLayer } from "@pecunia/database/node-sqlite";
import { SqliteClient } from "@pecunia/database/sqlite-client";
import type { SqlValue } from "@pecunia/database/sqlite-client";
import { Effect, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";

import { refreshLivePricesInD1 } from "../src/live-prices.js";

const EXAMPLE_LTD_ID = "0192f0c1-0001-702d-8484-48490b729601";

const SEEDED_PLATFORM = "generic-broker";

const CRYPTO_PLATFORM = "generic-crypto-exchange";

const PENDING_DEMO_TECH = "0192f0c1-0022-7fa5-836b-36b4f12ac1f0";

const yahooBodyOf = (currency: string, price: number) => ({
  chart: { result: [{ meta: { currency, regularMarketPrice: price } }] },
});

const yahooQuotes: ReadonlyMap<
  string,
  ReturnType<typeof yahooBodyOf>
> = new Map([
  ["/v8/finance/chart/ACME", yahooBodyOf("USD", 187.42)],
  ["/v8/finance/chart/UKCO.L", yahooBodyOf("GBp", 1234.5)],
  ["/v8/finance/chart/BTC-USD", yahooBodyOf("USD", 65_000.12)],
]);

const responseOf = (url: URL): Response => {
  if (url.hostname === "api.coingecko.com") {
    return url.searchParams.get("ids") === "ethereum"
      ? Response.json({ ethereum: { usd: 3000.5 } })
      : Response.json({}, { status: 404 });
  }

  const body = yahooQuotes.get(url.pathname);

  return body === undefined
    ? Response.json({}, { status: 404 })
    : Response.json(body);
};

const fakeMarket = HttpClient.make((request, url) =>
  Effect.sync(() => HttpClientResponse.fromWeb(request, responseOf(url)))
);

const HoldingPriceRowSchema = Schema.Struct({
  id: Schema.String,
  last_price_currency: Schema.NullOr(Schema.String),
  last_price_minor: Schema.NullOr(Schema.Int),
  priced_at: Schema.NullOr(Schema.Int),
});

interface NewHolding {
  readonly assetType: string;
  readonly currency: string;
  readonly id: string;
  readonly platformId: string;
  readonly symbol: string;
}

const insertHolding = (holding: NewHolding) =>
  Effect.gen(function* insertOne() {
    const client = yield* SqliteClient;

    const params: readonly SqlValue[] = [
      holding.id,
      EXAMPLE_LTD_ID,
      holding.platformId,
      holding.symbol,
      `Demo ${holding.symbol}`,
      holding.assetType,
      1_000_000,
      holding.currency,
      "2026-01-02",
      1,
      1,
    ];

    yield* client.execute(
      `INSERT INTO holdings (
        id, profile_id, platform_id, symbol, name, asset_type,
        quantity_micros, currency, state, opened_on, notes,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, '', ?, ?)`,
      params
    );
  });

const priceOf = (id: string) =>
  Effect.gen(function* readPrice() {
    const client = yield* SqliteClient;

    const rows = yield* client.query(
      "SELECT id, last_price_minor, last_price_currency, priced_at FROM holdings WHERE id = ?",
      [id],
      HoldingPriceRowSchema
    );

    return rows[0];
  });

const withMarketAndD1 = <A, E>(
  effect: Effect.Effect<A, E, HttpClient.HttpClient | SqliteClient>
): Effect.Effect<A, E> =>
  Effect.provide(
    Effect.provideService(effect, HttpClient.HttpClient, fakeMarket),
    openDemoSqliteLayer()
  );

describe("live price refresh", () => {
  it.effect(
    "prices each asset class so the dashboard values holdings at today's quote",
    () =>
      withMarketAndD1(
        Effect.gen(function* refreshAll() {
          yield* insertHolding({
            assetType: "cash",
            currency: "GBP",
            id: "live-cash",
            platformId: SEEDED_PLATFORM,
            symbol: "CASH-GBP",
          });

          yield* insertHolding({
            assetType: "stock",
            currency: "USD",
            id: "live-us-stock",
            platformId: SEEDED_PLATFORM,
            symbol: "acme",
          });

          yield* insertHolding({
            assetType: "stock",
            currency: "GBP",
            id: "live-uk-stock",
            platformId: SEEDED_PLATFORM,
            symbol: "UKCO",
          });

          yield* insertHolding({
            assetType: "crypto",
            currency: "USD",
            id: "live-btc",
            platformId: CRYPTO_PLATFORM,
            symbol: "BTC",
          });

          yield* insertHolding({
            assetType: "crypto",
            currency: "USD",
            id: "live-eth",
            platformId: CRYPTO_PLATFORM,
            symbol: "ETH",
          });

          const summary = yield* refreshLivePricesInD1({
            profileId: EXAMPLE_LTD_ID,
          });

          expect(summary.cashPriced).toBe(1);
          expect(summary.marketPriced).toBe(2);
          expect(summary.cryptoPriced).toBe(2);
          expect(summary.updated).toBe(5);

          const failedIds = summary.failed.map((entry) => entry.holdingId);

          expect(failedIds).not.toContain("live-cash");
          expect(failedIds).not.toContain("live-us-stock");
          expect(failedIds).not.toContain("live-uk-stock");
          expect(failedIds).not.toContain("live-btc");
          expect(failedIds).not.toContain("live-eth");

          const cash = yield* priceOf("live-cash");

          expect(cash?.last_price_minor).toBe(100);
          expect(cash?.last_price_currency).toBe("GBP");
          expect(cash?.priced_at).not.toBeNull();

          const usStock = yield* priceOf("live-us-stock");

          expect(usStock?.last_price_minor).toBe(18_742);
          expect(usStock?.last_price_currency).toBe("USD");
          expect(usStock?.priced_at).not.toBeNull();

          const btc = yield* priceOf("live-btc");

          expect(btc?.last_price_minor).toBe(6_500_012);
          expect(btc?.last_price_currency).toBe("USD");
          expect(btc?.priced_at).not.toBeNull();
        })
      )
  );

  it.effect(
    "stores a London quote quoted in pence as whole pence of GBP, never times 100",
    () =>
      withMarketAndD1(
        Effect.gen(function* refreshPence() {
          yield* insertHolding({
            assetType: "stock",
            currency: "GBP",
            id: "live-pence",
            platformId: SEEDED_PLATFORM,
            symbol: "UKCO",
          });

          yield* refreshLivePricesInD1({ profileId: EXAMPLE_LTD_ID });

          const row = yield* priceOf("live-pence");

          expect(row?.last_price_minor).toBe(1235);
          expect(row?.last_price_minor).not.toBe(123_450);
          expect(row?.last_price_currency).toBe("GBP");
        })
      )
  );

  it.effect(
    "falls back to CoinGecko when Yahoo has no pair so a coin is still priced in USD cents",
    () =>
      withMarketAndD1(
        Effect.gen(function* refreshFallback() {
          yield* insertHolding({
            assetType: "crypto",
            currency: "USD",
            id: "live-eth",
            platformId: CRYPTO_PLATFORM,
            symbol: "ETH",
          });

          yield* refreshLivePricesInD1({ profileId: EXAMPLE_LTD_ID });

          const row = yield* priceOf("live-eth");

          expect(row?.last_price_minor).toBe(300_050);
          expect(row?.last_price_currency).toBe("USD");
        })
      )
  );

  it.effect(
    "reports an unquotable ticker as failed without blocking the holdings that did price",
    () =>
      withMarketAndD1(
        Effect.gen(function* refreshWithFailure() {
          yield* insertHolding({
            assetType: "stock",
            currency: "USD",
            id: "live-missing",
            platformId: SEEDED_PLATFORM,
            symbol: "NOSUCH",
          });

          yield* insertHolding({
            assetType: "stock",
            currency: "USD",
            id: "live-ok",
            platformId: SEEDED_PLATFORM,
            symbol: "ACME",
          });

          const summary = yield* refreshLivePricesInD1({
            profileId: EXAMPLE_LTD_ID,
          });

          const failedIds = summary.failed.map((entry) => entry.holdingId);

          expect(failedIds).toContain("live-missing");
          expect(failedIds).toContain(PENDING_DEMO_TECH);
          expect(failedIds).not.toContain("live-ok");
          expect(summary.totalOpen).toBe(
            summary.updated + summary.failed.length
          );

          const missing = yield* priceOf("live-missing");

          expect(missing?.last_price_minor).toBeNull();
          expect(missing?.priced_at).toBeNull();

          const pending = yield* priceOf(PENDING_DEMO_TECH);

          expect(pending?.last_price_minor).toBeNull();

          const priced = yield* priceOf("live-ok");

          expect(priced?.last_price_minor).toBe(18_742);
        })
      )
  );
});
