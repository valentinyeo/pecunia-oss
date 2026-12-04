---
name: verify-pecunia
description: Drive Pecunia the way a user does and save proof for a money change. Seeds the demo book, launches the app or calls the money capability, captures evidence, and gates a change on it. Use for /verify-pecunia, any change to money, accounts, bank lines, categories, rules, dashboard sums, subscriptions, investments, FX conversion, tax, or invoices, and any claim that a money feature works.
pstack: 0.15.48
plain: "Seed the demo book, drive the real path, save the evidence, and refuse a money claim without proof."
diagram: |-
  seed demo book
    │
  doctor
    │
  drive the user path
    │
  PROOF.md + proof.json
    │
  clean up, keep the evidence
---

# Verify Pecunia

Read `AGENTS.md` first. It is the law. This skill is the proof step for money work: it drives the real app like a user and leaves evidence a reviewer can read.

Pecunia's money promises are exact integer minor units, one profile per row, one bank port, jobs as machines, and one contract on every surface. A proof has to show those promises in the running product, not just in a test double.

## Where the proof runs

The proof runs on GitHub free runners, not on the shared VPS. `.github/workflows/verify-pecunia.yml` runs on every push to `main` and on `workflow_dispatch`. It installs Node `24.18.0`, pnpm `11.3.0`, and Playwright Chromium on `ubuntu-latest`, builds the web dependencies, and runs:

```sh
bash .claude/skills/verify-pecunia/scripts/prove-demo-book.sh --feature all --evidence-root /tmp/pecunia-ci-evidence --label ci-run
```

It uploads `/tmp/pecunia-ci-evidence` as the `pecunia-verify-evidence` artifact, which holds `PROOF.md`, `proof.json`, the drive JSON files, and the `web-*.png` screenshots, and it appends `PROOF.md` to the run summary.

On the shared VPS, local builds, typechecks, lint, and tests are forbidden. The repository ships on the `fast` lane (`.ship-lane`): small verified commits go straight to `main`, with no pull requests, and the GitHub run is the proof. Every local command below documents what the GitHub runner executes, or what a developer runs on their own machine.

## Launch

Pecunia has two launch modes. Use the mode named by the feature page you are proving.

**The demo book, today.** Every money feature has demo data on `main`. It is the base of every proof, because the screens and capabilities read the same demo values.

```sh
mkdir -p /tmp/pecunia-verify
pnpm --filter @pecunia/database db:seed:demo /tmp/pecunia-verify/demo.sqlite
```

Use Node `24.18.0` and pnpm `11.3.0`. The repository's `.nvmrc` and `packageManager` pin both.

Ready means the command exits 0 and logs `<table>: <n> rows` for every product table, including `transactions: 12 rows` and `profiles: 2 rows`. The seed refuses a file that already exists, a path outside the repository or the system temp directory, and a file without the `.sqlite` extension. That refusal is the guard against seeding over a real book.

Teardown: delete the scratch directory you created. The proof script does its own.

**The web app.** `main` has 12 screens under `/app`, 11 of them working and Budgets a placeholder. Build once, because the dev server reads built workspace packages:

```sh
pnpm turbo run build --filter=@pecunia/web...
```

Then pick one launcher:

- `pnpm dev` uses portless at `http://rat-stack.localhost:1355`. It needs the portless proxy. On a headless server with no TTY, `pnpm dev` fails with `Proxy is not running and no TTY is available for sudo`. Start the proxy once in a real terminal with `portless proxy start --port 1355 --https`, then run `pnpm dev`.
- Run Vite directly when there is no TTY: `cd apps/web && pnpm exec vite dev --host 127.0.0.1 --port 4321`.

Ready means `curl -fsS -o /dev/null http://127.0.0.1:4321/` exits 0. The first response can take 40 seconds while Vite optimizes dependencies. Teardown: kill the exact pid you started. Never kill by process name.

The demo-book helper starts and stops this server by itself, on a free loopback port, for the `web-*` steps. Run it by hand only when you want to click around, and keep `--strictPort` off that port so you never drive a server you did not start.

**A capability surface.** `main` implements 51 money capabilities. A money capability is one contract projected to web RPC (`/rpc`), MCP, and the CLI. The feature page names the exact route, tool, or command that slice added. Drive that surface. Do not add a back door for the proof.

## Doctor

Run this before the first drive, after a failed drive, and whenever the app answers but looks stale.

```sh
node --version
node -e "require('node:sqlite')"
command -v sqlite3 jq pnpm
git status --short
git rev-parse --abbrev-ref HEAD
```

What it answers:

- Node is `24.18.0` or newer and has `node:sqlite`.
- `sqlite3` and `jq` are the two tools the demo-proof helper needs.
- The worktree is on the branch you mean to prove and holds no surprise edits.
- The seed works: run the Launch command into a fresh `/tmp` path. If it refuses or fails, fix that before driving.

For the web app, add `curl -fsS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4321/` and `ss -ltnp | grep 4321`. The port must belong to the process you started. A healthy process with a wedged page is not healthy: relaunch instead of hoping.

## Drive

Open the feature page in `.claude/skills/verify-pecunia/features/` for the thing you changed. It names the user path, the exact drive, and the proof a change must attach.

For every money feature on `main`, the drive is the demo-book helper:

```sh
bash .claude/skills/verify-pecunia/scripts/prove-demo-book.sh --feature dashboard-sums
```

The helper seeds a fresh demo book, runs the cross-cutting money steps plus that feature's steps, writes evidence, and deletes its scratch directory. Each step prints one line per observation. The helper never compares a value and never prints a verdict: `.claude/skills/verify-pecunia/scripts/verdict.mjs` compares every observation with the expectation the step table declares and prints `PASS` or `FAIL`, and it sets the exit code. Run `--feature all` before a release or a broad money change.

When the feature page names a screen, drive the screen and its real transport:

- The `web-*` steps of the demo-book helper drive every screen under `/app` in headless Chromium with real clicks. Some clicks write, but only to the browser's memory: on Subscriptions the drive clicks `Cancel Demo Cloud Hosting` and reads the cancelled state back for `web-subscriptions-cancels-a-repeat-payment`. No click reaches a database. The `web-server` step builds and serves the app on a free loopback port, and the teardown kills that port's process group.
- Read the server-rendered state with `curl -fsS http://127.0.0.1:4321/<route>`. Keep the HTML as evidence.
- A user action that writes goes through the app's RPC. `curl -fsS -X POST http://127.0.0.1:4321/rpc -H 'content-type: application/json' --data @action.json`. The body must match the capability's input schema. Keep the response as evidence.
- The same capability is the MCP tool and the CLI command. Drive the one the change claims to touch, and drive it with the same input a person would type.

If a feature page says `planned`, no user surface exists. A change that claims the feature works is ahead of the app. Report that, do not fake the drive through a test-only endpoint.

## Evidence

Evidence lives under `.claude/skills/verify-pecunia/evidence/<yyyy-mm-dd>-<label>/` and is committed with the change.

- `PROOF.md`: the run label, what ran, the commands, the expectations, the verdict, and what the run does not prove.
- `proof.json`: the same expectations as data. `jq '.checks[] | select(.passed | not)' proof.json` lists every failure.
- `bank-import-drive.json`: the import capability drive, when the run covers accounts and bank lines.
- `bank-line-list-drive.json`, `bank-line-edit-drive.json`, `bank-line-review-drive.json`: the bank-line capability drives.
- `dashboard-sums-drive.json`, `subscriptions-drive.json`, `investments-drive.json`, `invoices-drive.json`, `tax-drive.json`, `ai-tools-drive.json`: each feature's capability drive.
- `web-*.png`: one full-page screenshot per screen the `web-*` steps drive, such as `web-dashboard.png` and `web-subscriptions.png`.
- Manual runs add the captured action and result: `page.html`, `rpc-response.json`, and a screenshot when a browser is available. Name them in `PROOF.md`.

The recorded command must replay: the run label is printed in `PROOF.md` and in the command, and `PROOF.md` also records `node .claude/skills/verify-pecunia/scripts/replay-proof.mjs --only <label>`, which replays that proof under a fresh label and compares the result with the saved evidence.

The proof standards:

1. Exercise the real user path. No internal setters and no test-only endpoints.
2. Capture the action and the resulting state. A final screen alone can hide a wrong step.
3. Verify the side effect as well as the screen: the database row, the file, the response body, the sync run counter.
4. Mock only where production already isolates the external system, such as a demo bank credential.
5. Assert exact minor units. `328955` is EUR 3,289.55. Never divide to a float in a proof.
6. Never overwrite an existing proof. Pick a new `--label`.
7. Keep the evidence after cleanup. A cleanup that eats the proof fails the run.

## Cleanup

- The demo-book helper removes its own `/tmp/pecunia-verify-*` directory on exit, including a failed run. Evidence is outside that directory and stays.
- Kill only the process you started. `pnpm dev` starts Vite and may start a portless proxy; record the pids before you walk away.
- Delete any scratch book you seeded by hand. Never delete a real database, a real `.env.local`, or the evidence folder.

## Feature map

`features/README.md` is the index, the status table, and the not-money capability table. Every money feature has one page beside it. Each page says what the feature promises, how a user reaches it, how to drive it, and the proof a change touching it must attach.

The status line on a page is one of `planned`, `partly built`, or `built`. `planned` means the user surface is not built and the page names the data-layer check that runs today. `partly built` means a capability exists but no screen or transport reaches it. `built` means the page names a route, tool, or command a person can drive.

The map is checked, not maintained by hand:

```sh
node .claude/skills/verify-pecunia/scripts/check-feature-map.mjs
```

It reads every capability implemented in the packages and apps and fails by name when a capability is on no feature page and not in the not-money table, when a page marks a feature planned while a capability for it exists, or when a page, the status table, and the repository disagree. It counts every problem it prints and exits non-zero for each. Every demo-book run includes that check as the `feature-map-matches-capabilities` expectation, and the run fails when the checker exits non-zero even if every expectation line says passed.

## Parity

`parity/README.md` answers a different question from the feature map: does this app still do everything the old private app did? It holds one row per old page, job, assistant tool, sync and import, with a status of `built`, `planned` or `dropped` and, for a built row, the capability, command or file that does it.

```sh
node .claude/skills/verify-pecunia/scripts/check-parity.mjs
node .claude/skills/verify-pecunia/scripts/check-parity.mjs --gaps
```

The check fails by name when a row has no status or where, when a built row points at a capability no package implements, a command `apps/cli` does not define or a file that is not here, when a planned row names neither a ticket id nor `no ticket yet`, when a dropped row gives no reason of at least six words, when a behaviour appears twice, or when an old place in the inventory has no row. `--gaps` prints the planned behaviours with no ticket, which is the list to turn into tickets. Every demo-book run includes it as the `parity-matches-old-behaviours` expectation, and `scripts/check-parity.test.ts` runs it in `pnpm test`.

## Helpers

`.claude/skills/verify-pecunia/scripts/prove-demo-book.sh` is the shipped helper and is executable.

```sh
bash .claude/skills/verify-pecunia/scripts/prove-demo-book.sh --feature all
bash .claude/skills/verify-pecunia/scripts/prove-demo-book.sh --feature invoices --label invoices-after-vendor-fix
bash .claude/skills/verify-pecunia/scripts/prove-demo-book.sh --help
```

It needs Node `24.18.0`, pnpm, `sqlite3`, and `jq`, all installed on the GitHub runner. On a developer machine, install them first. Its fence messages name the missing tool and the fix. `--evidence-root <dir>` writes the proof somewhere other than the committed evidence folder; the replay check uses it so a replay never overwrites a proof.

The other scripts are the checks the helper runs or a reviewer runs by hand:

```sh
node .claude/skills/verify-pecunia/scripts/check-feature-map.mjs
node .claude/skills/verify-pecunia/scripts/check-parity.mjs
node .claude/skills/verify-pecunia/scripts/drive-bank-import.mjs --database /tmp/pecunia-verify/demo.sqlite
node .claude/skills/verify-pecunia/scripts/drive-bank-lines.mjs --capability list
node .claude/skills/verify-pecunia/scripts/drive-reporting.mjs
node .claude/skills/verify-pecunia/scripts/drive-subscriptions.mjs
node .claude/skills/verify-pecunia/scripts/drive-investments.mjs
node .claude/skills/verify-pecunia/scripts/drive-invoices.mjs
node .claude/skills/verify-pecunia/scripts/drive-tax.mjs
node .claude/skills/verify-pecunia/scripts/drive-ai-tools.mjs
node .claude/skills/verify-pecunia/scripts/drive-web-screen.mjs --screen dashboard --base-url http://127.0.0.1:4321 --screenshot /tmp/dashboard.png
node .claude/skills/verify-pecunia/scripts/replay-proof.mjs
node .claude/skills/verify-pecunia/scripts/build-side-by-side.mjs --old /tmp/pecunia-rs/old --out /tmp/pecunia-rs/page/side-by-side.html
```

`check-feature-map.mjs` fails by name when the map and the repository disagree. It counts every problem it prints, whatever the category, and exits non-zero when there is one. `check-parity.mjs` fails by name when the parity page and the repository disagree, counts every problem it prints, and exits non-zero for each. `drive-bank-import.mjs` drives `listImportTargets` and `importBankFile` against a seeded demo book and prints one JSON object. `drive-bank-lines.mjs --capability list|edit|review` drives the bank-line capabilities against the demo seed and prints one JSON object per capability. `drive-reporting.mjs`, `drive-subscriptions.mjs`, `drive-investments.mjs`, `drive-invoices.mjs`, `drive-tax.mjs`, and `drive-ai-tools.mjs` drive the dashboard-sums, subscriptions, investments, invoices, tax, and AI-tools capabilities against their demo layers and print one JSON object each; the helper saves it as that feature's `*-drive.json`. `drive-web-screen.mjs --screen <name>` drives one screen under `/app` in headless Chromium with real clicks, prints one JSON object with its named observations, and writes the full-page screenshot named by `--screenshot`. It resolves Playwright from the workspace or the global npm root and fences with the install command when neither has it; Playwright is not a dependency of this repository, so the helper's browser steps need `npm install -g playwright` and `npx playwright install chromium` on the machine that runs them. `replay-proof.mjs` reads every committed `PROOF.md`, replays its command under a fresh label in a temporary evidence root, and compares the replayed `proof.json` with the saved one by expectation id, expected value, observed value, and demo book hash. It fails by name when a saved expectation is missing or a saved observation changed. `PROOF.md` records its replay as `node .claude/skills/verify-pecunia/scripts/replay-proof.mjs --only <label>`. `build-side-by-side.mjs` builds one HTML page that pairs each old-app screen in `--old` with its parity row and newest committed evidence, and writes it to `--out`.

Drives observe; one node function asserts. `.claude/skills/verify-pecunia/scripts/step-table.json` is the one declared table: every step the helper can run, its command ids, the outputs and artifacts it must write, the capabilities it drives, the write operations it mutates, the expectation ids the feature pages list, and the exact expected value or predicate for each. `demoNumbers` in the same file is the one source of the demo-book numbers, and an expectation names one instead of repeating it. `readbackRecords` in the same file is the one source of every stored record set a readback expects: the full rows with every stored field, taken from the demo CSV fixture or the demo seed, never from the drive. `.claude/skills/verify-pecunia/scripts/lib/steps.sh` runs each step and appends exactly one record to one record file: the step id, every command it ran with its exit code, every expected output and artifact with whether it was written, every named observation with its raw value and the read operation it came through, and the count of mutating calls the adapter wrapper counted. No drive compares anything, counts anything, or decides anything. `.claude/skills/verify-pecunia/scripts/verdict.mjs` reads the step table, the feature pages, and the record file, and returns `PASS` only when every declared step has exactly one record with exit 0 and all its commands at exit 0 and all its outputs written, no record is unknown or duplicated, every declared expectation was evaluated against exactly one observation and matched it, no observation goes undeclared, every capability on a feature page has a declared expectation in a step that ran, every step marked `writes` declares its write operations and a readback expectation, every readback names a read operation that is not the write operation and observed through it, every step with mutating calls is marked as writing and holds a readback, and the expectation ids in the table are exactly the ids the feature pages list. A declared expectation with no observation fails as not observed, an observation with no declared expectation fails as unchecked, and a mismatch names the id, the field and the row, the expected value, and the observed value. Anything else is `FAIL`. The same function writes `PROOF.md` and `proof.json` from that verdict, so a saved proof cannot claim success when the verdict is `FAIL`. Adding a step, an observation, or an expectation without its table entry, its page id, or its value fails the run by name. `--list-steps` prints the declared table for a feature without running anything.

The skill's own check proves that mechanism, and it must run before a change that touches the helper ships:

```sh
node --test .claude/skills/verify-pecunia/scripts/check-proofs.test.mjs
```

It takes about a minute. It checks the table against the step functions and the pages, runs the unmutated helper, runs 700 seeded mutations of a passing record file (a dropped observation, a changed value, an unexpected observation, a duplicated observation, an expectation dropped from the table, an id dropped from a page, an emptied step, a dropped record, a duplicated record, a flipped exit code on any command of any step, a blank output, an unknown record, an empty file, a removed capability mapping, an expectation with no predicate, a missing file, a dropped `writes` mark, a dropped `readback` mark, a dropped readback observation, a faked readback value, one corrupted field of a stored record, a readback replaced by the write response, a readback observed through the write operation, mutating calls on a step that is not marked as writing) and asserts the verdict never passes and always names the cause. It also asserts each member of the closed predicate set, runs the real helper with one injected failure in every declared step and asserts it exits non-zero, prints no `PASS`, and names every step, and runs the edit drive with an adapter that returns the edit but discards the write and asserts the verdict fails on the stored-state readback while the reply checks still pass. It also asserts one corrupted stored field fails and names the field for every readback of every write step, that the v60 ledger of zero amounts in USD fails, and that removing the write and readback marks still fails on the counted mutating calls. It also asserts the map check fails and counts one problem for a removed capability.

## Limits

The step table, the feature pages, and the drives are one trust boundary: a promise deleted from all three at once leaves no expectation behind, so review a change to any of them the way you review a change to a test, and read the expectation total and the per-step counts in `PROOF.md` as the diff. A readback proves the read path its step table entry names returns the declared demo records; a drive, a wrapper, or a table that forges both the observed records and the expected records is outside this boundary and no check here catches it.

## Gotchas

- `pnpm dev` needs the portless proxy, which needs a TTY or sudo. Vite on `127.0.0.1:4321` is the headless path.
- The first `pnpm dev` after a fresh clone fails in `predev` because `@pecunia/core/dist` is missing. Run the build command in Launch first.
- `pnpm install` also runs `lefthook install`. On a machine whose global `core.hooksPath` is set, that step fails after dependencies install. The dependencies are fine; do not reset the global hooks path.
- The demo book is dated 2025 and uses `en-GB`, `Europe/London`, and a UK tax year starting 6 April. Monthly exchange rates are dated the first of the month.
- The demo book has two profiles: `Example Ltd` (business) and `Demo Person` (personal). Every money check must stay inside one profile.
- The demo holdings are fixture values with large gains. Assert the exact demo values; do not read them as realistic returns.
- A `pending` bank line is not posted spend, a `cancelled` subscription is not active cost, and a `pending` holding has no price. Treating null or pending as zero is a money bug.
