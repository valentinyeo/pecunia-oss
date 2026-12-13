import { describe, expect, it } from "@effect/vitest";
import { Option, Schema } from "effect";
import * as Arbitrary from "effect/Arbitrary";
import { afterEach, vi } from "vitest";

import {
  readStoredThemePreference,
  resolveTheme,
  THEME_CHANGE_EVENT,
  THEME_STORAGE_KEY,
  ThemePreferenceSchema,
  writeStoredThemePreference,
} from "../src/client/pecunia-ui/theme.js";

const stubStorage = (entries: Readonly<Record<string, string>>) => {
  const store = new Map(Object.entries(entries));

  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  });

  return store;
};

const stubDocument = () => {
  const announced: CustomEvent<unknown>[] = [];

  vi.stubGlobal("document", {
    dispatchEvent: (event: Event) => {
      if (event instanceof CustomEvent) {
        announced.push(event);
      }

      return true;
    },
  });

  return announced;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("resolving the theme a screen paints", () => {
  it.prop(
    "an explicit Light or Dark choice wins over the device setting",
    {
      preference: Arbitrary.schema(Schema.Literals(["light", "dark"])),
      systemDark: Arbitrary.schema(Schema.Boolean),
    },
    ({ preference, systemDark }) => {
      expect(resolveTheme(preference, systemDark)).toBe(preference);
    }
  );

  it("System follows the device, so a dark phone opens Pecunia dark", () => {
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
  });
});

describe("remembering the theme across reloads and new tabs", () => {
  it("starts on System when nothing was saved, so the device decides", () => {
    stubStorage({});

    expect(readStoredThemePreference()).toBe("system");
  });

  it("starts on System when the browser has no storage, as on the server", () => {
    vi.stubGlobal("localStorage", Option.getOrUndefined(Option.none()));

    expect(readStoredThemePreference()).toBe("system");
  });

  it("starts on System when storage refuses to be read, as in private mode", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("SecurityError");
      },
    });

    expect(readStoredThemePreference()).toBe("system");
  });

  it("ignores a stored value it does not know, so a bad value never breaks the shell", () => {
    for (const stored of ["Dark", " dark", "", "auto", '{"theme":"dark"}']) {
      stubStorage({ [THEME_STORAGE_KEY]: stored });

      expect(readStoredThemePreference()).toBe("system");
    }
  });

  it.prop(
    "a saved choice reads back unchanged in the next tab",
    { preference: Arbitrary.schema(ThemePreferenceSchema) },
    ({ preference }) => {
      const store = stubStorage({});
      stubDocument();

      expect(writeStoredThemePreference(preference)).toBe(preference);
      expect(store.get(THEME_STORAGE_KEY)).toBe(preference);
      expect(readStoredThemePreference()).toBe(preference);
    }
  );

  it("announces a saved choice so the open app repaints without a reload", () => {
    stubStorage({});
    const announced = stubDocument();

    writeStoredThemePreference("dark");

    expect(announced.map((event) => [event.type, event.detail])).toEqual([
      [THEME_CHANGE_EVENT, "dark"],
    ]);
  });
});
