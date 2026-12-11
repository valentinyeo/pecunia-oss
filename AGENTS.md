# Agent instructions

For a non-trivial task, start with `skills/rat-stack-mode`.

This file is the repo law for agents and contributors. It holds commands, validation rules, architecture constraints, and project stop rules. Read `VISION.md` for intent before planning substantial work. `VISION.md` does not override this file. Pi sessions also load `.pi/APPEND_SYSTEM.md` and the repo-local extension `.pi/extensions/project.ts`.

## Remote builds and fast shipping

- Shipping lane is `fast` (`.ship-lane`): push small verified commits straight to `main` (no pull requests), keep GitHub CI under 20 minutes, and revert on break.
- All compiling, typechecking, linting, testing, and builds run on GitHub-hosted free runners (`.github/workflows/ci.yml`) and Cloudflare (`.github/workflows/deploy-demo.yml`), never locally on the shared VPS.

## Stack contract

Workspace `package.json` files declare the pinned stack. [README.md](./README.md#what-is-in-the-stack) summarizes it. Keep dependencies exact. Repo-local config wins. Record drift instead of silently migrating the project.

- pnpm workspaces + Turborepo (`apps/*`, `packages/*`)
- Node `>=24.18.0` and pnpm `11.3.0`; do not replace pnpm with Bun or npm for installs
- Effect `4.1.4` and `@effect/platform-node` `4.1.4`. Foldkit `0.170.0` peers on `effect ~4.1.0`, so no peer allowances or patches remain. Every Effect package resolves to one runtime. Crypto lives in `effect/crypto/*`: `SecureRandom` and `Digest` replace the removed `effect/Crypto`, and `NodeServices` no longer provides them.
- XState `6.0.0-beta.1` for finite lifecycles, retries, cancellation, and resumability
- `@xstate/effect` `1.0.0-beta.0` bridges the two: machines run as scoped Effects via `createEffectActor`, side effects are declared `createEffectLogic` actors. `vendor/README.md` keeps the rules for the next unpublished pin
- Foldkit `0.170.0` with `@foldkit/ui` and `@foldkit/devtools` `0.170.0`, `@foldkit/markdown` `0.15.0`, and `@foldkit/vite-plugin` `0.29.0` for the web UI, server-rendered and prerendered by default
- Alchemy `2.0.0-beta.87` with the `@alchemy.run/cloudflare`, `@alchemy.run/drizzle`, and `@alchemy.run/sql` providers (Infrastructure as Effects) for every cloud resource; declared in `apps/infra/alchemy.run.ts`, authenticated through Alchemy profiles, never through env vars in this repo. `@alchemy.run/test` `2.0.0-beta.87` runs the Worker runtime tests
- TypeScript `7.0.2` in strict mode, patched by `@effect/tsgo` `0.69.0` in `prepare` so the Effect language service diagnostics in `tsconfig.base.json` fail `tsc`, not just the editor. Escape hatch for a real boundary: `// @effect-diagnostics-next-line <rule>:off` with a reason
- `@yielded/effect-tsrs` `0.2.3` runs `typecheck` and `check` with `diagnostics --project tsconfig.json --strict --type-check`. `--type-check` includes ordinary TypeScript diagnostics; `--strict` makes Effect warnings fail. It bundles tsrs revision `8f135f106a63`, contained in plain tsrs `0.20.0`. Keep `ignoreEffectWarningsInTscExitCode` false. Patched TypeScript `7.0.2` with `@effect/tsgo` `0.69.0` runs through `typecheck:tsc` and `typecheck:parity` at the switch and on checker bumps (`pnpm bump:checkers`), not on every CI run. Report any checker disagreement.
- Plain tsrs `0.25.0-ts7.1.0-beta` stays in `typecheck:fast`, targeting TypeScript `7.1.0-beta`. It still has no Effect diagnostics; use `typecheck` or `check` for those.
- `@effect/vitest` `4.1.4` for every Effect test: `it.effect` and `it.layer(layer)`; `Effect.run*` and `ManagedRuntime.make` in test files are a lint error
- `@oxlint/plugins` `1.93.0` for the two typed lint rules in `scripts/oxlint-plugin-*.ts` and the vendored [anti-slop](https://github.com/dmmulroy/anti-slop) rules in `tools/oxlint/anti-slop/` (all generic rules plus the Effect group, at `error`). The copy is ours; `UPSTREAM.md` there says where it came from and how to take upstream fixes
- Oxlint `1.93.0` with Ultracite `8.2.0`, Oxfmt `0.78.0`, and Turborepo `2.11.11`
- varlock `1.25.0`: declare every env var in `.env.schema`, never read `.env.local` directly, run `pnpm env:check` after schema edits

The base Effect plugin owns diagnostic severity. Child configs may add exact `allowedUnstableApis` only for modules warned about in that scope. Do not use subtree prefixes, copy severity maps, or set `ignoreEffectWarningsInTscExitCode` to true.

## Packages

- **`@pecunia/capability`**:
  - Path: `packages/capability`
  - Role: `defineContract`, `implement`, and the `toCommand`, `toHttpApi`, `toToolkit`, `toRpc`, and `toCodeMode` projections
- **`@pecunia/core`**:
  - Path: `packages/core`
  - Role: Shared `inspectFile`, `search`, and `read` contracts; `inspectFile` handler, lifecycle machine, and `FileInspector`
- **`@pecunia/database`**:
  - Path: `packages/database`
  - Role: Database cartridge: the `RunLog` service and the `DatabaseVendor` choice (D1 or Hyperdrive Postgres), with each vendor's schema, migrations, and resources
- **`@pecunia/auth`**:
  - Path: `packages/auth`
  - Role: Better Auth cartridge over the chosen `DatabaseVendor`: `Auth`, `CurrentPerson`, and the RPC middleware that provides it; only `Unauthenticated` crosses the wire. `@pecunia/auth/devtools` adds `runAsPerson`, the dev-only `rat_test_person` capability, and `testPersonLayer`
- **`@pecunia/bank-lines`**:
  - Path: `packages/bank-lines`
  - Role: Bank line cartridge: the `BankLine` model (integer minor units, newest-first position, explicit review state), `BankLineStore` port with the in-memory and demo adapters, the `selectBankLines` filter, search and keyset paging rules, cursors bound to a filter fingerprint, `BankLineService`, and the `listBankLines`, `editBankLine` and `reviewBankLine` contracts. `readScopeOf` and `writeScopeOf` wrap `authorize` from `@pecunia/access` so the service accepts no unscoped query and no viewer write. A D1 store over `transactions` is the next adapter
- **`@pecunia/subscriptions`**:
  - Path: `packages/subscriptions`
  - Role: Subscription cartridge: the `Subscription` model (a typical base charge in integer minor units, a frequency, and an explicit notice that carries the time it changed), `SubscriptionStore` port with the in-memory and demo adapters, `detectRepeatPayments` over outgoing payment history with four frequency bands, the `annualOf`/`monthlyOf` cost rule (52, 12, 4 or 1 charges a year; the monthly figure is the annual cost divided by twelve and rounded down), `applyStatusChange` (confirm, dismiss, mark recurring or not, cancel, and restore only from cancelled), `SubscriptionService`, and the `listSubscriptions`, `findRepeatPayments`, `markRepeatPayment`, `changeSubscriptionStatus` and `setSubscriptionCategory` contracts. `readScopeOf` and `writeScopeOf` wrap `authorize` from `@pecunia/access`, so a read needs membership and a write needs ownership. A D1 store over `subscriptions` is the next adapter
- **`@pecunia/settings`**:
  - Path: `packages/settings`
  - Role: Settings cartridge: the language, time zone, and profile base currency a new install sets up without code changes. Core owns the `Profile`, `AppSetting`, and `Setup` schemas, the `readSetup`, `saveSettings`, and `createProfile` contracts, and the `UnknownProfile`, `ProfileNameTaken`, `DuplicateProfileId`, and `SettingsUnavailable` failures. `SettingsStore` is the port; `@pecunia/settings/memory` is the reference adapter. A locale, time zone, or currency code is parsed and branded before it reaches the store
- **`@pecunia/bank-import`**:
  - Path: `packages/bank-import`
  - Role: Bank-file import cartridge: parses the demo bank CSV format at the boundary, fingerprints each line with SHA-256 over its parsed fields, and records it once per account. Core owns the `ImportTarget`, `ImportSummary`, and `RejectedLine` schemas, the `listImportTargets` and `importBankFile` contracts, and the `BankFileRejected`, `ImportAccountNotFound`, and `ImportUnavailable` failures. `ImportLedger` is the port; `@pecunia/bank-import/memory` is the reference adapter. The job is an XState machine in `src/import-machine.ts`; the fingerprint is the `external_id` the `transactions_account_external_idx` unique index enforces
- **`@pecunia/market`**:
  - Path: `packages/market`
  - Role: Market cartridge: the day's exchange rates and every held position's price, refreshed on a schedule instead of on a page load. `RateSource` and `PriceSource` are the ports; `@pecunia/market` ships the deterministic demo sources. `MarketStore` is the port with the in-memory reference adapter; a D1 adapter over `exchange_rates` and `holdings` is the next one. The cache rule is a day of rates fetched once and kept: a later tick on the same UTC day reads the store, and a wider quote set on that day fetches and merges instead of replacing. The job is the XState machine in `src/refresh.ts`; failures are `RateSourceUnavailable`, `PriceSourceUnavailable`, `MarketStoreUnavailable`, and `HoldingPriceRejected`, and a price in the holding's currency is stored as exact integer minor units. `apps/sync` runs it on `MARKET_CRON` (`30 5 * * *`) with the demo layers
- **`@pecunia/reporting`**:
  - Path: `packages/reporting`
  - Role: Numbers cartridge: turns posted transactions into the sums every money screen shows. A `PeriodChoice` (day, week, month, quarter, year, all, or a named month) resolves against the profile's today into a `Bound` that carries both dates or neither. `flowsOf` sorts each posted line into income, other in, refund, spend or tax, and refuses a base amount whose currency differs from the book's. One module owns each page: `totalsOf` (in, out, net and the parts that add up), `spendByCurrency`, `dailySpend`, `paymentsOf`, `categoryRowsOf` (a parent carries its children), `spendSplitOf` (personal against business), `incomeRowsOf` (a client comes from the classification, never the merchant), `merchantRowsOf`, `repeatPaymentsOf`, `monthTotalsOf`, `forecastOf`, and `totalBalanceOf`/`taxOwedOf` (converted through core's `convertMinor`). Shares are integer basis points allocated by largest remainder, so a non-zero total splits into exactly 10000. `ReportSource` is the port and `@pecunia/reporting/memory` is the reference adapter. The capabilities are read-only: `readDashboard`, `readCategories`, `readSpending`, `readCategoryPayments`, `readIncome`, `readMonth`, `listMonths`, and the `spendingSummary`, `incomeSummary` and `monthlyTotals` tools.
- **`@pecunia/tax`**:
  - Path: `packages/tax`
  - Role: Self Assessment due cartridge. Core's `TaxObligation` and `TaxProfile` rows in `@pecunia/core/model` are the shape: a due is one profile's, one tax profile's, an amount in integer minor units, a `dueOn` and `periodEndsOn` date, and a books status. `TaxBooks` is the books-tool port and `freeagent.ts` is the first plug-in adapter: it parses a recorded `/v2/self_assessment_payments` answer, converts decimal text to minor units through core's `minorUnitExponent` with `BigInt`, and names every field it cannot store. `amount.ts` is the only decimal boundary. `dues.ts` keys a payment by `taxProfileId`, `kind`, `label`, `periodEndsOn`, and `dueOn`, which is the `tax_obligations_period_idx` unique index in `packages/database`. `TaxDueStore` replaces one tax profile's stored set; `@pecunia/tax/memory` is the reference adapter and a payment missing upstream is removed. The job is an XState machine in `src/sync-machine.ts` that records only after the books tool answers cleanly. `readScopeOf` and `writeScopeOf` wrap `authorize` from `@pecunia/access`. The `listTaxDues` (read-only assistant tool) and `syncTaxDues` contracts live in the cartridge and project to every surface; a D1 adapter, a FreeAgent transport, and a composition-root mount are the next slices
- **`@pecunia/flags`**:
  - Path: `packages/flags`
  - Role: Typed flags cartridge: scoped evidence ladders, Config and memory adapters, cartridge-owned Alchemy KV, and a default Durable Object ledger. The DO commits values, receipts, and projection markers together; alarms project to KV. Readers never call the DO. Empty KV uses Config or declared defaults; read failures follow the catalog's `failurePolicy`. `EVENTS_ENABLED` stays deploy-time Config. Core owns declarations and the `flip_feature_flag`, `record_flag_evidence`, and `read_flag_ledger` contracts. Climbs use capability approval; `off` bypasses approval but stays audited. Only the CLI mounts operator capabilities; its default composition has no live ledger. Public readers and the sandbox stay read-only. Replace both exports in `apps/site/src/flags.ts` with `Flags.defaults(eventFlags)` to remove the adapter package.
- **`@pecunia/events`**:
  - Path: `packages/events`
  - Role: Events cartridge: capture-first request analytics. `withEventCapture` records one `request` event per HTTP request into core's `EventSink` port and owns visitor ids, the visitor salt, identity modes, and query and geography redaction. `src/basin.ts` provides the Basin-backed sink and salt; `src/memory.ts` is the in-memory sink for tests. `@pecunia/events/site` is the one seam: `apps/site/src/events.ts` is the only file outside the package that imports it, and `rat-stack-boundaries/no-cross-layer-imports` enforces that. Removal is one line in that file plus deleting the package and its `apps/site/package.json` line; `packages/events/README.md` has the steps. Core owns the `EventSink` port (no-op default), the `RawEvent` wire schemas, `@pecunia/core/events-off`. Tests are property and model based (`it.prop`, `it.effect.prop`). `EVENTS_ENABLED` (default false) turns capture and the catalog, sink, and pipeline on, and reads `EVENTS_SINK_TOKEN` at deploy time only; off still declares the bucket, stream, and salt so their state survives. `EVENTS_IDENTITY_MODE` picks `daily` or `persistent` visitor ids
- **`@pecunia/turbo-cache`**:
  - Path: `packages/turbo-cache`
  - Role: Thin project declaration of `alchemy-turbo-cache` `0.0.0`, pinned to Git commit `c081c295b23855fa9245c21a0ec16dd1e2072763`. The external package owns the binary-protocol Worker, lifecycle-expiring R2 bucket, team-scoped generated credentials and read-only state-to-stdin handoff. Its Git `prepare` builds exports during installation, authorized by the package-specific `allowBuilds` entry. Rat-stack supplies prefix `TurboCache`, team `rat-stack`, seven-day retention and prod-only resource retention. The Stack includes it with `yield* turboCache`. The local seam test preserves the exact three resource FQNs and credential handoff; the README records trust limits and removal steps.
- **`@pecunia/crash`**:
  - Path: `packages/crash`
  - Role: Private crash-trace archive: trace schemas, `captureCrashes`, and the R2 archive layer (`@pecunia/crash/r2`). Mischief's tail consumer provides it in `apps/site/src/crash-tail.ts`
- **`@pecunia/subscriber-delivery`**:
  - Path: `packages/subscriber-delivery`
  - Role: External subscriber intake and confirmation adapter; implements core's job-shaped `SubscriberIntake` and `SubscriberConfirm` ports, provided by the Worker, never imported by core
- **`@pecunia/learn`**:
  - Path: `packages/learn`
  - Role: Source-derived public concept deck and the learning lifecycle. Stateless capabilities return compact progress; `@pecunia/learn/local` owns the local JSONL adapter and capabilities. The CLI provides the filesystem platform for core's `LearnerProgress` port.
- **`@pecunia/motion`**:
  - Path: `packages/motion`
  - Role: Motion for Foldkit apps. The `src/*.pure.ts` core (Penner and CSS easings, tweens, fixed-step springs, number, tuple, OKLab colour and 2D transform interpolation) imports nothing, so consumers can vendor it. `@pecunia/motion/foldkit` adds the Model schemas, the `Motion.Message` union, `advance`, and subscriptions for animation frames and `prefers-reduced-motion`; Foldkit and Effect are optional peers. No Worker graph imports it
- **`@pecunia/lore`**:
  - Path: `packages/lore`
  - Role: Public content graph and traversal service
- **`@pecunia/devtools`**:
  - Path: `packages/devtools`
  - Role: 🐀 devtools cartridge: `CallLog`, `record`, and the `rat_*` capabilities that list, read, dispatch, replay, and diff capability calls
- **`@pecunia/web`**:
  - Path: `apps/web`
  - Role: Default UI bin: Foldkit on Vite, deployed through Alchemy's `Cloudflare.Website.Foldkit` as `Website` (`apps/web/src/website.ts`). Server rendering and prerendering are the default: one `foldkit({ ssr: { serverEntry, clientEntry, build: { prerender } } })` call in `vite.config.ts` builds the client bundle, the server fetch handler, and an HTML file for every path in `src/entry.server.ts`'s `prerenderPaths`. The Website serves those files, sends every other request to the handler, and the browser hydrates. System page: `.brain/areas/web.svx`. Browser `client/` Commands call an Effect `RpcClient` built from the contracts' `toRpcGroup`. The reader program mounts the document browser (`features/app.ts`, `client/docs`) as a Submodel at `/search`, where it calls `search` and `read` over that client. In production, the Worker that `@foldkit/vite-plugin` generates from `src/entry.server.ts` forwards `/rpc` through `src/server/website-bindings.ts` to the private `RpcBackend` in `apps/site/src/rpc-worker.ts`. `pnpm --filter @pecunia/web dev` loads the `#backend` import, which resolves only under the `development` condition in `apps/web/package.json`, and serves the content capabilities in process from `src/dev/backend.ts`. In dev, `src/dev/backend.ts` runs the content capabilities under devtools: `/rpc` calls are recorded, `/__rat/rpc` serves the 🐀 overlay (`#devtools-overlay`, `src/dev/features/overlay`, ⌘K), and `/__rat/mcp` serves every `rat_*` tool to agents, with memory-Auth test people. `src/dev/client` and `src/dev/features` follow the browser rules. `test/production-bundle.test.ts` proves no `src/dev` module, no devtools code, and no test people reach a production build. Include it in the Stack with `const website = yield* Website;`
- **`@pecunia/cli`**:
  - Path: `apps/cli`
  - Role: Composition root: `stats`, `catalog`, `openapi`, `serve [--devtools]`, `mcp [--code-mode] [--devtools]` commands. Also builds the published `ratstack` npm package: `src/ratstack.ts` bundles the local learn commands and a learn-only `mcp` into `dist/npm` with Vite. `test/ratstack.e2e.test.ts` proves the package holds no devtools and serves only the learn tools
- **`@pecunia/infra`**:
  - Path: `apps/infra`
  - Role: Alchemy Stack: the project's cloud footprint as one Effect program
- **`@pecunia/site`**:
  - Path: `apps/site`
  - Role: Cloudflare Worker: the public site, agent discovery, and sandboxed execute surface
  - Startup report: `scripts/startup-report.ts` measures Alchemy's actual upload for each Worker. It follows static imports from each entry, counts shared chunks once and excludes dynamic-only chunks. It logs entry, static startup and total upload bytes, the change since the last run, and the share of Cloudflare's real limit (64 MiB uncompressed per Worker; startup must finish within 1 second). Size never fails the build. It warns past half of Cloudflare's limit. The behaviour checks still fail: no auth code in the public Worker, no build-only modules, Workshop isolation, and lazy learning code. Growing page data stays in static assets outside the startup code. Measurement and profiling: `apps/site/STARTUP.md`.

## Nouns

- **Contract**:
  - Home: `packages/core/src/contracts.ts`
  - Runtime job: Shared name, schemas, failure, annotations, and approval setting.
- **Capability**:
  - Home: `packages/core/src/inspect-file.ts` or `apps/site/src/capabilities/<name>.ts`
  - Runtime job: Binds one contract to its server-side handler with `implement`.
- **Projection**:
  - Home: `packages/capability/src/to-<surface>.ts`
  - Runtime job: Expose implemented capabilities on one runtime surface.
- **Cartridge**:
  - Home: `packages/<name>/src/`
  - Runtime job: One Layer with its own infrastructure; it must pass the cartridge test in `VISION.md`.
- **Machine**:
  - Home: `packages/core/src/<name>-machine.ts`
  - Runtime job: Own one finite domain lifecycle.
- **Feature**:
  - Home: `apps/web/src/features/<name>/`
  - Runtime job: Thin route and view that read the Model and send Messages.
- **System page**:
  - Home: `.brain/areas/<name>.svx`
  - Runtime job: Public page at `/systems/<name>` for one system rat-stack ships: what it does, the standard it keeps, and how to check it. The content build rejects a system page without those three sections or outside `.brain/areas/`.
- **Client**:
  - Home: `apps/web/src/client/<name>/`
  - Runtime job: Own the Foldkit program's Model, Messages, update, and named Commands; Commands call an `RpcClient` over the contract group.

## Commands

- **`pnpm install`**: Install workspace dependencies
- **`pnpm sources:fetch`**: Import missing pinned code objects once before the first gate; generation stays local-only
- **`pnpm dev`**: Run `apps/web` under `vite dev` through portless at `http://rat-stack.localhost:1355` (worktrees get their own prefix); `portless list` shows the route
- **`pnpm check`**: Typecheck, verify formatting, and run type-aware linting
- **`pnpm lint`**: Type-aware lint plus format check only; `turbo run check` runs this once at the root as `//#lint`
- **`pnpm fix`**: Apply Oxfmt and safe Oxlint fixes
- **`pnpm test`**: Build and run the Vitest suite once
- **`pnpm build`**: Compile package outputs
- **`pnpm typecheck`**: Strict effect-tsrs checks for workspaces and root scripts
- **`pnpm typecheck:tsc`**: Patched `tsc` for workspaces and root scripts; runs at checker bumps, not in CI
- **`pnpm typecheck:fast`**: Fast feedback in seconds; no Effect diagnostics; `pnpm check` is still the gate
- **`pnpm typecheck:parity`**: Compare effect-tsrs and patched `tsc` errors and exit verdicts, including `TS377xxx`; also compare plain tsrs with Effect-only codes excluded
- **`pnpm bump:checkers`**: Bump both checker pins to npm latest, install without scripts, report bundled revision alignment, and run both parity pairs; never commit or push
- **`pnpm vendor:agent-sources`**: Shallow-clone Effect, effect-solutions, xstate, alchemy, better-auth, and Foldkit mirrors
- **`pnpm infra:plan`**: Preview the Alchemy Stack diff without applying
- **`pnpm infra:deploy` / `pnpm infra:destroy`**: Apply or tear down the Stack (asks for approval)
- **`pnpm exec lefthook install`**: Install git hooks (also via `prepare`)
- **`pnpm turbo run check test build`**: Required validation before claiming a change is ready

Run `pnpm fix` only when you intend to rewrite files. Finish with `pnpm turbo run check test build`.

## Deploy

Follow [ship](/skills/ship) and `skills/ship/references/project.md` for deployment commands, approval, checks, and recovery.

## Release the ratstack package

- `.github/workflows/ratstack-publish.yml` publishes `ratstack` to npm with trusted publishing (OIDC). No npm token exists in the repo or its secrets.
- Bump `apps/cli/npm/ratstack/package.json` and `apps/cli/src/version.ts` together. The e2e test fails when they differ.
- Merge to `main`, then push the tag `ratstack-v<version>` on that merged commit. The workflow refuses a tag that does not match the version or is not on `main`.
- The workflow runs the full gate, then `npm publish` from `apps/cli/dist/npm`. npm adds provenance.
- The npm package settings name this repo, `ratstack-publish.yml`, and the `npm` environment as the trusted publisher. Changing the workflow filename breaks publishing.

## Fence (cheating is uncomfortable)

Why lives in `AGENTS.md` / `VISION.md`. The stack and hooks are the enforceable fence. Fence wins over prose.

- Lefthook pre-commit runs `pnpm check` and `pnpm test`. `check` runs strict effect-tsrs; floating Effects and warning-level Effect diagnostics fail. CI type-checks through `check` only.
- Agents must not use `git … --no-verify` (or equivalent hook bypass)
- Blocked by: Pi `.pi/extensions/git-interceptor`, Cursor `.cursor/hooks.json`, Claude Code `.claude/settings.json`
- Policy source: `scripts/vcs-command-policy.js`
- Commits carry no real email address: `scripts/check-commit-identity.ts` in CI fails on an author, committer, or `Co-authored-by:` trailer outside the no-reply addresses
- Pecunia's Jev OpenRouter sorter only ever calls `typesafe/jev-router`, a real OpenRouter model checked against `/api/v1/models`; never substitute Gemini, GPT, or Claude: the `JevModel` literal type in `packages/ai-sorting/src/openrouter.ts` rejects any other model at compile time, `apps/web/src/live-worker.ts` has no `OPENROUTER_MODEL` override, and `packages/ai-sorting/test/openrouter.test.ts` asserts the literal `"typesafe/jev-router"`
- Personal data never enters the tree: `scripts/check-no-personal-data.ts` in `pnpm check` and CI, and `.github/workflows/gitleaks.yml` over every pushed range

If a hook fails, fix the failure. Do not disable the fence.

## Source-first Effect / XState work

Before writing, reviewing, or refactoring Effect or XState code, read the installed Effect package's `AGENTS.md` first, for example `packages/core/node_modules/effect/AGENTS.md`. It ships with the installed version, so it is never stale. Then inspect vendored source for the pinned versions. Populate mirrors:

```sh
pnpm vendor:agent-sources
# or
./scripts/vendor-agent-sources.sh --refresh
```

Inventory: `.agent_sources/README.md` is generated in the local source mirror and is not part of this repository.

- **Effect Schema, Context.Service, CLI**: `.agent_sources/github.com/Effect-TS/effect/`
- **Idiomatic Effect**: `.agent_sources/github.com/kitlangton/effect-solutions/`
- **XState**: `.agent_sources/github.com/statelyai/xstate/`
- **`@xstate/effect` (v6 Effect bridge)**: `.agent_sources/github.com/statelyai/xstate/packages/xstate-effect/` (`README.md`, `docs/`, `src/*.test.ts`)
- **Alchemy resources, Cloudflare, AWS**: `.agent_sources/github.com/alchemy-run/alchemy/` and https://alchemy.run/llms.txt

Refs are derived from the workspace pins, so bumping a package and re-running the script keeps them matched. The `pi-effect` tool reads the Effect mirror in place; it needs no link.

Mirrors are reference material, not runtime dependencies. Exclude them from typecheck, test, lint, and format. Do not vendor product-specific corpora in this template.

## Source control

Preserve existing work. Inspect status before editing, stage only files changed for the current task, and do not commit generated output, secrets, or populated `.agent_sources/github.com/` trees. Use the repository's existing source-control tool; do not initialize or migrate one without approval. Never pass `--no-verify` to git.

`.shitrat/public-allow.json` tells the ShitRat public-push guard that `.brain/` is public content here, because the site is built from it. A child project owns that file: narrow or delete it the day its `.brain` holds anything that isn't meant to be public.

## Project law

A child project replaces this section on day one with its own product rules. These rules describe Pecunia, the product built on this template. Keep durable product intent in `VISION.md`.

Pecunia's product rules:

- Pecunia is an open source, self-hosted personal finance app: bank sync, categories, budgets, subscriptions, investments, dashboards, and an MCP surface for agents.
- No personal data in the repository. People, companies, clients, merchants, account and profile ids, amounts, rules, and categories are user data in the database, or demo fixtures with made-up values (`Example Ltd`, `Demo Bank`). The only real people named in this repo are the copyright holders in `LICENSE` and the authors the template credits.
- Money is an integer of minor units with a currency code, in one branded `Money` type. Never a float.
- Every row of user data belongs to a `Profile`; every query is scoped by profile.
- Banks are providers behind one port in core. Wise is the first adapter package. Core never imports a provider adapter.
- Sync, import, and other multi-step jobs are XState machines.
- One contract, every surface: web (RPC), MCP, and CLI come from the same capabilities.
- Database is Cloudflare D1 through `packages/database`. Schema changes are new numbered migrations; never edit an applied one.

Template rules that still bind this repo:

- Every surface is a projection. Define schemas and metadata with `defineContract`; bind a server-side handler with `implement` and add the capability to `capabilities`. CLI, HTTP, MCP, RPC, and code mode are projections in `packages/capability`. Do not add a command, route, or tool handler that bypasses a capability.
- Schemas are the contract. Input, output, and failure are Effect `Schema`; JSON Schema, OpenAPI, and the code-mode declarations are derived from them, never hand-written.
- Lifecycles are machines. Finite modes, retries, and cancellation live in XState machines started with `createEffectActor`; side effects live in declared `createEffectLogic` actors, never inline.
- The sandbox is a surface, not a bypass. Anything reachable from a code-mode program must be a capability and goes through that capability's schemas and handler.
- Gardener rule: add a lint rule before cleaning up a bad pattern. Prefer shrinking lint baselines; growth is allowed with a one-line reason in the PR. The routine is `skills/gardener`; before simplifying or replacing a design, run `skills/uncomplect`.
- Refresh peers, versions, and tiers after every bump of Effect, Alchemy, XState, or `@xstate/effect`. On every gardener pass, refresh peers whose checked date is more than 14 days old. Report stale dates; they never block other gardener work. The repo-native `skills/gardener` pass owns the peers refresh through `skills/find-peers`: check default-branch manifests or lockfiles, record exact versions and checked dates in `.brain/data/peers.json`, and explain tiers with evidence. The content build reads our pins from manifests and filters/sorts that dataset into `.brain/resources/peers.svx`; never hand-edit generated entries. Drift is expected. Preserve every peer; show S through B in the main list and C through F in a collapsed Also seen list. Put the rubric and full ranking at the top of the report for feedback after shipping; no separate approval round is required.
- Tautological tests considered harmful.
- Change-detector tests considered harmful.
- Do not create regression tests for bug fixes without a genuine gap in behavior testing.
- Prefer property and model tests over example tests. A domain rule is an `it.prop` over Effect `Arbitrary` inputs; anything with history (sessions, retries, lifecycles) is a model checked over generated command sequences. Keep example tests for seams. Plant a bug before trusting a new property: it must fail. Reference: `packages/events/test/`.
- Errors are part of the interface. Name the failure, keep its source context, say how to fix it, and fail at the boundary. Fence messages (lint rules, content-build violations, startup failures, deploy refusals, the VCS policy) read `<what>. <why>. Fix: <step>`, and the step names a command, file, or replacement in a code span; `packages/core/test/fixtures/fence-message.ts` is the grammar the fence-message tests check. Build-time code references accumulate every independent failure before emitting assets; drift is a warning, never a fallback.
- `packages/code-snippets` owns the build-only excerpt pipeline and ports; `/git` and `/shiki` are adapters. Worker graphs must contain neither code-snippets nor Shiki.
- No comments in code. `no-comments/no-comments` (`scripts/oxlint-plugin-no-comments.ts`) bans them, after Lauren Tan's Dune rule: agents copy comments, and a comment that explains a workaround spreads the workaround. Say it in a name, a type, a test, a commit message, or the Brain. Two kinds survive: tool directives, with the reason inline after `--`, and a one-line `SAFETY:` invariant above a type assertion. TypeScript's `@ts-expect-error`, `@ts-ignore`, and `@ts-nocheck` count as directives here, as does a secret scanner's `trufflehog:ignore`; `typescript/ban-ts-comment` decides which may stay, so write `// @ts-expect-error -- <reason>` or `// trufflehog:ignore -- <why this line is not a secret>`. `--fix` deletes prose, so move anything a comment knows into a name, a test, the commit, or the Brain before running it. Plain JS files keep JSDoc blocks made only of type tags (`@param {string} command`), because that is their type syntax; Ultracite's JSDoc description rules are off for the same reason. Credit for borrowed code lives in `PROVENANCE.md`.
- Diagnostic overrides are targeted and explained: `// @effect-diagnostics-next-line <rule>:off -- <reason>`. File-level overrides exist only at projection boundaries (`packages/capability/src/to-toolkit.ts`, `packages/capability/src/to-code-mode.ts`, `packages/capability/src/to-rpc.ts`) and in process-spawning test files.
- Lint overrides follow the same rule: `// oxlint-disable-next-line <rule> -- <reason>`. Every type assertion carries a one-line `SAFETY:` comment naming the invariant it relies on. `unicorn/throw-new-error` is off because `Schema.TaggedError(...)` looks like a throw to it. Anti-slop overrides exist only where a type is erased on purpose (the projections in `packages/capability`, the sandbox RPC boundary, the lint plugin's AST walker); anywhere else, parse the value at its boundary with Effect `Schema`.
- `no-comments/directive-reason` (`scripts/oxlint-plugin-no-comments.ts`) enforces the reason: every `oxlint-disable*`, `eslint-disable*` or `trufflehog:ignore` comment without text after `--` fails lint.
- Hot pink is the only accent. `--accent` (#ff1493) marks borders, rules and focus rings; `--accent-text` (#c8006e, 5.7:1 on white) is the only pink text. Use it for at most one thing per screen, plus focus. News chrome uses no pink. The allowed selectors cover `:focus-visible` and copy controls; links, headings, tables and tier cells never use it. `apps/site/test/accent.test.ts` holds the allowed selectors.
- Pins stay exact. A vendored dependency carries a matching `minimumReleaseAgeExclude` entry and a removal rule in `vendor/README.md`.

## Architecture

A child project replaces this section on day one with its own architecture. This section records Pecunia's module boundaries, dependency direction, data ownership, and state-machine seams. Link deeper docs instead of duplicating them.

- `Money` is one branded type: integer minor units plus an ISO currency code, with the arithmetic in one module. Formatting belongs to the view. A float in a balance, total, or conversion is a bug, not a style choice.
- `Profile` is the tenant boundary. User-data tables carry `profile_id`, handlers filter on the request's profile, and no capability lists or reads across profiles.
- Core declares bank and investment ports in job-shaped terms: list accounts, fetch transactions since a cursor, read balances. Adapter packages implement them, `Wise` first, and apps provide the adapter at composition. `rat-stack-boundaries/no-core-adapters` keeps provider clients and vendor schemas out of core.
- Sync, import, and reconciliation are XState machines in the package that owns the data. Declared `createEffectLogic` actors own provider calls and typed failures; `packages/core/src/inspect-machine.ts` is the reference shape.
- `packages/database` owns the D1 binding, the Drizzle schema, and numbered migrations. Migrations are append-only. `packages/auth` provides the `CurrentPerson` and profile scope that handlers depend on.
- Web (RPC), MCP, and the CLI are projections over the same capability list in `packages/capability`. A surface that needs a new query adds a capability, never a route-local handler.
- Browser features stay thin: `apps/web/src/features/<name>/` reads the Model and sends Messages, `apps/web/src/client/<name>/` owns the Foldkit program and calls `RpcClient` over the contracts' `toRpcGroup`.
- `rat-stack-boundaries/no-cross-layer-imports` enforces dependency direction: `apps/cli` → `packages/core` → `packages/capability` → Effect/XState. Packages do not import apps; `packages/capability` does not import domain code; `apps/infra` owns its Stack wiring. `core` owns shared contracts and the `inspectFile` handler; each capability's owner keeps its handler beside its data or infrastructure. Core depends on `capability` for `defineContract` and `implement`.
- `rat-stack-boundaries/no-browser-server-imports` applies to `apps/*/src/features/**` and `apps/*/src/client/**`. Browser modules may import only `@pecunia/core/contracts` and `@pecunia/capability/rpc-group` from these packages; they cannot import handler modules. `rat-stack-boundaries/no-feature-transport` applies to `apps/*/src/features/**`.
- `rat-stack-boundaries/no-hand-rolled-surface` keeps `Rpc.make`, `RpcGroup.make`, `HttpApi*`, `Tool.make`, and `Toolkit.make` inside `packages/capability`; everything else projects contracts. `rat-stack-boundaries/no-browser-globals-on-server` keeps `window`, `document`, `navigator`, and web storage in `apps/*/src/client/**` and `apps/*/src/features/**`.
- `rat-stack-patterns` (`scripts/oxlint-plugin-patterns.ts`): `contract-binding-matches-name` (`const searchContract = defineContract("search", …)`), `no-module-level-mutable-state` (module `let`/`var` in `apps/*/src` and `packages/*/src` leaks across Worker requests), and `acquire-release-constructs-in-acquire-body` (build pools inside acquire, not before).
- `packages/core/src/file-inspector.ts` is the reference service shape: a `Context.Service` class whose `make` captures its dependencies so its methods carry no requirements, with `static layer` beside it. `packages/core/src/config-service.ts` derives a service from Effect `Config` (production `layer` reads the ConfigProvider, `configLayer` takes parsed values for tests); `AppConfig` is the instance and mirrors `.env.schema`.
- `packages/core/src/contracts.ts` owns the shared contracts; `packages/core/src/inspect-file.ts` implements `inspectFileContract` and registers the capability. Effect-backed machines start only under `createEffectActor`, never `createActor`. Only actions and actors declared in `setupEffect` contribute to the actor's requirements; the `xstate-effect/no-inline-effect` lint rule enforces the inline cases.
- `packages/capability/src`: `contract.ts` defines shared contracts; `implement.ts` binds typed handlers and adds approval requirements; `to-command.ts`, `to-http-api.ts`, `to-toolkit.ts`, `to-rpc.ts`, and `to-code-mode.ts` project implemented capabilities. `to-rpc-group.ts` builds the contract-only client group; `to-rpc.ts` derives the server group from those same contracts. `catalog.ts`, `sandbox-service.ts`, and `sandbox-subprocess.ts` support code mode. `to-code-mode.ts` imports from `to-toolkit.ts`, so MCP is a prerequisite for code mode.
- Devtools are capabilities: `devtools(capabilities)` adds the `rat_*` capabilities, and a dev composition provides the recording layer from `devtoolsLayer()` through `CallWatch` (`@pecunia/capability/call-watch`). `implement` reads that ambient reference once per call and surrounds the approval-gated handler, so denied calls are recorded too; the default is a no-op. `CallWatch` observes calls across projections without changing their capability lists. `aroundHandlers` stays as the explicit wrapper over one capability list: drovr uses it for `writeGate` to serialize and audit approval-gated writes. Both compose because `implement` reads `CallWatch` inside the handler that `aroundHandlers` wraps; the gate runs outside the recorder. `rat_call` dispatches through `invokerFor`, the same path code mode uses. Machines report through `watchActor` (`@pecunia/capability/actor-watch`), a no-op `ActorWatch` reference that the recorder overrides; `rat-stack-patterns/watch-effect-actors` requires the call. `devtools(capabilities, { runAs })` records each call's identity and lets `rat_call` take `as`; the composition root passes `runAsPerson` from `@pecunia/auth/devtools`, so devtools never imports auth. `rat-stack-boundaries/no-devtools-in-production` keeps `@pecunia/devtools` and `@pecunia/auth/devtools` in `apps/*/src/dev/**`, `apps/cli`, and tests, and keeps everything outside an app's `dev/` folder from importing it, so a deployed entry cannot reach `rat_call` or test people. `--devtools` binds `127.0.0.1` only. Plan and tool list: `.brain/archives/projects/rat-devtools.svx`.
- `apps/cli/src/surfaces.ts` and `apps/cli/src/learn-surfaces.ts` are the only places projections are instantiated; `learn-surfaces.ts` stays devtools-free because the published `ratstack` bin imports it. `apps/cli/src/command.ts` maps them to subcommands; `apps/cli/src/cli.ts` is the composition root that provides `FileInspector` and `NodeServices`, and `apps/cli/src/ratstack.ts` is the composition root for the `ratstack` bin. Both share `learn-layer.ts`.
- The [README's Keep or cut section](./README.md#keep-or-cut) lists what to delete per surface.

## Wiki writing

Follow [write-a-wiki-page](/skills/write-a-wiki-page) for prose, visuals, code excerpts, and content-build diagnostics.

## Web feature blueprint

`apps/web/src/features/<name>/` holds a thin route and view. It reads the Model and sends Messages; components never handle transport, retries, or process startup. `apps/web/src/client/<name>/` owns the Foldkit program: Model, Messages, `update`, and named `Command.define` definitions. Remote state lives in the Model, as Foldkit `AsyncData` or a `foldkit/experimental` `Query`. The capability in `packages/core` is the shared typed edge, imported by both sides. A cartridge owns durable behavior.

One send follows one path: feature → Message → `update` → named Command → `RpcClient` over the contract's `toRpcGroup` → shared capability → server-side Durable Object or database cartridge. The server stays authoritative. The Command returns a result Message, and `update` folds it into the Model.

## Worker autonomy ladder

A worker acts at the lowest rung that applies. Climb only when the rung below does not cover the step.

- **0 — Do it**: Fix your own red CI, failing hook, or stale git snapshot. Arm a wait watch. Read, edit, and test inside your write scope.
- **1 — Do it and report**: Commit on your branch. Tighten a test. Edit docs or the Brain. Report what changed and which checks ran.
- **2 — Ask the desk or owner**: A choice that changes scope, a guarantee, or the design, where the repo does not decide.
- **3 — Owner sign-off**: Everything in "Needs owner sign-off" below.
- **Never — Do not do this**: `--no-verify` or any hook bypass. Merging or deploying as a worker. Force-pushing. Secrets or customer data in a PR.

At rung 2 or 3, ask one question with a recommendation. Keep doing independent work while you wait. Red CI is work, not a question: reproduce it, fix it, and push.

Never end a turn "waiting" without a wake. Procedure: `skills/rat-stack-mode/principles/own-your-wait.md`.

## Boundaries and sign-off

A child project replaces this section on day one with its own boundaries. This section names changes agents may make directly and changes that need owner approval.

- Safe by default: adding a capability in `packages/core` and wiring it into `capabilities`; a new numbered migration that only adds tables or columns; new or tightened tests; a targeted diagnostic override with a written reason; README, AGENTS.md, `VISION.md`, and `.brain/` edits; tightening a lint rule; removing a surface by following Keep or cut; any change under `apps/infra`, and `pnpm infra:deploy` once `pnpm infra:plan` shows only the intended diff and the gate passes, followed by `pnpm site:smoke`.
- Needs owner sign-off: adding or changing a dependency version (pins are exact and CI installs cold); any edit to `oxlint.config.ts`, the diagnostics map in `tsconfig.base.json`, `lefthook.yml`, or `scripts/vcs-command-policy.js` that loosens the fence; `pnpm infra:destroy`, and a deploy whose plan replaces or deletes a resource; a migration that rewrites or deletes stored rows; widening sandbox permissions or adding a runtime that reaches the network; exposing `serve` or `mcp` beyond localhost; vendoring a package as a `file:` tarball; deleting `.agent_sources/` or `vendor/`.
- Never: a real person, company, merchant, account id, or amount in the repository, tests, fixtures, `.brain/`, or the site content. Use made-up values.
