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
  advance(MINUTE - 1);
  assert.equal(activity.inUse(), true);
  advance(1);
  assert.equal(activity.inUse(), false);
});

test("a late end of one turn leaves the next turn of the same agent open", () => {
  const { now, advance } = clock();
  const activity = createActivity(now);
  activity.turnStarted("a", "t1");
  activity.turnStarted("a", "t2");
  activity.turnEnded("a", "t1");
  advance(HOUR);
  assert.equal(activity.inUse(), true);
  activity.turnEnded("a", "t2");
  advance(30 * MINUTE);
  assert.equal(activity.inUse(), false);
});

test("a turn without an id is one per agent", () => {
  const { now, advance } = clock();
  const activity = createActivity(now);
  activity.turnStarted("a", null);
  activity.turnEnded("a", null);
  advance(30 * MINUTE);
  assert.equal(activity.inUse(), false);
});

test("each turn of an agent expires on its own", () => {
  const { now, advance } = clock();
  const activity = createActivity(now);
  activity.turnStarted("a", "t1");
  advance(HOUR);
  activity.turnStarted("a", "t2");
  advance(HOUR + 1);
  assert.equal(activity.inUse(), true);
  advance(HOUR);
  assert.equal(activity.inUse(), false);
});

test("a gone agent loses all its turns and counts for 30 more minutes", () => {
  const { now, advance } = clock();
  const activity = createActivity(now);
  activity.turnStarted("a", "t1");
  activity.turnStarted("a", "t2");
  advance(HOUR);
  activity.agentGone("a");
  advance(30 * MINUTE - 1);
  assert.equal(activity.inUse(), true);
  advance(1);
  assert.equal(activity.inUse(), false);
});

test("a gone agent leaves the turns of other agents open", () => {
  const { now, advance } = clock();
  const activity = createActivity(now);
  activity.turnStarted("a", "t1");
  activity.turnStarted("b", "t1");
  activity.agentGone("a");
  advance(HOUR);
  assert.equal(activity.inUse(), true);
});

type Handler = (payload: unknown, context: unknown) => Promise<unknown>;

const HOOKS = [
  "agent.create.after",
  "agent.turn.before",
  "agent.turn.after",
  "agent.close.after",
  "agent.archive.after",
];

/** Keeps the hooks a plugin adds and records what reaches the activity. */
function fakeServer(record?: (signal: string) => void) {
  const hooks = new Map<string, Handler>();
  const signals: string[] = [];
  const signal = record ?? ((text: string) => void signals.push(text));
  const cleanup = registerActivityHooks(
    {
      addHook: (name, handler) => {
        hooks.set(name, handler as unknown as Handler);
        return () => void hooks.delete(name);
      },
    },
    {
      touched: () => signal("touched"),
      turnStarted: (id, turnId) => signal(`started ${id} ${turnId}`),
      turnEnded: (id, turnId) => signal(`ended ${id} ${turnId}`),
      agentGone: (id) => signal(`gone ${id}`),
      inUse: () => false,
    },
  );
  const emit = async (provider: string) => {
    for (const name of HOOKS) {
      const handler = hooks.get(name);
      assert.ok(handler, `missing hook ${name}`);
      await handler({ agent: { id: "a", provider }, turnId: "t1" }, {});
    }
  };
  return { hooks, signals, cleanup, emit };
}

test("passes the events of Antigravity agents to the activity", async () => {
  const { emit, signals } = fakeServer();
  await emit("antigravity");
  assert.deepEqual(signals, ["touched", "started a t1", "ended a t1", "gone a", "gone a"]);
});

test("ignores agents of other providers", async () => {
  const { emit, signals } = fakeServer();
  await emit("claude");
  assert.deepEqual(signals, []);
});

test("a hook never throws and signals nothing on a broken payload", async () => {
  const { hooks, signals } = fakeServer();
  assert.equal(hooks.size, HOOKS.length);
  for (const handler of hooks.values()) {
    for (const payload of [undefined, null, {}, { agent: null }]) await handler(payload, {});
  }
  assert.deepEqual(signals, []);
});

test("a hook never throws when the activity does", async () => {
  const { emit } = fakeServer(() => {
    throw new Error("boom");
  });
  await emit("antigravity");
});

test("the cleanup removes every hook", () => {
  const { hooks, cleanup } = fakeServer();
  assert.equal(hooks.size, HOOKS.length);
  cleanup();
  assert.equal(hooks.size, 0);
});
