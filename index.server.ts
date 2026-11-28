import type { PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import { createActivity, registerActivityHooks } from "./server/activity";
import { discover, fetchUsage } from "./server/antigravity";
import { createCachedDiscover, createCachedFetch } from "./server/cache";

export default function contribute(server: PluginServerContext) {
  const activity = createActivity(Date.now);
  const removeHooks = registerActivityHooks(server, activity);
  const cachedFetch = createCachedFetch({
    activity,
    fetch: () => fetchUsage({}),
    now: Date.now,
  });
  server.registerUsageSource({
    id: "antigravity-quota",
    label: "Antigravity",
    icon: "icon.svg",
    providers: ["antigravity"],
    input: z.strictObject({}),
    discover: createCachedDiscover({ activity, discover: (scope) => discover(scope) }),
    fetch: () => cachedFetch(),
  });
  return removeHooks;
}
