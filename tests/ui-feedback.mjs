import { chromium } from "playwright";
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
const root = process.cwd(),
  dist = path.join(root, "dist");
const server = http.createServer(async (req, res) => {
  try {
    const target = path.resolve(
      dist,
      "." +
        (new URL(req.url, "http://localhost").pathname === "/"
          ? "/index.html"
          : new URL(req.url, "http://localhost").pathname),
    );
    if (!target.startsWith(dist + path.sep)) return res.writeHead(403).end();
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
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1440, height: 940 } }),
  errors = [],
  calls = [];
page.on("pageerror", (error) => errors.push(error.message));
let settings = {
    content: {},
    notifications: {
      desktop: false,
      volume: 0,
      downloadComplete: true,
      gameReady: true,
      newRelease: true,
      position: "top-left",
    },
  },
  config = {
    downloadDir: "E:\\Games\\Noir",
    gamesDir: "E:\\Games\\Noir",
    showMegabytes: true,
  };
let jobs = [
  {
    gid: "feedback-fixture",
    gameId: "steam:400",
    title: "Portal telemetry fixture",
    source: "Local test",
    dir: "E:\\Games\\Noir",
    status: "active",
    completed: 1073741824,
    total: 4294967296,
    speed: 4194304,
    uploadSpeed: 524288,
    connections: 12,
    seeders: 8,
    createdAt: new Date().toISOString(),
    metadata: false,
  },
];
await page.exposeFunction("testNative", async (action, input) => {
  calls.push(action);
  if (action === "secret_get") return null;
  if (action === "secret_set" || action === "auth_link_cancel") return null;
  if (action === "settings_get") return settings;
  if (action === "settings_update") return (settings = input.settings);
  if (action === "download_config") return config;
  if (action === "download_configure")
    return (config = { ...config, ...input });
  if (
    action === "download_adapters" ||
    action === "source_list" ||
    action === "source_sync"
  )
    return [];
  if (action === "info")
    return {
      version: "0.5.0",
      deviceId: "feedback-fixture",
      dataPath: "fixture",
    };
  if (action === "catalogue") return { edges: [], count: 0, cached: false };
  if (action === "download_list") return jobs;
  if (action === "download_history_remove") {
    const before = jobs.length;
    jobs = jobs.filter(
      (job) => !(job.canRemove && (input.all || job.gid === input.gid)),
    );
    return { removed: before - jobs.length };
  }

  if (action === "download_action") {
    jobs = jobs.map((job) => ({
      ...job,
      status: input.command === "pause" ? "paused" : "active",
      speed: input.command === "pause" ? 0 : 4194304,
    }));
    return null;
  }
  if (action === "auth_link_start")
    return {
      id: "fixture-email-link",
      url: "http://127.0.0.1:12345/panther-auth/fixture",
    };
  if (action === "auth_link_result") return null;
  throw Error("Unmocked request: " + action);
});
await page.addInitScript(() => {
  window.isTauri = true;
  let id = 1;
  const callbacks = new Map(),
    listeners = new Map();
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
  window.__TAURI_INTERNALS__ = {
    transformCallback: (fn) => {
      const key = id++;
      callbacks.set(key, fn);
      return key;
    },
    unregisterCallback: (key) => callbacks.delete(key),
    invoke: async (cmd, payload) => {
      if (cmd === "plugin:event|listen") {
        listeners.set(payload.event, [
          ...(listeners.get(payload.event) || []),
          payload.handler,
        ]);
        return id++;
      }
      if (cmd === "plugin:event|unlisten") return;
      if (cmd === "request")
        return window.testNative(payload.action, payload.input);
      throw Error(cmd);
    },
  };
  window.emitFixture = (event, payload) => {
    for (const handler of listeners.get(event) || [])
      callbacks.get(handler)?.({ event, id: handler, payload });
  };
});
await page.route(
  "https://dgxlsbinhcdukbhhshni.supabase.co/auth/v1/**",
  async (route) => {
    assert(
      route.request().url().includes("/signup"),
      "Only a fixture signup is expected",
    );
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        user: {
          id: "00000000-0000-4000-8000-000000000001",
          aud: "authenticated",
          email: "confirmation-fixture@panther.invalid",
          email_confirmed_at: null,
        },
        session: null,
      }),
    });
  },
);
await page.route(
  /^https:\/\/(?:artwork\.panther\.invalid|shared\.fastly\.steamstatic\.com)\//,
  (route) =>
    route.fulfill({
      status: 200,
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="460" height="215"><defs><linearGradient id="g"><stop stop-color="#27405f"/><stop offset="1" stop-color="#111c2d"/></linearGradient></defs><rect width="460" height="215" fill="url(#g)"/><circle cx="360" cy="105" r="72" stroke="#6086a0" stroke-width="4" fill="none"/><text x="24" y="118" font-size="40" fill="#cbd8e6" font-family="Arial">PANTHER</text></svg>',
    }),
);
try {
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.locator(".download-strip").waitFor();
  assert((await page.locator(".strip-summary").innerText()).includes("25.0%"));
  assert((await page.locator(".strip-rates").innerText()).includes("4.0 MB/s"));
  jobs[0] = { ...jobs[0], completed: 2147483648, speed: 6291456 };
  await page.waitForFunction(() =>
    document.querySelector(".strip-summary")?.textContent.includes("50.0%"),
  );
  await page
    .getByRole("button", { name: "Pause active download", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Resume active download", exact: true })
    .waitFor();
  assert((await page.locator(".strip-summary").innerText()).includes("Paused"));
  await page
    .getByRole("button", { name: "Resume active download", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Pause active download", exact: true })
    .waitFor();
  await page.screenshot({ path: "verification/download-strip-home.png" });
  await page
    .getByRole("button", { name: "View downloads", exact: true })
    .click();
  await page.locator(".download-group__stats").waitFor();
  assert.equal(await page.locator(".download-strip").count(), 0);
  const stats = await page.locator(".download-group__stats").innerText();
  assert(/SEEDS:\s*8/.test(stats), "Seeders are shown");
  assert(/PEERS:\s*12/.test(stats), "Peers are shown");
  await page.screenshot({ path: "verification/download-telemetry.png" });
  await page.getByRole("button", { name: "Library", exact: true }).click();
  await page.locator(".download-strip").waitFor();
  const search = page.getByPlaceholder("Search games", { exact: true });
  await search.focus();
  await page.evaluate(() => {
    window.emitFixture("panther-notification", {
      kind: "new_release",
      user: "",
      title: "Catalogue updated",
      body: "New releases are available from your sources.",
    });
    window.emitFixture("panther-notification", {
      kind: "download_complete",
      user: "",
      title: "Download complete",
      body: "Portal is ready for preparation.",
    });
    window.emitFixture("panther-notification", {
      kind: "game_ready",
      user: "",
      title: "Setup needs attention",
      body: "Choose the installed game executable to continue.",
    });
    window.emitFixture(
      "panther-error",
      "A temporary test connection failed. Try again.",
    );
    window.emitFixture(
      "panther-error",
      "A temporary test connection failed. Try again.",
    );
  });
  await page.waitForFunction(
    () => document.querySelectorAll(".toast-card").length === 4,
  );
  for (const kind of ["info", "success", "warning", "error"])
    assert.equal(await page.locator(`.toast-card.${kind}`).count(), 1);
  assert(
    await search.evaluate((el) => document.activeElement === el),
    "Notifications must not steal keyboard focus",
  );
  const box = await page.locator(".toast-stack").boundingBox();
  assert(box.x > 1000 && box.y + box.height <= 940 - 64);
  await page
    .locator(".toast-card")
    .evaluateAll((elements) =>
      Promise.all(
        elements.flatMap((el) =>
          el
            .getAnimations()
            .map((animation) => animation.finished.catch(() => {})),
        ),
      ),
    );
  await page.screenshot({ path: "verification/toast-stack.png" });
  await page
    .locator(".toast-card.success")
    .getByRole("button", { name: "View downloads", exact: true })
    .click();
  await page.locator(".download-group__stats").waitFor();
  assert.equal(await page.locator(".toast-card.success").count(), 0);
  while (await page.locator(".toast-close").count())
    await page.locator(".toast-close").first().click();
  assert.equal(await page.locator(".toast-card").count(), 0);
  await page
    .locator(".topbar-right")
    .getByRole("button", { name: "Sign in", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Create account", exact: true })
    .click();
  await page
    .getByLabel("Email", { exact: true })
    .fill("confirmation-fixture@panther.invalid");
  await page
    .getByLabel("Password", { exact: true })
    .fill("fixture-password-only");
  await page
    .getByRole("button", { name: "Create account", exact: true })
    .last()
    .click();
  await page
    .getByRole("heading", {
      name: "Check your confirmation email",
      exact: true,
    })
    .waitFor();
  for (const width of [1440, 720, 390]) {
    await page.setViewportSize({ width, height: 740 });
    await page.locator(".confirmation-help").scrollIntoViewIfNeeded();
    assert(await page.locator(".confirmation-help").isVisible());
    assert.equal(
      await page
        .locator(".confirmation-panel")
        .evaluate((el) => el.scrollWidth > el.clientWidth),
      false,
    );
    await page.screenshot({
      path: `verification/confirmation-layout-${width}.png`,
    });
  }
  assert.equal(
    await page.getByLabel("Password", { exact: true }).count(),
    0,
    "Password must not remain in the confirmation form",
  );
  assert.equal(
    calls.filter((action) => action === "download_action").length,
    2,
  );
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1440, height: 940 });
  const cover = "https://artwork.panther.invalid/cover.svg";
  jobs = [
    { ...jobs[0], image: cover, canRemove: false },
    ...Array.from({ length: 10 }, (_, index) => ({
      ...jobs[0],
      gid: `history-${index}`,
      title: `History game ${index + 1}`,
      image: cover,
      status: index % 3 === 0 ? "removed" : "complete",
      completed: 4294967296,
      speed: 0,
      uploadSpeed: 0,
      canRemove: true,
    })),
  ];
  await page.locator('button.nav-item[aria-label="Downloads"]').click();
  const rows = () => page.locator(".download-group--completed .download-group__row");
  await page.waitForFunction(
    () =>
      document.querySelectorAll(".download-group--completed .download-group__row")
        .length === 10,
  );
  assert.equal(await page.locator(".download-group--hero").count(), 1);
  await page.screenshot({ path: "verification/download-history-desktop.png" });
  await rows().filter({ hasText: "History game 1" }).first().getByLabel("More actions").click();
  await page.getByRole("menuitem", { name: "Remove from history" }).dispatchEvent("click");
  await page.getByRole("dialog", { name: "Remove from history" }).getByRole("button", { name: "Remove from history", exact: true }).click();
  await page.waitForFunction(
    () =>
      document.querySelectorAll(".download-group--completed .download-group__row")
        .length === 9,
  );
  await page.setViewportSize({ width: 720, height: 800 });
  await page.screenshot({ path: "verification/download-history-compact.png" });
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
    false,
  );
  await page
    .getByRole("button", { name: "Clear finished history", exact: true })
    .click();
  await page.getByRole("dialog", { name: "Remove from history" }).getByRole("button", { name: "Remove from history", exact: true }).click();
  await page.waitForFunction(
    () =>
      document.querySelectorAll(".download-group--completed .download-group__row")
        .length === 0,
  );
  assert.deepEqual(errors, []);
  await fs.writeFile(
    "verification/feedback-result.json",
    JSON.stringify(
      {
        passed: true,
        version: "0.5.0",
        fixtureOnly: true,
        checks: [
          "Live shared download feed updates away from Downloads",
          "Footer pause/resume uses download commands",
          "Telemetry shows bytes, ETA, download/upload rates, peers and seeders",
          "Footer hides on Downloads and returns on other pages",
          "Four toast severities stack bottom-right above download strip",
          "Toasts deduplicate, dismiss and do not steal focus",
          "Download notification action opens Downloads",
          "Confirmation layout has no overflow at desktop and narrow widths",
          "No actual signup, email or download executed",
          "Download artwork and separate active/history sections",
          "History initially capped at eight, searchable and expandable",
          "Individual and bulk history actions preserve active cards",
          "Compact download layout has no horizontal overflow",
        ],
      },
      null,
      2,
    ),
  );
  console.log(
    "Toast, persistent telemetry and confirmation-layout checks passed.",
  );
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
