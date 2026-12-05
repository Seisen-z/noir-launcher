// Adapted from Hydra's Steam Store session protocol (MIT); see THIRD_PARTY.md.
(() => {
  if (location.origin !== "https://store.steampowered.com" || !location.pathname.startsWith("/explore")) return;
  if (window.__pantherSteamRunning) return;
  window.__pantherSteamRunning = true;
  const callback = __CALLBACK__;
  const send = value => { location.href = callback + "?data=" + encodeURIComponent(JSON.stringify(value)); };
  const varint = (data, state) => {
    let value = 0n;
    for (let shift = 0n; shift < 70n; shift += 7n) {
      if (state.p >= data.length) throw Error("Truncated Steam response");
      const byte = data[state.p++];
      value |= BigInt(byte & 127) << shift;
      if (!(byte & 128)) return value;
    }
    throw Error("Invalid Steam response");
  };
  const fields = data => {
    const values = [], state = { p: 0 };
    while (state.p < data.length) {
      const tag = Number(varint(data, state)), field = tag >>> 3, wire = tag & 7;
      if (!field) throw Error("Invalid Steam field");
      if (wire === 0) values.push([field, varint(data, state)]);
      else if (wire === 2) {
        const length = Number(varint(data, state));
        if (length > data.length - state.p) throw Error("Truncated Steam field");
        values.push([field, data.slice(state.p, state.p + length)]); state.p += length;
      } else if (wire === 1 || wire === 5) {
        state.p += wire === 1 ? 8 : 4;
        if (state.p > data.length) throw Error("Truncated Steam field");
      } else throw Error("Invalid Steam wire type");
    }
    return values;
  };
  const encode = n => { const out = []; do { const b = Number(n & 127n); n >>= 7n; out.push(b | (n ? 128 : 0)); } while(n); return out; };
  const run = async () => {
    const node = document.querySelector("#application_config");
    const info = JSON.parse(node?.getAttribute("data-userinfo") || "null");
    if (!info?.logged_in || !/^\d{17}$/.test(String(info.steamid))) {
      window.__pantherSteamRunning = false;
      return; // A signed-out Store page must never become a connection.
    }
    const input = new Uint8Array([8, ...encode(BigInt(info.steamid)), 16, 1, 24, 1]);
    const url = new URL("/um/Player/GetOwnedGames/", location.origin);
    url.searchParams.set("input_protobuf_encoded", btoa(String.fromCharCode(...input)));
    const response = await fetch(url, { credentials: "same-origin", headers: { Accept: "application/octet-stream" }, signal: AbortSignal.timeout(60000) });
    if (!response.ok || response.headers.get("x-eresult") !== "1" || !response.headers.get("content-type")?.startsWith("application/octet-stream")) throw Error("Steam rejected the library request. Sign in again and retry.");
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length > 16 * 1024 * 1024) throw Error("Steam library response is too large.");
    const games = []; let count = 0;
    for (const [field, value] of fields(bytes)) {
      if (field === 1) count = Number(value);
      if (field !== 2 || !(value instanceof Uint8Array)) continue;
      const game = { objectId: "", title: "", image: "", minutes: 0, namespace: "", catalogId: "" };
      for (const [key, val] of fields(value)) {
        if (key === 1) game.objectId = String(val);
        if (key === 2 && val instanceof Uint8Array) game.title = new TextDecoder().decode(val);
        if (key === 4) game.minutes = Number(val);
      }
      game.image = `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${game.objectId}/header.jpg`;
      games.push(game);
    }
    if (count !== games.length || count > 20000) throw Error("Steam returned an incomplete library. Retry sync.");
    let offset = 0, sequence = 0;
    window.__pantherNext = () => {
      const chunk = games.slice(offset, offset + 40); offset += chunk.length;
      send({ sequence: sequence++, accountId: String(info.steamid), displayName: String(info.account_name || info.persona_name || info.steamid), games: chunk, count, done: offset >= count });
    };
    window.__pantherNext();
  };
  run().catch(() => send({ error: "Steam library could not be read. Check your Steam sign-in and retry sync." }));
})();
