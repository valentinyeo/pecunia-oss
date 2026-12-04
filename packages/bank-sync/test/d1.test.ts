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
    "/v1/profiles#",
    [
      { fullName: "Demo Person", id: 101, type: "PERSONAL" },
      { details: { name: "Demo Person" }, id: 202, type: "BUSINESS" },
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
]);

const routeOf = (url: URL): string =>
  `${url.pathname}#${url.searchParams.get("nextCursor") ?? ""}`;

const fakeWise = HttpClient.make((request, url) =>
  Effect.succeed(
    HttpClientResponse.fromWeb(
      request,
      Response.json(wiseResponses.get(routeOf(url)) ?? null)
    )
  )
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

const ledgerOf = Effect.gen(function* readLedger() {
  const client = yield* SqliteClient;

  return yield* client.query(
    "SELECT COUNT(*) AS row_count, COALESCE(SUM(base_minor), 0) AS total FROM transactions",
    [],
    LedgerRowSchema
  );
});

describe("@pecunia/bank-sync/d1", () => {
  it.effect(
    "stores every Wise profile, balance and bookable activity so the workspace shows real money",
    () =>
      withWiseAndD1(
        Effect.gen(function* firstSync() {
          const summary = yield* syncWiseToD1(options);

          expect(summary.totalAccounts).toBe(4);
          expect(summary.totalInserted).toBe(6);
          expect(summary.totalDuplicates).toBe(0);
          expect(summary.totalSkipped).toBe(2);

          const perProfile = summary.profiles.map((profile) => [
            profile.profileId,
            profile.pagesFetched,
            profile.inserted,
            profile.skipped,
          ]);

          expect(perProfile).toEqual([
            ["wise-profile-101", 2, 5, 1],
            ["wise-profile-202", 2, 1, 1],
          ]);

          const client = yield* SqliteClient;

          const profiles = yield* client.query(
            "SELECT id, kind, name, base_currency FROM profiles ORDER BY id",
            [],
            ProfileRowSchema
          );

          expect(profiles).toEqual([
            {
              base_currency: "EUR",
              id: "wise-profile-101",
              kind: "personal",
              name: "Demo Person",
            },
            {
              base_currency: "EUR",
              id: "wise-profile-202",
              kind: "business",
              name: "Demo Person (business)",
            },
          ]);

          const members = yield* client.query(
            "SELECT profile_id, email, role FROM members ORDER BY profile_id",
            [],
            MemberRowSchema
          );

          expect(members).toEqual([
            {
              email: "owner@example.com",
              profile_id: "wise-profile-101",
              role: "owner",
            },
            {
              email: "owner@example.com",
              profile_id: "wise-profile-202",
              role: "owner",
            },
          ]);

          const settings = yield* client.query(
            "SELECT locale, timezone, primary_profile_id FROM app_setting",
            [],
            SettingRowSchema
          );

          expect(settings).toEqual([
            {
              locale: "en-GB",
              primary_profile_id: "wise-profile-101",
              timezone: "Europe/London",
            },
          ]);

          const accounts = yield* client.query(
            "SELECT id, profile_id, external_id, label FROM provider_accounts WHERE provider_id = 'wise' ORDER BY id",
            [],
            AccountRowSchema
          );

          expect(accounts).toEqual([
            {
              external_id: "wise-balance-11",
              id: "wise-account-101-11",
              label: "Wise EUR",
              profile_id: "wise-profile-101",
            },
            {
              external_id: "wise-balance-12",
              id: "wise-account-101-12",
              label: "Wise Travel (GBP)",
              profile_id: "wise-profile-101",
            },
            {
              external_id: "wise-balance-21",
              id: "wise-account-202-21",
              label: "Wise EUR",
              profile_id: "wise-profile-202",
            },
            {
              external_id: "wise-balance-22",
              id: "wise-account-202-22",
              label: "Wise USD",
              profile_id: "wise-profile-202",
            },
          ]);

          const transactions = yield* client.query(
            "SELECT external_id, provider_account_id, status, direction, source_minor, source_currency, base_minor, base_currency, rate FROM transactions ORDER BY external_id",
            [],
            TransactionRowSchema
          );

          expect(transactions.map((row) => row.external_id)).toEqual([
            "wise-activity-b-invoice",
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
            provider_account_id: "wise-account-101-11",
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
            provider_account_id: "wise-account-101-12",
            source_currency: "GBP",
            source_minor: 1250,
          });
          expect(byId.get("wise-activity-p-cafe")?.rate).toBeCloseTo(1.168, 9);
          expect(byId.get("wise-activity-p-pending")?.status).toBe("pending");
          expect(byId.get("wise-activity-b-invoice")).toMatchObject({
            base_minor: 100_000,
            direction: "in",
            provider_account_id: "wise-account-202-21",
          });

          expect(yield* ledgerOf).toEqual([{ row_count: 6, total: 366_170 }]);
        })
      )
  );

  it.effect(
    "converges on a repeated sync so the same Wise history never double counts",
    () =>
      withWiseAndD1(
        Effect.gen(function* repeatedSync() {
          yield* syncWiseToD1(options);

          const before = yield* ledgerOf;

          const second = yield* syncWiseToD1(options);

          expect(second.totalInserted).toBe(0);
          expect(second.totalDuplicates).toBe(6);
          expect(second.totalSkipped).toBe(2);
          expect(second.totalAccounts).toBe(4);

          const names = second.profiles.map((profile) => [
            profile.profileId,
            profile.name,
          ]);

          expect(names).toEqual([
            ["wise-profile-101", "Demo Person"],
            ["wise-profile-202", "Demo Person (business)"],
          ]);

          expect(yield* ledgerOf).toEqual(before);
          expect(before).toEqual([{ row_count: 6, total: 366_170 }]);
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

          yield* syncWiseToD1(multiOwner);

          yield* syncWiseToD1(multiOwner);

          const client = yield* SqliteClient;

          const members = yield* client.query(
            "SELECT profile_id, email, role FROM members ORDER BY profile_id, email",
            [],
            MemberRowSchema
          );

          expect(members).toEqual([
            {
              email: "owner@example.com",
              profile_id: "wise-profile-101",
              role: "owner",
            },
            {
              email: "partner@example.com",
              profile_id: "wise-profile-101",
              role: "owner",
            },
            {
              email: "owner@example.com",
              profile_id: "wise-profile-202",
              role: "owner",
            },
            {
              email: "partner@example.com",
              profile_id: "wise-profile-202",
              role: "owner",
            },
          ]);
        })
      )
  );
});
