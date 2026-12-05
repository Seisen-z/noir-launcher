import test from "node:test";
import assert from "node:assert/strict";
import { mergeRecords, mergeSessions } from "../src/merge.mjs";
test("offline edits and deletion tombstones survive sync without reviving deleted games", () => {
  const remote = [
    { id: "a", deleted: false, updated_at: "2026-12-01" },
    { id: "b", updated_at: "2026-12-03" },
  ];
  const local = [
    { id: "a", deleted: true, updated_at: "2026-12-04" },
    { id: "b", updated_at: "2026-12-02" },
  ];
  const result = mergeRecords(local, remote);
  assert.equal(result.find((x) => x.id === "a").deleted, true);
  assert.equal(result.find((x) => x.id === "b").updated_at, "2026-12-03");
});
test("playtime merges across devices without duplicating sessions or losing recorded time", () => {
  const local = [
    { id: "a", seconds: 90 },
    { id: "b", seconds: 30 },
  ];
  const remote = [
    { id: "a", seconds: 120 },
    { id: "c", seconds: 50 },
  ];
  const result = mergeSessions(local, remote);
  assert.equal(result.length, 3);
  assert.equal(
    result.reduce((n, x) => n + x.seconds, 0),
    200,
  );
});

test("merge compares timestamps independently of timezone formatting", () => {
  const result = mergeRecords(
    [{ id: "a", updated_at: "2026-12-04T11:00:00.100Z" }],
    [{ id: "a", updated_at: "2026-12-04T12:00:00+01:00" }],
  );
  assert.equal(result[0].updated_at, "2026-12-04T11:00:00.100Z");
});
