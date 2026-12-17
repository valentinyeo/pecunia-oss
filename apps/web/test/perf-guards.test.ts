import { NodeFileSystem, NodePath } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { Deferred, Effect, FileSystem, Layer, Path, Ref, Schema } from "effect";
import { TestClock } from "effect/testing";
import { vi } from "vitest";

import {
  cachedRead,
  invalidateSnapshotTags,
} from "../src/client/pecunia-ui/snapshot-cache.js";
import { readRpcTags } from "../src/rpc-read-tags.js";

const WranglerLiveConfigSchema = Schema.Struct({
  assets: Schema.Struct({
    run_worker_first: Schema.Array(Schema.String),
  }),
});

const SnapshotEntrySchema = Schema.Struct({
  count: Schema.Int,
});

const HOUR_MS = 3_600_000;

const BASE_TIME_MS = 1_000_000;

const primaryScreenReadRpcTags = [
  "readSetup",
  "readControlRoom",
  "readDashboard",
  "readFixedCosts",
  "readSpending",
  "readCategories",
  "readIncome",
  "listMonths",
  "listBankLines",
  "listSubscriptions",
  "readInvestmentPortfolio",
  "countInvoiceCoverage",
  "listInvoiceStatus",
  "matchInvoices",
  "readCategorizationStudio",
] as const;

const stripJsonc = (text: string): string =>
  text.replaceAll(/^\s*\/\/.*$/gmu, "").replaceAll(/,(?=\s*[}\]])/gu, "");

const makeMemoryStorage = (): Storage => {
  const store = new Map<string, string>();

  return {
    clear: () => {
      store.clear();
    },
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => [...store.keys()][index] ?? null,
    get length() {
      return store.size;
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  };
};

const withMemoryStorage = <A, E, R>(
  run: (storage: Storage) => Effect.Effect<A, E, R>
): Effect.Effect<A, E, R> => {
  const storage = makeMemoryStorage();

  return Effect.sync(() => {
    vi.stubGlobal("localStorage", storage);
  }).pipe(
    Effect.flatMap(() => run(storage)),
    Effect.ensuring(
      Effect.sync(() => {
        vi.unstubAllGlobals();
      })
    )
  );
};

it.layer(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer))(
  "immutable hashed assets guard",
  (test) => {
    test.effect(
      "keeps /assets/* in wrangler.live.jsonc assets.run_worker_first",
      () =>
        Effect.gen(function* checkWranglerRunWorkerFirst() {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;

          const configPath = yield* path.fromFileUrl(
            new URL("../wrangler.live.jsonc", import.meta.url)
          );

          const raw = yield* fs.readFileString(configPath);

          const config = yield* Schema.decodeUnknownEffect(
            Schema.fromJsonString(WranglerLiveConfigSchema)
          )(stripJsonc(raw));

          expect(config.assets.run_worker_first).toContain("/assets/*");
        })
    );
  }
);

describe("edge read-cache coverage guard", () => {
  it("covers every primary screen read RPC in readRpcTags", () => {
    for (const tag of primaryScreenReadRpcTags) {
      expect(readRpcTags.has(tag)).toBe(true);
    }
  });
});

describe("browser SWR snapshot cache guard", () => {
  it.effect(
    "serves 23-hour-old snapshots, fires onFresh only on changes, and prevents refetch loops",
    () =>
      withMemoryStorage(() =>
        Effect.gen(function* checkSwrRefresh() {
          yield* TestClock.setTime(BASE_TIME_MS);
          const serverValue = yield* Ref.make({ count: 1 });
          const calls = yield* Ref.make(0);
          const freshCount = yield* Ref.make(0);
          const unchangedLoaded = yield* Deferred.make<boolean>();
          const changedNotified = yield* Deferred.make<boolean>();

          const read = () =>
            cachedRead({
              key: "perf-guard:swr-loop",
              load: () =>
                Effect.gen(function* loadEntry() {
                  const call = yield* Ref.updateAndGet(calls, (n) => n + 1);
                  const current = yield* Ref.get(serverValue);

                  if (call === 2) {
                    yield* Deferred.succeed(unchangedLoaded, true);
                  }

                  return current;
                }),
              onFresh: () =>
                Ref.update(freshCount, (count) => count + 1).pipe(
                  Effect.andThen(Deferred.succeed(changedNotified, true)),
                  Effect.asVoid
                ),
              schema: SnapshotEntrySchema,
              tags: ["perf-guard:swr-loop"],
            });

          expect(yield* read()).toStrictEqual({ count: 1 });
          expect(yield* Ref.get(calls)).toBe(1);
          expect(yield* Ref.get(freshCount)).toBe(0);

          yield* TestClock.setTime(BASE_TIME_MS + 23 * HOUR_MS);
          expect(yield* read()).toStrictEqual({ count: 1 });
          yield* Deferred.await(unchangedLoaded);
          yield* Effect.yieldNow;
          yield* Effect.yieldNow;
          expect(yield* Ref.get(calls)).toBe(2);
          expect(yield* Ref.get(freshCount)).toBe(0);

          yield* Ref.set(serverValue, { count: 2 });
          yield* TestClock.setTime(BASE_TIME_MS + 46 * HOUR_MS);
          expect(yield* read()).toStrictEqual({ count: 1 });
          yield* Deferred.await(changedNotified);
          expect(yield* Ref.get(calls)).toBe(3);
          expect(yield* Ref.get(freshCount)).toBe(1);

          expect(yield* read()).toStrictEqual({ count: 2 });
          yield* Effect.yieldNow;
          expect(yield* Ref.get(calls)).toBe(3);
          expect(yield* Ref.get(freshCount)).toBe(1);
        })
      )
  );

  it.effect(
    "clears tagged snapshots and blocks older in-flight loads after invalidation",
    () =>
      withMemoryStorage((storage) =>
        Effect.gen(function* checkInvalidationGuard() {
          yield* TestClock.setTime(BASE_TIME_MS);
          const calls = yield* Ref.make(0);
          const freshCount = yield* Ref.make(0);
          const entered = yield* Deferred.make<boolean>();
          const release = yield* Deferred.make<boolean>();

          const read = () =>
            cachedRead({
              key: "perf-guard:invalidation",
              load: () =>
                Effect.gen(function* loadInvalidatedEntry() {
                  const call = yield* Ref.updateAndGet(calls, (n) => n + 1);

                  if (call === 2) {
                    yield* Deferred.succeed(entered, true);
                    yield* Deferred.await(release);

                    return { count: 99 };
                  }

                  return call === 1 ? { count: 1 } : { count: 100 };
                }),
              onFresh: () => Ref.update(freshCount, (count) => count + 1),
              schema: SnapshotEntrySchema,
              tags: ["perf-guard:invalidation"],
            });

          expect(yield* read()).toStrictEqual({ count: 1 });
          expect(storage.length).toBe(1);

          yield* TestClock.setTime(BASE_TIME_MS + 60_000);
          expect(yield* read()).toStrictEqual({ count: 1 });
          yield* Deferred.await(entered);

          yield* TestClock.setTime(BASE_TIME_MS + 61_000);
          yield* invalidateSnapshotTags(["perf-guard:invalidation"]);
          expect(storage.length).toBe(0);

          yield* Deferred.succeed(release, true);
          yield* Effect.yieldNow;
          yield* Effect.yieldNow;
          expect(storage.length).toBe(0);
          expect(yield* Ref.get(freshCount)).toBe(0);

          yield* TestClock.setTime(BASE_TIME_MS + 62_000);
          expect(yield* read()).toStrictEqual({ count: 100 });
          expect(yield* Ref.get(calls)).toBe(3);
          expect(storage.length).toBe(1);
        })
      )
  );
});
