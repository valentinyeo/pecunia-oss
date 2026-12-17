import { Command, Head, Router, Subscription, UiSchema } from "@effect/ui";
import { Html, HtmlHead, HtmlSubscription } from "@effect/ui/html";
import type { Setup } from "@pecunia/settings/contracts";
import * as stylex from "@stylexjs/stylex";
import { Effect, Option, Predicate, Schema, Stream } from "effect";
import { AsyncResult } from "effect/reactivity";

import {
  CountInvoiceCoverageQuery,
  CountTaxYearInvoiceCoverageQuery,
  decodeSnapshotQueryName,
  invalidateSnapshotQuery,
  ListBankLinesQuery,
  ListInvoiceDocumentsQuery,
  ListInvoiceStatusQuery,
  ListMonthsQuery,
  ListSubscriptionsQuery,
  MatchInvoicesQuery,
  ReadCategoriesQuery,
  ReadControlRoomQuery,
  ReadDashboardQuery,
  ReadFixedCostsQuery,
  ReadIncomeQuery,
  ReadPortfolioQuery,
  ReadSavedProfileQuery,
  ReadSetupQuery,
  ReadSidebarCollapsedQuery,
  ReadSpendingQuery,
  ReadStudioQuery,
  ReadTodayQuery,
  readStoredProfileId,
  SaveActiveProfileCommand,
  SaveSidebarCollapsedCommand,
  SNAPSHOT_REFRESH_EVENT,
  SnapshotQueryNameSchema,
} from "../../client/pecunia-ui/queries.js";
import type {
  DirectionFilterNameType,
  ReviewFilterNameType,
  SubscriptionFilterNameType,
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
  profileSwitchUrlParams,
  readSearchParams,
  replaceUrlParams,
} from "../../client/pecunia-ui/url-state.js";
import { pecunia } from "../pecunia/tokens.stylex.js";
import { AliasesPage } from "./aliases.js";
import { CategoriesPage } from "./categories.js";
import { DashboardPage } from "./dashboard.js";
import { FixedCostsPage } from "./fixed-costs.js";
import { hmrcProfileKindOf } from "./hmrc.js";
import { IncomePage } from "./income.js";
import { InvestmentsPage } from "./investments.js";
import { InvoicesPage } from "./invoices.js";
import { MonthsPage } from "./months.js";
import { periodChoiceOf } from "./period.js";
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
import { TaxPage } from "./tax.js";
import {
  DEFAULT_TIMEFRAME,
  statusMonthOf,
  windowOfTimeframe,
} from "./timeframe.js";
import { TransactionsPage } from "./transactions.js";
import { VendorsPage } from "./vendors.js";
import { workstation } from "./workstation.stylex.js";

const mobileNavStyles = stylex.create({
  bottomBar: {
    alignItems: "stretch",
    backgroundColor: workstation.panel,
    borderTopColor: pecunia.rule,
    borderTopStyle: "solid",
    borderTopWidth: "1px",
    bottom: 0,
    boxShadow: "0 -4px 20px rgba(0, 0, 0, 0.08)",
    display: {
      default: "none",
      "@media (max-width: 840px)": "grid",
    },
    gridTemplateColumns: "repeat(5, minmax(0, 1fr))",
    left: 0,
    paddingBottom: "env(safe-area-inset-bottom, 0px)",
    position: "fixed",
    right: 0,
    zIndex: 40,
  },
  desktopNav: {
    display: {
      default: "flex",
      "@media (max-width: 840px)": "none",
    },
  },
  menuBackdrop: {
    backgroundColor: "rgba(15, 23, 42, 0.52)",
    borderStyle: "none",
    borderWidth: 0,
    bottom: 0,
    cursor: "pointer",
    display: {
      default: "none",
      "@media (max-width: 840px)": "block",
    },
    left: 0,
    padding: 0,
    position: "fixed",
    right: 0,
    top: 0,
    zIndex: 50,
  },
  menuBody: {
    display: "flex",
    flexDirection: "column",
    gap: "0.9rem",
    paddingBlock: "0.85rem",
    paddingInline: "1rem",
  },
  menuCloseWrap: {
    justifySelf: "end",
  },
  menuHandle: {
    backgroundColor: pecunia.rule,
    borderRadius: "999px",
    height: "4px",
    justifySelf: "center",
    width: "36px",
  },
  menuHead: {
    alignItems: "center",
    backgroundColor: workstation.panel,
    borderBottomColor: pecunia.rule,
    borderBottomStyle: "solid",
    borderBottomWidth: "1px",
    display: "grid",
    gap: "0.5rem",
    gridTemplateColumns: "1fr auto 1fr",
    paddingBlock: "0.6rem",
    paddingInline: "1rem",
    position: "sticky",
    top: 0,
    zIndex: 2,
  },
  menuLink: {
    alignItems: "center",
    backgroundColor: {
      default: "transparent",
      ":hover": workstation.navHover,
    },
    borderRadius: "8px",
    color: pecunia.ink,
    display: "flex",
    fontSize: "0.9375rem",
    fontWeight: 500,
    gap: "0.5rem",
    justifyContent: "space-between",
    minHeight: "44px",
    paddingBlock: "0.5rem",
    paddingInline: "0.75rem",
    textDecoration: "none",
  },
  menuLinkActive: {
    backgroundColor: workstation.navActive,
    fontWeight: 650,
  },
  menuList: {
    display: "flex",
    flexDirection: "column",
    gap: "0.15rem",
    listStyle: "none",
    margin: 0,
    padding: 0,
  },
  menuSectionTitle: {
    color: pecunia.inkMuted,
    fontSize: "0.72rem",
    fontWeight: 700,
    letterSpacing: "0.06em",
    marginBlockEnd: "0.25rem",
    marginBlockStart: 0,
    paddingInline: "0.75rem",
    textTransform: "uppercase",
  },
  menuSheet: {
    backgroundColor: workstation.panel,
    borderTopColor: pecunia.rule,
    borderTopLeftRadius: "16px",
    borderTopRightRadius: "16px",
    borderTopStyle: "solid",
    borderTopWidth: "1px",
    bottom: 0,
    boxShadow: "0 -12px 40px rgba(0, 0, 0, 0.28)",
    display: {
      default: "none",
      "@media (max-width: 840px)": "flex",
    },
    flexDirection: "column",
    left: 0,
    maxHeight: "78dvh",
    overflowY: "auto",
    paddingBottom: "calc(1rem + env(safe-area-inset-bottom, 0px))",
    position: "fixed",
    right: 0,
    zIndex: 55,
  },
  menuTitle: {
    color: pecunia.ink,
    fontSize: "0.9rem",
    fontWeight: 650,
    margin: 0,
  },
  mobileMainPad: {
    paddingBlockEnd: {
      default: null,
      "@media (max-width: 840px)":
        "calc(5.25rem + env(safe-area-inset-bottom, 0px))",
    },
  },
  navWrap: {
    display: "contents",
  },
  tabBadge: {
    backgroundColor: pecunia.ink,
    borderRadius: "999px",
    color: pecunia.surface,
    fontSize: "0.625rem",
    fontWeight: 700,
    lineHeight: 1.2,
    minWidth: "16px",
    paddingBlock: "1px",
    paddingInline: "4px",
    position: "absolute",
    right: "calc(50% - 20px)",
    textAlign: "center",
    top: "5px",
  },
  tabItem: {
    alignItems: "center",
    backgroundColor: "transparent",
    borderStyle: "none",
    borderWidth: 0,
    color: pecunia.inkMuted,
    cursor: "pointer",
    display: "flex",
    flexDirection: "column",
    fontFamily: "inherit",
    fontSize: "0.6875rem",
    fontWeight: 500,
    gap: "0.2rem",
    justifyContent: "center",
    minHeight: "56px",
    minWidth: 0,
    paddingBlock: "0.35rem",
    paddingInline: "0.25rem",
    position: "relative",
    textDecoration: "none",
  },
  tabItemActive: {
    color: pecunia.ink,
    fontWeight: 700,
  },
  tabLabel: {
    maxWidth: "100%",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
});

type MobileTabIcon = "chart" | "file" | "home" | "list" | "menu";

const mobileTabIconPaths: Readonly<Record<MobileTabIcon, readonly string[]>> = {
  chart: ["M4 20h16", "M7 16v-5", "M12 16V8", "M17 16v-8"],
  file: ["M6 2h9l5 5v15H6z", "M14 2v6h6", "M9 13h6", "M9 17h4"],
  home: ["M3 10.5L12 3l9 7.5", "M5 9.5V20h14V9.5"],
  list: [
    "M8 6h13",
    "M8 12h13",
    "M8 18h13",
    "M3 6h.01",
    "M3 12h.01",
    "M3 18h.01",
  ],
  menu: ["M4 6h16", "M4 12h16", "M4 18h16"],
};

const mobilePrimaryTabs: readonly {
  readonly icon: Exclude<MobileTabIcon, "menu">;
  readonly label: string;
  readonly route: PecuniaRouteValue;
}[] = [
  { icon: "home", label: "Home", route: PecuniaRoute.Dashboard() },
  { icon: "list", label: "Activity", route: PecuniaRoute.Transactions() },
  { icon: "file", label: "Invoices", route: PecuniaRoute.Invoices() },
  { icon: "chart", label: "Expenses", route: PecuniaRoute.FixedCosts() },
];

const mobilePrimaryPaths = new Set(
  mobilePrimaryTabs.map((tab) => PecuniaRoute.print(tab.route))
);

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
  RefreshedSnapshot: { queryName: SnapshotQueryNameSchema },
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

const missingInvoicesOf = (
  months: readonly { readonly missing: number }[]
): number => months.reduce((total, entry) => total + entry.missing, 0);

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

const DEFAULT_PREFETCH_PERIOD = periodChoiceOf("LastMonth");

const ALL_PREFETCH_PERIOD = periodChoiceOf("All");

const DEFAULT_PREFETCH_WINDOW = windowOfTimeframe(DEFAULT_TIMEFRAME);

const ANY_DIRECTION: DirectionFilterNameType = "Any";

const ANY_REVIEW: ReviewFilterNameType = "Any";

const ALL_SUBSCRIPTIONS: SubscriptionFilterNameType = "All";

const CORE_WARM_ROUTES: readonly PecuniaRouteValue[] = [
  PecuniaRoute.Dashboard(),
  PecuniaRoute.FixedCosts(),
  PecuniaRoute.Transactions(),
  PecuniaRoute.Invoices(),
];

const IDLE_WARM_INITIAL_DELAY_MS = 1500;

const IDLE_WARM_STEP_DELAY_MS = 800;

const SidebarNavMessage = UiSchema.TaggedEnum({
  ClickedCloseMobileMenu: {},
  ClickedToggleMobileMenu: {},
  HoveredRoute: { route: PecuniaRoute },
  IdleWarmedRoute: { route: PecuniaRoute },
});

const idleWarmStream = (activePath: string) => {
  const routes = CORE_WARM_ROUTES.flatMap((route) =>
    PecuniaRoute.print(route) === activePath ? [] : [route]
  );

  return Stream.fromIterable(
    routes.map((route, index) => ({
      delayMs:
        index === 0 ? IDLE_WARM_INITIAL_DELAY_MS : IDLE_WARM_STEP_DELAY_MS,
      route,
    }))
  ).pipe(
    Stream.mapEffect(({ delayMs, route }) =>
      Effect.sleep(delayMs).pipe(
        Effect.as(SidebarNavMessage.IdleWarmedRoute({ route }))
      )
    )
  );
};

type SidebarNavRouteTag = PecuniaRouteValue["_tag"];

const prefetchMatch = (
  route: PecuniaRouteValue | null,
  profileId: string,
  tags: readonly SidebarNavRouteTag[]
): boolean =>
  profileId.length > 0 &&
  route !== null &&
  tags.some((tag) => Predicate.isTagged(route, tag));

type SidebarNavHtml = Html.H<typeof SidebarNavMessage.Type>;

const renderMobileIcon = (h: SidebarNavHtml, icon: MobileTabIcon) =>
  h
    .el("svg")
    .attr("aria-hidden", "true")
    .attr("fill", "none")
    .attr("height", "20")
    .attr("stroke", "currentColor")
    .attr("stroke-linecap", "round")
    .attr("stroke-linejoin", "round")
    .attr("stroke-width", "1.75")
    .attr("viewBox", "0 0 24 24")
    .attr("width", "20")
    .children(
      ...mobileTabIconPaths[icon].map((path) => h.el("path").attr("d", path))
    );

interface MobileNavInput {
  readonly activePath: string;
  readonly counts: { readonly inbox: number; readonly missingInvoices: number };
  readonly h: SidebarNavHtml;
  readonly menuOpen: boolean;
  readonly profileParam: string | null;
}

const renderMobileBottomBar = ({
  activePath,
  counts,
  h,
  menuOpen,
  profileParam,
}: MobileNavInput) => {
  const moreActive = menuOpen || !mobilePrimaryPaths.has(activePath);

  return h.nav
    .attr("aria-label", "Mobile navigation")
    .class(sx(mobileNavStyles.bottomBar))
    .children(
      ...mobilePrimaryTabs.map((tab) => {
        const path = PecuniaRoute.print(tab.route);
        const href = hrefWithProfile(path, profileParam);
        const active = path === activePath && !menuOpen;
        const badge = navBadgeOf(tab.route, counts);

        return h.a
          .key(path)
          .attr("aria-current", active ? "page" : "false")
          .attr("href", href)
          .class(
            sx(
              mobileNavStyles.tabItem,
              active && mobileNavStyles.tabItemActive,
              styles.focus
            )
          )
          .on("click", SidebarNavMessage.ClickedCloseMobileMenu())
          .on("focus", SidebarNavMessage.HoveredRoute({ route: tab.route }))
          .on(
            "pointerdown",
            SidebarNavMessage.HoveredRoute({ route: tab.route })
          )
          .on(
            "mouseenter",
            SidebarNavMessage.HoveredRoute({ route: tab.route })
          )
          .children(
            renderMobileIcon(h, tab.icon),
            h.span.class(sx(mobileNavStyles.tabLabel)).children(tab.label),
            badge > 0
              ? h.span
                  .attr("aria-hidden", "true")
                  .class(sx(mobileNavStyles.tabBadge))
                  .children(badge > 99 ? "99+" : String(badge))
              : null
          );
      }),
      h.button
        .attr("aria-expanded", String(menuOpen))
        .attr("aria-label", "Open navigation menu")
        .attr("type", "button")
        .class(
          sx(
            mobileNavStyles.tabItem,
            moreActive && mobileNavStyles.tabItemActive,
            styles.focus
          )
        )
        .on("click", SidebarNavMessage.ClickedToggleMobileMenu())
        .children(
          renderMobileIcon(h, "menu"),
          h.span.class(sx(mobileNavStyles.tabLabel)).children("More"),
          counts.inbox > 0
            ? h.span
                .attr("aria-hidden", "true")
                .class(sx(mobileNavStyles.tabBadge))
                .children(counts.inbox > 99 ? "99+" : String(counts.inbox))
            : null
        )
    );
};

const renderMobileOverflowItem = (
  { activePath, counts, h, profileParam }: MobileNavInput,
  item: (typeof navItems)[number]
) => {
  const path = PecuniaRoute.print(item.route);
  const href = hrefWithProfile(path, profileParam);
  const active = path === activePath;
  const badge = navBadgeOf(item.route, counts);

  const badgeNode =
    badge > 0
      ? h.span
          .attr("aria-hidden", "true")
          .class(sx(pecuniaUiStyles.badge))
          .children(String(badge))
      : null;

  const link = h.a
    .attr("aria-current", active ? "page" : "false")
    .attr("href", href)
    .class(
      sx(
        mobileNavStyles.menuLink,
        active && mobileNavStyles.menuLinkActive,
        styles.focus
      )
    )
    .on("click", SidebarNavMessage.ClickedCloseMobileMenu())
    .on("focus", SidebarNavMessage.HoveredRoute({ route: item.route }))
    .on("pointerdown", SidebarNavMessage.HoveredRoute({ route: item.route }))
    .on("mouseenter", SidebarNavMessage.HoveredRoute({ route: item.route }))
    .children(h.span.children(item.label), badgeNode);

  return h.li.key(path).children(link);
};

const renderMobileOverflowSection = (
  input: MobileNavInput,
  heading: (typeof navSections)[number]
) => {
  const sectionItems = navItems.flatMap((item) =>
    item.section === heading &&
    !mobilePrimaryPaths.has(PecuniaRoute.print(item.route))
      ? [item]
      : []
  );

  if (sectionItems.length === 0) {
    return [];
  }

  const { h } = input;

  const title = h.p
    .class(sx(mobileNavStyles.menuSectionTitle))
    .children(heading);

  const list = h.ul.class(sx(mobileNavStyles.menuList));

  const items = sectionItems.map((item) =>
    renderMobileOverflowItem(input, item)
  );

  return [h.div.key(heading).children(title, list.children(...items))];
};

const renderMobileOverflowMenu = (input: MobileNavInput) => {
  if (!input.menuOpen) {
    return null;
  }

  const { h } = input;

  const backdrop = h.button
    .attr("aria-label", "Close navigation menu")
    .attr("type", "button")
    .class(sx(mobileNavStyles.menuBackdrop))
    .on("click", SidebarNavMessage.ClickedCloseMobileMenu());

  const title = h.p.class(sx(mobileNavStyles.menuTitle)).children("Menu");

  const handle = h.span
    .attr("aria-hidden", "true")
    .class(sx(mobileNavStyles.menuHandle));

  const closeButton = h.button
    .attr("aria-label", "Close navigation menu")
    .attr("type", "button")
    .class(sx(pecuniaUiStyles.button, styles.focus))
    .on("click", SidebarNavMessage.ClickedCloseMobileMenu())
    .children("Close");

  const closeWrap = h.div
    .class(sx(mobileNavStyles.menuCloseWrap))
    .children(closeButton);

  const head = h.div
    .class(sx(mobileNavStyles.menuHead))
    .children(title, handle, closeWrap);

  const sections = navSections.flatMap((heading) =>
    renderMobileOverflowSection(input, heading)
  );

  const body = h.div.class(sx(mobileNavStyles.menuBody)).children(...sections);

  const sheet = h.div
    .attr("aria-label", "More navigation")
    .attr("role", "dialog")
    .class(sx(mobileNavStyles.menuSheet))
    .children(head, body);

  const wrap = h.div.class(sx(mobileNavStyles.navWrap));

  return wrap.children(backdrop, sheet);
};

const renderDesktopNavSection = (
  h: SidebarNavHtml,
  heading: (typeof navSections)[number],
  activePath: string,
  profileParam: string | null,
  counts: { readonly inbox: number; readonly missingInvoices: number }
) => {
  const items = navItems.flatMap((item) => {
    if (item.section !== heading) {
      return [];
    }

    const path = PecuniaRoute.print(item.route);
    const href = hrefWithProfile(path, profileParam);
    const active = path === activePath;
    const badge = navBadgeOf(item.route, counts);

    const badgeNode =
      badge > 0
        ? h.span
            .attr("aria-hidden", "true")
            .attr("style", "margin-left: auto;")
            .class(sx(pecuniaUiStyles.badge))
            .children(String(badge))
        : null;

    const link = h.a
      .attr("aria-current", active ? "page" : "false")
      .attr("aria-label", item.label)
      .attr("href", href)
      .class(sx(shell.navLink, active && shell.navLinkActive, styles.focus))
      .on("focus", SidebarNavMessage.HoveredRoute({ route: item.route }))
      .on("pointerdown", SidebarNavMessage.HoveredRoute({ route: item.route }))
      .on("mouseenter", SidebarNavMessage.HoveredRoute({ route: item.route }))
      .children(h.span.children(item.label), badgeNode);

    return [h.li.key(path).children(link)];
  });

  const label = h.p.class(sx(shell.navHeading)).children(heading);
  const list = h.ul.class(sx(shell.navList)).children(...items);

  return h.div.key(heading).class(sx(shell.navSection)).children(label, list);
};

const SidebarNav = Html.component({
  message: SidebarNavMessage,
  model: Schema.Struct({
    idleWarmStopped: Schema.Boolean,
    mobileMenuOpen: Schema.Boolean,
    prefetchRoute: Schema.NullOr(PecuniaRoute),
  }),
  name: "SidebarNav",
  props: Schema.Struct({
    activePath: Schema.String,
    activeProfileId: Schema.String,
    hideMissingInvoices: Schema.Boolean,
    profileParam: Schema.NullOr(Schema.String),
    scopeProfileIds: Schema.String,
  }),
  queries: {
    coverage: {
      args: ({ props }) =>
        props.activeProfileId.length === 0 || props.hideMissingInvoices
          ? undefined
          : { profileId: props.activeProfileId },
      query: CountTaxYearInvoiceCoverageQuery,
    },
    prefetchBankLines: {
      args: ({ model, props }) =>
        prefetchMatch(model.prefetchRoute, props.activeProfileId, [
          "Transactions",
        ])
          ? {
              direction: ANY_DIRECTION,
              profileId: props.activeProfileId,
              review: ANY_REVIEW,
              search: "",
              window: DEFAULT_PREFETCH_WINDOW,
            }
          : undefined,
      query: ListBankLinesQuery,
    },
    prefetchCategories: {
      args: ({ model, props }) => {
        if (
          prefetchMatch(model.prefetchRoute, props.activeProfileId, [
            "Categories",
            "Dashboard",
          ])
        ) {
          return {
            period: DEFAULT_PREFETCH_PERIOD,
            profileId: props.activeProfileId,
          };
        }

        return prefetchMatch(model.prefetchRoute, props.activeProfileId, [
          "Transactions",
        ])
          ? {
              period: ALL_PREFETCH_PERIOD,
              profileId: props.activeProfileId,
            }
          : undefined;
      },
      query: ReadCategoriesQuery,
    },
    prefetchControlRoom: {
      args: ({ model, props }) =>
        props.scopeProfileIds.length > 0 &&
        prefetchMatch(model.prefetchRoute, props.activeProfileId, ["Dashboard"])
          ? {
              period: DEFAULT_PREFETCH_PERIOD,
              profileIds: props.scopeProfileIds,
            }
          : undefined,
      query: ReadControlRoomQuery,
    },
    prefetchDashboard: {
      args: ({ model, props }) =>
        prefetchMatch(model.prefetchRoute, props.activeProfileId, ["Dashboard"])
          ? {
              period: DEFAULT_PREFETCH_PERIOD,
              profileId: props.activeProfileId,
            }
          : undefined,
      query: ReadDashboardQuery,
    },
    prefetchFixedCosts: {
      args: ({ model, props }) =>
        prefetchMatch(model.prefetchRoute, props.activeProfileId, [
          "FixedCosts",
        ])
          ? {
              profileId: props.activeProfileId,
              window: DEFAULT_PREFETCH_WINDOW,
            }
          : undefined,
      query: ReadFixedCostsQuery,
    },
    prefetchIncome: {
      args: ({ model, props }) =>
        prefetchMatch(model.prefetchRoute, props.activeProfileId, ["Income"])
          ? {
              clientId: "",
              period: DEFAULT_PREFETCH_PERIOD,
              profileId: props.activeProfileId,
            }
          : undefined,
      query: ReadIncomeQuery,
    },
    prefetchInvoiceCoverage: {
      args: ({ model, props }) =>
        prefetchMatch(model.prefetchRoute, props.activeProfileId, ["Invoices"])
          ? { profileId: props.activeProfileId }
          : undefined,
      query: CountInvoiceCoverageQuery,
    },
    prefetchInvoiceDocuments: {
      args: ({ model, props }) =>
        prefetchMatch(model.prefetchRoute, props.activeProfileId, ["Invoices"])
          ? { profileId: props.activeProfileId }
          : undefined,
      query: ListInvoiceDocumentsQuery,
    },
    prefetchInvoiceMatches: {
      args: ({ model, props }) =>
        prefetchMatch(model.prefetchRoute, props.activeProfileId, ["Invoices"])
          ? { profileId: props.activeProfileId }
          : undefined,
      query: MatchInvoicesQuery,
    },
    prefetchInvoiceStatus: {
      args: ({ model, props, queries }) =>
        AsyncResult.isSuccess(queries.today) &&
        prefetchMatch(model.prefetchRoute, props.activeProfileId, ["Invoices"])
          ? {
              month: statusMonthOf(DEFAULT_TIMEFRAME, queries.today.value),
              profileId: props.activeProfileId,
            }
          : undefined,
      query: ListInvoiceStatusQuery,
    },
    prefetchMonths: {
      args: ({ model, props }) =>
        prefetchMatch(model.prefetchRoute, props.activeProfileId, ["Months"])
          ? { profileId: props.activeProfileId }
          : undefined,
      query: ListMonthsQuery,
    },
    prefetchPortfolio: {
      args: ({ model, props }) =>
        prefetchMatch(model.prefetchRoute, props.activeProfileId, [
          "Investments",
        ])
          ? { profileId: props.activeProfileId }
          : undefined,
      query: ReadPortfolioQuery,
    },
    prefetchSpending: {
      args: ({ model, props }) =>
        prefetchMatch(model.prefetchRoute, props.activeProfileId, [
          "Categories",
          "Spending",
        ])
          ? {
              period: DEFAULT_PREFETCH_PERIOD,
              profileId: props.activeProfileId,
            }
          : undefined,
      query: ReadSpendingQuery,
    },
    prefetchSubscriptions: {
      args: ({ model, props }) =>
        prefetchMatch(model.prefetchRoute, props.activeProfileId, [
          "FixedCosts",
          "Subscriptions",
        ])
          ? { filter: ALL_SUBSCRIPTIONS, profileId: props.activeProfileId }
          : undefined,
      query: ListSubscriptionsQuery,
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
  init: () => ({
    idleWarmStopped: false,
    mobileMenuOpen: false,
    prefetchRoute: null,
  }),
  subscriptions: ({ model, props }) => [
    HtmlSubscription.shortcuts([
      { key: "Escape", message: SidebarNavMessage.ClickedCloseMobileMenu() },
    ]),
    !model.idleWarmStopped &&
    props.activeProfileId.length > 0 &&
    globalThis.window !== undefined
      ? Subscription.make("idleWarm", props.activeProfileId, () =>
          idleWarmStream(props.activePath)
        )
      : null,
  ],
  update: ($, message) =>
    SidebarNavMessage.match(message, {
      ClickedCloseMobileMenu: () => $.evolve({ mobileMenuOpen: false }),
      ClickedToggleMobileMenu: () =>
        $.evolve({ mobileMenuOpen: !$.model.mobileMenuOpen }),
      HoveredRoute: ({ route }) =>
        PecuniaRoute.print(route) === $.props.activePath
          ? $.evolve({ idleWarmStopped: true })
          : $.evolve({ idleWarmStopped: true, prefetchRoute: route }),
      IdleWarmedRoute: ({ route }) =>
        $.model.idleWarmStopped ||
        PecuniaRoute.print(route) === $.props.activePath
          ? $.model
          : $.evolve({ prefetchRoute: route }),
    }),
  view: (h, model) => {
    const inbox = AsyncResult.isSuccess(h.queries.studio)
      ? h.queries.studio.value.inbox.length
      : 0;

    const missingInvoices =
      !h.props.hideMissingInvoices && AsyncResult.isSuccess(h.queries.coverage)
        ? missingInvoicesOf(h.queries.coverage.value.months)
        : 0;

    const counts = { inbox, missingInvoices };

    const mobileInput: MobileNavInput = {
      activePath: h.props.activePath,
      counts,
      h,
      menuOpen: model.mobileMenuOpen,
      profileParam: h.props.profileParam,
    };

    const desktopSections = navSections.map((heading) =>
      renderDesktopNavSection(
        h,
        heading,
        h.props.activePath,
        h.props.profileParam,
        counts
      )
    );

    const desktopNav = h.nav
      .attr("aria-label", "Main")
      .class(sx(shell.nav, mobileNavStyles.desktopNav))
      .children(...desktopSections);

    const wrap = h.div.class(sx(mobileNavStyles.navWrap));

    return wrap.children(
      desktopNav,
      renderMobileBottomBar(mobileInput),
      renderMobileOverflowMenu(mobileInput)
    );
  },
});

interface SidebarInput {
  readonly activeProfileId: string;
  readonly collapsed: boolean;
  readonly h: PecuniaHtml;
  readonly profileParam: string | null;
  readonly route: PecuniaRouteValue;
  readonly scopeProfileIds: string;
  readonly setup: Setup | null;
}

const renderSidebar = ({
  activeProfileId,
  collapsed,
  h,
  profileParam,
  route,
  scopeProfileIds,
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
        scopeProfileIds,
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
        Option.getOrUndefined(
          Option.map(decodeThemePreference(detail), (preference) =>
            PecuniaAppMessage.ChangedThemePreference({ preference })
          )
        )
      ),
      HtmlSubscription.onCustomEvent(SNAPSHOT_REFRESH_EVENT, ({ detail }) =>
        Option.getOrUndefined(
          Option.map(decodeSnapshotQueryName(detail), (queryName) =>
            PecuniaAppMessage.RefreshedSnapshot({ queryName })
          )
        )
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
      RefreshedSnapshot: ({ queryName }) =>
        $.run(invalidateSnapshotQuery(queryName)),
      SelectedProfile: ({ profileId }) =>
        $.evolve({ selectedProfileId: profileId }).run(
          SaveActiveProfileCommand.make({ profileId }).pipe(
            Command.match({
              onFailure: () => PecuniaAppMessage.IgnoredSavedProfile(),
              onSuccess: () => PecuniaAppMessage.IgnoredSavedProfile(),
            })
          ),
          replaceUrlParams(profileSwitchUrlParams)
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
      Tax: () =>
        TaxPage(h, {
          key: `tax:${activeProfileId}`,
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
          scopeProfileIds,
          setup,
        }),
        h.main
          .class(
            sx(
              shell.main,
              Predicate.isTagged(model.route, "FixedCosts") &&
                shell.mainFullBleed,
              mobileNavStyles.mobileMainPad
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
