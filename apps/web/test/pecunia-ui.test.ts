import { Router } from "@effect/ui";
import { HtmlServer } from "@effect/ui/html";
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { describe, expect, it } from "@effect/vitest";
import { pecuniaRpcWebHandler } from "@pecunia/api/rpc-handler";
import { eventFlags, Flags } from "@pecunia/core/flags";
import { openDemoSqliteLayer } from "@pecunia/database/node-sqlite";
import { SqliteClient } from "@pecunia/database/sqlite-client";
import {
  BoundSchema,
  CategoryReferenceSchema,
  DateOnlySchema,
  FixedCostsReportSchema,
} from "@pecunia/reporting";
import { SetupSchema } from "@pecunia/settings/contracts";
import { Effect, Layer, Schema } from "effect";
import { FetchHttpClient } from "effect/http";
import { TestClock } from "effect/testing";

import { PecuniaApi } from "../src/client/pecunia-ui/api.js";
import {
  pecuniaQueryLayer,
  ReadSavedProfileQuery,
  ReadSetupQuery,
  ReassignVendorCategoryCommand,
} from "../src/client/pecunia-ui/queries.js";
import { PecuniaRoute } from "../src/client/pecunia-ui/route.js";
import {
  PecuniaApp,
  rememberedProfileOf,
} from "../src/features/pecunia-ui/app.js";
import { applyPendingMoves } from "../src/features/pecunia-ui/fixed-costs.js";

const demoSqliteWithPersonalExpenseLayer = (): Layer.Layer<SqliteClient> =>
  Layer.effect(
    SqliteClient,
    Effect.gen(function* seedPersonalExpense() {
      const client = yield* SqliteClient;
      const profileId = "0192f0c1-0001-702d-8484-48490b729601";
      const personalCategoryId = "0192f0c1-0094-7000-8000-000000000099";

      yield* client
        .execute(
          "INSERT INTO categories (id, profile_id, name, parent_id, color, spending_type, created_at, archived_at) VALUES (?, ?, 'Personal Groceries', NULL, 'ink', 'personal', 1735722000000, NULL)",
          [personalCategoryId, profileId]
        )
        .pipe(Effect.orDie);

      yield* client
        .execute(
          "INSERT INTO transactions (id, profile_id, provider_account_id, external_id, status, direction, occurred_at, value_date, source_minor, source_currency, fee_minor, fee_currency, base_minor, base_currency, rate, rate_as_of, raw_merchant, raw_reference, raw_description, note, payee_id, category_id, categorization, suggestion_model, suggested_at, applied_rule_id, classification, classification_rule_id, client_payee_id, counterpart_profile_id, import_run_id, created_at, updated_at) VALUES (?, ?, '0192f0c1-0006-7b7b-8ffd-ffde623dd8df', 'transaction-demo-personal-01', 'posted', 'out', 1762678800000, '2025-11-09', 3450, 'EUR', NULL, NULL, 3450, 'EUR', NULL, NULL, 'Demo Supermarket', '', 'Weekly groceries', '', NULL, ?, 'confirmed', NULL, NULL, NULL, 'none', NULL, NULL, NULL, NULL, 1762678800000, 1762678800000)",
          [
            "0192f0c1-0095-7000-8000-000000000099",
            profileId,
            personalCategoryId,
          ]
        )
        .pipe(Effect.orDie);

      return client;
    })
  ).pipe(Layer.provide(openDemoSqliteLayer()));

const demoSqliteWithProcessorChargeLayer = (): Layer.Layer<SqliteClient> =>
  Layer.effect(
    SqliteClient,
    Effect.gen(function* seedProcessorCharge() {
      const client = yield* SqliteClient;

      yield* client
        .execute(
          "INSERT INTO transactions (id, profile_id, provider_account_id, external_id, status, direction, occurred_at, value_date, source_minor, source_currency, fee_minor, fee_currency, base_minor, base_currency, rate, rate_as_of, raw_merchant, raw_reference, raw_description, note, payee_id, category_id, categorization, suggestion_model, suggested_at, applied_rule_id, classification, classification_rule_id, client_payee_id, counterpart_profile_id, import_run_id, created_at, updated_at) VALUES (?, ?, '0192f0c1-0006-7b7b-8ffd-ffde623dd8df', 'transaction-demo-processor-01', 'posted', 'out', 1765357200000, '2025-12-10', 5200, 'EUR', NULL, NULL, 5200, 'EUR', NULL, NULL, 'PayPro Global', '', 'Cloud hosting', '', ?, NULL, 'none', NULL, NULL, NULL, 'none', NULL, NULL, NULL, NULL, 1765357200000, 1765357200000)",
          [
            "0192f0c1-0097-7000-8000-000000000001",
            "0192f0c1-0001-702d-8484-48490b729601",
            "0192f0c1-0009-71f7-8998-998f8330df68",
          ]
        )
        .pipe(Effect.orDie);

      return client;
    })
  ).pipe(Layer.provide(openDemoSqliteLayer()));

const BULK_VENDOR = "Demo Bulk Supplier";

const BULK_PAYMENT_COUNT = 230;

const demoSqliteWithBulkVendorLayer = (): Layer.Layer<SqliteClient> =>
  Layer.effect(
    SqliteClient,
    Effect.gen(function* seedBulkVendor() {
      const client = yield* SqliteClient;
      const profileId = "0192f0c1-0001-702d-8484-48490b729601";
      const categoryId = "0192f0c1-0094-7000-8000-000000000098";

      yield* client
        .execute(
          "INSERT INTO categories (id, profile_id, name, parent_id, color, spending_type, created_at, archived_at) VALUES (?, ?, 'Bulk Supplies', NULL, 'ink', 'business', 1735722000000, NULL)",
          [categoryId, profileId]
        )
        .pipe(Effect.orDie);

      for (let index = 0; index < BULK_PAYMENT_COUNT; index += 1) {
        yield* client
          .execute(
            "INSERT INTO transactions (id, profile_id, provider_account_id, external_id, status, direction, occurred_at, value_date, source_minor, source_currency, fee_minor, fee_currency, base_minor, base_currency, rate, rate_as_of, raw_merchant, raw_reference, raw_description, note, payee_id, category_id, categorization, suggestion_model, suggested_at, applied_rule_id, classification, classification_rule_id, client_payee_id, counterpart_profile_id, import_run_id, created_at, updated_at) VALUES (?, ?, '0192f0c1-0006-7b7b-8ffd-ffde623dd8df', ?, 'posted', 'out', ?, '2025-12-09', 100, 'EUR', NULL, NULL, 100, 'EUR', NULL, NULL, ?, '', 'Bulk supplies', '', NULL, ?, 'confirmed', NULL, NULL, NULL, 'none', NULL, NULL, NULL, NULL, 1765270800000, 1765270800000)",
            [
              `0192f0c1-0096-7000-8000-${String(index).padStart(12, "0")}`,
              profileId,
              `transaction-demo-bulk-${index}`,
              1_765_270_800_000 + index,
              BULK_VENDOR,
              categoryId,
            ]
          )
          .pipe(Effect.orDie);
      }

      return client;
    })
  ).pipe(Layer.provide(openDemoSqliteLayer()));

const refusingTag =
  (tag: string, forward: (request: Request) => Promise<Response>) =>
  (request: Request): Promise<Response> =>
    request
      .clone()
      .text()
      .then((body) =>
        body.includes(`"tag":"${tag}"`)
          ? new Response("Demo outage", { status: 503 })
          : forward(request)
      );

const acquireLivePecuniaLayer = (
  initialUrl: string,
  sqliteLayer: Layer.Layer<SqliteClient> = openDemoSqliteLayer(),
  refusedTag: string | null = null
) =>
  Effect.gen(function* buildLiveLayer() {
    const today = yield* Schema.decodeEffect(DateOnlySchema)("2025-12-15");
    const flags = Flags.defaults(eventFlags);
    const options = { today };

    const rpcServer = yield* Effect.acquireRelease(
      Effect.sync(() => pecuniaRpcWebHandler(sqliteLayer, flags, options)),
      (handle) => Effect.promise(() => handle.dispose())
    );

    const answer = (request: Request) => rpcServer.handler(request);

    const serve =
      refusedTag === null ? answer : refusingTag(refusedTag, answer);

    const fetchLayer = Layer.succeed(FetchHttpClient.Fetch, (input, init) =>
      serve(new Request(input, init))
    );

    const apiLayer = PecuniaApi.layerForUrl("http://pecunia-ui.test/rpc").pipe(
      Layer.provide(fetchLayer)
    );

    return Layer.mergeAll(
      Router.memory({ routes: PecuniaRoute, url: initialUrl }),
      pecuniaQueryLayer.pipe(Layer.provide(apiLayer))
    );
  });

const waitForIdle = (pending: () => readonly unknown[]) =>
  Effect.gen(function* drainPendingRpc() {
    for (let attempt = 0; attempt < 25 && pending().length > 0; attempt += 1) {
      yield* TestHost.settle;
    }
  });

const categoryColumn = (name: string) =>
  HtmlLocator.role("group", { name: `${name} category` });

const vendorButton = (name: string) => HtmlLocator.role("button", { name });

const renderStudioPath = (path: string) =>
  Effect.gen(function* renderStudioScreen() {
    const layer = yield* acquireLivePecuniaLayer(path);

    return yield* HtmlServer.renderToHtml(
      PecuniaApp,
      Router.props(PecuniaRoute),
      { budget: "2 seconds" }
    ).pipe(Effect.provide(layer));
  });

const decodeCategoryId = Schema.decodeEffect(
  CategoryReferenceSchema.cases.Categorised.fields.categoryId
);

const decodeFixedCostsReport = Schema.decodeEffect(FixedCostsReportSchema);

const vendorOf = (vendor: string, spendMinor: number, count: number) => ({
  recurring: true,
  shareBasisPoints: 0,
  spendMinor,
  transactionCount: count,
  vendor,
});

describe("@effect/ui PecuniaApp wired to live RPC and migrated D1 SQLite", () => {
  it.effect(
    "server-renders Dashboard on last month's D1 sums (posted spend €89.00, tax owed €3,125.00), then shows the full book (€3,289.55) under All time",
    () =>
      Effect.gen(function* testSsrDashboard() {
        const layer = yield* acquireLivePecuniaLayer("/app");

        const rendered = yield* HtmlServer.renderToHtml(
          PecuniaApp,
          Router.props(PecuniaRoute),
          { budget: "2 seconds" }
        ).pipe(Effect.provide(layer));

        expect(rendered.html).toContain("Dashboard");
        expect(rendered.html).toContain("Example Ltd");
        expect(rendered.html).toContain("€89.00");
        expect(rendered.html).not.toContain("€3,289.55");
        expect(rendered.html).toContain("€3,125.00");
        expect(rendered.html).toContain("Total net worth");
        expect(rendered.html).toContain("Entity breakdown");
        expect(rendered.html).toContain("Compliance watchdogs");

        const playLayer = yield* acquireLivePecuniaLayer("/app");

        yield* Effect.gen(function* driveDashboard() {
          const play = yield* HtmlPlay.make(
            PecuniaApp,
            Router.props(PecuniaRoute)
          );

          yield* waitForIdle(() => play.root.pending());
          yield* play
            .expect(HtmlLocator.role("button", { name: "Last month" }))
            .toHaveAttribute("aria-pressed", "true");
          yield* play.expect(Locator.text("€3,289.55")).toBeAbsent();

          yield* play.click(HtmlLocator.role("button", { name: "All time" }));
          yield* waitForIdle(() => play.root.pending());
          yield* play.expect(Locator.text("€3,289.55")).toExist();
          yield* play.expect(Locator.text("€4,835.00")).toExist();
        }).pipe(Effect.provide(Layer.mergeAll(playLayer, TestHost.layer())));
      })
  );

  it.effect(
    "server-renders the Inbox, Rules and Aliases studio screens with their actions from D1",
    () =>
      Effect.gen(function* testStudioSsr() {
        const inbox = yield* renderStudioPath("/app/review");
        const rules = yield* renderStudioPath("/app/rules");
        const aliases = yield* renderStudioPath("/app/aliases");

        expect(inbox.html).toContain("Re-apply rules");
        expect(rules.html).toContain("New rule");
        expect(aliases.html).toContain("New alias");
      })
  );

  it.effect(
    "renders Spending split, drills down into Software payments, and marks a payment reviewed in D1",
    () =>
      Effect.gen(function* testSpendingPlay() {
        const layer = yield* acquireLivePecuniaLayer("/app/spending");

        yield* Effect.gen(function* driveSpending() {
          const play = yield* HtmlPlay.make(
            PecuniaApp,
            Router.props(PecuniaRoute)
          );

          yield* waitForIdle(() => play.root.pending());
          yield* play
            .expect(HtmlLocator.role("button", { name: "Last month" }))
            .toHaveAttribute("aria-pressed", "true");
          yield* play.expect(Locator.text("€3,289.55")).toBeAbsent();

          yield* play.click(HtmlLocator.role("button", { name: "All time" }));
          yield* waitForIdle(() => play.root.pending());
          yield* play.expect(Locator.text("€3,289.55")).toExist();
          yield* play
            .expect(Locator.text("Personal vs business split"))
            .toExist();

          yield* play.click(HtmlLocator.role("button", { name: "Software" }));
          yield* waitForIdle(() => play.root.pending());
          yield* play.expect(Locator.text("Software payments")).toExist();
          yield* play.expect(Locator.text("Demo Cloud Hosting")).toExist();

          yield* play.click(HtmlLocator.role("button", { name: "Confirm" }));
          yield* waitForIdle(() => play.root.pending());
          yield* play
            .expect(HtmlLocator.role("status"))
            .toHaveText("Payment marked reviewed and saved to D1.");
        }).pipe(Effect.provide(Layer.mergeAll(layer, TestHost.layer())));
      })
  );

  it.effect(
    "lays All expenses out as category columns, filters by time frame and scope, and drills into a vendor's D1 history",
    () =>
      Effect.gen(function* testFixedCostsPlay() {
        const rendered = yield* renderStudioPath("/app/fixed-costs");

        expect(rendered.html).toContain("All expenses");
        expect(rendered.html).toContain("Demo Coffee");
        expect(rendered.html).toContain("Meals");
        expect(rendered.html).toContain("This Month");
        expect(rendered.html).toContain("Last Month");
        expect(rendered.html).toContain("Business only");
        expect(rendered.html).toContain("Private only");
        expect(rendered.html).toContain("Recurring only");
        expect(rendered.html).toContain("UK Tax Year");
        expect(rendered.html).not.toContain("Total spend");

        const layer = yield* acquireLivePecuniaLayer("/app/fixed-costs");

        yield* Effect.gen(function* driveFixedCosts() {
          const play = yield* HtmlPlay.make(
            PecuniaApp,
            Router.props(PecuniaRoute)
          );

          yield* waitForIdle(() => play.root.pending());
          yield* play
            .expect(
              HtmlLocator.role("button", { name: "Time frame: Last Month" })
            )
            .toHaveAttribute("aria-pressed", "true");
          yield* play.expect(Locator.text("Demo Coffee")).toExist();
          yield* play.expect(Locator.text("Demo Cloud Hosting")).toBeAbsent();

          yield* play.click(
            HtmlLocator.role("button", { name: "Time frame: 3M" })
          );
          yield* waitForIdle(() => play.root.pending());
          yield* play.expect(Locator.text("Demo Cloud Hosting")).toBeAbsent();

          yield* play.click(
            HtmlLocator.role("button", { name: "Time frame: All" })
          );
          yield* waitForIdle(() => play.root.pending());
          yield* play.expect(Locator.text("Demo Cloud Hosting")).toExist();

          yield* play.click(
            HtmlLocator.role("button", { name: "Time frame: Last Month" })
          );
          yield* waitForIdle(() => play.root.pending());
          yield* play.expect(Locator.text("Demo Cloud Hosting")).toBeAbsent();

          yield* play.click(
            HtmlLocator.role("button", { name: "Time frame: All" })
          );
          yield* waitForIdle(() => play.root.pending());
          yield* play.expect(Locator.text("Demo Cloud Hosting")).toExist();

          yield* play.click(
            HtmlLocator.role("button", { name: "Scope: Business only" })
          );
          yield* play.expect(Locator.text("Demo Coffee")).toBeAbsent();
          yield* play.expect(Locator.text("Demo Cloud Hosting")).toExist();

          yield* play.click(
            HtmlLocator.role("button", { name: "Scope: Private only" })
          );
          yield* play.expect(Locator.text("Demo Coffee")).toBeAbsent();
          yield* play.expect(Locator.text("Demo Cloud Hosting")).toBeAbsent();
          yield* play
            .expect(Locator.text("No spend matches this time frame"))
            .toExist();

          yield* play.click(HtmlLocator.role("button", { name: "Scope: All" }));
          yield* play.expect(Locator.text("Demo Coffee")).toExist();
          yield* play
            .expect(HtmlLocator.role("img", { name: "Recurring subscription" }))
            .toExist();

          yield* play.click(
            HtmlLocator.role("button", { name: "Demo Cloud Hosting" })
          );
          yield* waitForIdle(() => play.root.pending());
          yield* play.expect(Locator.text("Payment history")).toExist();
          yield* play.expect(Locator.text("€52.00")).toExist();
          yield* play.expect(Locator.text("HMRC")).toExist();
          yield* play
            .expect(HtmlLocator.role("group", { name: "Subscription" }))
            .toExist();

          yield* play.click(HtmlLocator.role("button", { name: "Edit note" }));
          yield* play
            .expect(HtmlLocator.label("Payment note"))
            .toHaveAttribute("type", "text");
          yield* play.click(
            HtmlLocator.role("button", { name: "Cancel note edit" })
          );
          yield* play.expect(HtmlLocator.label("Payment note")).toBeAbsent();

          yield* play.click(
            HtmlLocator.role("button", { name: "Back to All expenses" })
          );
          yield* waitForIdle(() => play.root.pending());
          yield* play.expect(Locator.text("Payment history")).toBeAbsent();
          yield* play.expect(Locator.text("Demo Coffee")).toExist();
        }).pipe(Effect.provide(Layer.mergeAll(layer, TestHost.layer())));
      })
  );

  it.effect(
    "moves a vendor on All expenses by dropping it on a category column or choosing one in its history, and the D1 report puts it in the new column",
    () =>
      Effect.gen(function* testMoveVendor() {
        const layer = yield* acquireLivePecuniaLayer("/app/fixed-costs");

        yield* Effect.gen(function* driveMoveVendor() {
          const play = yield* HtmlPlay.make(
            PecuniaApp,
            Router.props(PecuniaRoute)
          );

          yield* waitForIdle(() => play.root.pending());
          yield* play.click(
            HtmlLocator.role("button", { name: "Time frame: All" })
          );
          yield* waitForIdle(() => play.root.pending());
          yield* play
            .expect(
              Locator.inside(
                categoryColumn("Software"),
                vendorButton("Demo Coffee")
              )
            )
            .toBeAbsent();

          yield* play.drop(categoryColumn("Software"), {
            data: {
              "application/x-pecunia-category":
                "0192f0c1-0011-79f9-8c9a-c9af5a7eff0d",
              "application/x-pecunia-vendor": "Demo Coffee",
            },
          });
          yield* waitForIdle(() => play.root.pending());
          yield* play
            .expect(HtmlLocator.role("status"))
            .toHaveText(
              "Moved Demo Coffee (2 transactions) to Software and saved rule for future payments."
            );
          yield* play
            .expect(
              Locator.inside(
                categoryColumn("Software"),
                vendorButton("Demo Coffee")
              )
            )
            .toExist();
          yield* play
            .expect(
              Locator.inside(
                categoryColumn("Meals"),
                vendorButton("Demo Coffee")
              )
            )
            .toBeAbsent();

          yield* play.click(vendorButton("Demo Cloud Hosting"));
          yield* waitForIdle(() => play.root.pending());
          yield* play.change(
            HtmlLocator.label("Move vendor to category"),
            "0192f0c1-0011-79f9-8c9a-c9af5a7eff0d"
          );
          yield* waitForIdle(() => play.root.pending());
          yield* play
            .expect(HtmlLocator.role("status"))
            .toHaveText(
              "Moved Demo Cloud Hosting (2 transactions) to Meals and saved rule for future payments."
            );

          yield* play.click(
            HtmlLocator.role("button", { name: "Back to All expenses" })
          );
          yield* waitForIdle(() => play.root.pending());
          yield* play
            .expect(
              Locator.inside(
                categoryColumn("Meals"),
                vendorButton("Demo Cloud Hosting")
              )
            )
            .toExist();
        }).pipe(Effect.provide(Layer.mergeAll(layer, TestHost.layer())));
      })
  );

  it.effect(
    "shows a dropped vendor card in its new column before the server answers, and puts it back with the reason when the move fails",
    () =>
      Effect.gen(function* testOptimisticMove() {
        const coffee = HtmlLocator.role("button", { name: "Demo Coffee" });

        const dropCoffeeOnSoftware = Effect.gen(function* dropCoffee() {
          const play = yield* HtmlPlay.make(
            PecuniaApp,
            Router.props(PecuniaRoute)
          );

          yield* waitForIdle(() => play.root.pending());
          yield* play.click(
            HtmlLocator.role("button", { name: "Time frame: All" })
          );
          yield* waitForIdle(() => play.root.pending());
          yield* play
            .expect(Locator.inside(categoryColumn("Software"), coffee))
            .toBeAbsent();
          yield* play.drop(categoryColumn("Software"), {
            data: {
              "application/x-pecunia-category":
                "0192f0c1-0011-79f9-8c9a-c9af5a7eff0d",
              "application/x-pecunia-vendor": "Demo Coffee",
            },
          });
          yield* waitForIdle(() => play.root.pending());

          return play;
        });

        const unansweredLayer =
          yield* acquireLivePecuniaLayer("/app/fixed-costs");

        yield* Effect.gen(function* driveUnansweredMove() {
          const play = yield* dropCoffeeOnSoftware;

          yield* play
            .expect(Locator.inside(categoryColumn("Software"), coffee))
            .toExist();
          yield* play
            .expect(Locator.inside(categoryColumn("Meals"), coffee))
            .toBeAbsent();
          yield* play
            .expect(HtmlLocator.role("status"))
            .toHaveText("Moving Demo Coffee to Software…");
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              unansweredLayer,
              TestHost.layer(),
              ReassignVendorCategoryCommand.toLayer(() => Effect.never)
            )
          )
        );

        const failingLayer = yield* acquireLivePecuniaLayer("/app/fixed-costs");

        yield* Effect.gen(function* driveFailedMove() {
          const play = yield* dropCoffeeOnSoftware;

          yield* play
            .expect(Locator.inside(categoryColumn("Software"), coffee))
            .toBeAbsent();
          yield* play
            .expect(Locator.inside(categoryColumn("Meals"), coffee))
            .toExist();
          yield* play
            .expect(HtmlLocator.role("status"))
            .toHaveText(
              "Could not move the vendor: Demo Bank is offline. Try again."
            );
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              failingLayer,
              TestHost.layer(),
              ReassignVendorCategoryCommand.toLayer(() =>
                Effect.fail({ message: "Demo Bank is offline. Try again." })
              )
            )
          )
        );
      })
  );

  it.effect(
    "loads All expenses for the remembered profile while the setup read is still pending",
    () =>
      Effect.gen(function* testRememberedProfileFirstPaint() {
        const layer = yield* acquireLivePecuniaLayer("/app/fixed-costs");

        yield* Effect.gen(function* driveWithoutSetup() {
          const play = yield* HtmlPlay.make(
            PecuniaApp,
            Router.props(PecuniaRoute)
          );

          yield* waitForIdle(() => play.root.pending());
          yield* play
            .expect(HtmlLocator.role("button", { name: "Demo Coffee" }))
            .toExist();
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              layer,
              TestHost.layer(),
              ReadSetupQuery.toLayer(() => Effect.never),
              ReadSavedProfileQuery.toLayer(() =>
                Effect.succeed("0192f0c1-0001-702d-8484-48490b729601")
              )
            )
          )
        );
      })
  );

  it.effect(
    "renders Income by client separately from refunds and renders Monthly statement",
    () =>
      Effect.gen(function* testIncomeAndMonthsSsr() {
        const incomeLayer = yield* acquireLivePecuniaLayer("/app/income");

        const incomeRendered = yield* HtmlServer.renderToHtml(
          PecuniaApp,
          Router.props(PecuniaRoute),
          { budget: "2 seconds" }
        ).pipe(Effect.provide(incomeLayer));

        expect(incomeRendered.html).toContain("Client income");
        expect(incomeRendered.html).not.toContain("€4,800.00");

        const incomePlayLayer = yield* acquireLivePecuniaLayer("/app/income");

        yield* Effect.gen(function* driveIncome() {
          const play = yield* HtmlPlay.make(
            PecuniaApp,
            Router.props(PecuniaRoute)
          );

          yield* waitForIdle(() => play.root.pending());
          yield* play
            .expect(HtmlLocator.role("button", { name: "Last month" }))
            .toHaveAttribute("aria-pressed", "true");

          yield* play.click(HtmlLocator.role("button", { name: "All time" }));
          yield* waitForIdle(() => play.root.pending());
          yield* play.expect(Locator.text("€4,800.00")).toExist();
          yield* play.expect(Locator.text("€35.00")).toExist();
        }).pipe(
          Effect.provide(Layer.mergeAll(incomePlayLayer, TestHost.layer()))
        );

        const monthsLayer = yield* acquireLivePecuniaLayer("/app/months");

        yield* Effect.gen(function* driveMonths() {
          const play = yield* HtmlPlay.make(
            PecuniaApp,
            Router.props(PecuniaRoute)
          );

          yield* waitForIdle(() => play.root.pending());
          yield* play.expect(Locator.text("Top merchants")).toExist();
          yield* play.expect(Locator.text("Daily spend in")).toExist();
        }).pipe(Effect.provide(Layer.mergeAll(monthsLayer, TestHost.layer())));
      })
  );

  it.effect(
    "displays Investments portfolio from D1, adds a manual holding, and deletes it",
    () =>
      Effect.gen(function* testInvestmentsPlay() {
        const layer = yield* acquireLivePecuniaLayer("/app/investments");

        yield* Effect.gen(function* driveInvestments() {
          const play = yield* HtmlPlay.make(
            PecuniaApp,
            Router.props(PecuniaRoute)
          );

          yield* waitForIdle(() => play.root.pending());
          yield* play.expect(Locator.text("DEMO-WORLD")).toExist();
          yield* play.expect(Locator.text("DEMO-TECH")).toExist();
          yield* play.expect(Locator.text("Unknown (no price)")).toExist();

          yield* play.type(HtmlLocator.label("Symbol"), "DEMO-BOND");
          yield* play.type(HtmlLocator.label("Name"), "Demo Bond ETF");
          yield* play.type(
            HtmlLocator.label("Unit price (optional)"),
            "100.00"
          );
          yield* play.click(
            HtmlLocator.role("button", { name: "Add holding" })
          );
          yield* waitForIdle(() => play.root.pending());
          yield* play
            .expect(HtmlLocator.role("status"))
            .toHaveText("Added DEMO-BOND to D1.");
          yield* play.expect(Locator.text("DEMO-BOND")).toExist();

          yield* play.click(
            Locator.inside(
              HtmlLocator.role("row", { name: /DEMO-BOND/u }),
              HtmlLocator.role("button", { name: "Delete" })
            )
          );
          yield* waitForIdle(() => play.root.pending());
          yield* play
            .expect(HtmlLocator.role("status"))
            .toHaveText("Deleted DEMO-BOND from D1.");
        }).pipe(Effect.provide(Layer.mergeAll(layer, TestHost.layer())));
      })
  );

  it.effect(
    "cancels a repeat payment on /app/subscriptions and persists active yearly total €0.00 in D1",
    () =>
      Effect.gen(function* testSubscriptionsPlay() {
        const layer = yield* acquireLivePecuniaLayer("/app/subscriptions");

        yield* Effect.gen(function* driveSubscriptions() {
          const play = yield* HtmlPlay.make(
            PecuniaApp,
            Router.props(PecuniaRoute)
          );

          yield* waitForIdle(() => play.root.pending());
          yield* play
            .expect(
              HtmlLocator.role("button", { name: "Time frame: Last Month" })
            )
            .toHaveAttribute("aria-pressed", "true");
          yield* play.expect(Locator.text("Demo Cloud Hosting")).toExist();
          yield* play.expect(Locator.text("€3,588.00")).toExist();

          yield* play.click(HtmlLocator.role("button", { name: "Cancel" }));
          yield* waitForIdle(() => play.root.pending());
          yield* play
            .expect(HtmlLocator.role("status"))
            .toHaveText(
              "Demo Cloud Hosting updated to Cancelled and saved to D1."
            );
          yield* play.expect(Locator.text("€0.00")).toExist();
        }).pipe(Effect.provide(Layer.mergeAll(layer, TestHost.layer())));
      })
  );

  it.effect(
    "names the resolved payee on /app/subscriptions and shows the processor its latest charge went through",
    () =>
      Effect.gen(function* testSubscriptionProcessor() {
        const layer = yield* acquireLivePecuniaLayer(
          "/app/subscriptions",
          demoSqliteWithProcessorChargeLayer()
        );

        yield* Effect.gen(function* driveSubscriptionProcessor() {
          const play = yield* HtmlPlay.make(
            PecuniaApp,
            Router.props(PecuniaRoute)
          );

          yield* waitForIdle(() => play.root.pending());
          yield* play.expect(Locator.text("Demo Cloud Hosting")).toExist();
          yield* play.expect(Locator.text("via PayPro Global")).toExist();
          yield* play
            .expect(Locator.text("via PayPro Global · service hidden"))
            .toBeAbsent();
        }).pipe(Effect.provide(Layer.mergeAll(layer, TestHost.layer())));
      })
  );

  it.effect(
    "opens /app/transactions on Last Month, then edits an older bank line note under All and persists it in D1",
    () =>
      Effect.gen(function* testTransactionsPlay() {
        const layer = yield* acquireLivePecuniaLayer("/app/transactions");

        yield* Effect.gen(function* driveTransactions() {
          const play = yield* HtmlPlay.make(
            PecuniaApp,
            Router.props(PecuniaRoute)
          );

          yield* waitForIdle(() => play.root.pending());
          yield* play
            .expect(
              HtmlLocator.role("button", { name: "Time frame: Last Month" })
            )
            .toHaveAttribute("aria-pressed", "true");
          yield* play.expect(Locator.text("Demo Rail")).toBeAbsent();

          yield* play.click(
            HtmlLocator.role("button", { name: "Time frame: All" })
          );
          yield* TestClock.adjust("150 millis");
          yield* waitForIdle(() => play.root.pending());
          yield* play.expect(Locator.text("Demo Rail")).toExist();

          yield* play.click(
            Locator.inside(
              HtmlLocator.role("row", { name: /Demo Rail/u }),
              HtmlLocator.role("button", { name: "Edit note" })
            )
          );
          yield* play.type(
            HtmlLocator.role("textbox", { name: "Edit note" }),
            "Persisted from Effect UI"
          );
          yield* play.click(HtmlLocator.role("button", { name: "Save note" }));
          yield* waitForIdle(() => play.root.pending());
          yield* play
            .expect(HtmlLocator.role("status"))
            .toHaveText("Note saved to D1.");
          yield* play
            .expect(Locator.text("Note: Persisted from Effect UI"))
            .toExist();
        }).pipe(Effect.provide(Layer.mergeAll(layer, TestHost.layer())));
      })
  );

  it.effect(
    "creates a new profile and imports CSV bank lines idempotently on /app/settings",
    () =>
      Effect.gen(function* testSettingsPlay() {
        const layer = yield* acquireLivePecuniaLayer("/app/settings");

        yield* Effect.gen(function* driveSettings() {
          const play = yield* HtmlPlay.make(
            PecuniaApp,
            Router.props(PecuniaRoute)
          );

          yield* waitForIdle(() => play.root.pending());
          yield* play.expect(Locator.text("Example Ltd")).toExist();

          yield* play.click(HtmlLocator.role("button", { name: "Import CSV" }));
          yield* waitForIdle(() => play.root.pending());
          yield* play
            .expect(HtmlLocator.role("status"))
            .toHaveText(
              "CSV import finished: 1 imported, 0 already in D1, 0 rejected."
            );

          yield* play.click(HtmlLocator.role("button", { name: "Import CSV" }));
          yield* waitForIdle(() => play.root.pending());
          yield* play
            .expect(HtmlLocator.role("status"))
            .toHaveText(
              "CSV import finished: 0 imported, 1 already in D1, 0 rejected."
            );

          yield* play.type(
            HtmlLocator.label("New profile name"),
            "Demo Studio"
          );
          yield* play.click(
            HtmlLocator.role("button", { name: "Create profile" })
          );
          yield* waitForIdle(() => play.root.pending());
          yield* play
            .expect(HtmlLocator.role("status"))
            .toHaveText("Created profile Demo Studio in D1.");
          yield* play.expect(Locator.text("Demo Studio")).toExist();
        }).pipe(Effect.provide(Layer.mergeAll(layer, TestHost.layer())));
      })
  );

  it.effect(
    "opens /app/invoices on Last Month, shows the latest month under All, filters with count pills, expands the PDF viewer, collapses the sidebar, and records an exception in D1",
    () =>
      Effect.gen(function* testInvoicesPlay() {
        const ssrLayer = yield* acquireLivePecuniaLayer("/app/invoices");

        const rendered = yield* HtmlServer.renderToHtml(
          PecuniaApp,
          Router.props(PecuniaRoute),
          { budget: "2 seconds" }
        ).pipe(Effect.provide(ssrLayer));

        expect(rendered.html).toContain("Invoices");
        expect(rendered.html).toContain("Missing");
        expect(rendered.html).toContain("Collapse sidebar");
        expect(rendered.html).not.toContain("Demo Rail");

        const playLayer = yield* acquireLivePecuniaLayer("/app/invoices");

        yield* Effect.gen(function* driveInvoices() {
          const play = yield* HtmlPlay.make(
            PecuniaApp,
            Router.props(PecuniaRoute)
          );

          yield* waitForIdle(() => play.root.pending());
          yield* play
            .expect(
              HtmlLocator.role("button", { name: "Time frame: Last Month" })
            )
            .toHaveAttribute("aria-pressed", "true");
          yield* play.click(
            HtmlLocator.role("button", { name: "Time frame: All" })
          );
          yield* waitForIdle(() => play.root.pending());
          yield* play.expect(Locator.text("Demo Coffee")).toExist();
          yield* play.expect(Locator.text("Demo Cloud Hosting")).toBeAbsent();
          yield* play.expect(Locator.text("Demo Rail")).toBeAbsent();

          yield* play.click(
            HtmlLocator.role("button", { name: /^Unlinked PDFs \d+$/u })
          );
          yield* waitForIdle(() => play.root.pending());
          yield* play
            .expect(Locator.text("demo-design-tool-2025-03.pdf"))
            .toExist();
          yield* play
            .expect(
              Locator.attr(
                "src",
                "/app/invoices/0192f0c1-0038-7d36-85ce-5ceb83cb9775/file#navpanes=0&view=FitH"
              )
            )
            .toExist();

          yield* play.change(HtmlLocator.label("Filter month"), "all");
          yield* waitForIdle(() => play.root.pending());
          yield* play.click(
            HtmlLocator.role("button", { name: /^Archived \d+$/u })
          );
          yield* waitForIdle(() => play.root.pending());
          yield* play.expect(Locator.text("Demo Cloud Hosting")).toExist();
          yield* play
            .expect(Locator.text("demo-cloud-hosting-2025-02.pdf"))
            .toExist();
          yield* play
            .expect(
              Locator.attr(
                "src",
                "/app/invoices/0192f0c1-0037-7a04-8ca7-ca71e8a2c121/file#navpanes=0&view=FitH"
              )
            )
            .toExist();

          yield* play.click(
            HtmlLocator.role("button", { name: "Expand PDF viewer" })
          );
          yield* play.expect(HtmlLocator.label("Search invoices")).toBeAbsent();
          yield* play.click(
            HtmlLocator.role("button", { name: "Show invoice list" })
          );
          yield* play.expect(HtmlLocator.label("Search invoices")).toExist();

          yield* play.click(
            HtmlLocator.role("button", { name: "Collapse sidebar" })
          );
          yield* waitForIdle(() => play.root.pending());
          yield* play.click(
            HtmlLocator.role("button", { name: "Expand sidebar" })
          );
          yield* waitForIdle(() => play.root.pending());
          yield* play
            .expect(HtmlLocator.role("button", { name: "Expand sidebar" }))
            .toBeAbsent();

          yield* play.click(
            HtmlLocator.role("button", { name: /^Missing \d+$/u })
          );
          yield* waitForIdle(() => play.root.pending());
          yield* play.click(HtmlLocator.role("button", { name: /Demo Rail/u }));
          yield* play.type(
            HtmlLocator.label("Exception reason"),
            "No receipt issued"
          );
          yield* play.click(
            HtmlLocator.role("button", { name: "Save exception" })
          );
          yield* waitForIdle(() => play.root.pending());
          yield* play
            .expect(HtmlLocator.role("status"))
            .toHaveText("Exception saved to D1.");
        }).pipe(Effect.provide(Layer.mergeAll(playLayer, TestHost.layer())));
      })
  );

  it.effect(
    "filters /app/invoices to payments a person must chase and says what to do",
    () =>
      Effect.gen(function* testInvoicesNeedsHuman() {
        const playLayer = yield* acquireLivePecuniaLayer("/app/invoices");

        yield* Effect.gen(function* driveNeedsHuman() {
          const play = yield* HtmlPlay.make(
            PecuniaApp,
            Router.props(PecuniaRoute)
          );

          yield* waitForIdle(() => play.root.pending());
          yield* play.click(
            HtmlLocator.role("button", { name: "Time frame: All" })
          );
          yield* waitForIdle(() => play.root.pending());
          yield* play.change(HtmlLocator.label("Filter month"), "all");
          yield* waitForIdle(() => play.root.pending());
          yield* play.click(
            HtmlLocator.role("button", { name: "Needs human 1" })
          );
          yield* waitForIdle(() => play.root.pending());
          yield* play.expect(Locator.text("Human action needed")).toExist();
          yield* play
            .expect(Locator.text("In-store / standing rent"))
            .toExist();
        }).pipe(Effect.provide(Layer.mergeAll(playLayer, TestHost.layer())));
      })
  );

  it.effect(
    "hides personal-category payments on /app/invoices by default and reveals them with Show personal",
    () =>
      Effect.gen(function* testInvoicesPersonalToggle() {
        const playLayer = yield* acquireLivePecuniaLayer(
          "/app/invoices",
          demoSqliteWithPersonalExpenseLayer()
        );

        yield* Effect.gen(function* drivePersonalToggle() {
          const play = yield* HtmlPlay.make(
            PecuniaApp,
            Router.props(PecuniaRoute)
          );

          yield* waitForIdle(() => play.root.pending());
          yield* play.click(
            HtmlLocator.role("button", { name: "Time frame: All" })
          );
          yield* waitForIdle(() => play.root.pending());
          yield* play.expect(Locator.text("Demo Coffee")).toExist();
          yield* play.expect(Locator.text("Demo Supermarket")).toBeAbsent();
          yield* play
            .expect(HtmlLocator.role("button", { name: "All 1" }))
            .toExist();
          yield* play
            .expect(HtmlLocator.role("button", { name: "Show personal (1)" }))
            .toExist();

          yield* play.click(
            HtmlLocator.role("button", { name: "Show personal (1)" })
          );
          yield* play.expect(Locator.text("Demo Supermarket")).toExist();
          yield* play.expect(Locator.text("Personal")).toExist();
          yield* play
            .expect(HtmlLocator.role("button", { name: "All 2" }))
            .toExist();
          yield* play
            .expect(HtmlLocator.role("button", { name: "Hide personal (1)" }))
            .toExist();

          yield* play.click(
            HtmlLocator.role("button", { name: "Hide personal (1)" })
          );
          yield* play.expect(Locator.text("Demo Supermarket")).toBeAbsent();
          yield* play
            .expect(HtmlLocator.role("button", { name: "Show personal (1)" }))
            .toExist();
        }).pipe(Effect.provide(Layer.mergeAll(playLayer, TestHost.layer())));
      })
  );

  it.effect(
    "saves a Google Drive archive folder URL on /app/invoices and reveals Open Drive folder and Sync to Drive controls",
    () =>
      Effect.gen(function* testInvoicesDriveArchiveBar() {
        const playLayer = yield* acquireLivePecuniaLayer("/app/invoices");

        yield* Effect.gen(function* driveArchiveBar() {
          const play = yield* HtmlPlay.make(
            PecuniaApp,
            Router.props(PecuniaRoute)
          );

          yield* waitForIdle(() => play.root.pending());
          yield* play.click(
            HtmlLocator.role("button", { name: "Time frame: All" })
          );
          yield* waitForIdle(() => play.root.pending());
          yield* play
            .expect(Locator.text("Drive archive: 1/2 archived"))
            .toExist();
          yield* play
            .expect(HtmlLocator.role("button", { name: "Auto-match PDFs (1)" }))
            .toExist();

          yield* play.type(
            HtmlLocator.label("Google Drive folder ID or URL"),
            "https://drive.google.com/drive/folders/demo-drive-root-123?usp=sharing"
          );
          yield* play.click(
            HtmlLocator.role("button", { name: "Save Drive folder" })
          );
          yield* waitForIdle(() => play.root.pending());
          yield* play
            .expect(HtmlLocator.role("status"))
            .toHaveText("Google Drive archive folder saved to D1.");
          yield* play
            .expect(
              Locator.attr(
                "href",
                "https://drive.google.com/drive/folders/demo-drive-root-123"
              )
            )
            .toExist();
          yield* play
            .expect(HtmlLocator.role("button", { name: "Sync to Drive" }))
            .toExist();
        }).pipe(Effect.provide(Layer.mergeAll(playLayer, TestHost.layer())));
      })
  );

  it.effect(
    "warns when the Drive archive settings fail to load and hides the folder form so a working archive is never overwritten",
    () =>
      Effect.gen(function* testInvoicesPlacesOutage() {
        const playLayer = yield* acquireLivePecuniaLayer(
          "/app/invoices",
          openDemoSqliteLayer(),
          "readArchivePlaces"
        );

        yield* Effect.gen(function* placesOutage() {
          const play = yield* HtmlPlay.make(
            PecuniaApp,
            Router.props(PecuniaRoute)
          );

          yield* waitForIdle(() => play.root.pending());
          yield* play
            .expect(HtmlLocator.role("alert"))
            .toHaveText(
              "Could not load Drive archive settings. Reload the page to try again."
            );
          yield* play
            .expect(HtmlLocator.label("Google Drive folder ID or URL"))
            .toBeAbsent();
          yield* play
            .expect(HtmlLocator.role("button", { name: "Save Drive folder" }))
            .toBeAbsent();
          yield* play
            .expect(HtmlLocator.role("button", { name: "Sync to Drive" }))
            .toBeAbsent();
        }).pipe(Effect.provide(Layer.mergeAll(playLayer, TestHost.layer())));
      })
  );

  it.effect(
    "renders full-height All expenses category columns on /app/fixed-costs, switches time frames, and drills into vendor payment history",
    () =>
      Effect.gen(function* testFixedCostsPlay() {
        const rendered = yield* renderStudioPath("/app/fixed-costs");

        expect(rendered.html).toContain("All expenses");
        expect(rendered.html).toContain("Demo Coffee");
        expect(rendered.html).toContain("UK Tax Year");

        const playLayer = yield* acquireLivePecuniaLayer("/app/fixed-costs");

        yield* Effect.gen(function* driveFixedCosts() {
          const play = yield* HtmlPlay.make(
            PecuniaApp,
            Router.props(PecuniaRoute)
          );

          yield* waitForIdle(() => play.root.pending());
          yield* play
            .expect(HtmlLocator.role("button", { name: "Demo Coffee" }))
            .toExist();

          yield* play.click(
            HtmlLocator.role("button", { name: "Time frame: All" })
          );
          yield* waitForIdle(() => play.root.pending());
          yield* play
            .expect(HtmlLocator.role("button", { name: "Demo Cloud Hosting" }))
            .toExist();

          yield* play.click(
            HtmlLocator.role("button", { name: "Scope: Business only" })
          );
          yield* play
            .expect(HtmlLocator.role("button", { name: "Demo Cloud Hosting" }))
            .toExist();

          yield* play.click(
            HtmlLocator.role("button", { name: "Demo Cloud Hosting" })
          );
          yield* waitForIdle(() => play.root.pending());
          yield* play.expect(Locator.text("Payment history")).toExist();

          yield* play.click(
            HtmlLocator.role("button", { name: "Back to All expenses" })
          );
          yield* play
            .expect(HtmlLocator.role("button", { name: "Demo Cloud Hosting" }))
            .toExist();
        }).pipe(Effect.provide(Layer.mergeAll(playLayer, TestHost.layer())));
      })
  );

  it.effect("keeps the saved profile until a loaded setup lacks it", () =>
    Effect.gen(function* testRememberedProfile() {
      const setup = yield* Schema.decodeEffect(SetupSchema)({
        profiles: [
          {
            baseCurrency: "EUR",
            id: "profile-saved",
            kind: "business",
            name: "Example Ltd",
          },
        ],
        setting: null,
      });

      expect(rememberedProfileOf(null, "profile-saved")).toBe("profile-saved");
      expect(rememberedProfileOf(null, "")).toBeNull();
      expect(rememberedProfileOf(null, null)).toBeNull();
      expect(rememberedProfileOf(setup, "profile-saved")).toBe("profile-saved");
      expect(rememberedProfileOf(setup, "missing-id")).toBeNull();
    })
  );

  it.effect("moves dropped vendors before the server answers", () =>
    Effect.gen(function* testPendingVendorMoves() {
      const softwareId = yield* decodeCategoryId(
        "0192f0c1-0094-7000-8000-000000000091"
      );

      const designId = yield* decodeCategoryId(
        "0192f0c1-0094-7000-8000-000000000092"
      );

      const hostingId = yield* decodeCategoryId(
        "0192f0c1-0094-7000-8000-000000000093"
      );

      const software = CategoryReferenceSchema.cases.Categorised.make({
        categoryId: softwareId,
        name: "Software",
      });

      const hosting = CategoryReferenceSchema.cases.Categorised.make({
        categoryId: hostingId,
        name: "Hosting",
      });

      const report = yield* decodeFixedCostsReport({
        bound: BoundSchema.cases.All.make({}),
        categories: [
          {
            category: software,
            shareBasisPoints: 0,
            spendBucket: "business",
            spendMinor: 4000,
            transactionCount: 4,
            vendors: [
              vendorOf("Demo Cloud Hosting", 3000, 3),
              vendorOf("Demo Editor", 1000, 1),
            ],
          },
          {
            category: CategoryReferenceSchema.cases.Categorised.make({
              categoryId: designId,
              name: "Design",
            }),
            shareBasisPoints: 0,
            spendBucket: "business",
            spendMinor: 500,
            transactionCount: 1,
            vendors: [vendorOf("Demo Fonts", 500, 1)],
          },
          {
            category: hosting,
            shareBasisPoints: 0,
            spendBucket: "business",
            spendMinor: 2000,
            transactionCount: 2,
            vendors: [vendorOf("Demo Domains", 2000, 2)],
          },
        ],
        currency: "EUR",
        spendMinor: 6500,
        today: "2025-12-31",
        transactionCount: 7,
        vendorCount: 4,
      });

      const moved = applyPendingMoves(report, [
        {
          categoryId: hostingId,
          categoryName: "Hosting",
          spendBucket: "business",
          vendor: "demo cloud hosting",
        },
        {
          categoryId: hostingId,
          categoryName: "Hosting",
          spendBucket: "business",
          vendor: "Demo Fonts",
        },
      ]);

      expect(
        moved.categories.map((category) => ({
          category: category.category,
          spendMinor: category.spendMinor,
          transactionCount: category.transactionCount,
          vendors: category.vendors.map((vendor) => vendor.vendor),
        }))
      ).toEqual([
        {
          category: software,
          spendMinor: 1000,
          transactionCount: 1,
          vendors: ["Demo Editor"],
        },
        {
          category: hosting,
          spendMinor: 5500,
          transactionCount: 6,
          vendors: ["Demo Cloud Hosting", "Demo Domains", "Demo Fonts"],
        },
      ]);
    })
  );

  it.effect(
    "sums every payment to a vendor with more payments than one RPC page, so the Payment history total is never cut at the first page",
    () =>
      Effect.gen(function* testVendorHistoryPaging() {
        const playLayer = yield* acquireLivePecuniaLayer(
          "/app/fixed-costs",
          demoSqliteWithBulkVendorLayer()
        );

        yield* Effect.gen(function* driveBulkVendor() {
          const play = yield* HtmlPlay.make(
            PecuniaApp,
            Router.props(PecuniaRoute)
          );

          yield* waitForIdle(() => play.root.pending());
          yield* play.click(
            HtmlLocator.role("button", { name: "Time frame: All" })
          );
          yield* waitForIdle(() => play.root.pending());
          yield* play.click(HtmlLocator.role("button", { name: BULK_VENDOR }));
          yield* waitForIdle(() => play.root.pending());
          yield* play.expect(Locator.text("Payment history")).toExist();
          yield* play
            .expect(Locator.text(`${BULK_PAYMENT_COUNT} payments · €1.00 avg`))
            .toExist();
          yield* play.expect(Locator.text("€230.00")).toExist();
        }).pipe(Effect.provide(Layer.mergeAll(playLayer, TestHost.layer())));
      })
  );
});
