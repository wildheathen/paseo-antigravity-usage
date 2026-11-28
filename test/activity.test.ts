import assert from "node:assert/strict";
import { test } from "node:test";
import { createActivity, registerActivityHooks } from "../server/activity";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

function clock() {
  let time = 1_000_000;
  return { now: () => time, advance: (ms: number) => (time += ms) };
}

test("is not in use before any signal", () => {
  assert.equal(createActivity(clock().now).inUse(), false);
});

test("a created agent counts for 30 minutes", () => {
  const { now, advance } = clock();
  const activity = createActivity(now);
  activity.touched();
  advance(30 * MINUTE - 1);
  assert.equal(activity.inUse(), true);
  advance(1);
  assert.equal(activity.inUse(), false);
});

test("a finished turn counts for 30 minutes from its end", () => {
  const { now, advance } = clock();
  const activity = createActivity(now);
  activity.turnStarted("a");
  advance(HOUR);
  activity.turnEnded("a");
  advance(30 * MINUTE - 1);
  assert.equal(activity.inUse(), true);
  advance(1);
  assert.equal(activity.inUse(), false);
});

test("a turn in progress counts past the idle time", () => {
  const { now, advance } = clock();
  const activity = createActivity(now);
  activity.turnStarted("a");
  advance(2 * HOUR);
  assert.equal(activity.inUse(), true);
});

test("a turn open for more than 2 hours no longer counts", () => {
  const { now, advance } = clock();
  const activity = createActivity(now);
  activity.turnStarted("a");
  advance(2 * HOUR + 1);
  assert.equal(activity.inUse(), false);
});

test("one agent ending its turn leaves the other turn in progress", () => {
  const { now, advance } = clock();
  const activity = createActivity(now);
  activity.turnStarted("a");
  activity.turnStarted("b");
  activity.turnEnded("a");
  advance(HOUR);
  assert.equal(activity.inUse(), true);
  activity.turnEnded("b");
  advance(30 * MINUTE);
  assert.equal(activity.inUse(), false);
});

test("accepts another idle time", () => {
  const { now, advance } = clock();
  const activity = createActivity(now, MINUTE);
  activity.touched();
  advance(MINUTE);
  assert.equal(activity.inUse(), false);
});

type Handler = (payload: unknown, context: unknown) => Promise<unknown>;

/** Keeps the hooks a plugin adds and records what reaches the activity. */
function fakeServer() {
  const hooks = new Map<string, Handler>();
  const signals: string[] = [];
  const cleanup = registerActivityHooks(
    {
      addHook: (name, handler) => {
        hooks.set(name, handler as unknown as Handler);
        return () => void hooks.delete(name);
      },
    },
    {
      touched: () => void signals.push("touched"),
      turnStarted: (id) => void signals.push(`started ${id}`),
      turnEnded: (id) => void signals.push(`ended ${id}`),
      inUse: () => false,
    },
  );
  const emit = async (provider: string) => {
    for (const name of ["agent.create.after", "agent.turn.before", "agent.turn.after"]) {
      await hooks.get(name)?.({ agent: { id: "a", provider } }, {});
    }
  };
  return { hooks, signals, cleanup, emit };
}

test("passes the events of Antigravity agents to the activity", async () => {
  const { emit, signals } = fakeServer();
  await emit("antigravity");
  assert.deepEqual(signals, ["touched", "started a", "ended a"]);
});

test("ignores agents of other providers", async () => {
  const { emit, signals } = fakeServer();
  await emit("claude");
  assert.deepEqual(signals, []);
});

test("a hook never throws", async () => {
  const { hooks } = fakeServer();
  for (const handler of hooks.values()) await handler({}, {});
});

test("the cleanup removes every hook", () => {
  const { hooks, cleanup } = fakeServer();
  assert.equal(hooks.size, 3);
  cleanup();
  assert.equal(hooks.size, 0);
});
