import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BACKUP_INTERVAL_MS,
  startPeriodicBackups,
} from "../src/periodic-backups.mjs";
test("automatic backups use five-minute intervals, skip overlapping ticks, and stop on cleanup", async () => {
  let tick,
    delay,
    release,
    reads = 0;
  const saved = [],
    errors = [];
  const stop = startPeriodicBackups({
    running: async () => {
      reads++;
      return ["a", "b"];
    },
    backup: async (game) => {
      if (game === "a") await new Promise((resolve) => (release = resolve));
      return { action: "upload" };
    },
    onSaved: (game) => saved.push(game),
    onError: (game, error) => errors.push([game, error]),
    schedule: (fn, ms) => {
      tick = fn;
      delay = ms;
      return 7;
    },
    cancel: (id) => assert.equal(id, 7),
  });
  assert.equal(delay, 300000);
  assert.equal(BACKUP_INTERVAL_MS, 300000);
  assert.equal(reads, 0);
  const first = tick();
  await new Promise((resolve) => setImmediate(resolve));
  await tick();
  assert.equal(reads, 1);
  release();
  await first;
  assert.deepEqual(saved, ["a", "b"]);
  assert.deepEqual(errors, []);
  stop();
  await tick();
  assert.equal(reads, 1);
});
test("a delayed or failed game backup does not block the other running games", async () => {
  let tick;
  const saved = [],
    errors = [];
  const stop = startPeriodicBackups({
    running: async () => ["writing", "empty", "ready"],
    backup: async (game) => {
      if (game === "writing") throw Error("SAVE_LOCAL_CHANGED");
      return { action: game === "empty" ? "empty" : "upload" };
    },
    onSaved: (game) => saved.push(game),
    onError: (game, error) => errors.push([game, String(error)]),
    schedule: (fn) => {
      tick = fn;
      return 1;
    },
    cancel: () => {},
  });
  await tick();
  assert.deepEqual(saved, ["ready"]);
  assert.equal(errors[0][0], "writing");
  stop();
});
