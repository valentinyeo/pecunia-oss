import { Clock, Effect, Option, Schema } from "effect";

const SNAPSHOT_PREFIX = "pecunia.snapshot.v1:";

const STALE_FOR_MS = 86_400_000;

const REFRESH_AFTER_MS = 20_000;

const MAX_SNAPSHOT_CHARS = 1_000_000;

const StoredSnapshotSchema = Schema.Struct({
  payload: Schema.String,
  savedAt: Schema.Finite,
  tags: Schema.Array(Schema.String),
});

type StoredSnapshot = typeof StoredSnapshotSchema.Type;

const decodeStoredSnapshot = Schema.decodeOption(
  Schema.fromJsonString(StoredSnapshotSchema)
);

const invalidatedAtByTag = new Map<string, number>();

type SnapshotSchema = Schema.Top & {
  readonly DecodingServices: never;
  readonly EncodingServices: never;
};

const storageOf = (): Option.Option<Storage> => {
  try {
    return globalThis.localStorage === undefined
      ? Option.none()
      : Option.some(globalThis.localStorage);
  } catch {
    return Option.none();
  }
};

const readRaw = (storage: Storage, key: string): string | null => {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
};

const removeKey = (storage: Storage, key: string): boolean => {
  try {
    storage.removeItem(key);

    return true;
  } catch {
    return false;
  }
};

const setKey = (storage: Storage, key: string, text: string): boolean => {
  try {
    storage.setItem(key, text);

    return true;
  } catch {
    return false;
  }
};

const snapshotKeysOf = (storage: Storage): readonly string[] => {
  const keys: string[] = [];

  try {
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);

      if (key?.startsWith(SNAPSHOT_PREFIX) === true) {
        keys.push(key);
      }
    }
  } catch {
    return keys;
  }

  return keys;
};

const storedSnapshotOf = (
  storage: Storage,
  key: string
): Option.Option<StoredSnapshot> =>
  Option.fromNullishOr(readRaw(storage, key)).pipe(
    Option.flatMap(decodeStoredSnapshot)
  );

const evictOldestHalf = (storage: Storage): number => {
  const entries = snapshotKeysOf(storage)
    .map((key) => ({
      key,
      savedAt: Option.match(storedSnapshotOf(storage, key), {
        onNone: () => 0,
        onSome: (entry) => entry.savedAt,
      }),
    }))
    .toSorted((left, right) => left.savedAt - right.savedAt);

  const oldest = entries.slice(0, Math.max(1, Math.ceil(entries.length / 2)));

  for (const entry of oldest) {
    removeKey(storage, entry.key);
  }

  return oldest.length;
};

const persistSnapshot = (key: string, snapshot: StoredSnapshot): boolean =>
  Option.match(storageOf(), {
    onNone: () => false,
    onSome: (storage) => {
      const storageKey = `${SNAPSHOT_PREFIX}${key}`;

      const text = JSON.stringify(snapshot);

      if (text.length > MAX_SNAPSHOT_CHARS) {
        removeKey(storage, storageKey);

        return false;
      }

      if (setKey(storage, storageKey, text)) {
        return true;
      }

      evictOldestHalf(storage);

      return setKey(storage, storageKey, text);
    },
  });

const invalidatedSince = (
  tags: readonly string[],
  startedAt: number
): boolean =>
  tags.some(
    (tag) =>
      (invalidatedAtByTag.get(tag) ?? Number.NEGATIVE_INFINITY) >= startedAt
  );

const readSnapshot = (key: string): Option.Option<StoredSnapshot> =>
  storageOf().pipe(
    Option.flatMap((storage) =>
      storedSnapshotOf(storage, `${SNAPSHOT_PREFIX}${key}`)
    )
  );

const sharesTag = (entry: StoredSnapshot, tags: ReadonlySet<string>): boolean =>
  entry.tags.some((tag) => tags.has(tag));

const dropTaggedSnapshots = (tags: readonly string[], now: number): number => {
  for (const tag of tags) {
    invalidatedAtByTag.set(tag, now);
  }

  return Option.match(storageOf(), {
    onNone: () => 0,
    onSome: (storage) => {
      const wanted = new Set(tags);

      const doomed = snapshotKeysOf(storage).flatMap((key) =>
        Option.match(storedSnapshotOf(storage, key), {
          onNone: () => [key],
          onSome: (entry) => (sharesTag(entry, wanted) ? [key] : []),
        })
      );

      for (const key of doomed) {
        removeKey(storage, key);
      }

      return doomed.length;
    },
  });
};

export const invalidateSnapshotTags = (
  tags: readonly string[]
): Effect.Effect<void> =>
  Clock.currentTimeMillis.pipe(
    Effect.flatMap((now) => Effect.sync(() => dropTaggedSnapshots(tags, now))),
    Effect.asVoid
  );

export const cachedRead = <S extends SnapshotSchema, E>(options: {
  readonly key: string;
  readonly load: () => Effect.Effect<S["Type"], E>;
  readonly schema: S;
  readonly tags: readonly string[];
}): Effect.Effect<S["Type"], E> => {
  if (Option.isNone(storageOf())) {
    return options.load();
  }

  const jsonSchema = Schema.fromJsonString(options.schema);

  const decodeValue = Schema.decodeOption(jsonSchema);

  const encodeValue = Schema.encodeOption(jsonSchema);

  const loadAndStore = Effect.gen(function* loadSnapshot() {
    const startedAt = yield* Clock.currentTimeMillis;

    const fresh = yield* options.load();

    yield* Effect.sync(() =>
      invalidatedSince(options.tags, startedAt)
        ? false
        : Option.match(encodeValue(fresh), {
            onNone: () => false,
            onSome: (payload) =>
              persistSnapshot(options.key, {
                payload,
                savedAt: startedAt,
                tags: options.tags,
              }),
          })
    );

    return fresh;
  });

  return Effect.gen(function* readCachedSnapshot() {
    const now = yield* Clock.currentTimeMillis;

    const stored = yield* Effect.sync(() => readSnapshot(options.key));

    const cached = stored.pipe(
      Option.flatMap((entry) => {
        const age = now - entry.savedAt;

        return age >= 0 && age < STALE_FOR_MS
          ? decodeValue(entry.payload).pipe(
              Option.map((value) => ({ age, value }))
            )
          : Option.none();
      })
    );

    if (Option.isNone(cached)) {
      return yield* loadAndStore;
    }

    if (cached.value.age >= REFRESH_AFTER_MS) {
      yield* loadAndStore.pipe(Effect.ignore, Effect.forkDetach);
    }

    return cached.value.value;
  });
};
