import { chromium } from "playwright";
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
const root = path.resolve("dist");
await fs.mkdir("verification", { recursive: true });
const code = await fs.readFile("src-tauri/src/sources.rs", "utf8");
let sources = [
  ...code.matchAll(/\(\s*"([^"]+)",\s*"(https:\/\/[^"]+)"\s*,?\s*\)/g),
].map((m) => ({
  name: m[1],
  url: m[2],
  enabled: true,
  id: null,
  fingerprint: null,
  downloadCount: 0,
  syncedAt: null,
  error: null,
}));
assert.equal(sources.length, 7);
const api = async (route, data) => {
  const response = await fetch("https://api.hydralauncher.gg" + route, {
    method: data ? "POST" : "GET",
    signal: AbortSignal.timeout(25000),
    headers: {
      "Content-Type": "application/json",
      "User-Agent": "Noir/0.5.0",
    },
    body: data ? JSON.stringify(data) : undefined,
  });
  if (!response.ok) throw new Error(route + " HTTP " + response.status);
  return response.json();
};
const server = http.createServer(async (req, res) => {
  try {
    const name = new URL(req.url, "http://localhost").pathname;
    const target = path.resolve(
      root,
      "." + (name === "/" ? "/index.html" : name),
    );
    if (!target.startsWith(root + path.sep)) {
      res.writeHead(403).end();
      return;
    }
    res.setHeader(
      "Content-Type",
      target.endsWith(".js")
        ? "text/javascript"
        : target.endsWith(".css")
          ? "text/css"
          : "text/html",
    );
    res.end(await fs.readFile(target));
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(1422, "127.0.0.1", r));
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
});
let page;
try {
  page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
    deviceScaleFactor: 1,
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.exposeFunction("testNative", async (cmd, payload) => {
    if (cmd === "plugin:event|listen") return 1;
    if (cmd === "plugin:event|unlisten") return;
    if (cmd !== "request") throw new Error(cmd);
    const { action, input } = payload;
    if (action === "secret_get") return null;
    if (action === "settings_get") return {};
    if (action === "download_adapters") return [];
    if (action === "info")
      return {
        deviceId: "browser-test",
        dataPath: "Desktop application data",
        version: "0.5.0",
      };
    if (action === "source_list") return sources;
    if (action === "source_sync") {
      sources = await Promise.all(
        sources.map(async (s) =>
          s.id
            ? s
            : {
                ...s,
                ...(await api("/download-sources", { url: s.url })),
                syncedAt: new Date().toISOString(),
              },
        ),
      );
      return sources;
    }
    if (action === "source_toggle") {
      sources = sources.map((s) =>
        s.url === input.url ? { ...s, enabled: input.enabled } : s,
      );
      return sources;
    }
    if (action === "download_config")
      return { downloadDir: "E:\\Games\\Noir" };
    if (action === "download_list") return [];
    if (action === "home_feed")
      return {
        featured: (await api("/catalogue/featured?language=en"))[0],
        hot: await api("/catalogue/hot?take=12&skip=0&language=en"),
        weekly: await api("/catalogue/weekly?take=12&skip=0&language=en"),
        achievements: await api("/catalogue/achievements?take=12&skip=0&language=en"),
      };
    if (action === "game_stats") return null;
    if (action === "catalogue")
      return {
        ...(await api("/catalogue/search", {
          ...(input.classics ? { shops: ["launchbox"] } : {}),
          title: input.query,
          take: 24,
          skip: (input.page - 1) * 24,
          sortBy: "popularity",
          sortOrder: "desc",
          downloadSourceIds: sources
            .filter((s) => s.enabled && s.id)
            .map((s) => s.id),
          downloadSourceFingerprints: [],
          tags: [],
          genres: input.genres ?? [],
          publishers: [],
          developers: [],
          protondbSupportBadges: [],
          deckCompatibility: [],
          platforms: [],
        })),
        cached: false,
      };
    if (action === "game_details") {
      const base = `/games/${input.shop}/${input.objectId}`,
        params = new URLSearchParams({ take: "100", skip: "0" });
      sources
        .filter((s) => s.enabled && s.id)
        .forEach((s) => params.append("downloadSourceIds[]", s.id));
      const [assets, repacks] = await Promise.all([
        api(base + "/assets"),
        api(base + "/download-sources?" + params),
      ]);
      let details = null;
      try {
        const response = await fetch(
          `https://store.steampowered.com/api/appdetails?appids=${input.objectId}&l=english`,
          { signal: AbortSignal.timeout(10000) },
        );
        details = (await response.json())[input.objectId]?.data ?? null;
      } catch {}
      return { assets, repacks, details };
    }
    throw new Error("Not exercised by browser test: " + action);
  });
  await page.addInitScript(() => {
    window.isTauri = true;
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
    window.__TAURI_INTERNALS__ = {
      invoke: (cmd, payload) => window.testNative(cmd, payload),
      transformCallback: () => 1,
      unregisterCallback: () => {},
    };
  });
  await page.goto("http://127.0.0.1:1422");
  await page
    .locator(".home-card")
    .first()
    .waitFor({ timeout: 45000 });
  await page.locator(".home-hero__logo, .home-hero h1").first().waitFor({ timeout: 30000 });
  await page
    .waitForFunction(
      () =>
        Array.from(document.images)
          .slice(0, 5)
          .every((i) => i.complete),
      { timeout: 12000 },
    )
    .catch(() => {});
  await page.screenshot({ path: "verification/discover-v02.png" });
  await page.getByRole("button", { name: "View Details", exact: true }).click();
  await page.getByRole("button", { name: "Download", exact: true }).waitFor();
  await page.waitForFunction(
    () =>
      document
        .querySelector(".detail-download-bar strong")
        ?.textContent.includes("options") &&
      !document
        .querySelector(".detail-download-bar strong")
        ?.textContent.includes("Loading"),
    { timeout: 40000 },
  );
  await page.screenshot({ path: "verification/game-details-v02.png" });
  await page.getByRole("button", { name: "Download", exact: true }).click();
  await page.getByRole("dialog").waitFor();
  await page.locator(".release-option").first().waitFor({ timeout: 20000 });
  await page
    .getByLabel("Filter by source")
    .selectOption(sources.find((s) => s.name === "FitGirl").id);
  assert((await page.locator(".release-option").count()) > 0);
  await page.screenshot({ path: "verification/release-options-v02.png" });
  await page.locator(".release-option").first().click();
  await page
    .getByRole("button", { name: "Start download", exact: true })
    .waitFor();
  assert(
    (await page
      .getByLabel("Download method / mirror")
      .locator("option")
      .count()) > 0,
  );
  await page.screenshot({ path: "verification/download-settings-v02.png" });
  await page.keyboard.press("Escape");
  await page.getByRole("textbox", { name: "Search catalogue" }).fill("Portal");
  await page.waitForFunction(
    () =>
      document.querySelector(".catalogue-list .catalogue-caption h3")
        ?.textContent === "Portal",
    { timeout: 35000 },
  );
  await page.screenshot({ path: "verification/catalogue-v02.png" });
  await page.getByRole("button", { name: "Classics", exact: true }).click();
  await page
    .getByRole("heading", { name: "Classic games", exact: true })
    .waitFor();
  await page.waitForFunction(
    () =>
      !document.querySelector(".catalogue-list .skeleton") &&
      !!document.querySelector(".catalogue-list .catalogue-game"),
  );
  await page.screenshot({ path: "verification/classics-v02.png" });

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page
    .getByRole("button", { name: "Download sources", exact: true })
    .click();
  assert.equal(await page.locator(".source-row").count(), 7);
  await page.screenshot({ path: "verification/sources-v02.png" });
  const enabled = page.getByRole("checkbox", { name: "Enable FitGirl" });
  await enabled.uncheck();
  assert.equal(await enabled.isChecked(), false);
  await enabled.check();
  await page.locator('button.nav-item[aria-label="Downloads"]').click();
  await page.getByText("Your downloads will appear here").waitFor();
  await page.getByRole("button", { name: "Library", exact: true }).click();
  await page.getByText("Your collection starts with you.").waitFor();
  await page
    .locator(".topbar-right")
    .getByRole("button", { name: "Sign in", exact: true })
    .click();
  const emailField = page.getByRole("textbox", { name: "Email", exact: true });
  await page.waitForFunction(() => document.activeElement?.getAttribute("type") === "email");
  await emailField.pressSequentially("focus-test@example.com", { delay: 30 });
  assert.equal(await emailField.inputValue(), "focus-test@example.com");
  assert(await emailField.evaluate(el => document.activeElement === el));
  await page.keyboard.press("Tab");
  const passwordField = page.locator("input[type=password]");
  assert(await passwordField.evaluate(el => document.activeElement === el));
  await passwordField.pressSequentially("fixture-password", { delay: 30 });
  assert.equal(await passwordField.inputValue(), "fixture-password");
  assert(await passwordField.evaluate(el => document.activeElement === el));
  await page
    .getByRole("button", { name: "Create account", exact: true })
    .click();
  assert.equal(
    await page.locator("input[type=password]").getAttribute("minlength"),
    "8",
  );
  await emailField.click();
  await emailField.pressSequentially("signup@example.com", { delay: 30 });
  assert(await emailField.evaluate(el => document.activeElement === el));
  await page.getByRole("button", { name: "Close dialog", exact: true }).focus();
  await page.keyboard.press("Shift+Tab");
  assert(await page.locator(".modal").evaluate(el => el.contains(document.activeElement)));
  await page.keyboard.press("Escape");
  assert.equal(await page.getByRole("dialog").count(), 0);
  assert(await page.locator(".topbar-right").getByRole("button", {name:"Sign in",exact:true}).evaluate(el => document.activeElement === el));
  await page.setViewportSize({ width: 720, height: 900 });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.screenshot({ path: "verification/compact-v02.png" });
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
    false,
  );
  assert.deepEqual(errors, []);
  await fs.writeFile(
    "verification/browser-result.json",
    JSON.stringify(
      {
        passed: true,
        version: "0.5.0",
        mode: "Browser UI with substituted native bridge and live Hydra API responses",
        checks: [
          "Home hero artwork",
          "Catalogue list and search",
          "Real per-game source options",
          "FitGirl source filter",
          "Mirror/magnet selection",
          "Download folder dialog layout",
          "Seven defaults listed",
          "Source enable/disable",
          "Downloads page",
          "Library regression",
          "Account dialog regression",
          "Email/password keep focus while typing in sign-in and signup",
          "Modal tab trap, Escape and opener focus restoration",
          "Compact layout",
          "No uncaught page errors",
        ],
      },
      null,
      2,
    ),
  );
  console.log("Hydra-style interface smoke tests passed.");
} catch (error) {
  if (page) {
    console.log((await page.locator("body").innerText()).slice(-2500));
    await page.screenshot({ path: "verification/ui-v02-failure.png" });
  }
  throw error;
} finally {
  await browser.close();
  server.close();
}
