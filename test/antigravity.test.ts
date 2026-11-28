import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { discover, fetchUsage, findCli, type Run, runProcess } from "../server/antigravity";

const bucket = (id: string, window: string, remaining_fraction: number, reset_time: string) => ({
  id,
  window,
  remaining_fraction,
  reset_time,
});

const payload = {
  status: "SUCCESS",
  command: {
    name: "usage",
    data: {
      groups: [
        {
          name: "Gemini Models",
          buckets: [
            bucket("gemini-weekly", "weekly", 0.75, "2026-12-03T18:11:32Z"),
            bucket("gemini-5h", "5h", 1, "2026-11-27T23:31:18Z"),
          ],
        },
        {
          name: "Claude and GPT models",
          buckets: [bucket("3p-5h", "5h", 1, "1970-01-01T00:00:00Z")],
        },
      ],
    },
  },
};

type Result = Awaited<ReturnType<Run>>;
const ok = (stdout: string): Result => ({ code: 0, stdout, stderr: "", timedOut: false });

/** Answers `--version` with `version` and anything else with `usage`; records the calls. */
function fake(usage: Partial<Result> = {}, version = "1.5.18\n") {
  const calls: string[][] = [];
  const run: Run = async (_file, args) => {
    calls.push(args);
    return args[0] === "--version" ? ok(version) : { ...ok(JSON.stringify(payload)), ...usage };
  };
  return { run, calls };
}

const errorOf = async (run: Run) => {
  const report = await fetchUsage({}, run, "agy");
  assert.equal(report.status, "error");
  return report.status === "error" ? report.error : "";
};

test("turns each bucket into a window", async () => {
  const report = await fetchUsage({}, fake().run, "agy");
  assert.equal(report.status, "available");
  if (report.status !== "available") return;
  assert.deepEqual(
    report.windows.map(({ id, label, usedPct, durationSeconds }) => [
      id,
      label,
      usedPct,
      durationSeconds,
    ]),
    [
      ["gemini-weekly", "Gemini · weekly", 25, 604800],
      ["gemini-5h", "Gemini · 5 hours", 0, 18000],
      ["3p-5h", "Claude and GPT · 5 hours", 0, 18000],
    ],
  );
  assert.equal(report.windows[0]?.resetsAt, "2026-12-03T18:11:32Z");
});

test("omits a 1970 reset time", async () => {
  const report = await fetchUsage({}, fake().run, "agy");
  if (report.status !== "available") return assert.fail("expected a report");
  assert.equal(report.windows[2]?.resetsAt ?? null, null);
});

test("asks for usage only after checking the version", async () => {
  const { run, calls } = fake();
  await fetchUsage({}, run, "agy");
  assert.deepEqual(calls, [
    ["--version"],
    ["--output-format", "json", "--print-timeout", "15s", "-p", "/usage"],
  ]);
});

test("never sends /usage to an older agy", async () => {
  const { run, calls } = fake({}, "1.5.9\n");
  assert.match(await errorOf(run), /1\.5\.18 or later/);
  assert.deepEqual(calls, [["--version"]]);
});

test("reports a timeout", async () => {
  assert.match(await errorOf(fake({ code: null, timedOut: true }).run), /timed out/);
});

test("reports a failed command without echoing its output", async () => {
  const error = await errorOf(
    fake({ code: 1, stdout: "https://accounts.google.com/?state=secret" }).run,
  );
  assert.match(error, /sign in/i);
  assert.doesNotMatch(error, /https|secret/);
});

test("rejects output it does not recognize", async () => {
  for (const stdout of [
    "not json",
    JSON.stringify({ status: "SUCCESS", response: "Here is your usage" }),
    JSON.stringify({ ...payload, status: "ERROR" }),
    JSON.stringify({ status: "SUCCESS", command: { name: "usage", data: { groups: [] } } }),
  ]) {
    assert.match(await errorOf(fake({ stdout }).run), /Unrecognized/);
  }
});

test("finds an account only in global scope with agy present", async () => {
  const global = { kind: "global" } as const;
  assert.deepEqual(await discover(global, fake().run, "agy"), [{ key: "default", input: {} }]);
  const missing: Run = async () => ({ code: null, stdout: "", stderr: "", timedOut: false });
  assert.deepEqual(await discover(global, missing, "agy"), []);
  const session = { kind: "session", provider: "claude", env: {} } as const;
  assert.deepEqual(await discover(session, fake().run, "agy"), []);
});

test("finds the CLI from the override, the install folder, then PATH", () => {
  const env = { LOCALAPPDATA: "C:\\Local" };
  assert.equal(findCli("win32", { ANTIGRAVITY_USAGE_CLI: "D:\\agy.exe" }), "D:\\agy.exe");
  assert.equal(
    findCli("win32", env, "C:\\Users\\a", () => true),
    "C:\\Local\\agy\\bin\\agy.exe",
  );
  assert.equal(findCli("linux", {}, "/home/a", () => true), "/home/a/.local/bin/agy");
  assert.equal(findCli("linux", {}, "/home/a", () => false), "agy");
});

/** A child that ignores the kill: `close` arrives only if the test emits it. */
function stuckChild() {
  const killed: unknown[] = [];
  const child = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill: (signal: unknown) => killed.push(signal) > 0,
  });
  const start = (() => child) as unknown as NonNullable<Parameters<typeof runProcess>[3]>;
  return { child, killed, start };
}

test("a timeout answers even if the child never closes", async () => {
  const { child, killed, start } = stuckChild();
  const running = runProcess("definitely-not-a-program-xyz", [], 20, start);
  child.stdout.write("partial");
  // Without its own timer a missing answer would let the test process exit unreported.
  let guard: NodeJS.Timeout | undefined;
  const result = await Promise.race([
    running,
    new Promise<"no answer">((resolve) => (guard = setTimeout(resolve, 1_000, "no answer"))),
  ]);
  clearTimeout(guard);
  assert.deepEqual(result, { code: null, stdout: "partial", stderr: "", timedOut: true });
  assert.deepEqual(killed, ["SIGKILL"]);
  assert.equal(child.stdout.destroyed, true);
  assert.equal(child.stderr.destroyed, true);
  // A late close or error changes nothing.
  child.emit("error", new Error("late"));
  child.emit("close", 0);
  assert.equal((await running).timedOut, true);
});

test("a missing program does not crash and a hanging one is stopped", async () => {
  assert.equal((await runProcess("definitely-not-a-program-xyz", [])).code, null);
  const hung = await runProcess(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], 200);
  assert.equal(hung.timedOut, true);
});
