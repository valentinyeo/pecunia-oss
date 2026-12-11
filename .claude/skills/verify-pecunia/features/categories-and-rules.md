# Categories and rules

Status: partly built. The schema, the demo rules, the matching engine in `packages/categorize`, and the D1 `Categorization` repository in `packages/database` exist on `main`. The ten categorization studio capabilities in `packages/bank-lines` read and write categories, rules, aliases, and the review inbox against D1 and the memory store, and a Wise sync applies the profile's enabled rules to the lines it inserts. The screens at `/app/review`, `/app/rules`, `/app/aliases`, and `/app/categories` call those capabilities through the app's query layer, and `/app/fixed-costs` moves a vendor by drag and drop or a Move vendor menu; `/app/merchants` still reads the client-side demo catalogue.

## What it promises

- Categories are data, not code. A user adds, renames, archives, and nests them without a deploy.
- A rule is data too. It matches a field on a bank line, sets a category or a classification, and can target a client payee, a counterpart profile, or a tax obligation.
- The first matching rule by priority wins. The same line and the same rule set always produce the same result.
- Every rule target, alias, and line stays inside one profile.
- Client names become rules. A new client or merchant is a database row, never a branch in the code.

## Capabilities

- `readCategorizationStudio` (`packages/bank-lines/src/capabilities.ts`) reads one profile's categories, rules by priority, aliases, and the review inbox: posted outgoing lines with no classification whose category is unset or only suggested, newest first, at most 100.
- `categorizeAndRemember` (`packages/bank-lines/src/capabilities.ts`) confirms one line's category and, when asked, remembers a `contains` merchant rule at priority 100 (or retargets the same rule) and backfills every line the rule now matches.
- `reassignVendorCategory` (`packages/bank-lines/src/capabilities.ts`) moves one vendor into a live category: every outgoing line whose merchant contains the vendor text (or, when no merchant does, a line with no merchant whose description does) is confirmed in it, including a line confirmed elsewhere before. It saves or retargets a `contains` rule for that text at priority 100, or one above any other categorize rule that matches the vendor's lines, so later syncs follow the move. Text no outgoing line carries is refused with `StudioInputRejected`.
- `acceptAllSuggestions` (`packages/bank-lines/src/capabilities.ts`) confirms every suggested category in one profile.
- `saveRule` (`packages/bank-lines/src/capabilities.ts`) creates or edits a rule; `income_client` and `tax_payment` rules can only be edited, because their targets are not editable here.
- `deleteRule` (`packages/bank-lines/src/capabilities.ts`) deletes a rule after detaching its lines: an applied category becomes confirmed and a classification it set returns to `none`.
- `reapplyRules` (`packages/bank-lines/src/capabilities.ts`) runs the enabled rules over every posted line once, never over a confirmed category or an existing classification.
- `saveCategory` (`packages/bank-lines/src/capabilities.ts`) creates, renames, nests, or archives a category and refuses a taken name or a parent loop.
- `saveAlias` (`packages/bank-lines/src/capabilities.ts`) maps raw bank text to a payee, reusing a payee with the same normalized name.
- `deleteAlias` (`packages/bank-lines/src/capabilities.ts`) deletes one alias of one profile.

Every write needs the owner role through `writeScopeOf`; a viewer reads the studio and gets `Forbidden` on every write.

## Sub-features

- Category tree with a parent, colour token, and spending type (`business`, `personal`, `mixed`).
- Payees with a kind (`client`, `merchant`, `tax_authority`, `employer`) and a normalized name.
- Merchant aliases that map raw bank text to a payee by `contains`, `exact`, or `prefix`.
- Rules with kind, match field (`merchant`, `description`, `reference`), match type, pattern, direction, amount band, priority, and enabled state.
- Rule kinds: `categorize`, `self_transfer`, `internal_transfer`, `refund`, `exclude`, `income_client`, `tax_payment`.
- Rule detail shows the target: category, client payee, counterpart profile, or obligation kind.

## How to get to it (user POV)

Today: `/app/review` is the inbox, `/app/rules` the rule studio, `/app/aliases` the alias list, and `/app/categories` carries a Manage categories section. `apps/api` mounts them with the other bank-line capabilities. `/app/merchants` still edits a client-side demo catalogue.

## Driving it with the demo book

```sh
bash .claude/skills/verify-pecunia/scripts/prove-demo-book.sh --feature categories-and-rules
```

The demo book gives you 8 categories (`Software` with child `Cloud`), 5 payees (`Example Ltd`, `Demo Cloud Hosting`, `Demo Coffee`, `Demo Design Tool`, `Demo Tax Office`), 4 merchant aliases, and 7 rules.

Checks this drive runs, on top of the six cross-cutting checks (the four generic money checks, the feature-map check, and the parity check):

- `applied-rule-sets-category`: a line marked `applied` carries the same category as its applied rule, and that rule is a `categorize` rule.
- `classification-rule-sets-classification`: the rule kind maps to the line's classification. `exclude` maps to `excluded`, `income_client` maps to `income`, and the other kinds map to themselves.
- `rule-targets-stay-in-profile`: a rule's category and client payee belong to the rule's profile.
- `merchant-aliases-stay-in-profile`: an alias points at a payee in the same profile.
- `demo-rule-sweeps-its-line`: `transaction-demo-02` (`Demo Cloud Hosting`) was sorted by rule `0192f0c1-0015-...` at priority 10 into `Cloud`.

The demo rule set is the fixture for ordering: the `Demo Cloud Hosting` contains-rule sets `Cloud`, `Example Ltd` sets income with a client payee, `TAX` sets a tax payment, `Moved` is an internal transfer, `Transfer to Demo Person` is a self transfer with a counterpart profile, `Refund` is a refund, and `0000` on digits only excludes a line.

### The categorization studio capabilities

The `categorization-studio` step runs `drive-studio.mjs` against a fresh migrated demo D1 book in memory, counting every `commit` and `patch` on the store. It reads the studio, has a viewer try to remember a category, inserts four outgoing lines (`Demo Bakery` three ways and `Demo Garage`), remembers `Meals` for the first, accepts all suggestions, saves an exclusion rule for `Demo Garage`, reapplies rules, deletes that rule, saves a `Groceries` category, saves and deletes an alias, and moves the `Demo Cloud Hosting` vendor into `Software`. Each write is read back through `readCategorizationStudio`.

- `studio-reads-the-demo-book`: the studio reads 7 categories, 7 rules, 4 aliases, and an inbox of 1 suggested line whose top suggestion is `Meals`.
- `studio-refuses-a-viewer`: a viewer who tries to remember a category gets `Forbidden`.
- `studio-viewer-stores-nothing`: after the refused write the studio still reads 7 categories, 7 rules, 4 aliases, and 1 inbox line.
- `studio-remembers-and-backfills`: remembering `Meals` for the first `Demo Bakery` line updates it, backfills the 2 similar lines, and creates a rule.
- `studio-remember-reads-back`: the studio now reads 8 rules and an inbox of 2 lines, 1 suggested and 1 uncategorized.
- `studio-accepts-suggestions`: accepting all suggestions accepts 1 line.
- `studio-accept-reads-back`: the inbox drops to 1 uncategorized line and no suggestions.
- `studio-saves-a-rule`: the saved `Demo Garage` rule is an enabled `exclude` rule at priority 5.
- `studio-reapplies-rules`: reapplying rules matches 1 line.
- `studio-reapply-reads-back`: the studio reads 9 rules and an empty inbox.
- `studio-deletes-a-rule`: deleting the exclusion rule answers `deleted=true`.
- `studio-delete-rule-reads-back`: the studio reads 8 rules again and the `Demo Garage` line is back in the inbox.
- `studio-saves-a-category`: the saved category is `Groceries`, colour `ink`, not archived.
- `studio-category-reads-back`: the studio reads 8 categories.
- `studio-saves-an-alias`: the saved alias maps `BAKERY` to the `Demo Bakery` payee.
- `studio-alias-reads-back`: the studio reads 5 aliases.
- `studio-deletes-an-alias`: deleting that alias answers `deleted=true`.
- `studio-delete-alias-reads-back`: the studio reads 4 aliases again.
- `studio-moves-a-vendor`: moving `Demo Cloud Hosting` into `Software` confirms its 2 outgoing lines, the one the demo rule applied and the pending one confirmed in `Cloud`.
- `studio-move-vendor-reads-back`: the studio reads 9 rules and the same inbox of 1 uncategorized line.

### The categories and rules screens

`/app/categories` and `/app/rules` render both screens. The app screens feature drives them in headless Chromium with real clicks: reading the category spend and management tables, choosing the `Month` period, then reading the rules table and opening the New rule form. It does not open the New category form. It writes `web-categories.png` and `web-rules.png`, full-page screenshots. The six checks are `web-categories-spend-table`, `web-categories-period-picker`, `web-categories-management-lists-every-category`, `web-rules-lists-every-rule`, `web-rules-shows-the-pattern`, and `web-rules-new-rule-form-opens`, listed on [App screens](web-screens.md) because that run owns the browser:

```sh
bash .claude/skills/verify-pecunia/scripts/prove-demo-book.sh --feature web-screens
```

The New rule form is opened but not submitted, and category management is read, not edited. The studio capabilities above prove the writes against D1; the screen drive proves the screens render the same book.

## Proof a change must attach

On the `fast` lane there is no pull request: a change lands on `main` in a small verified commit, and the Verify Pecunia run on the GitHub runner is its proof.

1. The demo-book run for this feature with a fresh label, and its evidence committed.
2. A property test over generated payees, aliases, and rule orders: the sort is deterministic and the first match by priority wins. The categories-rules slice owns this test; a change to the engine reruns it.
3. The before and after of one real line: the raw merchant text, the matching rule, the category or classification written, and the row read back.
4. If the change adds a rule kind or a match type, the mapping to a classification or category is in the type and the schema check, not in prose only.
5. No schema edit to an applied migration.

## Gotchas

- The month picker changes the table's title and never its numbers. `apps/web/src/client/pecunia/categorize/demo.ts` generates the same payments for every month in the demo list, so `Jan 2026` and `Mar 2026` hold identical rows. That is a fixture decision, not a sum bug: the titles move, the rows cannot.
- The categories screen draws nine categories; the transactions screen draws six from `apps/web/src/client/pecunia/catalogue.ts`. The two fixtures do not agree, so a category name picked on one screen has no id on the other.
- Rule priority is descending. A higher number wins, and rules with the same priority fall back to ascending `id`. `packages/categorize/src/matching.ts`, `packages/database/src/categorization-d1.ts`, and the `rules_profile_priority_idx` index all use this order. A change to one without the others makes the result depend on which path ran.
- A classification rule writes `classification`, not `category`. `categorize` writes `category` and sets `categorization` to `applied`.
- The mapping is not identity: rule kind `exclude` writes classification `excluded`, and `income_client` writes `income`. A naive equality check fails on the demo book.
- A disabled rule is not applied even if it matches. The demo check only counts enabled rules.
- A payee, alias, or rule from another profile is a tenant leak, even when the ids resolve.
- The schema has no `manual` state and no `regex` match type. A category the person picks is `confirmed`, with `updated_at` as the review time, and rules match by `exact`, `contains`, `prefix`, or `digits_only`.
- A categorize rule and a classification rule apply to the same line independently, as in `packages/categorize/src/matching.ts`. A line classified as anything but `none` leaves the inbox even without a category.
- The Wise ingest copy of the matcher lives in `packages/bank-sync/src/ingest-rules.ts`, because `bank-sync` depends on neither `bank-lines` nor `categorize`. A change to match semantics changes all three.
