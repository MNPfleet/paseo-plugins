// React hooks for the agent manager plugin client.
// Wraps useRpc for each RPC with caching and debounced filter state.

import { useEffect, useState, useCallback } from "react";
import { useRpc } from "@getpaseo/plugin/client";
import {
  agentManagerList,
  agentManagerRoute,
  agentLoopStart,
  agentLoopStop,
  agentLoopStatus,
  type AgentManagerListInput,
  type AgentManagerRouteInput,
  type AgentLoopStartInput,
  type AgentLoopStopInput,
  type AgentLoopStatusInput,
} from "../shared/contracts";

// Simple TTL cache keyed by RPC name + JSON input
const cache = new Map<string, { value: any; expires: number }>();
const TTL_MS = 5000;

function cachedCall<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && hit.expires > now) return Promise.resolve(hit.value);
  return fn().then((v) => {
    cache.set(key, { value: v, expires: now + TTL_MS });
    return v;
  });
}

export function useAgentManagerList(input: AgentManagerListInput) {
  const call = useRpc(agentManagerList);
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const fetchList = useCallback(async () => {
    setLoading(true);
    try {
      const key = `agentManagerList:${JSON.stringify(input)}`;
      const res = await cachedCall(key, () => call(input));
      setData(res);
      setError(null);
    } catch (e: any) {
      setError(e?.message || String(e));
    } finally {
      setLoading(false);
    }
  }, [call, JSON.stringify(input)]);

  useEffect(() => {
    fetchList();
    const id = setInterval(fetchList, 12000);
    return () => clearInterval(id);
  }, [fetchList]);

  return { data, error, loading, refetch: fetchList };
}

export function useAgentManagerRoute() {
  const call = useRpc(agentManagerRoute);

  const route = useCallback(
    async (input: AgentManagerRouteInput) => {
      const key = `agentManagerRoute:${JSON.stringify(input)}`;
      return cachedCall(key, () => call(input));
    },
    [call],
  );

  return { route };
}

export function useAgentLoop() {
  const startCall = useRpc(agentLoopStart);
  const stopCall = useRpc(agentLoopStop);
  const statusCall = useRpc(agentLoopStatus);

  const start = useCallback(
    async (input: AgentLoopStartInput) => {
      const key = `agentLoopStart:${JSON.stringify(input)}`;
      return cachedCall(key, () => startCall(input));
    },
    [startCall],
  );

  const stop = useCallback(
    async (input: AgentLoopStopInput) => {
      return stopCall(input);
    },
    [stopCall],
  );

  const status = useCallback(
    async (input: AgentLoopStatusInput) => {
      return statusCall(input);
    },
    [statusCall],
  );

  return { start, stop, status };
}
