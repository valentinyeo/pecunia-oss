import { Command } from "@effect/ui";
import { Effect, Schema, Stream } from "effect";

export type UrlParamUpdates = Readonly<
  Record<string, string | null | undefined>
>;

export interface ProfileIdentity {
  readonly id: string;
  readonly name: string;
}

const isBlank = (
  value: string | null | undefined
): value is "" | null | undefined =>
  value === undefined || value === null || value.length === 0;

export const readSearchParams = (): URLSearchParams => {
  try {
    if (globalThis.location === undefined) {
      return new URLSearchParams();
    }

    return new URLSearchParams(globalThis.location.search);
  } catch {
    return new URLSearchParams();
  }
};

export const withUrlParams = (
  href: string,
  updates: UrlParamUpdates
): string => {
  const url = new URL(href);

  for (const [key, value] of Object.entries(updates)) {
    if (isBlank(value)) {
      url.searchParams.delete(key);
    } else {
      url.searchParams.set(key, value);
    }
  }

  return url.href;
};

type HistoryWrite = "pushState" | "replaceState";

const writeUrlParams = (
  updates: UrlParamUpdates,
  write: HistoryWrite
): boolean => {
  try {
    if (globalThis.location === undefined || globalThis.history === undefined) {
      return false;
    }

    const current = globalThis.location.href;
    const next = withUrlParams(current, updates);

    if (next === current) {
      return false;
    }

    globalThis.history[write](globalThis.history.state, "", next);

    return true;
  } catch {
    return false;
  }
};

export const patchUrlParams = (updates: UrlParamUpdates): boolean =>
  writeUrlParams(updates, "replaceState");

export const pushUrlParamsNow = (updates: UrlParamUpdates): boolean =>
  writeUrlParams(updates, "pushState");

export const poppedUrlSearches = (): Stream.Stream<string> => {
  const target = globalThis.window;

  if (target === undefined) {
    return Stream.empty;
  }

  return Stream.fromEventListener<PopStateEvent>(target, "popstate").pipe(
    Stream.map(() => globalThis.location.search)
  );
};

const ReplaceUrlParams = Command.make(
  "ReplaceUrlParams",
  {
    args: {
      params: Schema.Record(Schema.String, Schema.NullOr(Schema.String)),
    },
  },
  ({ params }) => Effect.sync(() => patchUrlParams(params))
);

export const replaceUrlParams = (
  params: Readonly<Record<string, string | null>>
) => ReplaceUrlParams.make({ params }).pipe(Command.asNoop);

export const profileSwitchUrlParams = {
  category: null,
  history: null,
  line: null,
  vendor: null,
};

const PushUrlParams = Command.make(
  "PushUrlParams",
  {
    args: {
      params: Schema.Record(Schema.String, Schema.NullOr(Schema.String)),
    },
  },
  ({ params }) => Effect.sync(() => pushUrlParamsNow(params))
);

export const pushUrlParams = (
  params: Readonly<Record<string, string | null>>
) => PushUrlParams.make({ params }).pipe(Command.asNoop);

export const profileSlugOf = (name: string): string =>
  name
    .trim()
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .replaceAll(/^-|-$/gu, "");

export const matchProfileParam = (
  profiles: readonly ProfileIdentity[],
  raw: string | null
): string | null => {
  const wanted = raw?.trim() ?? "";

  if (wanted.length === 0) {
    return null;
  }

  const byId = profiles.find((profile) => profile.id === wanted);

  if (byId !== undefined) {
    return byId.id;
  }

  const slug = wanted.toLowerCase();

  return (
    profiles.find((profile) => profileSlugOf(profile.name) === slug)?.id ?? null
  );
};

export const profileParamOf = (
  profiles: readonly ProfileIdentity[],
  profileId: string
): string | null => {
  const profile = profiles.find((candidate) => candidate.id === profileId);

  if (profile === undefined) {
    return null;
  }

  const slug = profileSlugOf(profile.name);

  const ambiguous = profiles.some(
    (other) =>
      other.id === slug ||
      (other.id !== profile.id && profileSlugOf(other.name) === slug)
  );

  return slug.length === 0 || ambiguous ? profile.id : slug;
};

export const hrefWithProfile = (
  path: string,
  profileParam: string | null
): string =>
  isBlank(profileParam)
    ? path
    : `${path}?profile=${encodeURIComponent(profileParam)}`;
