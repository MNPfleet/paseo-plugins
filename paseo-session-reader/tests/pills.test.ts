import { beforeEach, describe, expect, it, vi } from "vitest";
import { PILL_BLANK, startPillSync } from "../client/pills";
import { makePillRig, pressTwice } from "./helpers";

function makeClient() {
  const rig = makePillRig([
    { agent: { id: "ag-1", workspaceId: "ws-1", status: "idle" } },
    { agent: { id: "ag-2", workspaceId: undefined, status: "idle" } }, // no workspaceId → no pills
  ]);
  const client = {
    paseo: { agents: { list: rig.list } },
    addComposerPill: rig.addComposerPill,
  } as any;
  return { client, ...rig };
}

// Handlers mirror the speed-pill + follow-variant contract.
const makeHandlers = () => ({
  onReadPress: vi.fn(),
  onReadMore: vi.fn(),
  onStop: vi.fn(),
  onFollowToggle: vi.fn(),
  onAgentSynced: vi.fn(),
});
beforeEach(() => vi.clearAllMocks());

const pillCall = (m: ReturnType<typeof makeClient>, id: string) =>
  m.addComposerPill.mock.calls.find((c: any) => c[0].id === id)![0];

describe("startPillSync", () => {
  it("registers speed + follow pills for workspace agents", async () => {
    const m = makeClient();
    const handlers = makeHandlers();
    const ctl = startPillSync(m.client, handlers);
    await vi.waitFor(() => expect(m.addComposerPill).toHaveBeenCalledTimes(2));
    const ids = m.addComposerPill.mock.calls.map((c: any) => c[0].id).sort();
    expect(ids).toEqual(["read-follow", "read-speed"]);
    expect(pillCall(m, "read-speed").agentId).toBe("ag-1");
    expect(pillCall(m, "read-speed").workspaceId).toBe("ws-1");
    expect(handlers.onAgentSynced).toHaveBeenCalledWith("ag-1", undefined);
    ctl.stop();
  });

  it("forwards agent titles for the voice name rule", async () => {
    const m = makeClient();
    m.client.paseo.agents.list = (() => {
      const inner = m.list;
      void inner;
      return async () => ({
        entries: [{ agent: { id: "ag-9", workspaceId: "ws-1", title: "Ellis" } }],
        subscription: m.subscription,
      });
    })();
    const handlers = makeHandlers();
    const ctl = startPillSync(m.client, handlers);
    await vi.waitFor(() => expect(m.addComposerPill).toHaveBeenCalledTimes(2));
    expect(handlers.onAgentSynced).toHaveBeenCalledWith("ag-9", "Ellis");
    ctl.stop();
  });

  it("idle speed pill is an instant action with Gauge + value", async () => {
    const m = makeClient();
    const handlers = makeHandlers();
    const ctl = startPillSync(m.client, handlers);
    await vi.waitFor(() => expect(m.addComposerPill).toHaveBeenCalledTimes(2));
    const speed = pillCall(m, "read-speed");
    // Proven action button only: no menus, no popovers, long-known icon.
    expect(speed.button.behavior.kind).toBe("action");
    expect(speed.button.icon).toBe("Gauge");
    expect(speed.button.label).toBe("1.25x");
    ctl.stop();
  });

  it("speed single tap reads last-1 after the window; double reads last-2", async () => {
    vi.useFakeTimers();
    try {
      const m = makeClient();
      const handlers = makeHandlers();
      const onSpeedChange = vi.fn();
      const ctl = startPillSync(m.client, handlers, { onSpeedChange });
      await vi.waitFor(() => expect(m.addComposerPill).toHaveBeenCalledTimes(2));
      const speed = pillCall(m, "read-speed");
      speed.button.behavior.onPress();
      // Nothing yet: the single waits out the double-tap window.
      expect(handlers.onReadPress).not.toHaveBeenCalled();
      vi.advanceTimersByTime(450);
      expect(handlers.onReadPress).toHaveBeenCalledWith("ag-1");
      expect(handlers.onStop).not.toHaveBeenCalled();
      expect(onSpeedChange).not.toHaveBeenCalled();
      ctl.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("speed double-tap reads last-2 with no speed change", async () => {
    const m = makeClient();
    const handlers = makeHandlers();
    const onSpeedChange = vi.fn();
    const ctl = startPillSync(m.client, handlers, { onSpeedChange });
    await vi.waitFor(() => expect(m.addComposerPill).toHaveBeenCalledTimes(2));
    pressTwice(pillCall(m, "read-speed").button);
    expect(handlers.onReadMore).toHaveBeenCalledWith("ag-1", 2);
    expect(handlers.onReadPress).not.toHaveBeenCalled();
    expect(handlers.onStop).not.toHaveBeenCalled();
    expect(onSpeedChange).not.toHaveBeenCalled();
    expect(ctl.getSpeedKey()).toBe("1.25");
    ctl.stop();
  });

  it("follow single tap toggles after the window; double cycles speed", async () => {
    vi.useFakeTimers();
    try {
      const m = makeClient();
      const handlers = makeHandlers();
      const onSpeedChange = vi.fn();
      const ctl = startPillSync(m.client, handlers, { onSpeedChange });
      await vi.waitFor(() => expect(m.addComposerPill).toHaveBeenCalledTimes(2));
      const follow = pillCall(m, "read-follow");
      follow.button.behavior.onPress();
      expect(handlers.onFollowToggle).not.toHaveBeenCalled();
      vi.advanceTimersByTime(450);
      expect(handlers.onFollowToggle).toHaveBeenCalledWith("ag-1");
      expect(onSpeedChange).not.toHaveBeenCalled();
      ctl.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("follow double-tap cycles the speed without toggling", async () => {
    const m = makeClient();
    const handlers = makeHandlers();
    const onSpeedChange = vi.fn();
    const ctl = startPillSync(m.client, handlers, { onSpeedChange });
    await vi.waitFor(() => expect(m.addComposerPill).toHaveBeenCalledTimes(2));
    pressTwice(pillCall(m, "read-follow").button);
    expect(onSpeedChange).toHaveBeenCalledWith("1.5");
    expect(ctl.getSpeedKey()).toBe("1.5");
    expect(handlers.onFollowToggle).not.toHaveBeenCalled();
    // The speed pill repaints to confirm (Rabbit + new value).
    const reg = m.registrations.get("read-speed:ag-1")!;
    const repainted = reg.update.mock.calls[reg.update.mock.calls.length - 1][0];
    expect(repainted.label).toBe("1.5x");
    expect(repainted.icon).toBe("Rabbit");
    ctl.stop();
  });

  it("speed pill icon reflects the speed level", async () => {
    const m = makeClient();
    const handlers = makeHandlers();
    const ctl = startPillSync(m.client, handlers);
    await vi.waitFor(() => expect(m.addComposerPill).toHaveBeenCalledTimes(2));
    const reg = m.registrations.get("read-speed:ag-1")!;
    const lastIcon = () => reg.update.mock.calls[reg.update.mock.calls.length - 1][0].icon;
    ctl.setSpeedKey("1");
    expect(lastIcon()).toBe("Turtle");
    ctl.setSpeedKey("1.5");
    expect(lastIcon()).toBe("Rabbit");
    ctl.setSpeedKey("2");
    expect(lastIcon()).toBe("Zap");
    ctl.setSpeedKey("1.25");
    expect(lastIcon()).toBe("Gauge");
    ctl.stop();
  });

  it("a rejected dynamic icon falls back to Gauge instead of losing pills", async () => {
    const m = makeClient();
    const realAdd = m.client.addComposerPill;
    const attempts: Array<[string, string]> = [];
    m.client.addComposerPill = vi.fn((c: any) => {
      attempts.push([c.id, c.button.icon]);
      if (c.id === "read-speed" && c.button.icon !== "Gauge") {
        throw new Error("host rejected icon");
      }
      return realAdd(c);
    });
    const handlers = makeHandlers();
    const ctl = startPillSync(m.client, handlers, { initialSpeed: "1.5" });
    await vi.waitFor(() => expect(attempts).toHaveLength(3));
    // Dynamic icon tried first, Gauge fallback second, follow still after.
    expect(attempts).toEqual([
      ["read-speed", "Rabbit"],
      ["read-speed", "Gauge"],
      ["read-follow", "AudioLines"],
    ]);
    ctl.stop();
  });

  it("any tap while reading stops", async () => {
    const m = makeClient();
    const handlers = makeHandlers();
    const onSpeedChange = vi.fn();
    const ctl = startPillSync(m.client, handlers, { onSpeedChange });
    await vi.waitFor(() => expect(m.addComposerPill).toHaveBeenCalledTimes(2));
    const reg = m.registrations.get("read-speed:ag-1")!;
    ctl.setReading("ag-1", true);
    const toggled = reg.update.mock.calls[reg.update.mock.calls.length - 1][0];
    expect(toggled.behavior.kind).toBe("action");
    expect(toggled.icon).toBe("CircleStop");
    expect(toggled.label).toBe("Stop");
    toggled.behavior.onPress();
    expect(handlers.onStop).toHaveBeenCalledWith("ag-1");
    expect(handlers.onReadPress).not.toHaveBeenCalled();
    expect(handlers.onReadMore).not.toHaveBeenCalled();
    // Stopping never touches the speed.
    expect(onSpeedChange).not.toHaveBeenCalled();
    ctl.setReading("ag-1", false);
    const restored = reg.update.mock.calls[reg.update.mock.calls.length - 1][0];
    expect(restored.label).toBe("1.25x");
    ctl.stop();
  });

  it("follow pill toggles auto-read with waveform icon and dot state", async () => {
    vi.useFakeTimers();
    try {
      const m = makeClient();
      const handlers = makeHandlers();
      const ctl = startPillSync(m.client, handlers);
      await vi.waitFor(() => expect(m.addComposerPill).toHaveBeenCalledTimes(2));
      const byId = Object.fromEntries(m.addComposerPill.mock.calls.map((c: any) => [c[0].id, c[0]]));
      // Waveform icon + dot state (● on / ○ off), the locked winner.
      expect(byId["read-follow"].button.icon).toBe("AudioLines");
      expect(byId["read-follow"].button.label).toBe("○");
      byId["read-follow"].button.behavior.onPress();
      vi.advanceTimersByTime(450);
      expect(handlers.onFollowToggle).toHaveBeenCalledWith("ag-1");
      ctl.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("setFollowing flips the dot state", async () => {
    const m = makeClient();
    const handlers = makeHandlers();
    const ctl = startPillSync(m.client, handlers);
    await vi.waitFor(() => expect(m.addComposerPill).toHaveBeenCalledTimes(2));
    const reg = m.registrations.get("read-follow:ag-1")!;
    ctl.setFollowing("ag-1", true);
    expect(reg.update.mock.calls[0][0]).toEqual(
      expect.objectContaining({ icon: "AudioLines", label: "●" }),
    );
    ctl.setFollowing("ag-1", false);
    expect(reg.update.mock.calls[1][0]).toEqual(
      expect.objectContaining({ icon: "AudioLines", label: "○" }),
    );
    ctl.stop();
  });

  it("flashNote shows a check then repaints, never while reading", async () => {
    vi.useFakeTimers();
    try {
      const m = makeClient();
      const handlers = makeHandlers();
      const ctl = startPillSync(m.client, handlers);
      await vi.waitFor(() => expect(m.addComposerPill).toHaveBeenCalledTimes(2));
      const reg = m.registrations.get("read-speed:ag-1")!;
      ctl.flashNote("ag-1");
      expect(reg.update).toHaveBeenCalledWith({ icon: "Check" });
      vi.advanceTimersByTime(1500);
        // While reading the note is suppressed (stop toggle wins).
      ctl.setReading("ag-1", true);
      const calls = reg.update.mock.calls.length;
      ctl.flashNote("ag-1");
      expect(reg.update.mock.calls.length).toBe(calls);
      ctl.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("flashError marks the speed pill then restores it after 4s", async () => {
    vi.useFakeTimers();
    try {
      const m = makeClient();
      const handlers = makeHandlers();
      const ctl = startPillSync(m.client, handlers);
      await vi.waitFor(() => expect(m.addComposerPill).toHaveBeenCalledTimes(2));
      ctl.flashError("ag-1");
      const reg = m.registrations.get("read-speed:ag-1")!;
      expect(reg.update).toHaveBeenCalledWith({ title: "⚠ Read", label: PILL_BLANK, icon: "VolumeX" });
      vi.advanceTimersByTime(4000);
      const last = reg.update.mock.calls[reg.update.mock.calls.length - 1][0];
        expect(last.label).toBe("1.25x");
      // Restore rebuilds the idle action button.
      expect(last.behavior.kind).toBe("action");
      ctl.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("stop() removes every pill and releases the subscription", async () => {
    const m = makeClient();
    const handlers = makeHandlers();
    const ctl = startPillSync(m.client, handlers);
    await vi.waitFor(() => expect(m.addComposerPill).toHaveBeenCalledTimes(2));
    ctl.stop();
    expect(m.registrations.get("read-speed:ag-1")!.remove).toHaveBeenCalled();
    expect(m.registrations.get("read-follow:ag-1")!.remove).toHaveBeenCalled();
    expect(m.subscription.release).toHaveBeenCalled();
  });
});

describe("syncPill partial failure (supplemental)", () => {
  it("a failing follow registration takes the speed pill back down", async () => {
    const m = makeClient();
    const realAdd = m.client.addComposerPill;
    m.client.addComposerPill = vi.fn((c: any) => {
      if (c.id === "read-follow") throw new Error("host rejected follow pill");
      return realAdd(c);
    });
    const handlers = makeHandlers();
    const ctl = startPillSync(m.client, handlers);
    // Sync runs async; wait for the speed registration attempt.
    await vi.waitFor(() => expect(m.client.addComposerPill).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    // Speed was registered then removed again; nothing is tracked.
    const speedReg = m.registrations.get("read-speed:ag-1")!;
    expect(speedReg.remove).toHaveBeenCalledTimes(1);
    expect(m.registrations.get("read-follow:ag-1")).toBeUndefined();
    ctl.stop();
  });
});
