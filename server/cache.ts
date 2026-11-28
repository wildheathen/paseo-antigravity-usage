import type { UsageAccount, UsageReport, UsageScope } from "@getpaseo/plugin/server/usage";
import type { Activity } from "./activity";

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
  return async () => {
    if (last && !activity.inUse()) {
      const { report, at } = last;
      return report.status === "available"
        ? { ...report, observedAt: new Date(at).toISOString() }
        : report;
    }
    const report = await fetch();
    last = { report, at: now() };
    return report;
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
  return async (scope) => {
    if (scope.kind !== "global") return discover(scope);
    if (last && !activity.inUse()) return last;
    last = await discover(scope);
    return last;
  };
}
