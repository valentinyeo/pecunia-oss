import { Command, Head, Router, Subscription, UiSchema } from "@effect/ui";
import { Html, HtmlHead, HtmlSubscription } from "@effect/ui/html";
import type { Setup } from "@pecunia/settings/contracts";
import { Effect, Option, Predicate, Schema, Stream } from "effect";
import { AsyncResult } from "effect/reactivity";

import {
  CountInvoiceCoverageQuery,
  ReadSavedProfileQuery,
  ReadSetupQuery,
  ReadSidebarCollapsedQuery,
  ReadStudioQuery,
  ReadTodayQuery,
  readStoredProfileId,
  SaveActiveProfileCommand,
  SaveSidebarCollapsedCommand,
} from "../../client/pecunia-ui/queries.js";
import {
  navItems,
  navSections,
  PecuniaRoute,
  routeTitle,
} from "../../client/pecunia-ui/route.js";
import type { PecuniaRouteValue } from "../../client/pecunia-ui/route.js";
import {
  decodeThemePreference,
  readStoredThemePreference,
  readSystemDark,
  resolveTheme,
  storedThemeChanges,
  SYSTEM_DARK_QUERY,
  THEME_CHANGE_EVENT,
  THEME_STORAGE_KEY,
  ThemePreferenceSchema,
} from "../../client/pecunia-ui/theme.js";
import type { ResolvedTheme } from "../../client/pecunia-ui/theme.js";
import {
  hrefWithProfile,
  matchProfileParam,
  patchUrlParams,
  profileParamOf,
  readSearchParams,
} from "../../client/pecunia-ui/url-state.js";
import { AliasesPage } from "./aliases.js";
import { CategoriesPage } from "./categories.js";
import { DashboardPage } from "./dashboard.js";
import { FixedCostsPage } from "./fixed-costs.js";
import { hmrcProfileKindOf } from "./hmrc.js";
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
import { VendorsPage } from "./vendors.js";

const BrowserProfileSchema = Schema.Struct({
  storedProfileId: Schema.NullOr(Schema.String),
  urlProfileParam: Schema.NullOr(Schema.String),
});

type BrowserProfile = typeof BrowserProfileSchema.Type;

export const PecuniaAppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: PecuniaRoute },
  ChangedSystemDark: { dark: Schema.Boolean },
  ChangedThemePreference: { preference: ThemePreferenceSchema },
  ClickedBackToDashboard: {},
  IgnoredSavedProfile: {},
  IgnoredSavedSidebar: {},
  ReadBrowserProfile: { browserProfile: BrowserProfileSchema },
  SelectedProfile: { profileId: Schema.String },
  ToggledSidebar: {},
});

type PecuniaHtml = Html.H<typeof PecuniaAppMessage.Type>;

export const rememberedProfileOf = (
  setup: Setup | null,
  savedProfileId: string | null
): string | null => {
  if (savedProfileId === null || savedProfileId.length === 0) {
    return null;
  }

  if (setup === null) {
    return savedProfileId;
  }

  return setup.profiles.some((profile) => profile.id === savedProfileId)
    ? savedProfileId
    : null;
};

const browserProfileOf = (): BrowserProfile | null =>
  globalThis.location === undefined
    ? null
    : {
        storedProfileId: readStoredProfileId(),
        urlProfileParam: readSearchParams().get("profile"),
      };

const urlProfileOf = (
  setup: Setup | null,
  urlProfileParam: string | null
): string | null =>
  setup === null ? null : matchProfileParam(setup.profiles, urlProfileParam);

interface ActiveProfileInput {
  readonly browserProfile: BrowserProfile | null;
  readonly savedProfileId: string | null;
  readonly selectedProfileId: string | null;
  readonly setup: Setup | null;
}

const awaitsUrlProfile = (
  setup: Setup | null,
  browserProfile: BrowserProfile | null
): boolean =>
  setup === null && (browserProfile?.urlProfileParam ?? "").length > 0;

const resolveActiveProfileId = ({
  browserProfile,
  savedProfileId,
  selectedProfileId,
  setup,
}: ActiveProfileInput): string =>
  selectedProfileId ??
  urlProfileOf(setup, browserProfile?.urlProfileParam ?? null) ??
  (awaitsUrlProfile(setup, browserProfile)
    ? null
    : rememberedProfileOf(
        setup,
        browserProfile?.storedProfileId ?? savedProfileId
      )) ??
  setup?.setting?.primaryProfileId ??
  setup?.profiles[0]?.id ??
  "";

const scopeProfileIdsOf = (
  setup: Setup | null,
  activeProfileId: string
): string =>
  setup === null
    ? ""
    : [
        activeProfileId,
        ...setup.profiles
          .map((profile) => profile.id)
          .filter((id) => id !== activeProfileId),
      ].join(",");

const frameClassOf = (theme: ResolvedTheme, collapsed: boolean): string => {
  const dark = theme === "dark";

  return sx(
    shell.frame,
    collapsed && shell.frameCollapsed,
    dark ? stripeDark : stripeLight,
    dark && workstationDark,
    dark ? layout.darkScheme : layout.lightScheme
  );
};

const renderProfilePicker = (
  h: PecuniaHtml,
  setup: Setup | null,
  activeProfileId: string,
  route: PecuniaRouteValue
) =>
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
    : h.p.class(sx(shell.profileText)).children(routeTitle(route));

const ukTaxYearStartMonthOf = (today: string): string => {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));

  return month < 4 ? `${year - 1}-04` : `${year}-04`;
};

const missingInvoicesOf = (
  months: readonly { readonly missing: number; readonly month: string }[],
  fromMonth: string | null
): number => {
  let total = 0;

  for (const entry of months) {
    if (fromMonth === null || entry.month >= fromMonth) {
      total += entry.missing;
    }
  }

  return total;
};

const navBadgeOf = (
  route: PecuniaRouteValue,
  counts: { readonly inbox: number; readonly missingInvoices: number }
): number => {
  if (Predicate.isTagged(route, "Review")) {
    return counts.inbox;
  }

  if (Predicate.isTagged(route, "Invoices")) {
    return counts.missingInvoices;
  }

  return 0;
};

const SidebarNavMessage = UiSchema.TaggedEnum({
  Ignored: {},
});

const SidebarNav = Html.component({
  message: SidebarNavMessage,
  model: Schema.Struct({}),
  name: "SidebarNav",
  props: Schema.Struct({
    activePath: Schema.String,
    activeProfileId: Schema.String,
    hideMissingInvoices: Schema.Boolean,
    profileParam: Schema.NullOr(Schema.String),
  }),
  queries: {
    coverage: {
      args: ({ props }) =>
        props.activeProfileId.length === 0 || props.hideMissingInvoices
          ? undefined
          : { profileId: props.activeProfileId },
      query: CountInvoiceCoverageQuery,
    },
    studio: {
      args: ({ props }) =>
        props.activeProfileId.length === 0
          ? undefined
          : { profileId: props.activeProfileId },
      query: ReadStudioQuery,
    },
    today: {
      args: () => ({}),
      query: ReadTodayQuery,
    },
  },
}).make({
  init: () => ({}),
  update: ($, message) =>
    SidebarNavMessage.match(message, {
      Ignored: () => $,
    }),
  view: (h) => {
    const inbox = AsyncResult.isSuccess(h.queries.studio)
      ? h.queries.studio.value.inbox.length
      : 0;

    const fromMonth = AsyncResult.isSuccess(h.queries.today)
      ? ukTaxYearStartMonthOf(h.queries.today.value)
      : null;

    const missingInvoices =
      !h.props.hideMissingInvoices && AsyncResult.isSuccess(h.queries.coverage)
        ? missingInvoicesOf(h.queries.coverage.value.months, fromMonth)
        : 0;

    return h.nav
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
                    const path = PecuniaRoute.print(item.route);
                    const href = hrefWithProfile(path, h.props.profileParam);
                    const active = path === h.props.activePath;
                    const badge = navBadgeOf(item.route, {
                      inbox,
                      missingInvoices,
                    });

                    return h.li.key(path).children(
                      h.a
                        .attr("aria-current", active ? "page" : "false")
                        .attr("aria-label", item.label)
                        .attr("href", href)
                        .class(
                          sx(
                            shell.navLink,
                            active && shell.navLinkActive,
                            styles.focus
                          )
                        )
                        .children(
                          h.span.children(item.label),
                          badge > 0
                            ? h.span
                                .attr("aria-hidden", "true")
                                .attr("style", "margin-left: auto;")
                                .class(sx(pecuniaUiStyles.badge))
                                .children(String(badge))
                            : null
                        )
                    );
                  })
              )
            )
        )
      );
  },
});

interface SidebarInput {
  readonly activeProfileId: string;
  readonly collapsed: boolean;
  readonly h: PecuniaHtml;
  readonly profileParam: string | null;
  readonly route: PecuniaRouteValue;
  readonly setup: Setup | null;
}

const renderSidebar = ({
  activeProfileId,
  collapsed,
  h,
  profileParam,
  route,
  setup,
}: SidebarInput) =>
  h.div.class(sx(shell.sidebar, collapsed && shell.sidebarHidden)).children(
    h.div.class(sx(shell.brandRow)).children(
      h.a
        .attr(
          "href",
          hrefWithProfile(
            PecuniaRoute.print(PecuniaRoute.Dashboard()),
            profileParam
          )
        )
        .class(sx(shell.brand, styles.focus))
        .children(
          h.span.attr("aria-hidden", "true").class(sx(shell.brandMark)),
          "Pecunia"
        ),
      h.button
        .attr("aria-label", "Collapse sidebar")
        .attr("title", "Collapse sidebar ([)")
        .attr("type", "button")
        .class(sx(shell.collapseButton, styles.focus))
        .on("click", PecuniaAppMessage.ToggledSidebar())
        .children("«")
    ),
    renderProfilePicker(h, setup, activeProfileId, route),
    SidebarNav(h, {
      key: `sidebar-nav:${activeProfileId}`,
      props: {
        activePath: PecuniaRoute.print(route),
        activeProfileId,
        hideMissingInvoices:
          setup?.profiles.find((profile) => profile.id === activeProfileId)
            ?.kind === "personal",
        profileParam,
      },
    })
  );

const activeProfileNameOf = (
  setup: Setup | null,
  activeProfileId: string
): string | null =>
  setup?.profiles.find((profile) => profile.id === activeProfileId)?.name ??
  null;

const renderExpandSidebar = (
  h: PecuniaHtml,
  collapsed: boolean,
  profileName: string | null
) =>
  collapsed
    ? h.button
        .attr("aria-label", "Expand sidebar")
        .attr("title", "Show sidebar ([)")
        .attr("type", "button")
        .class(sx(shell.expandPill, styles.focus))
        .on("click", PecuniaAppMessage.ToggledSidebar())
        .children(profileName === null ? "» Menu" : `» Menu · ${profileName}`)
    : null;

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
    browserProfile: Schema.NullOr(BrowserProfileSchema),
    route: PecuniaRoute,
    selectedProfileId: Schema.NullOr(Schema.String),
    sidebarCollapsed: Schema.NullOr(Schema.Boolean),
    systemDark: Schema.Boolean,
    themePreference: ThemePreferenceSchema,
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
    savedSidebar: {
      args: () => ({}),
      query: ReadSidebarCollapsedQuery,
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
    browserProfile: browserProfileOf(),
    route: props.route,
    selectedProfileId: null,
    sidebarCollapsed: null,
    systemDark: readSystemDark(),
    themePreference: readStoredThemePreference(),
  }),
  subscriptions: ({ model, queries }) => {
    const setup = AsyncResult.isSuccess(queries.setup)
      ? queries.setup.value
      : null;

    const savedProfileId = AsyncResult.isSuccess(queries.savedProfile)
      ? queries.savedProfile.value
      : null;

    const profileParam =
      setup === null || model.browserProfile === null
        ? null
        : profileParamOf(
            setup.profiles,
            resolveActiveProfileId({
              browserProfile: model.browserProfile,
              savedProfileId,
              selectedProfileId: model.selectedProfileId,
              setup,
            })
          );

    return [
      Router.subscription(PecuniaRoute, model.route, (route) =>
        PecuniaAppMessage.ChangedRoute({ route })
      ),
      HtmlSubscription.shortcuts([
        { key: "[", message: PecuniaAppMessage.ToggledSidebar() },
      ]),
      Subscription.make(
        "browserProfile",
        Stream.fromEffect(
          Effect.sync(() =>
            PecuniaAppMessage.ReadBrowserProfile({
              browserProfile: {
                storedProfileId: readStoredProfileId(),
                urlProfileParam: readSearchParams().get("profile"),
              },
            })
          )
        )
      ),
      Subscription.make(
        "themePreference",
        Stream.fromEffect(
          Effect.sync(() =>
            PecuniaAppMessage.ChangedThemePreference({
              preference: readStoredThemePreference(),
            })
          )
        )
      ),
      Subscription.make("themeStorage", THEME_STORAGE_KEY, (key) =>
        storedThemeChanges(key).pipe(
          Stream.map((preference) =>
            PecuniaAppMessage.ChangedThemePreference({ preference })
          )
        )
      ),
      HtmlSubscription.onCustomEvent(THEME_CHANGE_EVENT, ({ detail }) =>
        Option.match(decodeThemePreference(detail), {
          onNone: () => undefined,
          onSome: (preference) =>
            PecuniaAppMessage.ChangedThemePreference({ preference }),
        })
      ),
      HtmlSubscription.onMediaQuery(SYSTEM_DARK_QUERY, (dark) =>
        PecuniaAppMessage.ChangedSystemDark({ dark })
      ),
      profileParam === null
        ? null
        : Subscription.make("profileUrl", profileParam, (param) =>
            Stream.fromEffect(
              Effect.sync(() => patchUrlParams({ profile: param }))
            ).pipe(Stream.drain)
          ),
    ];
  },
  update: ($, message) =>
    PecuniaAppMessage.match(message, {
      ChangedRoute: ({ route }) => $.evolve({ route }),
      ChangedSystemDark: ({ dark }) => $.evolve({ systemDark: dark }),
      ChangedThemePreference: ({ preference }) =>
        $.evolve({ themePreference: preference }),
      ClickedBackToDashboard: () =>
        $.run(
          Router.push(PecuniaRoute, PecuniaRoute.Dashboard()).pipe(
            Command.asNoop
          )
        ),
      IgnoredSavedProfile: () => $.model,
      IgnoredSavedSidebar: () => $.model,
      ReadBrowserProfile: ({ browserProfile }) => $.evolve({ browserProfile }),
      SelectedProfile: ({ profileId }) =>
        $.evolve({ selectedProfileId: profileId }).run(
          SaveActiveProfileCommand.make({ profileId }).pipe(
            Command.match({
              onFailure: () => PecuniaAppMessage.IgnoredSavedProfile(),
              onSuccess: () => PecuniaAppMessage.IgnoredSavedProfile(),
            })
          )
        ),
      ToggledSidebar: () => {
        const collapsed = !(
          $.model.sidebarCollapsed ??
          (AsyncResult.isSuccess($.queries.savedSidebar) &&
            $.queries.savedSidebar.value)
        );

        return $.evolve({ sidebarCollapsed: collapsed }).run(
          SaveSidebarCollapsedCommand.make({ collapsed }).pipe(
            Command.match({
              onFailure: () => PecuniaAppMessage.IgnoredSavedSidebar(),
              onSuccess: () => PecuniaAppMessage.IgnoredSavedSidebar(),
            })
          )
        );
      },
    }),
  view: (h, model) => {
    const setup = AsyncResult.isSuccess(h.queries.setup)
      ? h.queries.setup.value
      : null;

    const savedProfileId = AsyncResult.isSuccess(h.queries.savedProfile)
      ? h.queries.savedProfile.value
      : null;

    const activeProfileId = resolveActiveProfileId({
      browserProfile: model.browserProfile,
      savedProfileId,
      selectedProfileId: model.selectedProfileId,
      setup,
    });

    const profileParam =
      setup === null ? null : profileParamOf(setup.profiles, activeProfileId);

    const scopeProfileIds = scopeProfileIdsOf(setup, activeProfileId);

    const profileKind = hmrcProfileKindOf(
      setup?.profiles.find((profile) => profile.id === activeProfileId)
    );

    const collapsed =
      model.sidebarCollapsed ??
      (AsyncResult.isSuccess(h.queries.savedSidebar) &&
        h.queries.savedSidebar.value);

    const currentPath = PecuniaRoute.printPath(model.route);

    const theme = resolveTheme(model.themePreference, model.systemDark);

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
          props: { profileId: activeProfileId, profileKind },
        }),
      Dashboard: () =>
        DashboardPage(h, {
          key: `dashboard:${activeProfileId}`,
          props: {
            profileId: activeProfileId,
            profileIds: scopeProfileIds,
          },
        }),
      FixedCosts: () =>
        FixedCostsPage(h, {
          key: `fixed-costs:${activeProfileId}`,
          props: { profileId: activeProfileId, profileKind },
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
          props: {
            profileId: activeProfileId,
            themePreference: model.themePreference,
          },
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
      Vendors: () =>
        VendorsPage(h, {
          key: `vendors:${activeProfileId}`,
          props: { profileId: activeProfileId },
        }),
    });

    return h.div
      .attr("data-theme", theme)
      .class(frameClassOf(theme, collapsed))
      .children(
        renderSidebar({
          activeProfileId,
          collapsed,
          h,
          profileParam,
          route: model.route,
          setup,
        }),
        h.main
          .class(
            sx(
              shell.main,
              Predicate.isTagged(model.route, "FixedCosts") &&
                shell.mainFullBleed
            )
          )
          .children(
            renderExpandSidebar(
              h,
              collapsed,
              activeProfileNameOf(setup, activeProfileId)
            ),
            activeScreen
          )
      );
  },
});
