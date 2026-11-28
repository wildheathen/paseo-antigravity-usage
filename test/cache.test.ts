import assert from "node:assert/strict";
import { test } from "node:test";
import type { UsageAccount, UsageReport } from "@getpaseo/plugin/server/usage";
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

/** A reader that stays pending until the test settles it. */
function held<T>() {
  const calls: { resolve: (value: T) => void; reject: (error: Error) => void }[] = [];
  const read = () =>
    new Promise<T>((resolve, reject) => {
      calls.push({ resolve, reject });
    });
  return { read, calls };
}

const statuses = async (both: Promise<PromiseSettledResult<unknown>[]>) =>
  (await both).map((result) => result.status);

for (const inUse of [false, true]) {
  test(`calls during a fetch share it (in use: ${inUse})`, async () => {
    const { read, calls } = held<UsageReport>();
    const fetch = createCachedFetch({ activity: { inUse: () => inUse }, fetch: read, now: Date.now });
    const both = Promise.all([fetch(), fetch()]);
    assert.equal(calls.length, 1);
    calls[0]?.resolve(available);
    assert.deepEqual(await both, [available, available]);
  });
}

test("a fetch after a finished one reads again while in use", async () => {
  const { read, calls } = held<UsageReport>();
  const fetch = createCachedFetch({ activity: { inUse: () => true }, fetch: read, now: Date.now });
  const first = fetch();
  calls[0]?.resolve(available);
  await first;
  const second = fetch();
  assert.equal(calls.length, 2);
  calls[1]?.resolve(broken);
  assert.deepEqual(await second, broken);
});

test("a call during a fetch shares it even after use ends", async () => {
  const { read, calls } = held<UsageReport>();
  let inUse = true;
  const fetch = createCachedFetch({ activity: { inUse: () => inUse }, fetch: read, now: Date.now });
  const first = fetch();
  calls[0]?.resolve(broken);
  await first;
  const running = fetch();
  inUse = false;
  const late = fetch();
  calls[1]?.resolve(available);
  assert.deepEqual(await Promise.all([running, late]), [available, available]);
});

test("a call during a discovery shares it even after use ends", async () => {
  const { read, calls } = held<UsageAccount[]>();
  let inUse = true;
  const discover = createCachedDiscover({ activity: { inUse: () => inUse }, discover: read });
  const first = discover(global);
  calls[0]?.resolve([]);
  await first;
  const running = discover(global);
  inUse = false;
  const late = discover(global);
  const found = [{ key: "default", input: {} }];
  calls[1]?.resolve(found);
  assert.deepEqual(await Promise.all([running, late]), [found, found]);
});

test("a thrown fetch reaches every caller and the next call reads again", async () => {
  const { read, calls } = held<UsageReport>();
  const fetch = createCachedFetch({ activity: { inUse: () => false }, fetch: read, now: Date.now });
  const both = Promise.allSettled([fetch(), fetch()]);
  assert.equal(calls.length, 1);
  calls[0]?.reject(new Error("boom"));
  assert.deepEqual(await statuses(both), ["rejected", "rejected"]);
  const next = fetch();
  assert.equal(calls.length, 2);
  calls[1]?.resolve(available);
  assert.deepEqual(await next, available);
});

test("calls during a discovery share it", async () => {
  const { read, calls } = held<UsageAccount[]>();
  const discover = createCachedDiscover({ activity: { inUse: () => true }, discover: read });
  const both = Promise.all([discover(global), discover(global)]);
  assert.equal(calls.length, 1);
  calls[0]?.resolve([]);
  assert.deepEqual(await both, [[], []]);
  const next = discover(global);
  assert.equal(calls.length, 2);
  calls[1]?.resolve([]);
  await next;
});

test("a thrown discovery reaches every caller and the next call discovers again", async () => {
  const { read, calls } = held<UsageAccount[]>();
  const discover = createCachedDiscover({ activity: { inUse: () => false }, discover: read });
  const both = Promise.allSettled([discover(global), discover(global)]);
  assert.equal(calls.length, 1);
  calls[0]?.reject(new Error("boom"));
  assert.deepEqual(await statuses(both), ["rejected", "rejected"]);
  const next = discover(global);
  assert.equal(calls.length, 2);
  calls[1]?.resolve([]);
  assert.deepEqual(await next, []);
});
