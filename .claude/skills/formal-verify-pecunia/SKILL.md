---
name: formal-verify-pecunia
description: "Check a change to Pecunia's money parsing, bank sync and import deduplication, report sums and shares, sync and refresh machines, or profile authorization against the invariants those packages promise, using the generated-input and property tests that run on GitHub-hosted CI. Use before shipping any change to the covered files listed in this skill, or when a money total, a duplicate ledger line, or an access refusal looks wrong."
---

# Formal verification for Pecunia money paths

Pecunia stores and sums other people's money. A wrong cent, a ledger line stored twice, a half-written sync, or a viewer who can write costs more than any screen bug, and example tests rarely reach the inputs that break these promises. This skill names five invariants, the exact code each one guards, the tests that check it over generated inputs, the bounds of that check, and how to prove the check still fails on a broken variant.

## When to use this skill

Use it when a change touches any file in the coverage record below, when a test named here goes red, or when a user reports a total that is off by a unit, a duplicated bank line, a stored half-result after a failed sync, or a write that should have been refused. A change outside the covered files does not need this skill.

## Tool and why

- Tool: Vitest with `@effect/vitest`, running the real TypeScript code. No separate model, no hand transcription, and no extra prover install.
- Why not TLA+ or an SMT verifier: the risky promises here are about exact arithmetic over inputs and about which stage of a small XState machine writes. Both are checked directly on the shipped functions by generated inputs. No verifier runs on this Effect and TypeScript code, so the skill tests the real code with generated inputs rather than a model of it.
- Two styles of generated input are in use, and the skill says which one each check uses. `it.effect.prop` (FastCheck through `@effect/vitest`) drives the property tests in `packages/access/test/access.test.ts`. Every other check is a seeded generator loop inside `it` or `it.effect`: a fixed seed, a fixed number of cases, and the same inputs on every run, so a failure always reproduces.
- Where it runs: GitHub-hosted runners only. Never run Vitest, `tsc`, `oxlint`, `oxfmt`, `turbo` or any `pnpm` build, check or test command on the shared VPS.

## Invariants

### 1. Exact integer minor-unit money parsing

Promise: a decimal amount string becomes integer minor units with no floating-point step, and text that cannot be read exactly is refused instead of rounded.

Harm if broken: a balance or a tax due is off by a unit, silently, and every total built on it inherits the error.

Code covered:

- `packages/bank-sync/src/wise-live.ts`: `parseWiseDisplayAmount`, `decimalToMinorUnits`, and their private helpers `magnitudeOf` and `safeNumber`. The digits are joined as text and passed to `BigInt`; a value outside the safe integer range gives `Option.none()`, and so does text that does not match the decimal pattern.
- `packages/tax/src/amount.ts`: `parseDecimalAmount` and `decimalTextOf`. Malformed text fails with the named rejections `NotADecimal`, `TooManyFractionDigits` and `OutOfRange` in a `Result`.

Tests and bounds:

- `packages/bank-sync/test/wise-live.test.ts`: "reads every observed Wise display amount as exact minor units", "refuses display text it cannot read exactly", "reads back any amount Wise could display, in either direction", "turns balance decimals into minor units without float math".
- `packages/tax/test/tax.property.test.ts`: "round trips every generated amount through its exact decimal text" (seeded loop over a fixed case count) and "draws the safe-integer edge and one minor unit past it" (every listed currency at the edge).

Limit: `decimalToMinorUnits` also accepts a `number`. A number has already passed through floating point before this function sees it, so the no-drift promise holds for string input only.

### 2. Idempotent deduplication and sync retry convergence

Promise: running a bank sync or a CSV import again, with pages reordered, repeated, or interrupted by fetch failures, converges to the same stored set with no duplicate ledger line.

Harm if broken: a line is counted twice in every total, or a retried sync drops a line.

Code covered:

- `packages/bank-sync/src/sync.ts`: `runSync`. It fetches a page, parses it, stores it, then advances the cursor. Each page is committed on its own, so a failure on a later page keeps the earlier pages. The promise is convergence on rerun, not all-or-nothing per sync.
- `packages/bank-sync/src/memory-store.ts`: `lineKey`, `addLines` and `makeMemoryBankLineStore`, which skip a line whose key is already stored.
- `packages/bank-import/src/fingerprint.ts`: `fingerprintLine`, SHA-256 over the parsed fields of one CSV line.
- `packages/bank-import/src/ledger-memory.ts`: `memoryImportLedgerLayer`, keyed by profile, account and fingerprint.
- `packages/bank-import/src/import-machine.ts`: `importMachine` and `runImportMachine`.
- `packages/database/src/schema/d1.ts`: the `transactions_account_external_idx` unique index on provider account and external id, the database guard behind the fingerprint.

Tests and bounds:

- `packages/bank-sync/test/bank-sync.property.test.ts`: "stores every line exactly once across order, paging, repeats and fetch failures" (fixed seed, 1 to 12 lines per scenario, up to two failures before success) and "keeps an exact bigint total per currency and adds nothing on a rerun".
- `packages/bank-import/test/import.property.test.ts`: "importing a generated file is idempotent over 500 seeded files".
- `packages/bank-sync/test/bank-sync.test.ts`: "never skips a line when a later page fails to store", "serves a repeated page without doubling a line or a total", and "reports the step, reason and attempts when the store never accepts" (example tests with a failing store).
- `packages/bank-import/test/bank-import.test.ts`: "adds nothing when the same file is imported again" and "adds nothing when the same lines arrive reordered, repeated, and semicolon separated".
- `packages/bank-import/test/d1.test.ts`: one example, "lists bank import targets and records CSV rows idempotently into D1 transactions". This is the only test that touches the unique index; the generated runs use the memory stores.

### 3. Largest-remainder share conservation and flow accounting

Promise: the shares of a non-zero total add up to exactly 10000 basis points, an all-zero total gives every row a zero share, and every flow total equals the sum of its parts.

Harm if broken: a category chart shows 99.99% or 100.01%, or a dashboard total disagrees with its own breakdown.

Code covered:

- `packages/reporting/src/shares.ts`: `allocateShares`. Each row gets the integer quotient of its share of 10000, and the leftover basis points go one at a time to the rows with the largest remainder, ties broken by size and then by key.
- `packages/reporting/src/flows.ts`: `flowsOf`, `totalsOf`, `spendByCurrency` and `dailySpend`.
- `packages/reporting/src/categories.ts`: `categoryRowsOf`, `rolledSpendOf` and `spendSplitOf`.

Tests and bounds (seeded generator loops unless marked as an example):

- `packages/reporting/test/sums.test.ts`: "totals keep every unit, and each part adds up to its side and the net", "shares always add up to one hundred percent of a non-zero total", "a share of an all-zero total is zero, and a negative row keeps a negative share" (example), "a total that leaves the safe integer range is refused instead of rounded" (example), "the daily chart is dense, in order, and adds up to the period's spend".
- `packages/reporting/test/categories.test.ts`: "every root category's share of a non-zero spend adds up to one hundred percent", "a parent carries its children's spend, and the roots add up to the whole spend", "personal, business, mixed and uncategorised spend split the whole spend".

### 4. Finite lifecycle transitions write only after their source answers

Promise: each stage writes only after its own source answered and every earlier stage finished cleanly. A failure moves the machine to `failed` without running that stage's write or any later one.

Harm if broken: a failed import, tax sync, or price refresh leaves a half-written set that later reads treat as complete.

Code covered:

- `packages/bank-import/src/import-machine.ts`: `importMachine` runs `reading`, then `fingerprinting`, then `recording`; each `onError` goes to `failed`, so `recordLines` never runs after a read or fingerprint failure.
- `packages/tax/src/sync-machine.ts`: `syncTaxDuesMachine` runs `fetching`, then `recording`; `recordDues` replaces one tax profile's set only after `fetchDues` succeeds.
- `packages/market/src/refresh.ts`: `marketRefreshMachine` runs `refreshingRates`, then `refreshingPrices`. This is two stages, each with its own write: `refreshRatesForDay` saves the day's rates once the rate source answers, and `refreshPricesForDay` saves prices only after every quote passes the currency check. A price failure therefore keeps that day's complete rates and writes no price.

Tests:

- `packages/tax/test/tax.service.test.ts`: "fails a sync by name when the books tool is unavailable" (asserts the stored dues stay empty).
- `packages/tax/test/tax.property.test.ts`: "replaces the stored dues with exactly the books tool's set over 600 seeded payloads".
- `packages/market/test/demo-refresh.test.ts`: "refuses a price in another currency and leaves the book alone".
- `packages/market/test/rates.property.test.ts`: "fetches a day once, keeps it, merges wider asks, and never overwrites an older day".
- `packages/bank-import/test/bank-import.test.ts`: "names an empty file", "names a header that is not the demo header", "names a header with no rows under it", "refuses an account the profile does not hold". These check the failure name. They do not all assert that the ledger is unchanged.

This is not an exhaustive state-space search. The import machine has five states and the tax and market machines four each, counting `done` and `failed`, and the check is that the tests above drive the failure edges named here.

### 5. Authorization boundary

Promise: reading a profile needs a membership in that profile; writing needs the `owner` role. A viewer may read and is refused every write. A person with no membership is refused both.

Harm if broken: one household's money is visible to, or editable by, someone outside it.

Code covered:

- `packages/access/src/authorize.ts`: `authorize` (fails `Forbidden` with reason `notMember` or `notOwner`) and `authorizeServiceCall` (fails `Forbidden` with reason `serviceToken` for a contract outside the allow-list).

Tests:

- `packages/access/test/access.test.ts`: `it.effect.prop` "a member of one profile is Forbidden on another" (FastCheck-generated profile names) and "a bootstrapped profile keeps an owner and stays closed through any grant and revoke sequence" (generated step sequences). Example tests "a viewer reads but cannot write" and "an owner writes".

## Scope

Covered:

- The functions named above, run as shipped, over the generated inputs each test draws: fixed seeds and case counts for the loops, FastCheck defaults for `it.effect.prop`.
- Bank providers, books tools, rate and price sources are fakes or recorded responses; transport is mocked at the port.

Not covered:

- Real bank, Wise, FreeAgent, rate or price API behaviour: outages, rate limits, and response shapes the recorded fixtures do not hold.
- Cloudflare D1 runtime behaviour beyond the one D1 example test, including concurrent writers and partial batch commits.
- A store failure in the middle of a bank-import write; no test injects one. Bank-sync store failures are covered only by the example tests named under invariant 2.
- `decimalToMinorUnits` called with a JavaScript `number`.
- Inputs past the generator bounds; a pass is a pass over those bounds, not a proof for every input.

## How to run

Never on this VPS. Two ways, both on GitHub-hosted runners:

1. Push to `main` (this repo ships on the `fast` lane, with no pull requests) and read the `CI` workflow in `.github/workflows/ci.yml`. Its `pnpm turbo run check test build` step runs every test named here.
2. In a CI runner shell only, run the covered packages alone:

```sh
pnpm turbo run test --filter=@pecunia/bank-sync --filter=@pecunia/bank-import --filter=@pecunia/reporting --filter=@pecunia/tax --filter=@pecunia/access --filter=@pecunia/market
```

A red test named in this skill is a real finding until shown otherwise. Read its failure: a seeded loop reproduces the same case on every run, so the assertion message and the loop index locate it, and `it.effect.prop` prints the shrunk counterexample. Retell it as steps in the code's words, for example "page 2 arrived twice and `storeLines` stored line 7 twice". Do not widen a bound, drop a case, or weaken an assertion to make it pass. If the test itself is wrong (it expects behaviour the product never promised), fix the test and say why in the commit.

## Mutation check

A check never seen failing proves nothing. For each invariant, make the scratch defect below on a throwaway branch, run CI there (push the branch, then start the `CI` workflow on it with `workflow_dispatch`), confirm the named test goes red, then delete the branch. Never push a scratch defect to `main`.

1. Money parsing: in `packages/tax/src/amount.ts`, replace the `BigInt` built from the joined digits in `parseDecimalAmount` with `BigInt(Math.round(Number(text) * 10 ** exponent))`. Expect "round trips every generated amount through its exact decimal text" or "draws the safe-integer edge and one minor unit past it" to fail.
2. Deduplication: in `packages/bank-sync/src/memory-store.ts`, replace the `has(key)` branch in `addLines` (the helper behind `storeLines`) so every line is pushed and counted as inserted, even when its key is already stored. Expect "stores every line exactly once across order, paging, repeats and fetch failures" to fail.
3. Share conservation: in `packages/reporting/src/shares.ts`, set the leftover in `allocateShares` to `0n` so no remainder is handed out. Expect "shares always add up to one hundred percent of a non-zero total" to fail.
4. Lifecycle writes: in `packages/market/src/refresh.ts`, delete the block in `refreshPricesForDay` that fails `HoldingPriceRejected` when a quote's currency differs from the holding's, so the foreign price reaches `savePrices`. Expect "refuses a price in another currency and leaves the book alone" to fail.
5. Authorization: in `packages/access/src/authorize.ts`, delete the `notOwner` check. Expect "a viewer reads but cannot write" to fail.

If a mutation does not turn its test red, the check is weaker than this skill claims. Strengthen the test, not the mutation, and record the change here.

Status at the sync commit: these mutations are written down but have not been run. Run them on the next CI-capable pass and record the result below.

## Coverage record

Sync commit: `cec5e14`. At that commit the descriptions above were read against the code.

Covered source files:

- `packages/bank-sync/src/wise-live.ts`
- `packages/bank-sync/src/sync.ts`
- `packages/bank-sync/src/memory-store.ts`
- `packages/bank-import/src/import-machine.ts`
- `packages/bank-import/src/fingerprint.ts`
- `packages/bank-import/src/ledger-memory.ts`
- `packages/database/src/schema/d1.ts`
- `packages/tax/src/amount.ts`
- `packages/tax/src/sync-machine.ts`
- `packages/market/src/refresh.ts`
- `packages/reporting/src/shares.ts`
- `packages/reporting/src/flows.ts`
- `packages/reporting/src/categories.ts`
- `packages/access/src/authorize.ts`

Checking tests:

- `packages/bank-sync/test/wise-live.test.ts`
- `packages/bank-sync/test/bank-sync.property.test.ts`
- `packages/bank-import/test/import.property.test.ts`
- `packages/bank-import/test/bank-import.test.ts`
- `packages/bank-import/test/d1.test.ts`
- `packages/tax/test/tax.property.test.ts`
- `packages/tax/test/tax.service.test.ts`
- `packages/market/test/demo-refresh.test.ts`
- `packages/market/test/rates.property.test.ts`
- `packages/reporting/test/sums.test.ts`
- `packages/reporting/test/categories.test.ts`
- `packages/access/test/access.test.ts`

To see whether the record has drifted, list the covered files changed since the sync commit:

```sh
git diff --stat cec5e14..HEAD -- packages/bank-sync/src packages/bank-import/src packages/database/src/schema packages/tax/src packages/market/src packages/reporting/src packages/access/src
```

When a covered file changed, run `/maintain-formal-verification-skill`: reread the changed functions, update the invariant text, tests and mutations here, confirm CI is green, and only then move the sync commit forward to the commit you checked.
