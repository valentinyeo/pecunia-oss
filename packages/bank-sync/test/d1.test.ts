import { describe, expect, it } from "@effect/vitest";
import { openMigratedSqliteLayer } from "@pecunia/database/node-sqlite";
import { SqliteClient } from "@pecunia/database/sqlite-client";
import { Clock, Effect, Redacted, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";

import { syncWiseToD1 } from "../src/d1.js";
import type { WiseD1SyncOptions } from "../src/d1.js";
import { StoreUnavailable } from "../src/store-unavailable.js";
import type { WiseRawActivity } from "../src/wise-live.js";

const options: WiseD1SyncOptions = {
  config: {
    baseUrl: "https://wise.test",
    token: Redacted.make("demo-token-not-a-real-credential"),
  },
  ownerEmail: "Owner@Example.com",
};

const activity = (overrides: Partial<WiseRawActivity>): WiseRawActivity => ({
  createdOn: "2026-11-03T10:15:30Z",
  description: null,
  id: "demo-activity",
  primaryAmount: "1.00 EUR",
  secondaryAmount: null,
  status: "COMPLETED",
  title: "Demo Merchant",
  type: "CARD_PAYMENT",
  ...overrides,
});

const balance = (
  id: number,
  currency: string,
  name: string | null,
  value = "100.00"
) => ({
  amount: { currency, value },
  currency,
  id,
  name,
});

const wiseResponses = new Map<string, unknown>([
  [
    "/v2/profiles#",
    [
      { fullName: "Demo Person", id: 101, type: "PERSONAL" },
      {
        businessName: "Demo Person",
        fullName: "Demo Person",
        id: 202,
        type: "BUSINESS",
      },
      {
        businessName: "Example Ltd",
        fullName: "Demo Person",
        id: 303,
        type: "BUSINESS",
      },
    ],
  ],
  [
    "/v4/profiles/101/balances#",
    [balance(11, "EUR", null), balance(12, "GBP", "Travel")],
  ],
  [
    "/v4/profiles/202/balances#",
    [balance(21, "EUR", null), balance(22, "USD", null)],
  ],
  ["/v4/profiles/303/balances#", [balance(31, "EUR", null)]],
  [
    "/v1/profiles/101/activities#",
    {
      activities: [
        activity({
          id: "p-inflow",
          primaryAmount: "<positive>+ 2,500.00 EUR</positive>",
          title: "Example Ltd",
          type: "BALANCE_DEPOSIT",
        }),
        activity({
          id: "p-grocer",
          primaryAmount: "42.10 EUR",
          title: "Demo Grocer",
        }),
        activity({
          id: "p-cafe",
          primaryAmount: "12.50 GBP",
          secondaryAmount: "14.60 EUR",
          title: "Demo Cafe",
        }),
      ],
      cursor: "page-2",
    },
  ],
  [
    "/v1/profiles/101/activities#page-2",
    {
      activities: [
        activity({
          id: "p-interbalance",
          primaryAmount: "100.00 EUR",
          title: "To GBP balance",
          type: "INTERBALANCE",
        }),
        activity({
          id: "p-cancelled",
          primaryAmount: "9.99 EUR",
          status: "CANCELLED",
        }),
        activity({
          id: "p-pending",
          primaryAmount: "5.00 EUR",
          status: "PENDING",
        }),
      ],
      cursor: null,
    },
  ],
  [
    "/v1/profiles/202/activities#",
    {
      activities: [
        activity({
          id: "b-usd-only",
          primaryAmount: "<positive>+ 300.00 USD</positive>",
          type: "TRANSFER",
        }),
        activity({
          id: "b-invoice",
          primaryAmount: "<positive>+ 1,000.00 EUR</positive>",
          title: "Example Client",
          type: "TRANSFER",
        }),
      ],
      cursor: "loop",
    },
  ],
  ["/v1/profiles/202/activities#loop", { activities: [], cursor: "loop" }],
  [
    "/v1/profiles/303/activities#",
    {
      activities: [
        activity({
          id: "c-supplier",
          primaryAmount: "25.00 EUR",
          title: "Demo Supplier",
        }),
      ],
      cursor: null,
    },
  ],
]);

const wiseRates = new Map<string, number>([
  ["GBP->EUR", 1.19947],
  ["USD->EUR", 0.8573162049871234],
]);

const rateTime = "2026-12-04T16:46:32+0000";

const routeOf = (url: URL): string =>
  `${url.pathname}#${url.searchParams.get("nextCursor") ?? ""}`;

const rateResponseOf = (url: URL): Response => {
  const source = url.searchParams.get("source") ?? "";

  const target = url.searchParams.get("target") ?? "";

  const rate = wiseRates.get(`${source}->${target}`);

  if (rate === undefined) {
    return Response.json(null);
  }

  return Response.json([{ rate, source, target, time: rateTime }]);
};

const responseOf = (
  routes: ReadonlyMap<string, unknown>,
  url: URL
): Response => {
  if (url.pathname === "/v1/rates") {
    return rateResponseOf(url);
  }

  return Response.json(routes.get(routeOf(url)) ?? null);
};

const fakeWiseOf = (routes: ReadonlyMap<string, unknown>, seen: URL[] = []) =>
  HttpClient.make((request, url) =>
    Effect.sync(() => {
      seen.push(url);

      return HttpClientResponse.fromWeb(request, responseOf(routes, url));
    })
  );

const withWiseAndD1 = <A, E>(
  effect: Effect.Effect<A, E, HttpClient.HttpClient | SqliteClient>
): Effect.Effect<A, E> =>
  Effect.provide(
    Effect.provideService(
      effect,
      HttpClient.HttpClient,
      fakeWiseOf(wiseResponses)
    ),
    openMigratedSqliteLayer()
  );

const withD1 = <A, E>(
  effect: Effect.Effect<A, E, SqliteClient>
): Effect.Effect<A, E> => Effect.provide(effect, openMigratedSqliteLayer());

const syncAgainst = (routes: ReadonlyMap<string, unknown>, seen: URL[] = []) =>
  Effect.provideService(
    syncWiseToD1(options),
    HttpClient.HttpClient,
    fakeWiseOf(routes, seen)
  );

const personalWise = (
  balances: readonly ReturnType<typeof balance>[],
  activities: readonly WiseRawActivity[]
): ReadonlyMap<string, unknown> =>
  new Map<string, unknown>([
    ["/v2/profiles#", [{ fullName: "Demo Person", id: 101, type: "PERSONAL" }]],
    ["/v4/profiles/101/balances#", balances],
    ["/v1/profiles/101/activities#", { activities, cursor: null }],
  ]);

const ProfileRowSchema = Schema.Struct({
  base_currency: Schema.String,
  id: Schema.String,
  kind: Schema.String,
  name: Schema.String,
});

const MemberRowSchema = Schema.Struct({
  email: Schema.String,
  id: Schema.String,
  profile_id: Schema.String,
  role: Schema.String,
});

const SettingRowSchema = Schema.Struct({
  locale: Schema.String,
  primary_profile_id: Schema.String,
  timezone: Schema.String,
});

const AccountRowSchema = Schema.Struct({
  external_id: Schema.String,
  id: Schema.String,
  label: Schema.String,
  profile_id: Schema.String,
});

const TransactionRowSchema = Schema.Struct({
  base_currency: Schema.String,
  base_minor: Schema.Int,
  direction: Schema.String,
  external_id: Schema.String,
  id: Schema.String,
  occurred_at: Schema.Int,
  provider_account_id: Schema.String,
  rate: Schema.NullOr(Schema.Finite),
  source_currency: Schema.String,
  source_minor: Schema.Int,
  status: Schema.String,
});

const BalanceRowSchema = Schema.Struct({
  balance_currency: Schema.NullOr(Schema.String),
  balance_minor: Schema.NullOr(Schema.Int),
  balance_updated_at: Schema.NullOr(Schema.Int),
  external_id: Schema.String,
});

const BookedRowSchema = Schema.Struct({
  base_currency: Schema.String,
  base_minor: Schema.Int,
  direction: Schema.String,
  external_id: Schema.String,
  provider_account_id: Schema.String,
  rate: Schema.NullOr(Schema.Finite),
  rate_as_of: Schema.NullOr(Schema.String),
  source_currency: Schema.String,
  source_minor: Schema.Int,
});

const LedgerRowSchema = Schema.Struct({
  row_count: Schema.Int,
  total: Schema.Int,
});

const RateRowSchema = Schema.Struct({
  as_of: Schema.String,
  base_currency: Schema.String,
  quote_currency: Schema.String,
  rate: Schema.Finite,
});

const ProfileIdRowSchema = Schema.Struct({ id: Schema.String });

const SortedRowSchema = Schema.Struct({
  applied_rule_id: Schema.NullOr(Schema.String),
  categorization: Schema.String,
  category_id: Schema.NullOr(Schema.String),
  classification: Schema.String,
  classification_rule_id: Schema.NullOr(Schema.String),
  external_id: Schema.String,
});

const groceriesId = "0192f0c1-0a00-7000-8000-000000000001";

const grocerRuleId = "0192f0c1-0a00-7000-8000-000000000002";

const casinoRuleId = "0192f0c1-0a00-7000-8000-000000000003";

const hostingPayeeId = "0192f0c1-0a00-7000-8000-000000000004";

const hostingAliasId = "0192f0c1-0a00-7000-8000-000000000005";

const PayeeLinkRowSchema = Schema.Struct({
  external_id: Schema.String,
  payee_id: Schema.NullOr(Schema.String),
});

const softwareId = "0192f0c1-0a00-7000-8000-000000000004";

const SuggestedRowSchema = Schema.Struct({
  categorization: Schema.String,
  category_id: Schema.NullOr(Schema.String),
  classification: Schema.String,
  classification_rule_id: Schema.NullOr(Schema.String),
  external_id: Schema.String,
  suggestion_model: Schema.NullOr(Schema.String),
});

const FxRuleRowSchema = Schema.Struct({
  enabled: Schema.Finite,
  id: Schema.String,
  kind: Schema.String,
  pattern: Schema.String,
  priority: Schema.Finite,
});

const rateTextPattern = /^\d+(?:\.\d{1,12})?$/u;

const isUuidV7 = Schema.is(Schema.String.check(Schema.isUUID(7)));

const allUuidV7AndDistinct = (ids: readonly string[]): boolean =>
  ids.every((id) => isUuidV7(id)) && new Set(ids).size === ids.length;

const uuidMillisOf = (id: string): number =>
  Number.parseInt(id.replaceAll("-", "").slice(0, 12), 16);

const membersOf = Effect.gen(function* readMembers() {
  const client = yield* SqliteClient;

  return yield* client.query(
    "SELECT m.id AS id, m.profile_id AS profile_id, m.email AS email, m.role AS role FROM members m INNER JOIN profiles p ON p.id = m.profile_id ORDER BY p.name, m.email",
    [],
    MemberRowSchema
  );
});

const ledgerOf = Effect.gen(function* readLedger() {
  const client = yield* SqliteClient;

  return yield* client.query(
    "SELECT COUNT(*) AS row_count, COALESCE(SUM(base_minor), 0) AS total FROM transactions",
    [],
    LedgerRowSchema
  );
});

const balancesOf = Effect.gen(function* readBalances() {
  const client = yield* SqliteClient;

  return yield* client.query(
    "SELECT external_id, balance_minor, balance_currency, balance_updated_at FROM provider_accounts WHERE provider_id = 'wise' ORDER BY external_id",
    [],
    BalanceRowSchema
  );
});

const activitiesPath = "/v1/profiles/101/activities";

const sinceOf = (seen: readonly URL[]): readonly (string | null)[] =>
  seen.flatMap((url) =>
    url.pathname === activitiesPath ? [url.searchParams.get("since")] : []
  );

const ratesOf = Effect.gen(function* readRates() {
  const client = yield* SqliteClient;

  return yield* client.query(
    "SELECT base_currency, quote_currency, as_of, rate FROM exchange_rates ORDER BY base_currency, quote_currency, as_of",
    [],
    RateRowSchema
  );
});

const LifecycleRowSchema = Schema.Struct({
  base_minor: Schema.Int,
  categorization: Schema.String,
  category_id: Schema.NullOr(Schema.String),
  external_id: Schema.String,
  id: Schema.String,
  note: Schema.String,
  source_minor: Schema.Int,
  status: Schema.String,
});

const lifecycleOf = Effect.gen(function* readLifecycle() {
  const client = yield* SqliteClient;

  return yield* client.query(
    "SELECT id, external_id, status, source_minor, base_minor, note, category_id, categorization FROM transactions ORDER BY external_id",
    [],
    LifecycleRowSchema
  );
});

const WiseAccountRowSchema = Schema.Struct({
  id: Schema.String,
  profile_id: Schema.String,
});

const legacyLineId = "0192f0c1-0a00-7000-8000-000000000010";

const seedLegacyLine = (rawMerchant: string) =>
  Effect.gen(function* insertLegacyLine() {
    const client = yield* SqliteClient;

    const [account] = yield* client.query(
      "SELECT id, profile_id FROM provider_accounts WHERE provider_id = 'wise' ORDER BY external_id LIMIT 1",
      [],
      WiseAccountRowSchema
    );

    expect(account).toBeDefined();

    yield* client.execute(
      "INSERT INTO transactions (id, profile_id, provider_account_id, external_id, status, direction, occurred_at, value_date, source_minor, source_currency, base_minor, base_currency, raw_merchant, created_at, updated_at) VALUES (?, ?, ?, 'legacy-demo-grocer', 'posted', 'out', 0, '2026-11-03', 4210, 'EUR', 4210, 'EUR', ?, 0, 0)",
      [legacyLineId, account?.profile_id ?? "", account?.id ?? "", rawMerchant]
    );
  });

const LineIdRowSchema = Schema.Struct({ external_id: Schema.String });

const externalIdsOf = Effect.gen(function* readExternalIds() {
  const client = yield* SqliteClient;

  const rows = yield* client.query(
    "SELECT external_id FROM transactions ORDER BY external_id",
    [],
    LineIdRowSchema
  );

  return rows.map((row) => row.external_id);
});

describe("@pecunia/bank-sync/d1", () => {
  it.effect(
    "stores every Wise profile, balance and bookable activity so the workspace shows real money",
    () =>
      withWiseAndD1(
        Effect.gen(function* firstSync() {
          const summary = yield* syncWiseToD1(options);

          expect(summary.profiles.length).toBe(3);
          expect(summary.totalAccounts).toBe(5);
          expect(summary.totalInserted).toBe(8);
          expect(summary.totalDuplicates).toBe(0);
          expect(summary.totalSkipped).toBe(1);

          const perProfile = summary.profiles.map((profile) => [
            profile.name,
            profile.pagesFetched,
            profile.inserted,
            profile.skipped,
          ]);

          expect(perProfile).toEqual([
            ["Demo Person", 2, 5, 1],
            ["Demo Person (business)", 2, 2, 0],
            ["Example Ltd", 1, 1, 0],
          ]);

          const profileIds = summary.profiles.map(
            (profile) => profile.profileId
          );

          expect(allUuidV7AndDistinct(profileIds)).toBe(true);

          const [personalId, businessId, companyId] = profileIds;

          const client = yield* SqliteClient;

          const profiles = yield* client.query(
            "SELECT id, kind, name, base_currency FROM profiles ORDER BY name",
            [],
            ProfileRowSchema
          );

          expect(profiles).toEqual([
            {
              base_currency: "EUR",
              id: personalId,
              kind: "personal",
              name: "Demo Person",
            },
            {
              base_currency: "EUR",
              id: businessId,
              kind: "business",
              name: "Demo Person (business)",
            },
            {
              base_currency: "EUR",
              id: companyId,
              kind: "business",
              name: "Example Ltd",
            },
          ]);

          const members = yield* membersOf;

          const memberIds = members.map((row) => row.id);

          expect(allUuidV7AndDistinct(memberIds)).toBe(true);

          const memberRows = members.map((row) => [
            row.profile_id,
            row.email,
            row.role,
          ]);

          expect(memberRows).toEqual([
            [personalId, "owner@example.com", "owner"],
            [businessId, "owner@example.com", "owner"],
            [companyId, "owner@example.com", "owner"],
          ]);

          const settings = yield* client.query(
            "SELECT locale, timezone, primary_profile_id FROM app_setting",
            [],
            SettingRowSchema
          );

          expect(settings).toEqual([
            {
              locale: "en-GB",
              primary_profile_id: personalId,
              timezone: "Europe/London",
            },
          ]);

          const accounts = yield* client.query(
            "SELECT id, profile_id, external_id, label FROM provider_accounts WHERE provider_id = 'wise' ORDER BY external_id",
            [],
            AccountRowSchema
          );

          const accountIdList = accounts.map((row) => row.id);

          expect(allUuidV7AndDistinct(accountIdList)).toBe(true);

          const accountRows = accounts.map((row) => [
            row.external_id,
            row.label,
            row.profile_id,
          ]);

          expect(accountRows).toEqual([
            ["wise-balance-11", "Wise EUR", personalId],
            ["wise-balance-12", "Wise Travel (GBP)", personalId],
            ["wise-balance-21", "Wise EUR", businessId],
            ["wise-balance-22", "Wise USD", businessId],
            ["wise-balance-31", "Wise EUR", companyId],
          ]);

          const accountIds = new Map(
            accounts.map((row) => [row.external_id, row.id])
          );

          const transactions = yield* client.query(
            "SELECT id, external_id, provider_account_id, status, direction, occurred_at, source_minor, source_currency, base_minor, base_currency, rate FROM transactions ORDER BY external_id",
            [],
            TransactionRowSchema
          );

          const transactionIds = transactions.map((row) => row.id);

          expect(allUuidV7AndDistinct(transactionIds)).toBe(true);

          const stampedAt = transactions.map((row) => [
            uuidMillisOf(row.id),
            row.occurred_at,
          ]);

          expect(stampedAt).toEqual(
            transactions.map((row) => [row.occurred_at, row.occurred_at])
          );

          expect(transactions.map((row) => row.external_id)).toEqual([
            "wise-activity-b-invoice",
            "wise-activity-b-usd-only",
            "wise-activity-c-supplier",
            "wise-activity-p-cafe",
            "wise-activity-p-grocer",
            "wise-activity-p-inflow",
            "wise-activity-p-interbalance",
            "wise-activity-p-pending",
          ]);

          const byId = new Map(
            transactions.map((row) => [row.external_id, row])
          );

          expect(byId.get("wise-activity-p-inflow")).toMatchObject({
            base_minor: 250_000,
            direction: "in",
            provider_account_id: accountIds.get("wise-balance-11"),
            rate: null,
            status: "posted",
          });
          expect(byId.get("wise-activity-p-grocer")).toMatchObject({
            base_minor: 4210,
            direction: "out",
            source_minor: 4210,
          });
          expect(byId.get("wise-activity-p-cafe")).toMatchObject({
            base_currency: "EUR",
            base_minor: 1460,
            direction: "out",
            provider_account_id: accountIds.get("wise-balance-12"),
            source_currency: "GBP",
            source_minor: 1250,
          });
          expect(byId.get("wise-activity-p-cafe")?.rate).toBeCloseTo(1.168, 9);
          expect(byId.get("wise-activity-p-pending")?.status).toBe("pending");
          expect(byId.get("wise-activity-b-invoice")).toMatchObject({
            base_minor: 100_000,
            direction: "in",
            provider_account_id: accountIds.get("wise-balance-21"),
          });
          expect(byId.get("wise-activity-b-usd-only")).toMatchObject({
            base_currency: "EUR",
            base_minor: 25_719,
            direction: "in",
            provider_account_id: accountIds.get("wise-balance-22"),
            rate: 0.857316204987,
            source_currency: "USD",
            source_minor: 30_000,
          });
          expect(byId.get("wise-activity-c-supplier")).toMatchObject({
            base_minor: 2500,
            direction: "out",
            provider_account_id: accountIds.get("wise-balance-31"),
          });

          expect(yield* ledgerOf).toEqual([{ row_count: 8, total: 394_389 }]);
        })
      )
  );

  it.effect(
    "converges on a repeated sync so the same Wise history never double counts",
    () =>
      withWiseAndD1(
        Effect.gen(function* repeatedSync() {
          const first = yield* syncWiseToD1(options);

          const before = yield* ledgerOf;

          const second = yield* syncWiseToD1(options);

          expect(second.profiles.length).toBe(3);
          expect(second.totalInserted).toBe(0);
          expect(second.totalDuplicates).toBe(8);
          expect(second.totalSkipped).toBe(1);
          expect(second.totalAccounts).toBe(5);

          const names = second.profiles.map((profile) => [
            profile.profileId,
            profile.name,
          ]);

          expect(names).toEqual(
            first.profiles.map((profile) => [profile.profileId, profile.name])
          );
          expect(names.map(([, name]) => name)).toEqual([
            "Demo Person",
            "Demo Person (business)",
            "Example Ltd",
          ]);

          expect(yield* ledgerOf).toEqual(before);
          expect(before).toEqual([{ row_count: 8, total: 394_389 }]);
        })
      )
  );

  it.effect(
    "replaces a generic Wise fallback name with the real profile name but keeps a name the owner chose",
    () =>
      withWiseAndD1(
        Effect.gen(function* renameSync() {
          const first = yield* syncWiseToD1(options);

          const [personalId, businessId, companyId] = first.profiles.map(
            (profile) => profile.profileId
          );

          const client = yield* SqliteClient;

          yield* client.execute("UPDATE profiles SET name = ? WHERE id = ?", [
            "Wise personal 101",
            personalId ?? "",
          ]);

          yield* client.execute("UPDATE profiles SET name = ? WHERE id = ?", [
            "Demo Holdings",
            companyId ?? "",
          ]);

          const second = yield* syncWiseToD1(options);

          const names = second.profiles.map((profile) => [
            profile.profileId,
            profile.name,
          ]);

          expect(names).toEqual([
            [personalId, "Demo Person"],
            [businessId, "Demo Person (business)"],
            [companyId, "Demo Holdings"],
          ]);

          const stored = yield* client.query(
            "SELECT id, kind, name, base_currency FROM profiles ORDER BY name",
            [],
            ProfileRowSchema
          );

          expect(stored.map((row) => [row.id, row.name])).toEqual([
            [companyId, "Demo Holdings"],
            [personalId, "Demo Person"],
            [businessId, "Demo Person (business)"],
          ]);
        })
      )
  );

  it.effect(
    "gives every configured owner email an owner row on every Wise profile without duplicating it on a repeated sync",
    () =>
      withWiseAndD1(
        Effect.gen(function* multiOwnerSync() {
          const multiOwner: WiseD1SyncOptions = {
            ...options,
            ownerEmails: [
              " Partner@Example.com ",
              "",
              "owner@example.com",
              "PARTNER@example.com",
            ],
          };

          const synced = yield* syncWiseToD1(multiOwner);

          yield* syncWiseToD1(multiOwner);

          const [personalId, businessId, companyId] = synced.profiles.map(
            (profile) => profile.profileId
          );

          const members = yield* membersOf;

          const memberIds = members.map((row) => row.id);

          expect(allUuidV7AndDistinct(memberIds)).toBe(true);

          const memberRows = members.map((row) => [
            row.profile_id,
            row.email,
            row.role,
          ]);

          expect(memberRows).toEqual([
            [personalId, "owner@example.com", "owner"],
            [personalId, "partner@example.com", "owner"],
            [businessId, "owner@example.com", "owner"],
            [businessId, "partner@example.com", "owner"],
            [companyId, "owner@example.com", "owner"],
            [companyId, "partner@example.com", "owner"],
          ]);
        })
      )
  );

  it.effect(
    "stores one Wise rate per foreign currency into the profile base currency so overviews convert GBP tax and USD balances",
    () =>
      withWiseAndD1(
        Effect.gen(function* rateSync() {
          yield* syncWiseToD1(options);

          const first = yield* ratesOf;

          expect(first).toEqual([
            {
              as_of: "2026-12-04",
              base_currency: "GBP",
              quote_currency: "EUR",
              rate: 1.19947,
            },
            {
              as_of: "2026-12-04",
              base_currency: "USD",
              quote_currency: "EUR",
              rate: 0.857316204987,
            },
          ]);

          const readableAsRate = first.every(
            (row) => row.rate > 0 && rateTextPattern.test(String(row.rate))
          );

          expect(readableAsRate).toBe(true);

          yield* syncWiseToD1(options);

          expect(yield* ratesOf).toEqual(first);
        })
      )
  );

  it.effect(
    "stores the balance Wise reports on each account and replaces it on the next sync so the overview shows the real amount",
    () =>
      withD1(
        Effect.gen(function* balanceSync() {
          const firstAt = yield* Clock.currentTimeMillis;

          yield* syncAgainst(
            personalWise(
              [
                balance(11, "EUR", null, "2500.00"),
                balance(12, "GBP", "Travel", "80.00"),
              ],
              []
            )
          );

          expect(yield* balancesOf).toEqual([
            {
              balance_currency: "EUR",
              balance_minor: 250_000,
              balance_updated_at: firstAt,
              external_id: "wise-balance-11",
            },
            {
              balance_currency: "GBP",
              balance_minor: 8000,
              balance_updated_at: firstAt,
              external_id: "wise-balance-12",
            },
          ]);

          yield* TestClock.adjust("1 minute");

          yield* syncAgainst(
            personalWise(
              [
                balance(11, "EUR", null, "2450.00"),
                balance(12, "GBP", "Travel", "75.50"),
              ],
              []
            )
          );

          expect(yield* balancesOf).toEqual([
            {
              balance_currency: "EUR",
              balance_minor: 245_000,
              balance_updated_at: firstAt + 60_000,
              external_id: "wise-balance-11",
            },
            {
              balance_currency: "GBP",
              balance_minor: 7550,
              balance_updated_at: firstAt + 60_000,
              external_id: "wise-balance-12",
            },
          ]);
        })
      )
  );

  it.effect(
    "books foreign cashback, a split card payment and an unheld currency at the live Wise rate, skipping only a currency Wise cannot price",
    () =>
      withD1(
        Effect.gen(function* foreignSync() {
          const routes = personalWise(
            [balance(11, "EUR", null), balance(12, "GBP", "Travel")],
            [
              activity({
                id: "p-cashback",
                primaryAmount: "<positive>+ 0.04 GBP</positive>",
                title: "Wise",
                type: "CARD_CASHBACK",
              }),
              activity({
                id: "p-split",
                primaryAmount: "5 GBP",
                secondaryAmount: "GBP, USD, EUR",
                title: "Demo Shop",
              }),
              activity({
                id: "p-unheld",
                primaryAmount: "3.00 USD",
                title: "Demo Kiosk",
              }),
              activity({
                id: "p-unpriced",
                primaryAmount: "10.00 NOK",
                title: "Demo Ferry",
              }),
            ]
          );

          const first = yield* syncAgainst(routes);

          expect(first.totalInserted).toBe(3);
          expect(first.totalSkipped).toBe(1);

          const client = yield* SqliteClient;

          const [eurAccount, gbpAccount] = yield* client.query(
            "SELECT id FROM provider_accounts WHERE external_id IN ('wise-balance-11', 'wise-balance-12') ORDER BY external_id",
            [],
            Schema.Struct({ id: Schema.String })
          );

          const booked = yield* client.query(
            "SELECT external_id, provider_account_id, direction, source_minor, source_currency, base_minor, base_currency, rate, rate_as_of FROM transactions ORDER BY external_id",
            [],
            BookedRowSchema
          );

          expect(booked).toEqual([
            {
              base_currency: "EUR",
              base_minor: 5,
              direction: "in",
              external_id: "wise-activity-p-cashback",
              provider_account_id: gbpAccount?.id,
              rate: 1.19947,
              rate_as_of: "2026-11-03",
              source_currency: "GBP",
              source_minor: 4,
            },
            {
              base_currency: "EUR",
              base_minor: 600,
              direction: "out",
              external_id: "wise-activity-p-split",
              provider_account_id: gbpAccount?.id,
              rate: 1.19947,
              rate_as_of: "2026-11-03",
              source_currency: "GBP",
              source_minor: 500,
            },
            {
              base_currency: "EUR",
              base_minor: 257,
              direction: "out",
              external_id: "wise-activity-p-unheld",
              provider_account_id: eurAccount?.id,
              rate: 0.857316204987,
              rate_as_of: "2026-11-03",
              source_currency: "USD",
              source_minor: 300,
            },
          ]);

          const second = yield* syncAgainst(routes);

          expect(second.totalInserted).toBe(0);
          expect(second.totalDuplicates).toBe(3);
          expect(second.totalSkipped).toBe(1);
          expect(yield* ledgerOf).toEqual([{ row_count: 3, total: 862 }]);
        })
      )
  );

  it.effect(
    "asks Wise only for activity from the account sync start date so migrated history is not fetched twice",
    () =>
      withD1(
        Effect.gen(function* startDateSync() {
          const routes = personalWise([balance(11, "EUR", null)], []);

          const firstSeen: URL[] = [];

          yield* syncAgainst(routes, firstSeen);

          const client = yield* SqliteClient;

          yield* client.execute(
            "UPDATE provider_accounts SET sync_start_date = ? WHERE provider_id = 'wise'",
            ["2026-12-05"]
          );

          const secondSeen: URL[] = [];

          yield* syncAgainst(routes, secondSeen);

          expect(sinceOf(firstSeen)).toEqual([null]);
          expect(sinceOf(secondSeen)).toEqual(["2026-12-05T00:00:00.000Z"]);
        })
      )
  );

  it.effect(
    "links synced Wise lines to the payee a merchant alias names, both new lines and ones an earlier sync left unlinked",
    () =>
      withD1(
        Effect.gen(function* aliasSync() {
          const earlier = activity({
            id: "p-host-1",
            primaryAmount: "9.00 EUR",
            title: "Demo Hosting Online",
          });

          yield* syncAgainst(
            personalWise([balance(11, "EUR", null)], [earlier])
          );

          const client = yield* SqliteClient;

          const [profile] = yield* client.query(
            "SELECT id FROM profiles",
            [],
            ProfileIdRowSchema
          );

          expect(profile).toBeDefined();

          const profileId = profile?.id ?? "";

          yield* client.batch([
            {
              params: [hostingPayeeId, profileId],
              sql: "INSERT INTO payees (id, profile_id, name, normalized_name, kind, default_category_id, created_at, archived_at) VALUES (?, ?, 'Demo Hosting', 'demo-hosting', 'merchant', NULL, 0, NULL)",
            },
            {
              params: [hostingAliasId, profileId, hostingPayeeId],
              sql: "INSERT INTO merchant_aliases (id, profile_id, payee_id, match_type, pattern, created_at) VALUES (?, ?, ?, 'prefix', 'demo hosting', 0)",
            },
          ]);

          yield* TestClock.adjust("1 minute");

          yield* syncAgainst(
            personalWise(
              [balance(11, "EUR", null)],
              [
                earlier,
                activity({
                  id: "p-host-2",
                  primaryAmount: "9.00 EUR",
                  title: "DEMO  HOSTING EU",
                }),
                activity({
                  id: "p-kiosk",
                  primaryAmount: "3.00 EUR",
                  title: "Demo Kiosk",
                }),
              ]
            )
          );

          const rows = yield* client.query(
            "SELECT external_id, payee_id FROM transactions ORDER BY external_id",
            [],
            PayeeLinkRowSchema
          );

          expect(rows).toEqual([
            { external_id: "wise-activity-p-host-1", payee_id: hostingPayeeId },
            { external_id: "wise-activity-p-host-2", payee_id: hostingPayeeId },
            { external_id: "wise-activity-p-kiosk", payee_id: null },
          ]);
        })
      )
  );

  it.effect(
    "sorts synced Wise lines by the profile's enabled rules, including lines an earlier sync left uncategorised",
    () =>
      withD1(
        Effect.gen(function* ingestRules() {
          const earlier = activity({
            id: "p-grocer-1",
            primaryAmount: "42.10 EUR",
            title: "Demo Grocer",
          });

          yield* syncAgainst(
            personalWise([balance(11, "EUR", null)], [earlier])
          );

          const client = yield* SqliteClient;

          const [profile] = yield* client.query(
            "SELECT id FROM profiles",
            [],
            ProfileIdRowSchema
          );

          expect(profile).toBeDefined();

          const profileId = profile?.id ?? "";

          yield* client.batch([
            {
              params: [groceriesId, profileId],
              sql: "INSERT INTO categories (id, profile_id, name, parent_id, color, spending_type, created_at, archived_at) VALUES (?, ?, 'Groceries', NULL, 'ink', 'personal', 0, NULL)",
            },
            {
              params: [grocerRuleId, profileId, groceriesId],
              sql: "INSERT INTO rules (id, profile_id, kind, match_field, match_type, pattern, direction, priority, enabled, category_id, created_at, updated_at) VALUES (?, ?, 'categorize', 'merchant', 'contains', 'demo grocer', 'out', 10, 1, ?, 0, 0)",
            },
            {
              params: [casinoRuleId, profileId],
              sql: "INSERT INTO rules (id, profile_id, kind, match_field, match_type, pattern, direction, priority, enabled, created_at, updated_at) VALUES (?, ?, 'exclude', 'merchant', 'prefix', 'Demo Casino', 'any', 5, 1, 0, 0)",
            },
          ]);

          yield* TestClock.adjust("1 minute");

          yield* syncAgainst(
            personalWise(
              [balance(11, "EUR", null)],
              [
                earlier,
                activity({
                  id: "p-grocer-2",
                  primaryAmount: "18.00 EUR",
                  title: "DEMO  GROCER Market",
                }),
                activity({
                  id: "p-casino",
                  primaryAmount: "50.00 EUR",
                  title: "Demo Casino Online",
                }),
                activity({
                  id: "p-kiosk",
                  primaryAmount: "3.00 EUR",
                  title: "Demo Kiosk",
                }),
              ]
            )
          );

          const rows = yield* client.query(
            "SELECT external_id, categorization, category_id, applied_rule_id, classification, classification_rule_id FROM transactions ORDER BY external_id",
            [],
            SortedRowSchema
          );

          const untouched = {
            applied_rule_id: null,
            categorization: "none",
            category_id: null,
            classification: "none",
            classification_rule_id: null,
          };

          expect(rows).toEqual([
            {
              ...untouched,
              classification: "excluded",
              classification_rule_id: casinoRuleId,
              external_id: "wise-activity-p-casino",
            },
            {
              ...untouched,
              applied_rule_id: grocerRuleId,
              categorization: "applied",
              category_id: groceriesId,
              external_id: "wise-activity-p-grocer-1",
            },
            {
              ...untouched,
              applied_rule_id: grocerRuleId,
              categorization: "applied",
              category_id: groceriesId,
              external_id: "wise-activity-p-grocer-2",
            },
            { ...untouched, external_id: "wise-activity-p-kiosk" },
          ]);
        })
      )
  );

  it.effect(
    "confirms a known vendor's category, books Wise currency conversions as internal transfers through a rule the user can see, and keeps that rule off once the user disables it",
    () =>
      withD1(
        Effect.gen(function* vendorHistoryAndConversions() {
          const confirmed = activity({
            id: "p-host-1",
            primaryAmount: "52.00 EUR",
            title: "Demo Cloud Host",
          });

          yield* syncAgainst(
            personalWise([balance(11, "EUR", null)], [confirmed])
          );

          const client = yield* SqliteClient;

          const [profile] = yield* client.query(
            "SELECT id FROM profiles",
            [],
            ProfileIdRowSchema
          );

          const profileId = profile?.id ?? "";

          yield* client.batch([
            {
              params: [softwareId, profileId],
              sql: "INSERT INTO categories (id, profile_id, name, parent_id, color, spending_type, created_at, archived_at) VALUES (?, ?, 'Software', NULL, 'ink', 'business', 0, NULL)",
            },
            {
              params: [softwareId, profileId],
              sql: "UPDATE transactions SET category_id = ?, categorization = 'confirmed' WHERE profile_id = ? AND external_id = 'wise-activity-p-host-1'",
            },
          ]);

          yield* TestClock.adjust("1 minute");

          const later = [
            confirmed,
            activity({
              id: "p-host-2",
              primaryAmount: "52.00 EUR",
              title: "DEMO  CLOUD HOST",
            }),
            activity({
              id: "p-fx-1",
              primaryAmount: "100.00 EUR",
              title: "To GBP",
              type: "CONVERSION",
            }),
            activity({
              id: "p-kiosk",
              primaryAmount: "3.00 EUR",
              title: "Demo Kiosk",
            }),
          ];

          yield* syncAgainst(personalWise([balance(11, "EUR", null)], later));

          const [created] = yield* client.query(
            "SELECT id, kind, pattern, priority, enabled FROM rules",
            [],
            FxRuleRowSchema
          );

          expect(created).toMatchObject({
            enabled: 1,
            kind: "internal_transfer",
            pattern: "To GBP",
            priority: -1_000_000,
          });

          const fxRuleId = created?.id ?? "";

          yield* client.batch([
            {
              params: [fxRuleId],
              sql: "UPDATE rules SET enabled = 0 WHERE id = ?",
            },
          ]);

          yield* TestClock.adjust("1 minute");

          yield* syncAgainst(
            personalWise(
              [balance(11, "EUR", null)],
              [
                ...later,
                activity({
                  id: "p-fx-2",
                  primaryAmount: "40.00 EUR",
                  title: "to gbp",
                  type: "CONVERSION",
                }),
              ]
            )
          );

          const rules = yield* client.query(
            "SELECT id, kind, pattern, priority, enabled FROM rules",
            [],
            FxRuleRowSchema
          );

          expect(rules).toEqual([{ ...created, enabled: 0 }]);

          const rows = yield* client.query(
            "SELECT external_id, categorization, category_id, suggestion_model, classification, classification_rule_id FROM transactions ORDER BY external_id",
            [],
            SuggestedRowSchema
          );

          const untouched = {
            categorization: "none",
            category_id: null,
            classification: "none",
            classification_rule_id: null,
            suggestion_model: null,
          };

          expect(rows).toEqual([
            {
              ...untouched,
              classification: "internal_transfer",
              classification_rule_id: fxRuleId,
              external_id: "wise-activity-p-fx-1",
            },
            { ...untouched, external_id: "wise-activity-p-fx-2" },
            {
              ...untouched,
              categorization: "confirmed",
              category_id: softwareId,
              external_id: "wise-activity-p-host-1",
            },
            {
              ...untouched,
              categorization: "confirmed",
              category_id: softwareId,
              external_id: "wise-activity-p-host-2",
            },
            { ...untouched, external_id: "wise-activity-p-kiosk" },
          ]);
        })
      )
  );

  it.effect(
    "settles a pending Wise payment on its own row at the final amount, keeps the owner's note and category, and reverses a pending payment Wise cancels",
    () =>
      withD1(
        Effect.gen(function* pendingLifecycle() {
          const accounts = [
            balance(11, "EUR", null),
            balance(12, "GBP", "Travel"),
          ];

          const held = activity({
            id: "p-hold",
            primaryAmount: "12.00 GBP",
            secondaryAmount: "14.00 EUR",
            status: "IN_PROGRESS",
            title: "Demo Cafe",
          });

          const settled = activity({
            createdOn: "2026-11-03T18:40:00Z",
            id: "p-hold",
            primaryAmount: "12.40 GBP",
            secondaryAmount: "14.52 EUR",
            status: "COMPLETED",
            title: "Demo Cafe",
          });

          const first = yield* syncAgainst(personalWise(accounts, [held]));

          expect(first.totalInserted).toBe(1);

          const [opened] = yield* lifecycleOf;

          expect(opened).toMatchObject({
            base_minor: 1400,
            external_id: "wise-activity-p-hold",
            source_minor: 1200,
            status: "pending",
          });

          const client = yield* SqliteClient;

          const [profile] = yield* client.query(
            "SELECT id FROM profiles",
            [],
            ProfileIdRowSchema
          );

          const profileId = profile?.id ?? "";

          yield* client.batch([
            {
              params: [groceriesId, profileId],
              sql: "INSERT INTO categories (id, profile_id, name, parent_id, color, spending_type, created_at, archived_at) VALUES (?, ?, 'Groceries', NULL, 'ink', 'personal', 0, NULL)",
            },
            {
              params: [groceriesId, opened?.id ?? ""],
              sql: "UPDATE transactions SET note = 'Team lunch', category_id = ?, categorization = 'confirmed' WHERE id = ?",
            },
          ]);

          yield* TestClock.adjust("1 minute");

          const second = yield* syncAgainst(personalWise(accounts, [settled]));

          expect(second.totalInserted).toBe(0);
          expect(second.totalDuplicates).toBe(1);

          expect(yield* lifecycleOf).toEqual([
            {
              base_minor: 1452,
              categorization: "confirmed",
              category_id: groceriesId,
              external_id: "wise-activity-p-hold",
              id: opened?.id,
              note: "Team lunch",
              source_minor: 1240,
              status: "posted",
            },
          ]);

          const kiosk = {
            id: "p-kiosk-hold",
            primaryAmount: "7.00 EUR",
            title: "Demo Kiosk",
          };

          yield* TestClock.adjust("1 minute");

          const third = yield* syncAgainst(
            personalWise(accounts, [
              settled,
              activity({ ...kiosk, status: "IN_PROGRESS" }),
            ])
          );

          expect(third.totalInserted).toBe(1);

          yield* TestClock.adjust("1 minute");

          const fourth = yield* syncAgainst(
            personalWise(accounts, [
              settled,
              activity({ ...kiosk, status: "CANCELLED" }),
            ])
          );

          expect(fourth.totalInserted).toBe(0);
          expect(fourth.totalSkipped).toBe(1);

          const statuses = (yield* lifecycleOf).map((row) => [
            row.external_id,
            row.status,
          ]);

          expect(statuses).toEqual([
            ["wise-activity-p-hold", "posted"],
            ["wise-activity-p-kiosk-hold", "reversed"],
          ]);
        })
      )
  );

  it.effect(
    "refuses a full Wise backfill over a profile that already holds imported lines when no Wise account has a sync start date",
    () =>
      withD1(
        Effect.gen(function* legacyWithoutStartDate() {
          const routes = personalWise(
            [balance(11, "EUR", null)],
            [
              activity({
                id: "p-grocer",
                primaryAmount: "42.10 EUR",
                title: "Demo Grocer",
              }),
            ]
          );

          yield* syncAgainst(personalWise([balance(11, "EUR", null)], []));

          yield* seedLegacyLine("Demo Grocer");

          const refused = yield* Effect.flip(syncAgainst(routes));

          expect(refused).toBeInstanceOf(StoreUnavailable);
          expect(refused.reason).toContain("sync_start_date");
          expect(yield* externalIdsOf).toEqual(["legacy-demo-grocer"]);
        })
      )
  );

  it.effect(
    "skips a Wise payment an earlier import already stored for the same day, amount, direction and merchant, and still stores the rest",
    () =>
      withD1(
        Effect.gen(function* legacyOverlap() {
          yield* syncAgainst(personalWise([balance(11, "EUR", null)], []));

          const client = yield* SqliteClient;

          yield* client.execute(
            "UPDATE provider_accounts SET sync_start_date = ? WHERE provider_id = 'wise'",
            ["2026-11-01"]
          );

          yield* seedLegacyLine(" demo GROCER ");

          const synced = yield* syncAgainst(
            personalWise(
              [balance(11, "EUR", null)],
              [
                activity({
                  id: "p-grocer",
                  primaryAmount: "42.10 EUR",
                  title: "Demo Grocer",
                }),
                activity({
                  id: "p-kiosk",
                  primaryAmount: "3.00 EUR",
                  title: "Demo Kiosk",
                }),
              ]
            )
          );

          expect(synced.totalInserted).toBe(1);
          expect(synced.totalDuplicates).toBe(1);
          expect(yield* externalIdsOf).toEqual([
            "legacy-demo-grocer",
            "wise-activity-p-kiosk",
          ]);
          expect(yield* ledgerOf).toEqual([{ row_count: 2, total: 4510 }]);
        })
      )
  );
});
