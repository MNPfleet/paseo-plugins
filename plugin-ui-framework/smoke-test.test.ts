// Smoke test for Plugin UI Framework — 50 concurrent operations against
// REAL production code (src/client.tsx). No synthetic-array assertions:
// - useKeyboardShortcuts is mounted via a real React component into jsdom,
//   registers listeners on document, and 50 real keydown events are
//   dispatched concurrently (Promise.all) and asserted by handler counters.
// - SidebarStatusTable / ComposerHealthPill are rendered with real
//   render() and their DOM output is asserted.
//
// @vitest-environment jsdom

import { describe, it, expect, beforeAll, afterEach } from "vitest";
import * as React from "react";
import { render, cleanup, fireEvent, screen } from "@testing-library/react";

import {
  useKeyboardShortcuts,
  registerHostShortcuts,
  shortcutToCombo,
  useCompressedConnection,
  contributePluginUiFramework,
  SidebarStatusTable,
  SidebarViewTemplate,
  ComposerHealthPill,
  ComposerHealthReadoutItem,
  type KeyboardShortcut,
  type SidebarStatusItem,
  type ComposerHealthReadout,
} from "./src/client";

beforeAll(() => {
  expect(typeof document).toBe("object");
});

afterEach(() => {
  cleanup();
});

// Harness component that mounts the real useKeyboardShortcuts hook.
function ShortcutHarness({
  shortcuts,
  onConflict,
}: {
  shortcuts: KeyboardShortcut[];
  onConflict?: (c: unknown) => void;
}) {
  const { conflicts } = useKeyboardShortcuts(shortcuts);
  React.useEffect(() => {
    onConflict?.(conflicts());
  });
  return null;
}

describe("Plugin UI Framework — 50 concurrent operations (production code)", () => {
  it("registers 50 REAL shortcuts via useKeyboardShortcuts and fires each once", async () => {
    const fired = new Array<string>(50).fill("");
    const shortcuts: KeyboardShortcut[] = Array.from({ length: 50 }, (_, i) => ({
      id: `kss-${i}`,
      // 50 distinct keys so none collide; use f-keys + letters
      key: i < 26 ? String.fromCharCode(65 + i) : `F${i - 25}`,
      modifiers: ["Alt"],
      description: `Shortcut ${i}`,
      handler: () => {
        fired[i] = shortcuts[i]!.id;
      },
    }));

    render(React.createElement(ShortcutHarness, { shortcuts }));

    // Dispatch 50 real keydown events concurrently. Each event must match its
    // own registered listener. `Promise.all` waits for all dispatches; each
    // assertion then reads the handler side effects (real DOM listener path).
    await Promise.all(
      shortcuts.map((s, i) =>
        Promise.resolve().then(() => {
          document.dispatchEvent(
            new KeyboardEvent("keydown", {
              key: s.key,
              altKey: true,
              bubbles: true,
            })
          );
          return i;
        })
      )
    );

    expect(fired.filter((x) => x !== "").length).toBe(50);
    expect(fired).toEqual(shortcuts.map((s) => s.id));
  });

  it("does not double-register on re-render and cleans up listeners on unmount", () => {
    let calls = 0;
    const shortcuts: KeyboardShortcut[] = [
      { id: "a", key: "a", modifiers: [], description: "a", handler: () => (calls += 1) },
    ];
    const { unmount } = render(React.createElement(ShortcutHarness, { shortcuts }));
    fireEvent.keyDown(document, { key: "a" });
    expect(calls).toBe(1);
    unmount();
    fireEvent.keyDown(document, { key: "a" });
    expect(calls).toBe(1); // listener removed on cleanup
  });

  it("renders 50 real SidebarStatusTable items into the DOM", () => {
    const items: SidebarStatusItem[] = Array.from({ length: 50 }, (_, i) => ({
      id: `sb-${i}`,
      label: `L${i}`,
      value: i,
      status: (["good", "warning", "error"] as const)[i % 3],
    }));
    render(
      React.createElement(SidebarStatusTable, { items, title: "Status" })
    );
    const rendered = document.querySelectorAll(".paseo-sidebar-status-item");
    expect(rendered.length).toBe(50);
    expect(screen.getByText("Status")).toBeTruthy();
    expect(document.querySelectorAll(".paseo-sidebar-status-item.good").length).toBe(17);
  });

  it("renders the real ComposerHealthPill with a readout count", () => {
    const readouts: ComposerHealthReadout[] = Array.from({ length: 50 }, (_, i) => ({
      id: `ch-${i}`,
      label: `H${i}`,
      value: i,
      status: (["good", "warning", "error"] as const)[i % 3],
    }));
    render(React.createElement(ComposerHealthPill, { readouts }));
    expect(
      document.querySelector(".paseo-composer-health-pill-count")?.textContent
    ).toBe("50");
  });

  it("renders a real ComposerHealthReadoutItem with the correct status class", () => {
    render(
      React.createElement(ComposerHealthReadoutItem, {
        readout: { id: "x", label: "Latency", value: 42, status: "warning" },
      })
    );
    const el = document.querySelector(".paseo-composer-health-readout");
    expect(el?.className).toContain("status-warning");
    expect(el?.textContent).toContain("Latency");
  });

  it("concurrently renders 50 real component instances without cross-talk", async () => {
    const results = await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        Promise.resolve().then(() => {
          const { container, unmount } = render(
            React.createElement(ComposerHealthReadoutItem, {
              readout: { id: `r-${i}`, label: `R${i}`, value: i, status: "good" },
            })
          );
          const ok = container.textContent?.includes(`R${i}`) ?? false;
          unmount();
          return ok;
        })
      )
    );
    expect(results.every(Boolean)).toBe(true);
    expect(results.length).toBe(50);
  });
});

describe("Plugin UI Framework — regression fixes (Santa round 1)", () => {
  it("useKeyboardShortcuts does not mutate caller-owned modifiers arrays", () => {
    const modifiers = ["shift", "ctrl"];
    const shortcuts: KeyboardShortcut[] = [
      {
        id: "nm-1",
        key: "k",
        modifiers,
        description: "non-mutation probe",
        handler: () => {},
      },
    ];
    render(React.createElement(ShortcutHarness, { shortcuts }));
    expect(modifiers).toEqual(["shift", "ctrl"]);
  });

  it("ComposerHealthPill expands to show readout details on click", () => {
    render(
      React.createElement(ComposerHealthPill, {
        readouts: [{ id: "a", label: "Latency", value: 42, status: "warning" }],
      })
    );
    expect(document.querySelector(".paseo-composer-health-pill-details")).toBeNull();
    fireEvent.click(document.querySelector(".paseo-composer-health-pill")!);
    const details = document.querySelector(".paseo-composer-health-pill-details");
    expect(details?.textContent).toContain("Latency");
    expect(details?.textContent).toContain("42");
  });

  it("shortcutToCombo maps framework modifiers to host combo syntax without mutating", () => {
    const modifiers = ["meta", "shift"];
    expect(shortcutToCombo({ key: "i", modifiers })).toBe("Mod+Shift+I");
    expect(modifiers).toEqual(["meta", "shift"]);
    expect(shortcutToCombo({ key: "k", modifiers: ["ctrl", "alt"] })).toBe("Ctrl+Alt+K");
    expect(shortcutToCombo({ key: "J", modifiers: [] })).toBe("J");
    expect(shortcutToCombo({ key: "x", modifiers: ["cmd", "meta"] })).toBe("Mod+X");
  });

  it("registerHostShortcuts registers actions+keybindings via the host API and cleans up", () => {
    const actions: unknown[] = [];
    const bindings: unknown[] = [];
    let cleaned = 0;
    const fakeClient = {
      addAction: (c: unknown) => { actions.push(c); return () => { cleaned++; }; },
      addKeybinding: (c: unknown) => { bindings.push(c); return () => { cleaned++; }; },
    };
    let handled = 0;
    const shortcuts: KeyboardShortcut[] = [
      { id: "a1", key: "i", modifiers: ["meta", "shift"], description: "Inbox", handler: () => { handled++; } },
      { id: "a2", key: "j", modifiers: [], description: "Next", handler: () => {} },
      { id: "a3", key: "x", modifiers: [], description: "Disabled", enabled: false, handler: () => {} },
    ];
    const cleanup = registerHostShortcuts(fakeClient as never, shortcuts);
    expect(actions).toEqual([
      expect.objectContaining({ id: "a1", title: "Inbox", context: "global" }),
      expect.objectContaining({ id: "a2", title: "Next", context: "global" }),
    ]);
    expect(bindings).toEqual([
      { action: "a1", combo: "Mod+Shift+I" },
      { action: "a2", combo: "J" },
    ]);
    (actions[0] as { run: () => void }).run();
    expect(handled).toBe(1);
    cleanup();
    expect(cleaned).toBe(4);
  });

  it("contributePluginUiFramework returns a real cleanup for every registration", () => {
    let cleaned = 0;
    const reg = () => () => { cleaned++; };
    const fakeClient = {
      addSidebarItem: reg,
      addSurface: reg,
      addAction: reg,
      addKeybinding: reg,
    };
    const cleanup = contributePluginUiFramework(fakeClient as never, [
      { id: "s1", key: "p", modifiers: ["ctrl"], description: "Probe", handler: () => {} },
    ]);
    cleanup();
    expect(cleaned).toBe(4); // sidebar item + surface + action + keybinding
  });

  it("conflicting shortcuts produce exactly one correctly-attributed entry per collision", () => {
    const mk = (id: string): KeyboardShortcut => ({
      id,
      key: "k",
      modifiers: ["ctrl"],
      description: id,
      handler: () => {},
    });
    type ConflictMap = ReturnType<ReturnType<typeof useKeyboardShortcuts>["conflicts"]>;
    let captured: ConflictMap | undefined;
    render(
      React.createElement(ShortcutHarness, {
        shortcuts: [mk("first"), mk("second")],
        onConflict: (c: unknown) => { captured = c as ConflictMap; },
      })
    );
    expect(captured).toBeDefined();
    expect(captured!.size).toBe(1);
    const entries = captured!.get("second")!;
    expect(entries.length).toBe(1);
    expect(entries[0]!.id).toBe("second");
    expect(entries[0]!.existing.id).toBe("first");
    expect(entries[0]!.proposed.id).toBe("second");
    expect(captured!.has("first")).toBe(false);
  });

  it("useCompressedConnection is opt-in: off by default, detects only when enabled", () => {
    const g = globalThis as unknown as { ResizeObserver?: unknown };
    const prevRO = g.ResizeObserver;
    g.ResizeObserver = class { observe() {} disconnect() {} };
    const meta = document.createElement("meta");
    meta.setAttribute("name", "paseo-compressed");
    meta.setAttribute("content", "true");
    document.head.appendChild(meta);
    try {
      function Probe({ enabled }: { enabled?: boolean }) {
        const compressed = useCompressedConnection(enabled === undefined ? undefined : { enabled });
        return React.createElement("span", null, String(compressed));
      }
      const off = render(React.createElement(Probe, {}));
      expect(off.container.textContent).toBe("false");
      off.unmount();
      const on = render(React.createElement(Probe, { enabled: true }));
      expect(on.container.textContent).toBe("true");
      on.unmount();
    } finally {
      meta.remove();
      g.ResizeObserver = prevRO;
    }
  });

  it("SidebarViewTemplate toggle collapses and re-expands the content", () => {
    render(
      React.createElement(SidebarViewTemplate, {
        title: "Status",
        items: [{ id: "i1", label: "One", value: 1, status: "good" }],
        showToggle: true,
      })
    );
    const toggle = document.querySelector(".paseo-sidebar-view-toggle")!;
    expect(document.querySelector(".paseo-sidebar-view-content")).not.toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector(".paseo-sidebar-view-content")).toBeNull();
    fireEvent.click(toggle);
    expect(document.querySelector(".paseo-sidebar-view-content")).not.toBeNull();
  });
});
