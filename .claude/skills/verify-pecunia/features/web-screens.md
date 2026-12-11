# App screens

Status: partly built. The app serves twelve screens under `/app`: Dashboard, Transactions, Review, Search, Budgets, Subscriptions, Investments, Categories, Rules, Aliases, Merchants, and Settings. Nine of them read the D1 demo book over `/app/rpc`. Merchants, Search, and Budgets are placeholders that say they land in a later slice.

## What it promises

- Every screen the sidebar names has an address under `/app` and renders without a console error.
- A click on a control on one of these screens changes what the same screen shows. The drive types in the search box, picks a direction and a period, opens the edit forms, and cancels a subscription, then reads the result off the page.
- A screen that shows money shows it as a currency amount with a symbol and two decimals, formatted from integer minor units. No float and no bare number reaches the page.
- A screen that has no data says so. The placeholders say the screen lands in a later slice; the categories table says no categorised spend falls in the chosen period.
- The figures on a screen are the demo book's figures. The dashboard's net worth equals its cash plus its invested value, and its cash equals the sum of the account rows on the same page.

Not built yet: the Merchants and Search screens and any budget. Their D1 capability transport is not wired.

## How to get to it (user POV)

Today: open the app, pick a screen from the left sidebar under Money, Analytics, Sorting, or Account. Rules, Aliases, and Review (the inbox) open from their own addresses and from the dashboard's `Categorise now` link.

Planned: Merchants and Search read their capabilities over RPC for the signed-in profile. The slice that adds each transport updates this page and the feature page that owns that capability.

## Driving it with the demo book

```sh
bash .claude/skills/verify-pecunia/scripts/prove-demo-book.sh --feature web-screens
```

This run starts with the shared steps, builds the web app, serves it on a free loopback port, and drives all twelve screens in headless Chromium with real clicks. It is the one run that owns the browser, so the twelve screen checks live here even when a money feature page describes the same screen. The money pages link here instead of repeating the ids, because an expectation id belongs to one feature page.

Checks this drive runs, on top of the six cross-cutting checks (the four generic money checks, the feature-map check, and the parity check):

- `web-dashboard-net-worth`: the Total net worth card reads `€7,885,430.45`.
- `web-dashboard-net-worth-matches-accounts`: net worth equals the card's cash plus its invested value, in cents, and that cash equals both the Accounts total and the sum of the account rows.
- `web-dashboard-spend-by-category`: the spend bars name `Software`, `Travel`, `Meals`, and `Subscriptions`, in that order.
- `web-transactions-lists-every-demo-line`: the screen lists the 12 demo lines.
- `web-transactions-search-narrows-the-list`: typing `Demo Coffee` in the search box narrows the list to the 2 Demo Coffee lines.
- `web-transactions-direction-filter-narrows-the-list`: choosing `Out` leaves the 8 outgoing lines.
- `web-transactions-row-category-picker`: every one of the 12 rows has its own category picker, and the newest is `Category for Demo Cloud Hosting`.
- `web-transactions-edit-form-opens`: the first line's Edit note button opens a form with an `Edit note` field and `Save note` and `Cancel` buttons.
- `web-categories-spend-table`: the table is titled `Spend across 7 categories` and its first row is `Software` at `90.9%` and `€2,990.00`.
- `web-categories-period-picker`: choosing `Month` shows `No categorised spend in this period.`, because every demo line is older than the current month.
- `web-categories-management-lists-every-category`: the management table lists the profile's 7 categories.
- `web-rules-lists-every-rule`: the rules table lists 7 rules.
- `web-rules-shows-the-pattern`: the first rule row names `Demo Cloud Hosting`, `merchant · contains`, and the `Cloud` category.
- `web-rules-new-rule-form-opens`: the New rule button opens a form whose first field is `Pattern`.
- `web-aliases-lists-every-alias`: the aliases table holds 4 merchant aliases.
- `web-aliases-shows-the-match-kind`: the aliases use three match kinds, `contains`, `exact`, and `prefix`, so the kinds are not collapsed into one.
- `web-aliases-new-alias-form-opens`: the New alias button opens a form whose first field is `Text on the statement`.
- `web-merchants-is-a-later-slice`: Merchants renders the sentence `This screen lands in a later slice. Its D1 capability transport is not wired yet.`
- `web-review-lists-inbox-lines`: the inbox holds 1 line, the posted Demo Coffee spend whose category is only suggested.
- `web-review-shows-inbox-counts`: the inbox badges read `Needs action 1`, `Suggested 1`, and `Uncategorized 0`.
- `web-review-suggests-categories`: the Demo Coffee row suggests `Meals` and its picker starts on `Meals`, because a suggestion is not a write.
- `web-search-is-a-later-slice`: Search renders the same later-slice sentence.
- `web-budgets-is-a-later-slice`: Budgets renders the same later-slice sentence.
- `web-subscriptions-lists-repeat-payments`: the page opens on Active, so the drive clicks All first; the list then holds `Demo Cloud Hosting` and `Demo Coffee`, in that order.
- `web-subscriptions-shows-frequency`: the two rows read `Monthly · €3,588.00 a year` and `Weekly · €2,210.00 a year`.
- `web-subscriptions-shows-confidence`: the two rows read `96% confidence` and `61% confidence`.
- `web-subscriptions-shows-the-annual-total`: the totals read `€299.00` active monthly and `€3,588.00` active yearly.
- `web-subscriptions-filters-to-active`: All holds 2 rows, Active holds 1, and 1 of the two is confirmed.
- `web-subscriptions-cancels-a-repeat-payment`: cancelling `Demo Cloud Hosting` takes the active yearly total to `€0.00`.
- `web-investments-groups-holdings-by-platform`: the screen shows the `Generic Broker` and `Generic Crypto Exchange` groups, each once.
- `web-investments-shows-a-priceless-holding`: exactly 1 unit price cell reads `Unpriced`, and it belongs to the pending `Demo Tech Stock`.
- `web-investments-shows-value-and-gain`: the `Demo Bitcoin` row reads value `€86,400.00` and gain `+€80,400.00`.
- `web-settings-shows-the-demo-values`: the base currency, locale, and time zone fields read `EUR`, `en-GB`, and `Europe/London`.
- `web-settings-lists-the-profiles`: the profile list reads `Example Ltd` and `Demo Person`.

Each screen step writes one full-page screenshot next to `proof.json`: `web-dashboard.png`, `web-transactions.png`, `web-categories.png`, `web-rules.png`, `web-aliases.png`, `web-merchants.png`, `web-review.png`, `web-search.png`, `web-budgets.png`, `web-subscriptions.png`, `web-investments.png`, and `web-settings.png`.

## Proof a change must attach

On the `fast` lane there is no pull request: a change lands on `main` in a small verified commit, and the Verify Pecunia run on the GitHub runner is its proof.

1. The app screens run with a fresh label, and its evidence committed, screenshots included.
2. For a screen change: the screenshot before and after, and the capability output behind the number on it. A screenshot alone proves the layout, not the sum.
3. A focused test at the client seam for any new state. A submodel's update is a pure function; test the messages, not the pixels.
4. A test that a screen with no data renders the empty sentence rather than a zero. A zero is a number a user will believe.
5. If a screen starts reading a capability, the capability's route in the proof and the screen reading the same value the route returns. One contract, every surface.

## Gotchas

- Merchants, Search, and Budgets are placeholders. Their checks prove the sentence, not a merchant list, a search, or a budget.
- Every screen waits until `main` holds text and no `Loading` sentence before the drive reads it. A read taken while a query is still loading sees the placeholder, not the book.
- The dev server serves the screens from an in-memory copy of the D1 demo book (`openDemoSqliteLayer`). Writes reach that copy and last until the server stops. The drive keeps every click read-only except one: on Subscriptions it clicks `Cancel` on `Demo Cloud Hosting` and reads the active yearly total back for `web-subscriptions-cancels-a-repeat-payment`. Subscriptions runs after every screen that reads subscriptions, so the cancel changes no other check.
- The categories period picker is relative to today. `Month` is empty only because the demo book holds no line in the current month; a demo line dated this month would change `web-categories-period-picker`.
- The dashboard's total net worth covers every profile in view, while the Accounts card lists the active profile's accounts. They reconcile in the demo book because Demo Person holds no cash.
- The headless browser is Playwright. The helper resolves it from the workspace or from the global npm root and names the install command when it finds neither. It is not a dependency of this repository.
