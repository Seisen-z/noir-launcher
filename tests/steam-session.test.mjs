import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import vm from "node:vm";
const source = (
  await fs.readFile("src-tauri/src/steam-session.js", "utf8")
).replace("__CALLBACK__", JSON.stringify("https://panther.invalid/test-nonce"));
const vi = (value) => {
  let n = BigInt(value),
    b = [];
  do {
    let x = Number(n & 127n);
    n >>= 7n;
    b.push(x | (n ? 128 : 0));
  } while (n);
  return b;
};
const field = (key, value) =>
  typeof value === "number"
    ? [...vi(key * 8), ...vi(value)]
    : [...vi(key * 8 + 2), ...vi(value.length), ...value];
const fixture = (n, count = n) =>
  new Uint8Array([
    ...field(1, count),
    ...Array.from({ length: n }, (_, i) => {
      const bytes = new TextEncoder().encode(`Owned game ${i}`);
      return field(2, [
        ...field(1, i + 1),
        ...field(2, bytes),
        ...field(4, 60 + i),
      ]);
    }).flat(),
  ]);
async function run({ bytes = fixture(1), logged = true, result = "1" } = {}) {
  const messages = [],
    calls = [];
  const location = {
    origin: "https://store.steampowered.com",
    pathname: "/explore/",
    set href(value) {
      messages.push(JSON.parse(new URL(value).searchParams.get("data")));
    },
  };
  const context = {
    location,
    window: {},
    URL,
    Uint8Array,
    TextDecoder,
    AbortSignal,
    JSON,
    Error,
    String,
    Number,
    BigInt,
    btoa,
    document: {
      querySelector: () => ({
        getAttribute: () =>
          JSON.stringify({
            logged_in: logged,
            steamid: "76561198000000000",
            account_name: "Fixture",
          }),
      }),
    },
    fetch: async (url, options) => {
      calls.push({ url, options });
      return {
        ok: true,
        headers: new Headers({
          "x-eresult": result,
          "content-type": "application/octet-stream",
        }),
        arrayBuffer: async () => bytes.buffer,
      };
    },
  };
  vm.runInNewContext(source, context);
  await new Promise((r) => setTimeout(r, 10));
  return { messages, calls, context };
}
test("Steam session reads owned games through Hydra's authenticated Store protocol", async () => {
  const { messages, calls, context } = await run({ bytes: fixture(41) });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url.origin, "https://store.steampowered.com");
  assert.equal(calls[0].url.pathname, "/um/Player/GetOwnedGames/");
  assert.equal(calls[0].options.credentials, "same-origin");
  assert.deepEqual(
    [
      ...Buffer.from(
        calls[0].url.searchParams.get("input_protobuf_encoded"),
        "base64",
      ),
    ],
    [8, ...vi("76561198000000000"), 16, 1, 24, 1],
  );
  assert.equal(messages[0].games.length, 40);
  assert.equal(messages[0].done, false);
  assert.equal(messages[0].sequence, 0);
  context.window.__pantherNext();
  assert.equal(messages[1].games.length, 1);
  assert.equal(messages[1].done, true);
  assert.equal(messages[1].sequence, 1);
  assert.equal(messages[1].games[0].title, "Owned game 40");
  assert.equal(messages[1].games[0].minutes, 100);
});
test("Steam signed-out pages cannot mark an account connected", async () => {
  const { messages, calls } = await run({ logged: false });
  assert.equal(messages.length, 0);
  assert.equal(calls.length, 0);
});
test("Steam rejects authorization errors, truncated data, and incomplete libraries", async () => {
  for (const options of [
    { result: "21" },
    { bytes: new Uint8Array([18, 99, 1]) },
    { bytes: fixture(1, 2) },
  ]) {
    const { messages } = await run(options);
    assert.equal(messages.length, 1);
    assert(messages[0].error);
    assert.equal(messages[0].done, undefined);
  }
});
test("A verified Steam account with no games returns a complete empty library", async () => {
  const { messages } = await run({ bytes: fixture(0) });
  assert.equal(messages[0].done, true);
  assert.equal(messages[0].count, 0);
  assert.equal(messages[0].games.length, 0);
});
