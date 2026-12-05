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

const user = {
  id: "00000000-0000-4000-8000-000000000001",
  email: "navigation@panther.invalid",
  aud: "authenticated",
  role: "authenticated",
  email_confirmed_at: new Date().toISOString(),
  app_metadata: {},
  user_metadata: {},
  created_at: new Date().toISOString(),
};
const jwt = (payload) =>
  [
    Buffer.from('{"alg":"HS256","typ":"JWT"}').toString("base64url"),
    Buffer.from(JSON.stringify(payload)).toString("base64url"),
    "fixture",
  ].join(".");
const session = {
  access_token: jwt({
    sub: user.id,
    exp: Math.floor(Date.now() / 1000) + 3600,
    role: "authenticated",
    aud: "authenticated",
  }),
  refresh_token: "fixture-refresh",
  expires_at: Math.floor(Date.now() / 1000) + 3600,
  expires_in: 3600,
  token_type: "bearer",
  user,
};
const artwork =
  "data:image/svg+xml;base64," +
  Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="460" height="215"><rect width="460" height="215" fill="#364a59"/></svg>',
  ).toString("base64");
const game = (id, title) => ({
  id,
  shop: id.split(":")[0],
  object_id: id.split(":")[1],
  title,
  image: artwork,
  favorite: false,
  deleted: false,
  updated_at: new Date().toISOString(),
});
let library = {
  games: [
    game("steam:1169040", "Necesse"),
    game("custom:local-fixture", "Local game"),
  ],
  installs: {
    "steam:1169040": {
      executable: "E:\\fixture\\game.exe",
      save_dir: "",
      arguments: [],
      auto_cloud: false,
    },
    "custom:local-fixture": {
      executable: "E:\\fixture\\local.exe",
      save_dir: "",
      arguments: [],
      auto_cloud: false,
    },
  },
  active: [],
  sessions: [],
  preferences: {
    sort: "title",
    start_page: "library",
    updated_at: new Date().toISOString(),
  },
};
const outside = {
  shop: "steam",
  objectId: "400",
  title: "Portal",
  libraryImageUrl: artwork,
};
const jobs = [
  {
    gid: "navigation-ready",
    gameId: "steam:1169040",
    title: "Necesse",
    image: artwork,
    source: "Fixture source",
    dir: "E:\\fixture",
    status: "complete",
    completed: 100,
    total: 100,
    speed: 0,
    connections: 0,
    createdAt: new Date().toISOString(),
    metadata: false,
    preparation: {
      enabled: true,
      state: "ready",
      linked: true,
      root: "E:\\fixture",
      executable: "E:\\fixture\\game.exe",
      message: "",
    },
  },
  {
    gid: "navigation-active",
    gameId: "steam:400",
    title: "Portal",
    image: artwork,
    source: "Fixture source",
    dir: "E:\\fixture",
    status: "active",
    completed: 20,
    total: 100,
    speed: 2,
    connections: 1,
    createdAt: new Date().toISOString(),
    metadata: false,
  },
];
const details = [];
await page.exposeFunction("testNative", async (action, input) => {
  calls.push({ action, input });
  if (action === "secret_get") return JSON.stringify(session);
  if (action === "secret_set") return null;
  if (action === "info")
    return { version: "0.5.0", deviceId: "fixture", dataPath: "fixture" };
  if (action === "settings_get")
    return { content: {}, notifications: { desktop: false, volume: 0 } };
  if (action === "source_list" || action === "source_sync")
    return [
      {
        name: "Fixture source",
        url: "https://example.invalid/source.json",
        enabled: true,
        id: "fixture",
        downloadCount: 1,
      },
    ];
  if (action === "library") return library;
  if (action === "save_library") return (library = input.library);
  if (action === "save_state") return {};
  if (action === "catalogue")
    return { edges: [outside], count: 1, cached: false };
  if (action === "game_details") {
    details.push(input);
    return {
      assets: {},
      details: { short_description: "Fixture description" },
      repacks: [
        {
          id: "fixture-release",
          title: "Portal fixture release",
          uris: [
            "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567",
          ],
          downloadSourceId: "fixture",
          downloadSourceName: "Fixture source",
          uploadDate: "2026-12-01",
          fileSize: "1 GB",
        },
      ],
    };
  }
  if (action === "download_config")
    return {
      downloadDir: "E:\\fixture",
      gamesDir: "E:\\fixture",
      autoPrepare: false,
      autoInstall: false,
    };
  if (action === "download_list") return jobs;
  if (action === "download_start") return { gid: "fixture-new" };
  if (action === "launch") {
    library = {
      ...library,
      active: [
        { game_id: input.gameId, session_id: "fixture-session", pid: 42 },
      ],
    };
    return library;
  }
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
  "https://dgxlsbinhcdukbhhshni.supabase.co/**",
  async (route) => {
    const url = new URL(route.request().url());
    const data = url.pathname.includes("/auth/")
      ? user
      : url.pathname.endsWith("panther_preferences")
        ? { data: library.preferences }
        : url.pathname.endsWith("panther_library")
          ? library.games
          : url.pathname.includes("/rpc/")
            ? {}
            : [];
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(data),
    });
  },
);
const resetPlaying = async () => {
  library = { ...library, active: [] };
  await page.evaluate(
    (library) =>
      window.emitFixture("panther-library", {
        user: library.user,
        library: library.value,
        ended: false,
      }),
    { user: user.id, value: library },
  );
};
const launches = () => calls.filter((c) => c.action === "launch").length;
const openName = () =>
  page.locator(".sidebar-game-page").filter({ hasText: "Necesse" });
try {
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await openName().waitFor();
  await page.waitForFunction(
    () =>
      ![...document.querySelectorAll(".sidebar-game")].find((n) =>
        n.textContent.includes("Necesse"),
      )?.querySelector(".sidebar-game-play")?.disabled,
  );
  const before = launches();
  await openName().focus();
  await openName().press("Enter");
  await page.locator(".game-detail").waitFor();
  assert.equal(
    launches(),
    before,
    "Opening the sidebar game page must not launch it",
  );
  assert.equal(details.at(-1).objectId, "1169040");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.locator(".library__grid").waitFor();
  await page
    .locator(".sidebar-game")
    .filter({ hasText: "Necesse" })
    .locator(".sidebar-game-play")
    .click();
  await page
    .getByRole("button", { name: "Playing Necesse", exact: true })
    .first()
    .waitFor();
  assert.equal(launches(), before + 1);
  await openName().click();
  assert(
    await page
      .locator(".detail-download-bar")
      .getByRole("button", { name: "Playing Necesse", exact: true })
      .isDisabled(),
  );
  assert.equal(
    launches(),
    before + 1,
    "Opening a running game must not try launching it again",
  );
  await resetPlaying();
  await page.getByRole("button", { name: "Library", exact: true }).click();
  const card = page
    .locator(".library-game-card")
    .filter({ has: page.getByRole("button", { name: "Open Necesse game page" }) });
  await card.locator(".library-game-card__wrapper").click();
  await page.locator(".game-detail").waitFor();
  assert.equal(launches(), before + 1);
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await card.locator(".library-game-card__wrapper").click();
  await page
    .getByRole("button", { name: "Play Necesse", exact: true })
    .last()
    .click();
  assert.equal(launches(), before + 2);
  await resetPlaying();
  await page.getByRole("button", { name: "Library", exact: true }).click();
  await card.getByRole("button", { name: "Play Necesse", exact: true }).click();
  assert.equal(launches(), before + 3);
  await resetPlaying();
  await page.getByRole("button", { name: "Downloads", exact: true }).click();
  const ready = page
    .locator(".download-group__row")
    .filter({ has: page.locator(".download-group__title", { hasText: "Necesse" }) });
  await ready.locator(".download-group__cover").click();
  await page.locator(".game-detail").waitFor();
  assert.equal(details.at(-1).objectId, "1169040");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.locator(".downloads-view").waitFor();
  await ready.getByRole("button", { name: "Play", exact: true }).click();
  assert.equal(launches(), before + 4);
  await resetPlaying();
  await ready.locator(".download-group__title").click();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page
    .locator(".download-group__hero-logo-button")
    .filter({ hasText: "Portal" })
    .click();
  await page.locator(".game-detail").waitFor();
  assert.equal(
    details.at(-1).objectId,
    "400",
    "A download outside the library must open its own page",
  );
  assert(!library.games.some((g) => g.id === "steam:400"));
  const startIndex = calls.length;
  await page.getByRole("button", { name: "Download", exact: true }).click();
  await page.getByRole("button", { name: /Portal fixture release/ }).click();
  await page
    .getByRole("button", { name: "Start download", exact: true })
    .click();
  await page.locator(".downloads-view").waitFor();
  const flow = calls.slice(startIndex);
  assert.equal(
    flow.find((c) => c.action === "download_start").input.gameId,
    "steam:400",
  );
  assert(
    flow.findIndex((c) => c.action === "download_start") <
      flow.findIndex((c) => c.action === "save_library"),
    "Download starts before automatic library addition",
  );
  await page
    .locator(".sidebar-game-page")
    .filter({ hasText: "Local game" })
    .click();
  await page.getByText("Local game", { exact: true }).last().waitFor();
  assert.equal(
    await page.getByRole("button", { name: "Download", exact: true }).count(),
    0,
  );
  assert(
    !details.some((d) => d.shop === "custom"),
    "Local games must not request a catalogue page from an unsupported store",
  );
  await page.getByRole("button", { name: "Library", exact: true }).click();
  for (const width of [1440, 1000]) {
    await page.setViewportSize({ width, height: 940 });
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      "No horizontal overflow",
    );
    const size = await card.locator(".library-game-card__wrapper").boundingBox();
    assert(
      size.width > 100 && size.height > 50,
      "Library artwork remains visible and clickable",
    );
  }
  await page.setViewportSize({ width: 1440, height: 940 });
  await page.screenshot({
    path: path.join(root, "verification/game-navigation.png"),
  });
  assert.deepEqual(errors, []);
  await fs.writeFile(
    path.join(root, "verification/game-navigation-result.json"),
    JSON.stringify(
      {
        passed: true,
        version: "0.5.0",
        fixtureOnly: true,
        checks: [
          "Sidebar artwork/title opens game page without launching",
          "Separate sidebar Play launches once",
          "Running games remain navigable and block duplicate Play",
          "Library artwork/title and Play are independent",
          "Download artwork/title opens matching game, including non-library games",
          "Ready download Play launches matching game",
          "Download starts before adding a game to library",
          "Custom games open local pages without catalogue requests",
          "Keyboard-accessible buttons and no layout overflow at supported widths",
          "No real game launched or downloaded",
        ],
      },
      null,
      2,
    ),
  );
  console.log("Game navigation and direct-download UI checks passed.");
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
