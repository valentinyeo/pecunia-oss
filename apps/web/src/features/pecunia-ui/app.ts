import { Command, Head, Router, UiSchema } from "@effect/ui";
import { Html, HtmlHead } from "@effect/ui/html";
import { Predicate, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import {
  ReadSavedProfileQuery,
  ReadSetupQuery,
  SaveActiveProfileCommand,
} from "../../client/pecunia-ui/queries.js";
import {
  navItems,
  navSections,
  PecuniaRoute,
  routeTitle,
} from "../../client/pecunia-ui/route.js";
import { AliasesPage } from "./aliases.js";
import { CategoriesPage } from "./categories.js";
import { DashboardPage } from "./dashboard.js";
import { IncomePage } from "./income.js";
import { InvestmentsPage } from "./investments.js";
import { InvoicesPage } from "./invoices.js";
import { MonthsPage } from "./months.js";
import { ReviewPage } from "./review.js";
import { RulesPage } from "./rules.js";
import { SettingsPage } from "./settings.js";
import { SpendingPage } from "./spending.js";
import {
  layout,
  pecuniaUiStyles,
  shell,
  stripeDark,
  stripeLight,
  styles,
  sx,
  workstationDark,
} from "./styles.js";
import { SubscriptionsPage } from "./subscriptions.js";
import { TransactionsPage } from "./transactions.js";

const ThemeSchema = Schema.Literals(["dark", "light"]);

export const PecuniaAppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: PecuniaRoute },
  ClickedBackToDashboard: {},
  ClickedTheme: { theme: ThemeSchema },
  IgnoredSavedProfile: {},
  SelectedProfile: { profileId: Schema.String },
});

const laterScreen = (h: Html.H<typeof PecuniaAppMessage.Type>, title: string) =>
  h.section
    .attr("aria-label", title)
    .class(sx(styles.section))
    .children(
      h.div
        .class(sx(pecuniaUiStyles.pageHeader))
        .children(h.h1.class(sx(styles.pageTitle)).children(title)),
      h.p
        .attr("role", "note")
        .class(sx(styles.placeholder))
        .children(
          "This screen lands in a later slice. Its D1 capability transport is not wired yet."
        )
    );

export const PecuniaApp = Html.component({
  message: PecuniaAppMessage,
  model: Schema.Struct({
    route: PecuniaRoute,
    selectedProfileId: Schema.NullOr(Schema.String),
    theme: ThemeSchema,
  }),
  name: "PecuniaApp",
  props: Schema.Struct({
    route: PecuniaRoute,
  }),
  queries: {
    savedProfile: {
      args: () => ({}),
      query: ReadSavedProfileQuery,
    },
    setup: {
      args: () => ({}),
      query: ReadSetupQuery,
    },
  },
}).make({
  head: () => [
    Head.titleTemplate((title) => `${title} · Pecunia`),
    HtmlHead.lang("en"),
  ],
  init: ({ props }) => ({
    route: props.route,
    selectedProfileId: null,
    theme: "light",
  }),
  subscriptions: ({ model }) => [
    Router.subscription(PecuniaRoute, model.route, (route) =>
      PecuniaAppMessage.ChangedRoute({ route })
    ),
  ],
  update: ($, message) =>
    PecuniaAppMessage.match(message, {
      ChangedRoute: ({ route }) => $.evolve({ route }),
      ClickedBackToDashboard: () =>
        $.run(
          Router.push(PecuniaRoute, PecuniaRoute.Dashboard()).pipe(
            Command.asNoop
          )
        ),
      ClickedTheme: ({ theme }) => $.evolve({ theme }),
      IgnoredSavedProfile: () => $.model,
      SelectedProfile: ({ profileId }) =>
        $.evolve({ selectedProfileId: profileId }).run(
          SaveActiveProfileCommand.make({ profileId }).pipe(
            Command.match({
              onFailure: () => PecuniaAppMessage.IgnoredSavedProfile(),
              onSuccess: () => PecuniaAppMessage.IgnoredSavedProfile(),
            })
          )
        ),
    }),
  view: (h, model) => {
    const setup = AsyncResult.isSuccess(h.queries.setup)
      ? h.queries.setup.value
      : null;

    const savedProfileId = AsyncResult.isSuccess(h.queries.savedProfile)
      ? h.queries.savedProfile.value
      : null;

    const rememberedProfileId =
      savedProfileId !== null &&
      setup !== null &&
      setup.profiles.some((profile) => profile.id === savedProfileId)
        ? savedProfileId
        : null;

    const activeProfileId =
      model.selectedProfileId ??
      rememberedProfileId ??
      setup?.setting?.primaryProfileId ??
      setup?.profiles[0]?.id ??
      "";

    const scopeProfileIds =
      setup === null
        ? activeProfileId
        : [
            activeProfileId,
            ...setup.profiles
              .map((profile) => profile.id)
              .filter((id) => id !== activeProfileId),
          ].join(",");

    const currentPath = PecuniaRoute.printPath(model.route);

    const activeScreen = PecuniaRoute.match(model.route, {
      Aliases: () =>
        AliasesPage(h, {
          key: `aliases:${activeProfileId}`,
          props: { profileId: activeProfileId },
        }),
      Budgets: () => laterScreen(h, "Budgets"),
      Categories: () =>
        CategoriesPage(h, {
          key: `categories:${activeProfileId}`,
          props: { profileId: activeProfileId },
        }),
      Dashboard: () =>
        DashboardPage(h, {
          key: `dashboard:${activeProfileId}`,
          props: {
            profileId: activeProfileId,
            profileIds: scopeProfileIds,
          },
        }),
      Income: () =>
        IncomePage(h, {
          key: `income:${activeProfileId}`,
          props: { profileId: activeProfileId },
        }),
      Investments: () =>
        InvestmentsPage(h, {
          key: `investments:${activeProfileId}`,
          props: { profileId: activeProfileId },
        }),
      Invoices: () =>
        InvoicesPage(h, {
          key: `invoices:${activeProfileId}`,
          props: { profileId: activeProfileId },
        }),
      Merchants: () => laterScreen(h, "Merchants"),
      Months: () =>
        MonthsPage(h, {
          key: `months:${activeProfileId}`,
          props: { profileId: activeProfileId },
        }),
      NotFound: () =>
        h.section
          .attr("aria-label", "Page not found")
          .class(sx(styles.section))
          .children(
            h.div
              .class(sx(pecuniaUiStyles.pageHeader))
              .children(
                h.h1.class(sx(styles.pageTitle)).children("Page not found")
              ),
            h.p
              .class(sx(styles.placeholder))
              .children(
                `No screen lives at ${currentPath}. Fix: open the dashboard and choose a screen from the main menu.`
              ),
            h.button
              .attr("type", "button")
              .class(sx(pecuniaUiStyles.button))
              .on("click", PecuniaAppMessage.ClickedBackToDashboard())
              .children("Back to the dashboard")
          ),
      Review: () =>
        ReviewPage(h, {
          key: `review:${activeProfileId}`,
          props: { profileId: activeProfileId },
        }),
      Rules: () =>
        RulesPage(h, {
          key: `rules:${activeProfileId}`,
          props: { profileId: activeProfileId },
        }),
      Search: () => laterScreen(h, "Search"),
      Settings: () =>
        SettingsPage(h, {
          key: `settings:${activeProfileId}`,
          props: { profileId: activeProfileId },
        }),
      Spending: () =>
        SpendingPage(h, {
          key: `spending:${activeProfileId}`,
          props: { profileId: activeProfileId },
        }),
      Subscriptions: () =>
        SubscriptionsPage(h, {
          key: `subscriptions:${activeProfileId}`,
          props: { profileId: activeProfileId },
        }),
      Transactions: () =>
        TransactionsPage(h, {
          key: `transactions:${activeProfileId}`,
          props: {
            initialReview: "Any",
            profileId: activeProfileId,
            title: "Transactions",
          },
        }),
    });

    const dark = model.theme === "dark";

    return h.div
      .attr("data-theme", model.theme)
      .class(
        sx(
          shell.frame,
          dark ? stripeDark : stripeLight,
          dark && workstationDark,
          dark ? layout.darkScheme : layout.lightScheme
        )
      )
      .children(
        h.div.class(sx(shell.sidebar)).children(
          h.a
            .attr("href", PecuniaRoute.print(PecuniaRoute.Dashboard()))
            .class(sx(shell.brand, styles.focus))
            .children(
              h.span.attr("aria-hidden", "true").class(sx(shell.brandMark)),
              "Pecunia"
            ),
          setup !== null && setup.profiles.length > 0
            ? h.select
                .attr("aria-label", "Active profile")
                .class(sx(shell.profileSelect, styles.focus))
                .value(activeProfileId)
                .on("change", ({ value }) =>
                  PecuniaAppMessage.SelectedProfile({ profileId: value })
                )
                .children(
                  setup.profiles.map((profile) =>
                    h.option
                      .key(profile.id)
                      .attr("value", profile.id)
                      .children(`${profile.name} (${profile.baseCurrency})`)
                  )
                )
            : h.p
                .class(sx(shell.profileText))
                .children(routeTitle(model.route)),
          h.nav
            .attr("aria-label", "Main")
            .class(sx(shell.nav))
            .children(
              navSections.map((heading) =>
                h.div
                  .key(heading)
                  .class(sx(shell.navSection))
                  .children(
                    h.p.class(sx(shell.navHeading)).children(heading),
                    h.ul.class(sx(shell.navList)).children(
                      navItems
                        .filter((item) => item.section === heading)
                        .map((item) => {
                          const href = PecuniaRoute.print(item.route);

                          const active = Predicate.isTagged(
                            model.route,
                            item.route._tag
                          );

                          return h.li.key(href).children(
                            h.a
                              .attr("aria-current", active ? "page" : "false")
                              .attr("href", href)
                              .class(
                                sx(
                                  shell.navLink,
                                  active && shell.navLinkActive,
                                  styles.focus
                                )
                              )
                              .children(item.label)
                          );
                        })
                    )
                  )
              )
            ),
          h.div
            .attr("aria-label", "Theme")
            .attr("role", "group")
            .class(sx(shell.themeGroup))
            .children(
              (["light", "dark"] as const).map((themeOption) =>
                h.button
                  .key(themeOption)
                  .attr("type", "button")
                  .attr("aria-pressed", String(model.theme === themeOption))
                  .class(
                    sx(
                      shell.themeButton,
                      model.theme === themeOption && shell.themeButtonActive,
                      styles.focus
                    )
                  )
                  .on(
                    "click",
                    PecuniaAppMessage.ClickedTheme({ theme: themeOption })
                  )
                  .children(themeOption === "light" ? "Light" : "Dark")
              )
            )
        ),
        h.main.class(sx(shell.main)).children(activeScreen)
      );
  },
});
