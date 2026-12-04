import { expect, it } from "@effect/vitest";
import { Effect, Option, Redacted, Ref } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";

import { makeMemoryBankLineStore } from "../src/memory-store.js";
import {
  decimalToMinorUnits,
  fetchWiseActivitiesPage,
  fetchWiseBalances,
  fetchWiseProfiles,
  normalizeWiseActivity,
  parseWiseDisplayAmount,
  stripWiseMarkup,
  wiseLiveBankProvider,
} from "../src/wise-live.js";
import type { WiseLiveConfig, WiseRawActivity } from "../src/wise-live.js";
import {
  expectFailed,
  expectSynced,
  makeRandom,
  makeRecordingClock,
  pick,
  randomInteger,
  runSyncWith,
  syncRequest,
} from "./support.js";

const demoToken = "demo-token-not-a-real-credential";

const config: WiseLiveConfig = {
  baseUrl: "https://wise.test/",
  token: Redacted.make(demoToken),
};

interface SeenRequest {
  readonly authorization: string | undefined;
  readonly url: URL;
}

interface FakeWise {
  readonly client: HttpClient.HttpClient;
  readonly seen: Effect.Effect<readonly SeenRequest[]>;
}

const fakeWise = (
  respond: (url: URL, call: number) => Response
): Effect.Effect<FakeWise> =>
  Effect.gen(function* fakeWiseServer() {
    const seen = yield* Ref.make<readonly SeenRequest[]>([]);

    const client = HttpClient.make((request, url) =>
      Effect.gen(function* serve() {
        const before = yield* Ref.getAndUpdate(seen, (all) => [
          ...all,
          { authorization: request.headers.authorization, url },
        ]);

        return HttpClientResponse.fromWeb(request, respond(url, before.length));
      })
    );

    return { client, seen: Ref.get(seen) };
  });

const served = <A, E>(
  wise: FakeWise,
  effect: Effect.Effect<A, E, HttpClient.HttpClient>
): Effect.Effect<A, E> =>
  Effect.provideService(effect, HttpClient.HttpClient, wise.client);

const fromStart = syncRequest({});

const activity = (overrides: Partial<WiseRawActivity>): WiseRawActivity => ({
  createdOn: "2026-11-03T10:15:30Z",
  description: null,
  id: "demo-activity-1",
  primaryAmount: "12.50 GBP",
  status: "COMPLETED",
  title: "<strong>Demo Coffee</strong>",
  type: "CARD_PAYMENT",
  ...overrides,
});

const outflow = (currency: string, minor: number) => ({
  currency,
  direction: "out",
  minor,
  signedMinor: 0 - minor,
});

const inflow = (currency: string, minor: number) => ({
  currency,
  direction: "in",
  minor,
  signedMinor: minor,
});

const exponents = new Map([
  ["EUR", 2],
  ["GBP", 2],
  ["JPY", 0],
  ["KWD", 3],
  ["USD", 2],
]);

const thousands = /\B(?=(?:\d{3})+(?!\d))/gu;

const displayText = (
  minor: number,
  exponent: number,
  grouped: boolean
): string => {
  const digits = String(minor).padStart(exponent + 1, "0");
  const split = digits.length - exponent;
  const whole = digits.slice(0, split);
  const wholeText = grouped ? whole.replaceAll(thousands, ",") : whole;

  return exponent === 0 ? wholeText : `${wholeText}.${digits.slice(split)}`;
};

it.effect("reads every observed Wise display amount as exact minor units", () =>
  Effect.sync(() => {
    const cases = [
      ["<positive>+ 99.99 EUR</positive>", inflow("EUR", 9999)],
      ["<positive>+ 9 EUR</positive>", inflow("EUR", 900)],
      ["<positive>+ 1,234.50 EUR</positive>", inflow("EUR", 123_450)],
      ["99.99 GBP", outflow("GBP", 9999)],
      ["9 EUR", outflow("EUR", 900)],
      ["1,234.50 USD", outflow("USD", 123_450)],
      ["-99.99 EUR", outflow("EUR", 9999)],
      ["- 99.99 EUR", outflow("EUR", 9999)],
      ["+ 0.10 GBP", inflow("GBP", 10)],
      ["1,500 JPY", outflow("JPY", 1500)],
      ["<positive>+ 1,500 JPY</positive>", inflow("JPY", 1500)],
      ["12.345 KWD", outflow("KWD", 12_345)],
      ["<positive>+ 1.5 KWD</positive>", inflow("KWD", 1500)],
      ["1,234,567.89 EUR", outflow("EUR", 123_456_789)],
    ] as const;

    for (const [raw, expected] of cases) {
      expect(Option.getOrNull(parseWiseDisplayAmount(raw))).toEqual(expected);
    }
  })
);

it.effect("reads a zero outflow as zero, never negative zero", () =>
  Effect.sync(() => {
    expect(Option.getOrNull(parseWiseDisplayAmount("0.00 EUR"))).toEqual(
      outflow("EUR", 0)
    );
  })
);

it.effect("refuses display text it cannot read exactly", () =>
  Effect.sync(() => {
    const malformed = [
      "",
      "EUR",
      "99.99",
      "99.99 eur",
      "12.345 EUR",
      "1.5 JPY",
      "12,34 EUR",
      "1e3 EUR",
      "abc EUR",
      "<positive>- 5.00 EUR</positive>",
      "99999999999999999.99 EUR",
    ];

    for (const raw of malformed) {
      expect(Option.isNone(parseWiseDisplayAmount(raw))).toBe(true);
    }
  })
);

it.effect("reads back any amount Wise could display, in either direction", () =>
  Effect.sync(() => {
    const random = makeRandom(20_261_104);

    for (let round = 0; round < 500; round += 1) {
      const currency = pick(random, ["EUR", "GBP", "JPY", "KWD", "USD"]);
      const exponent = exponents.get(currency) ?? 2;
      const minor = randomInteger(random, 0, 9_999_999_999);
      const text = displayText(minor, exponent, random() < 0.5);
      const incoming = random() < 0.5;

      const raw = incoming
        ? `<positive>+ ${text} ${currency}</positive>`
        : `${pick(random, ["", "-", "- "])}${text} ${currency}`;

      expect(Option.getOrNull(parseWiseDisplayAmount(raw))).toEqual(
        incoming ? inflow(currency, minor) : outflow(currency, minor)
      );
    }
  })
);

it.effect("turns balance decimals into minor units without float math", () =>
  Effect.sync(() => {
    const cases = [
      [1234.56, "EUR", 123_456],
      ["1234.5", "EUR", 123_450],
      [-12.3, "GBP", -1230],
      [1500, "JPY", 1500],
      [1.234, "KWD", 1234],
      ["12.500", "EUR", 1250],
      [0.29, "GBP", 29],
    ] as const;

    for (const [value, currency, expected] of cases) {
      expect(Option.getOrNull(decimalToMinorUnits(value, currency))).toBe(
        expected
      );
    }

    const inexact = [
      [0.1 + 0.2, "EUR"],
      [1e21, "USD"],
      [12.5, "JPY"],
      ["12,50", "EUR"],
      ["", "EUR"],
    ] as const;

    for (const [value, currency] of inexact) {
      expect(Option.isNone(decimalToMinorUnits(value, currency))).toBe(true);
    }
  })
);

it.effect("strips Wise markup and entities from titles", () =>
  Effect.sync(() => {
    expect(stripWiseMarkup("<strong>Demo Coffee</strong>")).toBe("Demo Coffee");
    expect(stripWiseMarkup("Sent to <strong>Example Ltd</strong>\n ")).toBe(
      "Sent to Example Ltd"
    );
    expect(stripWiseMarkup("<strong>Demo &amp; Sample</strong>")).toBe(
      "Demo & Sample"
    );
  })
);

it.effect("normalizes a completed card payment paid in another currency", () =>
  Effect.sync(() => {
    const normalized = normalizeWiseActivity(
      activity({
        description: "Made-up card payment",
        primaryAmount: "72.00 GBP",
        secondaryAmount: "85.40 EUR",
      })
    );

    expect(Option.getOrNull(normalized)).toEqual({
      baseAmount: outflow("EUR", 8540),
      description: "Made-up card payment",
      id: "demo-activity-1",
      kind: "payment",
      merchant: "Demo Coffee",
      occurredAt: "2026-11-03T10:15:30Z",
      occurredOn: "2026-11-03",
      rawType: "CARD_PAYMENT",
      sourceAmount: outflow("GBP", 7200),
      status: "posted",
    });
  })
);

it.effect("normalizes an incoming transfer marked positive", () =>
  Effect.sync(() => {
    const normalized = normalizeWiseActivity(
      activity({
        primaryAmount: "<positive>+ 1,250.00 EUR</positive>",
        title: "<strong>Example Ltd</strong>",
        type: "TRANSFER",
      })
    );

    expect(Option.getOrNull(normalized)).toMatchObject({
      baseAmount: null,
      kind: "transfer",
      merchant: "Example Ltd",
      sourceAmount: inflow("EUR", 125_000),
      status: "posted",
    });
  })
);

it.effect("maps Wise types and statuses onto the domain lifecycle", () =>
  Effect.sync(() => {
    const cases = [
      ["INTERBALANCE", "COMPLETED", "transfer", "posted"],
      ["CONVERSION", "COMPLETED", "transfer", "posted"],
      ["BALANCE_ASSET_FEE", "COMPLETED", "fee", "posted"],
      ["ASSETS_DISTRIBUTION", "COMPLETED", "distribution", "posted"],
      ["SOMETHING_NEW", "COMPLETED", "other", "posted"],
      ["CARD_PAYMENT", "CANCELLED", "payment", "skipped"],
      ["CARD_PAYMENT", "DECLINED", "payment", "skipped"],
      ["CARD_PAYMENT", "PENDING", "payment", "pending"],
      ["TRANSFER", "IN_PROGRESS", "transfer", "pending"],
    ] as const;

    for (const [type, status, kind, lifecycle] of cases) {
      const normalized = normalizeWiseActivity(activity({ status, type }));

      expect(Option.getOrNull(normalized)).toMatchObject({
        kind,
        rawType: type,
        status: lifecycle,
      });
    }
  })
);

it.effect("books on the UTC date and falls back to the resource id", () =>
  Effect.sync(() => {
    const normalized = normalizeWiseActivity(
      activity({
        createdOn: "2026-11-03T23:30:00-02:00",
        id: null,
        resource: { id: 4242, type: "TRANSFER" },
      })
    );

    expect(Option.getOrNull(normalized)).toMatchObject({
      id: "4242",
      occurredOn: "2026-11-04",
    });
  })
);

it.effect(
  "keeps a split card payment whose second amount lists several currencies and books it from the paid amount",
  () =>
    Effect.sync(() => {
      const normalized = normalizeWiseActivity(
        activity({ primaryAmount: "5 GBP", secondaryAmount: "GBP, USD, EUR" })
      );

      expect(Option.getOrNull(normalized)).toMatchObject({
        baseAmount: null,
        kind: "payment",
        sourceAmount: outflow("GBP", 500),
        status: "posted",
      });
    })
);

it.effect("refuses an activity whose amount, date, or id cannot be read", () =>
  Effect.sync(() => {
    const unreadable = [
      activity({ primaryAmount: "a lot GBP" }),
      activity({ primaryAmount: null }),
      activity({ createdOn: "yesterday" }),
      activity({ id: "", resource: null }),
    ];

    for (const raw of unreadable) {
      expect(Option.isNone(normalizeWiseActivity(raw))).toBe(true);
    }
  })
);

it.effect("fetches profiles with the bearer token and default host", () =>
  Effect.gen(function* fetchProfiles() {
    const wise = yield* fakeWise(() =>
      Response.json([
        { fullName: "Demo Person", id: 101, type: "PERSONAL" },
        { details: { name: "Example Ltd" }, id: 202, type: "business" },
        {
          details: { firstName: "Demo", lastName: "Sample" },
          id: 303,
          type: "personal",
        },
      ])
    );

    const profiles = yield* served(
      wise,
      fetchWiseProfiles({ token: Redacted.make(demoToken) })
    );

    expect(profiles).toEqual([
      { id: 101, kind: "personal", name: "Demo Person" },
      { id: 202, kind: "business", name: "Example Ltd" },
      { id: 303, kind: "personal", name: "Demo Sample" },
    ]);

    const [seen] = yield* wise.seen;

    expect(seen?.authorization).toBe(`Bearer ${demoToken}`);
    expect(seen?.url.origin).toBe("https://api.wise.com");
    expect(seen?.url.pathname).toBe("/v2/profiles");
  })
);

it.effect(
  "names every v2 profile so a sole trader and a second company both sync",
  () =>
    Effect.gen(function* fetchV2Profiles() {
      const wise = yield* fakeWise(() =>
        Response.json([
          {
            currentState: "VISIBLE",
            firstName: "Demo",
            fullName: "Demo Person",
            id: 101,
            lastName: "Person",
            type: "PERSONAL",
          },
          {
            businessName: "Demo Person",
            currentState: "VISIBLE",
            fullName: "Demo Person",
            id: 202,
            type: "BUSINESS",
          },
          {
            businessName: "Example Ltd",
            currentState: "VISIBLE",
            fullName: "Demo Person",
            id: 303,
            type: "BUSINESS",
          },
        ])
      );

      const profiles = yield* served(wise, fetchWiseProfiles(config));

      expect(profiles).toEqual([
        { id: 101, kind: "personal", name: "Demo Person" },
        { id: 202, kind: "business", name: "Demo Person" },
        { id: 303, kind: "business", name: "Example Ltd" },
      ]);

      const [seen] = yield* wise.seen;

      expect(seen?.url.pathname).toBe("/v2/profiles");
    })
);

it.effect("fetches standard balances as exact minor units", () =>
  Effect.gen(function* fetchBalances() {
    const wise = yield* fakeWise(() =>
      Response.json([
        {
          amount: { currency: "EUR", value: 1234.56 },
          currency: "EUR",
          id: 11,
          name: null,
        },
        { amount: { currency: "JPY", value: 1500 }, currency: "JPY", id: 12 },
        {
          amount: { currency: "KWD", value: 1.234 },
          currency: "KWD",
          id: 13,
          name: "Demo reserve",
        },
      ])
    );

    const balances = yield* served(wise, fetchWiseBalances(config, 101));

    expect(balances).toEqual([
      { amountMinor: 123_456, balanceId: 11, currency: "EUR", name: null },
      { amountMinor: 1500, balanceId: 12, currency: "JPY", name: null },
      {
        amountMinor: 1234,
        balanceId: 13,
        currency: "KWD",
        name: "Demo reserve",
      },
    ]);

    const [seen] = yield* wise.seen;

    expect(seen?.url.origin).toBe("https://wise.test");
    expect(seen?.url.pathname).toBe("/v4/profiles/101/balances");
    expect(seen?.url.searchParams.get("types")).toBe("STANDARD");
  })
);

it.effect("refuses a balance whose amount is not an exact decimal", () =>
  Effect.gen(function* inexactBalance() {
    const wise = yield* fakeWise(() =>
      Response.json([
        {
          amount: { currency: "EUR", value: 0.1 + 0.2 },
          currency: "EUR",
          id: 11,
        },
      ])
    );

    const failure = yield* Effect.flip(
      served(wise, fetchWiseBalances(config, 101))
    );

    expect(failure.reason).toContain("not an exact decimal");
  })
);

it.effect("sends paging and window parameters and reads the next cursor", () =>
  Effect.gen(function* fetchPage() {
    const wise = yield* fakeWise(() =>
      Response.json({
        activities: [
          activity({ id: "demo-activity-1" }),
          activity({ id: "demo-activity-2", primaryAmount: "a lot GBP" }),
        ],
        cursor: "demo-cursor-2",
      })
    );

    const page = yield* served(
      wise,
      fetchWiseActivitiesPage(config, {
        cursor: "demo-cursor-1",
        profileId: 101,
        since: "2026-11-01T00:00:00Z",
        size: 25,
        until: "2026-11-30T23:59:59Z",
      })
    );

    expect(page.nextCursor).toBe("demo-cursor-2");
    expect(page.activities.map((item) => item.id)).toEqual(["demo-activity-1"]);
    expect(page.unreadable.map((item) => item.id)).toEqual(["demo-activity-2"]);

    const [seen] = yield* wise.seen;

    expect(seen?.authorization).toBe(`Bearer ${demoToken}`);
    expect(seen?.url.pathname).toBe("/v1/profiles/101/activities");
    expect(Object.fromEntries(seen?.url.searchParams ?? [])).toEqual({
      nextCursor: "demo-cursor-1",
      since: "2026-11-01T00:00:00Z",
      size: "25",
      until: "2026-11-30T23:59:59Z",
    });
  })
);

it.effect("ends paging when Wise sends no cursor", () =>
  Effect.gen(function* lastPage() {
    for (const cursor of [null, ""]) {
      const wise = yield* fakeWise(() =>
        Response.json({ activities: [], cursor })
      );

      const page = yield* served(
        wise,
        fetchWiseActivitiesPage(config, { profileId: 101 })
      );

      expect(page.nextCursor).toBeNull();

      const [seen] = yield* wise.seen;

      expect(Object.fromEntries(seen?.url.searchParams ?? [])).toEqual({
        size: "100",
      });
    }
  })
);

it.effect("maps refused and broken responses to ProviderUnavailable", () =>
  Effect.gen(function* refusedResponses() {
    const cases = [
      [new Response("", { status: 401 }), "rejected the API token (HTTP 401)"],
      [new Response("", { status: 403 }), "refused access"],
      [new Response("", { status: 429 }), "rate limit reached (HTTP 429)"],
      [new Response("down", { status: 500 }), "(HTTP 500)"],
      [new Response("<html>", { status: 200 }), "does not match"],
      [Response.json({ activities: "none" }), "does not match"],
    ] as const;

    for (const [response, expected] of cases) {
      const wise = yield* fakeWise(() => response);

      const failure = yield* Effect.flip(
        served(wise, fetchWiseActivitiesPage(config, { profileId: 101 }))
      );

      expect(failure.reason).toContain(expected);
      expect(failure.reason).toContain("Wise activities");
      expect(failure.reason).not.toContain(demoToken);
    }
  })
);

it.effect("syncs completed Wise activities across pages through runSync", () =>
  Effect.gen(function* liveSync() {
    const wise = yield* fakeWise((url) =>
      url.searchParams.get("nextCursor") === "demo-cursor-2"
        ? Response.json({
            activities: [
              activity({
                id: "demo-activity-6",
                primaryAmount: "8.99 EUR",
                secondaryAmount: "7.65 GBP",
                title: "<strong>Sample Bookshop</strong>",
              }),
            ],
          })
        : Response.json({
            activities: [
              activity({ id: "demo-activity-1" }),
              activity({
                id: "demo-activity-2",
                primaryAmount: "<positive>+ 24.00 GBP</positive>",
                title: "<strong>Example Ltd</strong>",
                type: "TRANSFER",
              }),
              activity({ id: "demo-activity-3", status: "PENDING" }),
              activity({ id: "demo-activity-4", status: "CANCELLED" }),
              activity({ id: "demo-activity-5", primaryAmount: "a lot GBP" }),
            ],
            cursor: "demo-cursor-2",
          })
    );

    const provider = yield* served(wise, wiseLiveBankProvider(config, 101));

    const memory = yield* makeMemoryBankLineStore;
    const recorded = yield* makeRecordingClock;

    const outcome = expectSynced(
      yield* runSyncWith(provider, memory.store, recorded.clock, fromStart)
    );

    expect(outcome).toMatchObject({ count: 3, pages: 2, rejected: 1 });
    expect(outcome.rejectedLines[0]?.rawProviderLineId).toBe("demo-activity-5");
    expect(
      (yield* memory.lines).map((line) => line.description).toSorted()
    ).toEqual(["Demo Coffee", "Example Ltd", "Sample Bookshop"]);
    expect(
      [...(yield* memory.totals).entries()].toSorted(([left], [right]) =>
        left.localeCompare(right)
      )
    ).toEqual([
      ["EUR", -899n],
      ["GBP", 1150n],
    ]);

    const cursors = (yield* wise.seen).map((seen) =>
      seen.url.searchParams.get("nextCursor")
    );

    expect(cursors).toEqual([null, "demo-cursor-2"]);
  })
);

it.effect("retries a Wise outage and reports a refused token as failed", () =>
  Effect.gen(function* liveRetries() {
    const flaky = yield* fakeWise((_url, call) =>
      call === 0
        ? new Response("down", { status: 503 })
        : Response.json({ activities: [activity({})] })
    );

    const recovered = yield* served(flaky, wiseLiveBankProvider(config, 101));

    const memory = yield* makeMemoryBankLineStore;
    const recorded = yield* makeRecordingClock;

    const synced = expectSynced(
      yield* runSyncWith(recovered, memory.store, recorded.clock, fromStart)
    );

    expect(synced).toMatchObject({ count: 1, pages: 1 });
    expect(yield* recorded.sleeps).toEqual([5]);

    const refusing = yield* fakeWise(() => new Response("", { status: 401 }));

    const refused = yield* served(refusing, wiseLiveBankProvider(config, 101));

    const failed = expectFailed(
      yield* runSyncWith(refused, memory.store, recorded.clock, fromStart)
    );

    expect(failed).toMatchObject({ attempts: 3, step: "fetchPage" });
    expect(failed.reason).toContain("HTTP 401");
    expect(failed.reason).not.toContain(demoToken);
  })
);
