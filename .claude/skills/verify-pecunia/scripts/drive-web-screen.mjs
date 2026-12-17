#!/usr/bin/env node
import { mkdirSync } from "node:fs";
import nodePath from "node:path";

import { withPage } from "./lib/browser.mjs";
import { observe } from "./lib/observation.mjs";

const fence = (message) => {
  process.stderr.write(`${message}\n`);
  process.exit(2);
};

const argumentsOf = (argv) => {
  const values = new Map();

  for (let index = 0; index < argv.length; index += 2) {
    if (argv[index]?.startsWith("--") !== true) {
      fence(`drive-web-screen does not know the argument ${argv[index]}`);
    }

    values.set(argv[index].slice(2), argv[index + 1]);
  }

  return values;
};

const WAIT = { timeout: 30_000 };

const centsOf = (amount) => {
  const digits = amount.replaceAll(/[^0-9.]/gu, "");

  if (digits === "") {
    return Number.NaN;
  }

  const cents = Math.round(Number(digits) * 100);

  return String(amount).trim().startsWith("-") ? -cents : cents;
};

const settle = (page) => page.waitForTimeout(400);

const hydrated = async (page) => {
  await page.waitForFunction(
    () => {
      const text = document.querySelector("main")?.textContent ?? "";

      return text.trim().length > 0 && !text.includes("Loading");
    },
    undefined,
    WAIT
  );
  await settle(page);
};

const waitForText = (page, text) =>
  page.waitForFunction(
    (wanted) =>
      (document.querySelector("main")?.textContent ?? "").includes(wanted),
    text,
    WAIT
  );

const bodyRowCount = (page) => page.locator("main table tbody tr").count();

const waitForBodyRows = async (page, count) => {
  await page.waitForFunction(
    (wanted) =>
      document.querySelectorAll("main table tbody tr").length === wanted,
    count,
    WAIT
  );

  return bodyRowCount(page);
};

const tableRows = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("main table")].map((table) =>
      [...table.querySelectorAll("tr")].map((row) =>
        [...row.querySelectorAll("th, td")].map((cell) =>
          // oxlint-disable-next-line unicorn/prefer-dom-node-text-content -- a cell's rendered text keeps two elements inside one cell apart; `textContent` glues them together with no space.
          (cell.innerText ?? "").replaceAll(/\s+/gu, " ").trim()
        )
      )
    )
  );

const buttonNamed = (page, name) =>
  page.getByRole("button", { exact: true, name });

const showAllTime = async (page, fullBookText) => {
  await buttonNamed(page, "All time").click();
  await waitForText(page, fullBookText);
  await settle(page);
};

const formFields = (page, label) =>
  page.evaluate((name) => {
    const form = document.querySelector(`main form[aria-label="${name}"]`);

    return [
      ...(form?.querySelectorAll("label > span:first-child") ?? []),
    ].flatMap((span) => {
      const text = span.textContent.trim();

      return text.length > 0 ? [text] : [];
    });
  }, label);

const openForm = async (page, label) => {
  await buttonNamed(page, label).click();
  await page
    .locator(`main form[aria-label="${label}"]`)
    .waitFor({ timeout: WAIT.timeout });
  await settle(page);

  const fields = await formFields(page, label);

  return fields.length > 0 ? `${label}; ${fields[0]}` : "no form";
};

const laterScreen = (id) => async (page) => {
  const note = page.locator('main [role="note"]');

  await note.waitFor({ timeout: WAIT.timeout });

  const text = await note.textContent();

  return [observe({ id, value: (text ?? "").trim() })];
};

const subscriptionRows = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("main li")].flatMap((row) =>
      row.querySelector("button") === null
        ? []
        : [
            [...row.querySelectorAll("span")].map((span) =>
              span.textContent.trim()
            ),
          ]
    )
  );

const subscriptionTotal = (page, label) =>
  page.evaluate((wanted) => {
    const card = [...document.querySelectorAll("main li")].find(
      (row) => row.querySelector("span")?.textContent.trim() === wanted
    );

    return card?.querySelector("p")?.textContent.trim() ?? "";
  }, label);

const waitForSubscriptionRows = (page, count) =>
  page.waitForFunction(
    (wanted) =>
      [...document.querySelectorAll("main li")].filter(
        (row) => row.querySelector("button") !== null
      ).length === wanted,
    count,
    WAIT
  );

const dashboardFigures = (page) =>
  page.evaluate(() => {
    const headings = [...document.querySelectorAll("main h2")];

    const accounts = headings.find(
      (heading) => heading.textContent.trim() === "Accounts"
    )?.parentElement?.parentElement;

    const spend = headings.find(
      (heading) => heading.textContent.trim() === "Spend by category"
    )?.parentElement?.parentElement;

    const worth = [
      ...document.querySelectorAll('main [aria-label="Savings figures"] li'),
    ].find(
      (card) =>
        card.querySelector("span")?.textContent.trim() === "Total net worth"
    );

    const figures = [...(worth?.querySelectorAll("p") ?? [])].map((node) =>
      node.textContent.trim()
    );

    return {
      accountRows: [...(accounts?.querySelectorAll("ul li") ?? [])].map(
        (row) => row.querySelectorAll("span")[1]?.textContent.trim() ?? ""
      ),
      accountsTotal:
        accounts?.querySelector("h2 + span")?.textContent.trim() ?? "",
      categories: [...(spend?.querySelector("ul")?.children ?? [])].map(
        (row) => {
          const clone = row.firstElementChild?.cloneNode(true);

          if (clone instanceof Element) {
            for (const badge of clone.querySelectorAll("[data-hmrc-badge]")) {
              badge.remove();
            }
          }

          return clone?.textContent?.trim() ?? "";
        }
      ),
      netWorth: figures[0] ?? "",
      worthNote: figures[1] ?? "",
    };
  });

const reconciles = ({ accountRows, accountsTotal, netWorth, worthNote }) => {
  const split = /Cash (?<cash>\S+) · Invested (?<invested>\S+)/u.exec(
    worthNote
  );

  if (split === null || accountRows.length === 0) {
    return false;
  }

  const cash = centsOf(split.groups.cash);

  const rows = accountRows.reduce((sum, amount) => sum + centsOf(amount), 0);

  return (
    centsOf(netWorth) === cash + centsOf(split.groups.invested) &&
    centsOf(accountsTotal) === cash &&
    rows === cash
  );
};

const screens = {
  aliases: {
    path: "/app/aliases",
    drive: async (page) => {
      const tables = await tableRows(page);

      const aliases = (tables[0] ?? [])
        .slice(1)
        .filter((cells) => cells[1] !== "No aliases yet");

      const kinds = [...new Set(aliases.map((cells) => cells[1]))].toSorted(
        (left, right) => left.localeCompare(right)
      );

      const form = await openForm(page, "New alias");

      return [
        observe({
          id: "web-aliases-lists-every-alias",
          value: `${aliases.length}`,
        }),
        observe({
          id: "web-aliases-shows-the-match-kind",
          value: kinds.join(","),
        }),
        observe({ id: "web-aliases-new-alias-form-opens", value: form }),
      ];
    },
  },
  budgets: {
    path: "/app/budgets",
    drive: laterScreen("web-budgets-is-a-later-slice"),
  },
  categories: {
    path: "/app/categories",
    drive: async (page) => {
      await showAllTime(page, "€2,990.00");

      const tables = await tableRows(page);

      const heading = await page.evaluate(
        () =>
          [...document.querySelectorAll("main h2")]
            .map((node) => node.textContent.trim())
            .find((text) => text.startsWith("Spend across ")) ?? ""
      );

      const firstRow = tables[0]?.[1] ?? [];
      const managed = tables.at(-1) ?? [];

      await buttonNamed(page, "Month").click();
      await waitForText(page, "No categorised spend in this period.");
      await settle(page);

      const period = await page.evaluate(() => {
        const pressed = document.querySelector(
          'main [aria-label="Period"] [aria-pressed="true"]'
        );

        const empty = [...document.querySelectorAll("main p")].find((node) =>
          node.textContent.includes("No categorised spend")
        );

        return [pressed?.textContent.trim() ?? "", empty?.textContent ?? ""];
      });

      return [
        observe({
          id: "web-categories-spend-table",
          value: [heading, ...firstRow].join("; "),
        }),
        observe({
          id: "web-categories-period-picker",
          value: period.map((text) => text.trim()).join("; "),
        }),
        observe({
          id: "web-categories-management-lists-every-category",
          value: `${Math.max(managed.length - 1, 0)}`,
        }),
      ];
    },
  },
  dashboard: {
    path: "/app",
    drive: async (page) => {
      await showAllTime(page, "€3,289.55");

      const figures = await dashboardFigures(page);

      return [
        observe({ id: "web-dashboard-net-worth", value: figures.netWorth }),
        observe({
          id: "web-dashboard-net-worth-matches-accounts",
          value: `${reconciles(figures)}`,
        }),
        observe({
          id: "web-dashboard-spend-by-category",
          value: figures.categories.join(","),
        }),
      ];
    },
  },
  investments: {
    path: "/app/investments",
    drive: async (page) => {
      const headings = await page.evaluate(() =>
        [...document.querySelectorAll("main h2")].map((node) =>
          node.textContent.trim()
        )
      );

      const platforms = [
        ...new Set(
          headings.filter((text) =>
            ["Generic Broker", "Generic Crypto Exchange"].includes(text)
          )
        ),
      ];

      const tables = await tableRows(page);
      const rows = tables.flat();

      const bitcoin =
        rows.find((cells) => cells[0]?.includes("Demo Bitcoin") === true) ?? [];

      const texts = rows.flat();
      const priceless = texts.filter((cell) => cell === "Unpriced").length;

      return [
        observe({
          id: "web-investments-groups-holdings-by-platform",
          value: platforms.join(","),
        }),
        observe({
          id: "web-investments-shows-a-priceless-holding",
          value: `${priceless}`,
        }),
        observe({
          id: "web-investments-shows-value-and-gain",
          value: bitcoin.length > 4 ? `${bitcoin[3]} Gain ${bitcoin[4]}` : "",
        }),
      ];
    },
  },
  merchants: {
    path: "/app/merchants",
    drive: laterScreen("web-merchants-is-a-later-slice"),
  },
  review: {
    path: "/app/review",
    drive: async (page) => {
      const rows = await bodyRowCount(page);

      const counts = await page.evaluate(() =>
        [...document.querySelectorAll("main span")].flatMap((span) => {
          const text = span.textContent.trim();

          return /^(?:Needs action|Suggested|Uncategorized) \d+$/u.test(text)
            ? [text]
            : [];
        })
      );

      const first = await page.evaluate(() => {
        const select = document.querySelector("main table tbody select");

        const cell = document.querySelector(
          "main table tbody tr td:nth-child(4)"
        );

        const clone = cell?.cloneNode(true);

        if (clone instanceof Element) {
          for (const badge of clone.querySelectorAll("[data-hmrc-badge]")) {
            badge.remove();
          }
        }

        const rawChosen = select?.selectedOptions[0]?.textContent.trim() ?? "";

        return {
          chosen: rawChosen.replace(/\s+\((?:HMRC|Not HMRC)[^)]*\)$/u, ""),
          suggested: clone?.textContent?.trim() ?? "",
          title: (select?.getAttribute("aria-label") ?? "").replace(
            /^Category for /u,
            ""
          ),
        };
      });

      return [
        observe({ id: "web-review-lists-inbox-lines", value: `${rows}` }),
        observe({
          id: "web-review-shows-inbox-counts",
          value: counts.join(", "),
        }),
        observe({
          id: "web-review-suggests-categories",
          value: [first.title, first.suggested, first.chosen].join("; "),
        }),
      ];
    },
  },
  rules: {
    path: "/app/rules",
    drive: async (page) => {
      const tables = await tableRows(page);

      const rules = (tables[0] ?? [])
        .slice(1)
        .filter((cells) => cells[0] !== "No rules yet");

      const first = rules[0] ?? [];
      const form = await openForm(page, "New rule");

      return [
        observe({ id: "web-rules-lists-every-rule", value: `${rules.length}` }),
        observe({
          id: "web-rules-shows-the-pattern",
          value: first.slice(0, 3).join("; "),
        }),
        observe({ id: "web-rules-new-rule-form-opens", value: form }),
      ];
    },
  },
  search: {
    path: "/app/search",
    drive: laterScreen("web-search-is-a-later-slice"),
  },
  settings: {
    path: "/app/settings",
    drive: async (page) => {
      const values = await page.evaluate(
        (names) =>
          names.map((name) => {
            const label = [...document.querySelectorAll("main label")].find(
              (node) => node.querySelector("span")?.textContent.trim() === name
            );

            return label?.querySelector("input")?.value ?? "";
          }),
        ["Base currency", "Locale", "Time zone"]
      );

      const profiles = await page.evaluate(() =>
        [...document.querySelectorAll("main ul li")].map(
          (entry) => entry.querySelector("span")?.textContent.trim() ?? ""
        )
      );

      return [
        observe({
          id: "web-settings-shows-the-demo-values",
          value: values.join("; "),
        }),
        observe({
          id: "web-settings-lists-the-profiles",
          value: profiles.join(","),
        }),
      ];
    },
  },
  subscriptions: {
    path: "/app/subscriptions?window=all",
    drive: async (page) => {
      await waitForSubscriptionRows(page, 1);
      await buttonNamed(page, "All").click();
      await waitForSubscriptionRows(page, 2);
      await settle(page);
      const rows = await subscriptionRows(page);
      const monthly = await subscriptionTotal(page, "Active monthly");
      const annual = await subscriptionTotal(page, "Active yearly");
      const metas = rows.map((spans) => (spans[1] ?? "").split(" · "));

      const confirmed = rows.filter((spans) =>
        spans.includes("Confirmed")
      ).length;

      await buttonNamed(page, "Active").click();
      await waitForSubscriptionRows(page, 1);
      await settle(page);
      const active = await subscriptionRows(page);

      await buttonNamed(page, "All").click();
      await waitForSubscriptionRows(page, 2);
      await settle(page);
      const all = await subscriptionRows(page);

      await buttonNamed(page, "Cancel").click();
      await waitForText(page, "Demo Cloud Hosting updated to Cancelled");
      await page.waitForFunction(
        (before) => {
          const card = [...document.querySelectorAll("main li")].find(
            (row) =>
              row.querySelector("span")?.textContent.trim() === "Active yearly"
          );

          const now = card?.querySelector("p")?.textContent.trim();

          return now !== undefined && now !== before;
        },
        annual,
        WAIT
      );
      await settle(page);

      const afterCancel = await subscriptionTotal(page, "Active yearly");

      return [
        observe({
          id: "web-subscriptions-lists-repeat-payments",
          value: rows.map((spans) => spans[0] ?? "").join(","),
        }),
        observe({
          id: "web-subscriptions-shows-frequency",
          value: metas.map((parts) => parts.slice(0, 2).join(" · ")).join(","),
        }),
        observe({
          id: "web-subscriptions-shows-confidence",
          value: metas.map((parts) => parts[2] ?? "").join(","),
        }),
        observe({
          id: "web-subscriptions-shows-the-annual-total",
          value: `${monthly}; ${annual}`,
        }),
        observe({
          id: "web-subscriptions-filters-to-active",
          value: `active=${active.length} all=${all.length} confirmed=${confirmed}`,
        }),
        observe({
          id: "web-subscriptions-cancels-a-repeat-payment",
          value: `annual=${afterCancel}`,
        }),
      ];
    },
  },
  transactions: {
    path: "/app/transactions?window=all",
    drive: async (page) => {
      const listed = await waitForBodyRows(page, 12);

      const pickers = await page.evaluate(() =>
        [...document.querySelectorAll("main table tbody select")].map(
          (select) => select.getAttribute("aria-label") ?? ""
        )
      );

      const search = page.getByLabel("Search bank lines", { exact: true });

      await search.fill("Demo Coffee");
      const searched = await waitForBodyRows(page, 2);

      await search.fill("");
      await waitForBodyRows(page, 12);

      await buttonNamed(page, "Out").click();
      const outgoing = await waitForBodyRows(page, 8);

      await buttonNamed(page, "All flow").click();
      await waitForBodyRows(page, 12);

      await buttonNamed(page, "Edit note").first().click();
      await page
        .locator('main form input[aria-label="Edit note"]')
        .waitFor({ timeout: WAIT.timeout });
      await settle(page);

      const form = await page.evaluate(() => {
        const input = document.querySelector(
          'main form input[aria-label="Edit note"]'
        );

        const buttons = [
          ...(input?.closest("form")?.querySelectorAll("button") ?? []),
        ];

        return [
          input?.getAttribute("aria-label") ?? "",
          ...buttons.map((button) => button.textContent.trim()),
        ];
      });

      return [
        observe({
          id: "web-transactions-lists-every-demo-line",
          value: `${listed}`,
        }),
        observe({
          id: "web-transactions-search-narrows-the-list",
          value: `Demo Coffee; ${searched}`,
        }),
        observe({
          id: "web-transactions-direction-filter-narrows-the-list",
          value: `Out; ${outgoing}`,
        }),
        observe({
          id: "web-transactions-row-category-picker",
          value: `${pickers.length}; ${pickers[0] ?? ""}`,
        }),
        observe({
          id: "web-transactions-edit-form-opens",
          value: form.join(","),
        }),
      ];
    },
  },
};

const values = argumentsOf(process.argv.slice(2));

const name = values.get("screen");

if (name === undefined) {
  fence("drive-web-screen needs --screen <name>");
}

const chosen = screens[name];

if (chosen === undefined) {
  fence(
    `drive-web-screen does not know the screen ${name}. Fix: pass one of ${Object.keys(screens).join(", ")}.`
  );
}

const baseUrl = values.get("base-url") ?? "http://127.0.0.1:4321";

const screenshot = values.get("screenshot");

const run = async () => {
  const { observations } = await withPage(
    { baseUrl, path: chosen.path },
    async ({ page }) => {
      await hydrated(page);

      const result = { observations: await chosen.drive(page) };

      if (screenshot !== undefined) {
        mkdirSync(nodePath.dirname(screenshot), { recursive: true });
        await page.screenshot({ fullPage: true, path: screenshot });
      }

      return result;
    }
  );

  return {
    baseUrl,
    observations,
    screen: name,
    url: `${baseUrl}${chosen.path}`,
  };
};

try {
  const result = await run();

  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
} catch (error) {
  process.stdout.write(
    `${JSON.stringify(
      { observations: [], screen: name, url: `${baseUrl}${chosen.path}` },
      null,
      2
    )}\n`
  );
  process.stderr.write(
    `drive-web-screen could not drive ${name}: ${error.message}\n`
  );
  process.exit(1);
}
