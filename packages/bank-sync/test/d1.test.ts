import { describe, expect, it } from "@effect/vitest";
import { openMigratedSqliteLayer } from "@pecunia/database/node-sqlite";
import { SqliteClient } from "@pecunia/database/sqlite-client";
import { Effect, Redacted, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";

import { syncWiseToD1 } from "../src/d1.js";
import type { WiseD1SyncOptions } from "../src/d1.js";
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

const balance = (id: number, currency: string, name: string | null) => ({
  amount: { currency, value: "100.00" },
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

const responseOf = (url: URL): Response => {
  if (url.pathname === "/v1/rates") {
    return rateResponseOf(url);
  }

  return Response.json(wiseResponses.get(routeOf(url)) ?? null);
};

const fakeWise = HttpClient.make((request, url) =>
  Effect.succeed(HttpClientResponse.fromWeb(request, responseOf(url)))
);

const withWiseAndD1 = <A, E>(
  effect: Effect.Effect<A, E, HttpClient.HttpClient | SqliteClient>
): Effect.Effect<A, E> =>
  Effect.provide(
    Effect.provideService(effect, HttpClient.HttpClient, fakeWise),
    openMigratedSqliteLayer()
  );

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
  rate: Schema.NullOr(Schema.Number),
  source_currency: Schema.String,
  source_minor: Schema.Int,
  status: Schema.String,
});

const LedgerRowSchema = Schema.Struct({
  row_count: Schema.Int,
  total: Schema.Int,
});

const RateRowSchema = Schema.Struct({
  as_of: Schema.String,
  base_currency: Schema.String,
  quote_currency: Schema.String,
  rate: Schema.Number,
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

const ratesOf = Effect.gen(function* readRates() {
  const client = yield* SqliteClient;

  return yield* client.query(
    "SELECT base_currency, quote_currency, as_of, rate FROM exchange_rates ORDER BY base_currency, quote_currency, as_of",
    [],
    RateRowSchema
  );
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
          expect(summary.totalInserted).toBe(7);
          expect(summary.totalDuplicates).toBe(0);
          expect(summary.totalSkipped).toBe(2);

          const perProfile = summary.profiles.map((profile) => [
            profile.name,
            profile.pagesFetched,
            profile.inserted,
            profile.skipped,
          ]);

          expect(perProfile).toEqual([
            ["Demo Person", 2, 5, 1],
            ["Demo Person (business)", 2, 1, 1],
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
          expect(byId.get("wise-activity-c-supplier")).toMatchObject({
            base_minor: 2500,
            direction: "out",
            provider_account_id: accountIds.get("wise-balance-31"),
          });

          expect(yield* ledgerOf).toEqual([{ row_count: 7, total: 368_670 }]);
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
          expect(second.totalDuplicates).toBe(7);
          expect(second.totalSkipped).toBe(2);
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
          expect(before).toEqual([{ row_count: 7, total: 368_670 }]);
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
});
