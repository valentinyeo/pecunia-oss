# Subscriptions

Status: partly built. The five repeat-payment capabilities exist on `main` with their package tests, and the screen renders them from an in-memory demo world. No database store, no past-payments port, and no assistant tool mount yet.

## What it promises

- One repeat payment per payee per profile. Marking a payee twice confirms its row instead of adding a second one.
- A repeat payment keeps its typical charge in the source currency and in the profile's base currency, both integer minor units. The base amount is measured only in the currency it is reported in.
- The annual cost comes from the frequency: weekly x 52, monthly x 12, quarterly x 4, annual x 1. The monthly cost is the annual cost divided by twelve and rounded down.
- Only confirmed and detected repeat payments count as active cost. Dismissed, not-recurring and cancelled stay out.
- The next expected charge and the last charge are dates, so the screen can say what is due next without guessing.
- A payee is claimed from its own outgoing payment history: at least three payments, a known payee row, and a median gap inside one band. The typical charge is the median payment, never a sum.
- Pecunia observes repeat payments. It never cancels one at the merchant or moves money.

## Capabilities

- `listSubscriptions` (`packages/subscriptions/src/capabilities.ts`) lists one profile's repeat payments with each one's monthly and annual cost and, for a live notice, the next charge.
- `findRepeatPayments` (`packages/subscriptions/src/capabilities.ts`) finds repeat payments in one profile's outgoing payment history and writes nothing.
- `markRepeatPayment` (`packages/subscriptions/src/capabilities.ts`) marks one payee as a repeat payment of one profile, and confirms the existing row with the caller's frequency when the payee already has one.
- `changeSubscriptionStatus` (`packages/subscriptions/src/capabilities.ts`) confirms, dismisses, marks recurring or not recurring, cancels, or restores one repeat payment inside the profile that holds it.
- `setSubscriptionCategory` (`packages/subscriptions/src/capabilities.ts`) sets or clears one repeat payment's category and pushes it onto the same payee's past payments.

All five are implemented and tested at the package level. Reads need profile membership and writes need ownership. The RPC, MCP, and CLI projections do not carry them yet; the slice that adds a projection updates this page with the exact route, tool, and command.

## Sub-features

- Repeat payment list with payee, frequency, typical charge, base charge, status, confidence, occurrence count, and next charge date.
- Status changes with a timestamp: `detected`, `confirmed`, `dismissed`, `not_recurring`, `cancelled`, and a restore back to the notice a cancelled row held.
- Detection from the payment history, with the band, the median gap, and the confidence behind each claim.
- Annual cost per repeat payment and in total, in base currency minor units, and the monthly figure that adds up to it.
- Category on a repeat payment, pushed onto its past payments.
- Not built: the D1 store over the `subscriptions` table, the port that reads past payments from the bank lines, and the assistant tool mount in `apps/cli`.

## How to get to it (user POV)

Today: the five capabilities through their package handlers, the demo book through the package memory store, and a subscriptions screen at `/app/subscriptions` that lists the demo repeat payments through `SubscriptionsGateway` over the same handlers. The screen reads and cancels in the browser's memory, so a reload returns the demo rows.

Planned: `/app/subscriptions` wired to these capabilities over RPC and a D1 store, and the same capabilities on MCP and the CLI. The slice that wires each surface names its route and tool on this page.

## Driving it with the demo book

```sh
bash .claude/skills/verify-pecunia/scripts/prove-demo-book.sh --feature subscriptions
```

The demo book has a confirmed monthly `Demo Cloud Hosting` repeat payment at 29900 EUR minor units and a cancelled weekly `Demo Coffee` repeat payment at 4250.

Checks this drive runs, on top of the six cross-cutting checks (the four generic money checks, the feature-map check, and the parity check):

- `subscriptions-have-a-frequency-rule`: every counted repeat payment uses one of the four frequencies.
- `subscriptions-active`: one demo repeat payment is active.
- `subscriptions-annual-cost`: the active repeat payment annualizes to 358800 EUR minor units.
- `subscriptions-cancelled`: the cancelled repeat payment is present and outside active cost.

The same drive calls all five capability handlers against `packages/subscriptions/src/demo.ts`. Writes affect only that run's memory store:

- `subscriptions-capability-lists-costs`: two rows include one cancelled row; active monthly cost is 29900 and annual cost 358800.
- `subscriptions-capability-detects-history`: Cloud, Coffee, and Design Tool are detected with their actual frequency, typical base charge, and occurrence count.
- `subscriptions-capability-marks-existing`: marking Coffee monthly confirms its existing id and annualizes 4250 to 51000.
- `subscriptions-mark-reads-back`: listing after marking still returns two rows, with Coffee monthly and confirmed, next due 28 November 2025.
- `subscriptions-capability-cancels`: cancelling Cloud returns Cancelled without a next charge.
- `subscriptions-cancel-reads-back`: listing after cancellation keeps Cloud cancelled and counts only Coffee's 51000 annual cost.
- `subscriptions-capability-sets-category`: Coffee takes the Software category.
- `subscriptions-category-reads-back`: a fresh list and charge-store read show Software on Coffee and all six past charges.

`subscriptions-drive.json` holds the observations and the adapter's successful mutation count. Read a failure with `jq '.checks[] | select(.passed | not)' .claude/skills/verify-pecunia/evidence/<date>-<label>/proof.json`.

### The subscriptions screen

`/app/subscriptions` is the screen. The app screens feature opens it in headless Chromium, clicks `Active`, `All`, and `Cancel Demo Cloud Hosting`, reads the cancelled state back, and then writes `web-subscriptions.png`. The cancel stays in the browser's memory. Its checks are on [App screens](web-screens.md) because that run owns the browser:

```sh
bash .claude/skills/verify-pecunia/scripts/prove-demo-book.sh --feature web-screens
```

The screen draws `SubscriptionService` over the package demo store in `packages/subscriptions/src/demo.ts`, not the SQLite demo book. The numbers are the same as `demoNumbers` and `seed.sql`: an active monthly 29900 that annualizes to 358800, and a cancelled weekly 4250. Only where they are stored differs: the in-memory demo store against SQLite.

## Proof a change must attach

On the `fast` lane there is no pull request: a change lands on `main` in a small verified commit, and the Verify Pecunia run on the GitHub runner is its proof.

1. The demo-book run for this feature with a fresh label, and its evidence committed.
2. The active repeat payments on screen with their typical charge, frequency, and annual cost, plus the total.
3. A focused test for the frequency table. A property test over generated frequencies and amounts: the annual cost is always an integer, uses the base amount, and matches the literal 52, 12, 4 or 1 charges a year.
4. A test that a cancelled, dismissed, or not-recurring repeat payment never enters active cost.
5. For detection: the literal gaps that are and are not claimed, and a property that the typical charge stays between the smallest and largest charge and equals a middle charge for an odd count.
6. For a mark on an existing repeat payment: the row takes the caller's frequency, its costs come out of that frequency, and a second mark with the same frequency keeps the first time.

## Gotchas

- Weekly x 52 is a year of weekly charges. Do not use 4 x 12.
- The typical charge is in the charged currency; the typical base charge is in the profile's base currency. Annualize the base amount, never the charged amount.
- With an even count the median is the mean of the two middle values, rounded down. Taking the lower middle value turns gaps of 9 and 25 days into a weekly claim.
- A base amount is only reported in a currency the charges were measured in. A mix of base currencies picks the most used one, breaking a tie by the currency seen first.
- The cancelled demo repeat payment still has a next expected date. Do not read that date as an active renewal.
- Confidence is evidence for the detection model. It is not a price and must never be summed.
- Marking is one repeat payment per payee per profile. Two providers charging the same payee are one repeat payment, not two.
