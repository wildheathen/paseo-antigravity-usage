import type { PluginServerContext } from "@getpaseo/plugin/server";

const IDLE_MS = 30 * 60_000;
// A turn whose end never arrives must not keep the quota refreshing forever.
const MAX_TURN_MS = 2 * 60 * 60_000;
const PROVIDER = "antigravity";

export interface Activity {
  /** An agent was created. */
  touched(): void;
  /** Without a turn id, an agent has one open turn. */
  turnStarted(agentId: string, turnId?: string | null): void;
  turnEnded(agentId: string, turnId?: string | null): void;
  /** An agent was closed or archived: none of its turns is still running. */
  agentGone(agentId: string): void;
  /** True during a turn, and for `idleMs` after the last signal. */
  inUse(): boolean;
}

export function createActivity(now: () => number, idleMs: number = IDLE_MS): Activity {
  const turns = new Map<string, { agentId: string; started: number }>();
  let lastSignal = -Infinity;
  const touched = () => {
    lastSignal = now();
  };
  const keyOf = (agentId: string, turnId: string | null = null) =>
    JSON.stringify([agentId, turnId]);
  return {
    touched,
    turnStarted(agentId, turnId) {
      turns.set(keyOf(agentId, turnId), { agentId, started: now() });
      touched();
    },
    turnEnded(agentId, turnId) {
      turns.delete(keyOf(agentId, turnId));
      touched();
    },
    agentGone(agentId) {
      for (const [key, turn] of turns) {
        if (turn.agentId === agentId) turns.delete(key);
      }
      touched();
    },
    inUse() {
      const time = now();
      for (const [key, { started }] of turns) {
        if (time - started > MAX_TURN_MS) turns.delete(key);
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
  const only = async <Payload extends { agent: { provider: string } }>(
    payload: Payload,
    signal: (payload: Payload) => void,
  ) => {
    try {
      if (payload.agent.provider === PROVIDER) signal(payload);
    } catch {
      // A hook must never fail the agent it watches.
    }
  };
  const gone = <Payload extends { agent: { id: string; provider: string } }>(payload: Payload) =>
    only(payload, ({ agent }) => activity.agentGone(agent.id));
  const removers = [
    server.addHook("agent.create.after", (payload) => only(payload, () => activity.touched())),
    server.addHook("agent.turn.before", (payload) =>
      only(payload, ({ agent, turnId }) => activity.turnStarted(agent.id, turnId)),
    ),
    server.addHook("agent.turn.after", (payload) =>
      only(payload, ({ agent, turnId }) => activity.turnEnded(agent.id, turnId)),
    ),
    server.addHook("agent.close.after", gone),
    server.addHook("agent.archive.after", gone),
  ];
  return () => {
    for (const remove of removers) remove();
  };
}
