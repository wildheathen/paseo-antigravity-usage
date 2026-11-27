import type { PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import { discover, fetchUsage } from "./server/antigravity";

export default function contribute(server: PluginServerContext) {
  server.registerUsageSource({
    id: "antigravity-quota",
    label: "Antigravity",
    icon: "icon.svg",
    providers: ["antigravity"],
    input: z.strictObject({}),
    discover: (scope) => discover(scope),
    fetch: (input) => fetchUsage(input),
  });
  return () => {};
}
