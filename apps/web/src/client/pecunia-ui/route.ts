import { Route } from "@effect/ui";

export const PecuniaRoute = Route.union({
  Aliases: Route.make("/app/aliases"),
  Budgets: Route.make("/app/budgets"),
  Categories: Route.make("/app/categories"),
  Dashboard: Route.make("/app"),
  FixedCosts: Route.make("/app/fixed-costs"),
  Income: Route.make("/app/income"),
  Investments: Route.make("/app/investments"),
  Invoices: Route.make("/app/invoices"),
  Merchants: Route.make("/app/merchants"),
  Months: Route.make("/app/months"),
  NotFound: Route.make("/*"),
  Review: Route.make("/app/review"),
  Rules: Route.make("/app/rules"),
  Search: Route.make("/app/search"),
  Settings: Route.make("/app/settings"),
  Spending: Route.make("/app/spending"),
  Subscriptions: Route.make("/app/subscriptions"),
  Tax: Route.make("/app/tax"),
  Transactions: Route.make("/app/transactions"),
  Vendors: Route.make("/app/vendors"),
});

export type PecuniaRouteValue = typeof PecuniaRoute.Type;

export interface NavItem {
  readonly label: string;
  readonly route: PecuniaRouteValue;
  readonly section: "Account" | "Analytics" | "Money" | "Sorting";
}

export const navItems: readonly NavItem[] = [
  { label: "Dashboard", route: PecuniaRoute.Dashboard(), section: "Money" },
  {
    label: "Transactions",
    route: PecuniaRoute.Transactions(),
    section: "Money",
  },
  {
    label: "Invoices",
    route: PecuniaRoute.Invoices(),
    section: "Money",
  },
  { label: "Tax", route: PecuniaRoute.Tax(), section: "Money" },
  {
    label: "Subscriptions",
    route: PecuniaRoute.Subscriptions(),
    section: "Money",
  },
  {
    label: "Investments",
    route: PecuniaRoute.Investments(),
    section: "Money",
  },
  {
    label: "All expenses",
    route: PecuniaRoute.FixedCosts(),
    section: "Analytics",
  },
  { label: "Vendors", route: PecuniaRoute.Vendors(), section: "Analytics" },
  { label: "Spending", route: PecuniaRoute.Spending(), section: "Analytics" },
  { label: "Income", route: PecuniaRoute.Income(), section: "Analytics" },
  { label: "Monthly", route: PecuniaRoute.Months(), section: "Analytics" },
  { label: "Inbox", route: PecuniaRoute.Review(), section: "Sorting" },
  { label: "Categories", route: PecuniaRoute.Categories(), section: "Sorting" },
  { label: "Rules", route: PecuniaRoute.Rules(), section: "Sorting" },
  { label: "Aliases", route: PecuniaRoute.Aliases(), section: "Sorting" },
  { label: "Settings", route: PecuniaRoute.Settings(), section: "Account" },
];

export const navSections = [
  "Money",
  "Analytics",
  "Sorting",
  "Account",
] as const;

export const routeTitle = (route: PecuniaRouteValue): string =>
  PecuniaRoute.match(route, {
    Aliases: () => "Aliases",
    Budgets: () => "Budgets",
    Categories: () => "Categories",
    Dashboard: () => "Dashboard",
    FixedCosts: () => "All expenses",
    Income: () => "Income",
    Investments: () => "Investments",
    Invoices: () => "Invoices",
    Merchants: () => "Merchants",
    Months: () => "Monthly",
    NotFound: () => "Page not found",
    Review: () => "Review",
    Rules: () => "Rules",
    Search: () => "Search",
    Settings: () => "Settings",
    Spending: () => "Spending",
    Subscriptions: () => "Subscriptions",
    Tax: () => "Tax",
    Transactions: () => "Transactions",
    Vendors: () => "Vendors",
  });
