import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { posix, win32 } from "node:path";
import {
  type UsageAccount,
  type UsageReport,
  type UsageScope,
  windowFromUsedPct,
} from "@getpaseo/plugin/server/usage";
import { z } from "zod";

// The oldest version seen answering `/usage` without a model turn.
const MIN_VERSION = [1, 5, 18] as const;
// Paseo gives a fetch 20 seconds, shared by the version check and the usage command.
const VERSION_TIMEOUT_MS = 4_000;
const USAGE_TIMEOUT_MS = 15_000;
const USAGE_ARGS = ["--output-format", "json", "--print-timeout", "15s", "-p", "/usage"];

const outputSchema = z.object({
  status: z.literal("SUCCESS"),
  command: z.object({
    name: z.literal("usage"),
    data: z.object({
      groups: z
        .array(
          z.object({
            name: z.string(),
            buckets: z.array(
              z.object({
                id: z.string(),
                window: z.string(),
                remaining_fraction: z.number().min(0).max(1),
                reset_time: z.string().optional(),
              }),
            ),
          }),
        )
        .min(1),
    }),
  }),
});

type Output = z.infer<typeof outputSchema>;

const WINDOWS: Record<string, { label: string; short: string; seconds: number }> = {
  weekly: { label: "weekly", short: "wk", seconds: 7 * 24 * 3600 },
  "5h": { label: "5 hours", short: "5h", seconds: 5 * 3600 },
};

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export type Run = (file: string, args: string[], timeoutMs?: number) => Promise<RunResult>;

/** Runs a program with stdin closed, so a sign-in prompt ends instead of waiting. */
export function runProcess(
  file: string,
  args: string[],
  timeoutMs = USAGE_TIMEOUT_MS,
  start: typeof spawn = spawn,
) {
  return new Promise<RunResult>((resolve) => {
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let finished = false;
    const child = start(file, args, {
      cwd: tmpdir(),
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    // `close` can fail to arrive, for example while another process holds the pipes.
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
      finish(null);
      child.stdout.destroy();
      child.stderr.destroy();
    }, timeoutMs);
    const finish = (code: number | null) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    };
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    child.on("error", () => finish(null));
    child.on("close", finish);
  });
}

/** The default install folder is checked before PATH: a running daemon may have an old PATH. */
export function findCli(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
  exists: (path: string) => boolean = existsSync,
): string {
  const override = env.ANTIGRAVITY_USAGE_CLI?.trim();
  if (override) return override;
  const installed =
    platform === "win32"
      ? win32.join(env.LOCALAPPDATA ?? win32.join(home, "AppData", "Local"), "agy", "bin", "agy.exe")
      : posix.join(home, ".local", "bin", "agy");
  return exists(installed) ? installed : "agy";
}

export async function discover(
  scope: UsageScope,
  run: Run = runProcess,
  cli: string = findCli(),
): Promise<UsageAccount[]> {
  if (scope.kind !== "global") return [];
  const { code } = await run(cli, ["--version"], VERSION_TIMEOUT_MS);
  return code === 0 ? [{ key: "default", input: {} }] : [];
}

function isSupported(version: string): boolean {
  const found = /(\d+)\.(\d+)\.(\d+)/.exec(version);
  if (!found) return false;
  for (const [index, minimum] of MIN_VERSION.entries()) {
    const part = Number(found[index + 1]);
    if (part !== minimum) return part > minimum;
  }
  return true;
}

function parseOutput(stdout: string): Output | null {
  try {
    const parsed = outputSchema.safeParse(JSON.parse(stdout));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function toReport(output: Output): UsageReport {
  const windows = output.command.data.groups.flatMap((group) => {
    const name = group.name.replace(/\s+models$/i, "");
    return group.buckets.map((bucket) => {
      const known = WINDOWS[bucket.window];
      const resets = Date.parse(bucket.reset_time ?? "");
      return windowFromUsedPct({
        id: bucket.id,
        label: `${name} · ${known?.label ?? bucket.window}`,
        shortLabel: `${name[0] ?? ""} ${known?.short ?? bucket.window}`,
        summary: bucket.window === "weekly",
        utilizationPct: Math.round((1 - bucket.remaining_fraction) * 1000) / 10,
        durationSeconds: known?.seconds,
        resetsAt: resets > 0 ? bucket.reset_time : null,
      });
    });
  });
  return { status: "available", windows };
}

const failure = (error: string): UsageReport => ({ status: "error", error });

/** Error texts are fixed: command output can hold sign-in URLs or account details. */
export async function fetchUsage(
  _input: unknown,
  run: Run = runProcess,
  cli: string = findCli(),
): Promise<UsageReport> {
  const version = await run(cli, ["--version"], VERSION_TIMEOUT_MS);
  if (version.timedOut) return failure("agy timed out.");
  if (version.code !== 0) return failure("agy could not be started.");
  if (!isSupported(version.stdout)) return failure("Update agy to 1.5.18 or later.");

  const { code, stdout, timedOut } = await run(cli, USAGE_ARGS, USAGE_TIMEOUT_MS);
  if (timedOut) return failure("agy timed out. Run `agy` in a terminal to check your sign-in.");
  if (code !== 0) return failure("agy failed. Run `agy` in a terminal and sign in.");
  const output = parseOutput(stdout);
  if (!output || output.command.data.groups.every((group) => group.buckets.length === 0)) {
    return failure("Unrecognized output from agy.");
  }
  return toReport(output);
}
