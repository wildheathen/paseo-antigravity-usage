import type { UsageAccount, UsageReport, UsageScope } from "@getpaseo/plugin/server/usage";
import type { Activity } from "./activity";

/** Keeps the running read, so only one agy runs at a time. A finished or failed one is dropped. */
function shared<Args extends unknown[], Value>(read: (...args: Args) => Promise<Value>) {
  let running: Promise<Value> | undefined;
  return {
    running: () => running,
    start(...args: Args) {
      running = read(...args).finally(() => {
        running = undefined;
      });
      return running;
    },
  };
}

/** Reads while Antigravity is in use, and once before there is anything to show. */
export function createCachedFetch({
  activity,
  fetch,
  now,
}: {
  activity: Pick<Activity, "inUse">;
  fetch: () => Promise<UsageReport>;
  now: () => number;
}): () => Promise<UsageReport> {
  let last: { report: UsageReport; at: number } | undefined;
  const reading = shared(async () => {
    const report = await fetch();
    last = { report, at: now() };
    return report;
  });
  return async () => {
    const running = reading.running();
    if (running) return running;
    if (last && !activity.inUse()) {
      const { report, at } = last;
      return report.status === "available"
        ? { ...report, observedAt: new Date(at).toISOString() }
        : report;
    }
    return reading.start();
  };
}

/** The same rule for discovery. Only the global scope runs agy, so only it is remembered. */
export function createCachedDiscover({
  activity,
  discover,
}: {
  activity: Pick<Activity, "inUse">;
  discover: (scope: UsageScope) => Promise<UsageAccount[]>;
}): (scope: UsageScope) => Promise<UsageAccount[]> {
  let last: UsageAccount[] | undefined;
  const reading = shared(async (scope: UsageScope) => {
    last = await discover(scope);
    return last;
  });
  return async (scope) => {
    if (scope.kind !== "global") return discover(scope);
    const running = reading.running();
    if (running) return running;
    if (last && !activity.inUse()) return last;
    return reading.start(scope);
  };
}
