import type { PluginServerContext } from "@getpaseo/plugin/server";

const IDLE_MS = 30 * 60_000;
// A turn whose end never arrives must not keep the quota refreshing forever.
const MAX_TURN_MS = 2 * 60 * 60_000;
const PROVIDER = "antigravity";

export interface Activity {
  /** An agent was created. */
  touched(): void;
  turnStarted(agentId: string): void;
  turnEnded(agentId: string): void;
  /** True during a turn, and for `idleMs` after the last signal. */
  inUse(): boolean;
}

export function createActivity(now: () => number, idleMs: number = IDLE_MS): Activity {
  const turns = new Map<string, number>();
  let lastSignal = -Infinity;
  const touched = () => {
    lastSignal = now();
  };
  return {
    touched,
    turnStarted(agentId) {
      turns.set(agentId, now());
      touched();
    },
    turnEnded(agentId) {
      turns.delete(agentId);
      touched();
    },
    inUse() {
      const time = now();
      for (const [agentId, started] of turns) {
        if (time - started > MAX_TURN_MS) turns.delete(agentId);
      }
      return turns.size > 0 || time - lastSignal < idleMs;
    },
  };
}

/** Feeds the activity from the hooks of Antigravity agents. Returns what removes the hooks. */
export function registerActivityHooks(
  server: Pick<PluginServerContext, "addHook">,
  activity: Activity,
): () => void {
  const only = async (agent: { provider: string } | undefined, signal: () => void) => {
    if (agent?.provider === PROVIDER) signal();
  };
  const removers = [
    server.addHook("agent.create.after", ({ agent }) => only(agent, () => activity.touched())),
    server.addHook("agent.turn.before", ({ agent }) =>
      only(agent, () => activity.turnStarted(agent.id)),
    ),
    server.addHook("agent.turn.after", ({ agent }) =>
      only(agent, () => activity.turnEnded(agent.id)),
    ),
  ];
  return () => {
    for (const remove of removers) remove();
  };
}
