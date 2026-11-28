import assert from "node:assert/strict";
import { test } from "node:test";
import type { UsageReport } from "@getpaseo/plugin/server/usage";
import { createCachedDiscover, createCachedFetch } from "../server/cache";

const START = Date.parse("2026-11-29T10:00:00.000Z");
const HOUR = 3_600_000;

const available: UsageReport = { status: "available", windows: [] };
const broken: UsageReport = { status: "error", error: "agy timed out." };

/** A cached fetch whose reader answers with `reading` and counts the calls. */
function setup(first: UsageReport = available) {
  const state = { inUse: false, reading: first, time: START, reads: 0 };
  const fetch = createCachedFetch({
    activity: { inUse: () => state.inUse },
    fetch: async () => {
      state.reads += 1;
      return state.reading;
    },
    now: () => state.time,
  });
  return { state, fetch };
}

test("reads once at the first call, even when not in use", async () => {
  const { state, fetch } = setup();
  assert.deepEqual(await fetch(), available);
  assert.equal(state.reads, 1);
});

test("serves the last reading with its time and runs nothing when not in use", async () => {
  const { state, fetch } = setup();
  await fetch();
  state.time += HOUR;
  const cached = { ...available, observedAt: "2026-11-29T10:00:00.000Z" };
  assert.deepEqual(await fetch(), cached);
  state.time += HOUR;
  assert.deepEqual(await fetch(), cached);
  assert.equal(state.reads, 1);
});

test("dates a reading when it ends", async () => {
  let time = START;
  const fetch = createCachedFetch({
    activity: { inUse: () => false },
    fetch: async () => {
      time += 5_000;
      return available;
    },
    now: () => time,
  });
  await fetch();
  time += HOUR;
  assert.deepEqual(await fetch(), { ...available, observedAt: "2026-11-29T10:00:05.000Z" });
});

test("reads every time while in use", async () => {
  const { state, fetch } = setup();
  state.inUse = true;
  await fetch();
  assert.deepEqual(await fetch(), available);
  assert.equal(state.reads, 2);
});

test("keeps the newest reading after use ends", async () => {
  const { state, fetch } = setup();
  await fetch();
  state.inUse = true;
  state.time += HOUR;
  await fetch();
  state.inUse = false;
  state.time += HOUR;
  assert.deepEqual(await fetch(), { ...available, observedAt: "2026-11-29T11:00:00.000Z" });
  assert.equal(state.reads, 2);
});

test("repeats an error without reading again when not in use", async () => {
  const { state, fetch } = setup(broken);
  await fetch();
  assert.deepEqual(await fetch(), broken);
  assert.equal(state.reads, 1);
});

test("repeats a newer error rather than an older reading", async () => {
  const { state, fetch } = setup();
  await fetch();
  state.inUse = true;
  state.reading = broken;
  await fetch();
  state.inUse = false;
  assert.deepEqual(await fetch(), broken);
  assert.equal(state.reads, 2);
});

test("reads again after an error once in use", async () => {
  const { state, fetch } = setup(broken);
  await fetch();
  state.inUse = true;
  state.reading = available;
  assert.deepEqual(await fetch(), available);
  assert.equal(state.reads, 2);
});

function setupDiscover() {
  const state = { inUse: false, reads: 0 };
  const discover = createCachedDiscover({
    activity: { inUse: () => state.inUse },
    discover: async (scope) => {
      if (scope.kind !== "global") return [];
      state.reads += 1;
      return [{ key: `read-${state.reads}`, input: {} }];
    },
  });
  return { state, discover };
}

const global = { kind: "global" } as const;
const session = { kind: "session", provider: "antigravity", env: {} } as const;

test("discovers once, then repeats the answer while not in use", async () => {
  const { state, discover } = setupDiscover();
  await discover(global);
  assert.deepEqual(await discover(global), [{ key: "read-1", input: {} }]);
  assert.equal(state.reads, 1);
});

test("repeats an empty discovery while not in use", async () => {
  let reads = 0;
  const discover = createCachedDiscover({
    activity: { inUse: () => false },
    discover: async () => {
      reads += 1;
      return [];
    },
  });
  await discover(global);
  assert.deepEqual(await discover(global), []);
  assert.equal(reads, 1);
});

test("discovers every time while in use", async () => {
  const { state, discover } = setupDiscover();
  state.inUse = true;
  await discover(global);
  assert.deepEqual(await discover(global), [{ key: "read-2", input: {} }]);
});

test("a session scope neither fills nor receives the global answer", async () => {
  const { discover } = setupDiscover();
  assert.deepEqual(await discover(session), []);
  assert.deepEqual(await discover(global), [{ key: "read-1", input: {} }]);
  assert.deepEqual(await discover(session), []);
});
