import { Command } from "@effect/ui";
import { Effect, Option, Schema, Stream } from "effect";

export const ThemePreferenceSchema = Schema.Literals([
  "system",
  "light",
  "dark",
]);

export type ThemePreference = typeof ThemePreferenceSchema.Type;

export const ResolvedThemeSchema = Schema.Literals(["light", "dark"]);

export type ResolvedTheme = typeof ResolvedThemeSchema.Type;

export const THEME_STORAGE_KEY = "pecunia.theme.v1";

export const THEME_CHANGE_EVENT = "pecunia:theme-change";

export const SYSTEM_DARK_QUERY = "(prefers-color-scheme: dark)";

export const themePreferences: readonly {
  readonly id: ThemePreference;
  readonly label: string;
}[] = [
  { id: "system", label: "System" },
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
];

export const decodeThemePreference = Schema.decodeUnknownOption(
  ThemePreferenceSchema
);

export const themePreferenceOf = (stored: string | null): ThemePreference =>
  Option.getOrElse(
    decodeThemePreference(stored),
    (): ThemePreference => "system"
  );

export const resolveTheme = (
  preference: ThemePreference,
  systemDark: boolean
): ResolvedTheme => {
  if (preference !== "system") {
    return preference;
  }

  return systemDark ? "dark" : "light";
};

export const readStoredThemePreference = (): ThemePreference => {
  try {
    if (globalThis.localStorage === undefined) {
      return "system";
    }

    return themePreferenceOf(
      globalThis.localStorage.getItem(THEME_STORAGE_KEY)
    );
  } catch {
    return "system";
  }
};

export const readSystemDark = (): boolean => {
  try {
    if (globalThis.matchMedia === undefined) {
      return false;
    }

    return globalThis.matchMedia(SYSTEM_DARK_QUERY).matches;
  } catch {
    return false;
  }
};

const storeThemePreference = (preference: ThemePreference): boolean => {
  try {
    if (globalThis.localStorage === undefined) {
      return false;
    }

    globalThis.localStorage.setItem(THEME_STORAGE_KEY, preference);

    return true;
  } catch {
    return false;
  }
};

const announceThemePreference = (preference: ThemePreference): boolean => {
  try {
    if (globalThis.document === undefined) {
      return false;
    }

    return globalThis.document.dispatchEvent(
      new CustomEvent(THEME_CHANGE_EVENT, { detail: preference })
    );
  } catch {
    return false;
  }
};

export const writeStoredThemePreference = (
  preference: ThemePreference
): ThemePreference => {
  storeThemePreference(preference);
  announceThemePreference(preference);

  return preference;
};

export const storedThemeChanges = (
  key: string
): Stream.Stream<ThemePreference> =>
  globalThis.window === undefined
    ? Stream.empty
    : Stream.fromEventListener<StorageEvent>(globalThis.window, "storage").pipe(
        Stream.filter((event) => event.key === key || event.key === null),
        Stream.map((event) => themePreferenceOf(event.newValue))
      );

const SaveThemePreference = Command.make(
  "SaveThemePreference",
  {
    args: {
      preference: ThemePreferenceSchema,
    },
  },
  ({ preference }) => Effect.sync(() => writeStoredThemePreference(preference))
);

export const saveThemePreference = (preference: ThemePreference) =>
  SaveThemePreference.make({ preference }).pipe(Command.asNoop);
