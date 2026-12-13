# Plugin UI Framework

A reusable plugin layer for Paseo 0.20.0 providing keyboard shortcuts, sidebar views, composer controls, and scoped browser tabs. Template any plugin can adopt.

## Overview

The Plugin UI Framework provides a structured, additive layer that any Paseo plugin can adopt to gain consistent UI patterns without operational risk to tunnels or agents. It is purely additive — no existing functionality is modified or removed.

## Installation

```bash
# From the Paseo daemon directory
cd /home/x/2BFD-AF42-command/plugins/plugin-ui-framework

# Install dependencies
npm ci

# Build the plugin
npm run compile
```

### Per-Host Plugin Activation (0.20.0)

Since Paseo 0.20.0, plugin activation operates on a **per-host basis**. Each daemon host maintains its own plugin registry and enabled state. The flow is:

1. **Discovery**: When a plugin is first encountered, the daemon lists it in `paseo plugin ls`. All listed plugins appear with `ENABLED: no`.
2. **Activation**: The host agent must explicitly enable the plugin before it can contribute surfaces, sidebar items, or composer pills. Use `paseo plugin enable plugin-ui-framework` to enable a plugin on the current host.
3. **Deactivation**: Use `paseo plugin disable plugin-ui-framework` to disable a plugin.
4. **Status**: Enabled plugins appear with `ENABLED: yes` in `paseo plugin ls` output. The per-host nature means each daemon host independently decides whether a plugin is active — this is the "per-host" aspect.

The per-host activation ensures that plugins from different contexts (different forges, different hosts) cannot interfere with each other on hosts where they are not enabled. Activation state is managed per-host via the daemon's plugin lifecycle.

To enable a plugin on the current host:

```bash
paseo plugin enable plugin-ui-framework
```

To disable a plugin:

```bash
paseo plugin disable plugin-ui-framework
```

### Adoption

To adopt the UI Framework in your plugin:

1. Add the framework as a dependency in your plugin's `package.json`
2. Import and call `contributePluginUiFramework(client)` in your plugin's client contribution
3. Extend the framework's patterns for your own shortcuts, sidebar, and health readouts

```tsx
import contributePluginUiFramework from "@getpaseo/plugin-ui-framework/client";

export default function contribute(client: PluginClientContext) {
  // Call the framework contribution
  contributePluginUiFramework(client);

  // Add your own sidebar items
  client.addSidebarItem({
    id: "my-plugin-sidebar",
    title: "My Plugin",
    icon: "Star",
    surface: "my-plugin-main",
  });

  // Add your own surfaces, composer pills, etc.
}
```

### Rollback

To rollback the UI Framework from your plugin:

1. Remove the `contributePluginUiFramework(client)` call from your plugin's contribution
2. Remove any framework-specific shortcuts, sidebar items, or composer pills you added
3. Uninstall the framework dependency

```bash
# Remove framework dependency
npm remove @getpaseo/plugin-ui-framework

# Rebuild your plugin
npm run compile
```

### Uninstall

To completely uninstall the Plugin UI Framework:

```bash
# From the framework directory
cd /home/x/2BFD-AF42-command/plugins/plugin-ui-framework

# Remove the plugin from the daemon
paseo plugin remove plugin-ui-framework

# Remove local files
rm -rf /home/x/2BFD-AF42-command/plugins/plugin-ui-framework

# Clean up any registered shortcuts or surfaces
# (handled by the daemon on plugin removal)
```

## API

### `useKeyboardShortcuts(shortcuts, options)`

Register keyboard shortcuts with collision awareness.

**Parameters:**
- `shortcuts`: Array of `KeyboardShortcut` definitions
- `options.name`: Display name for warning messages
- `options.prefix`: Prefix for shortcut IDs

**Returns:** `{ conflicts: () => Map<string, ShortcutConflict[]> }`

**Collision-aware behavior:**
- Before registering, the hook checks if any shortcut key+modifier combinations conflict with already-registered shortcuts
- Conflicts within the registered set are returned via the `conflicts()` method (the hook itself does not log to console)
- For host-level visibility (Settings -> Shortcuts, cross-plugin display), register shortcuts with `registerHostShortcuts(client, shortcuts)` (below)
- Shortcuts with `enabled: false` are skipped

### `registerHostShortcuts(client, shortcuts)` / `shortcutToCombo(shortcut)`

Register shortcuts through the host API (`client.addAction` + `client.addKeybinding`) so they appear in **Settings → Shortcuts** and the Command Center, where the host owns cross-plugin collision display. `shortcutToCombo` converts `{ key, modifiers }` to host combo syntax (e.g. `"Mod+Shift+I"`; `meta`/`cmd` → `Mod`, `ctrl` → `Ctrl`). Returns a cleanup that undoes every registration. Shortcuts with `enabled: false` are skipped.

### `SidebarStatusTable({ items, title, subtitle, onItemClick })`

Render a sidebar status table template.

### `SidebarViewTemplate({ title, subtitle, items, onItemClick, showToggle, toggleLabel })`

Render a minimal sidebar view template that any plugin can adopt.

### `ComposerHealthPill({ readouts })`

A composer pill that displays health readouts. Clicking expands/collapses the pill to show details.

### `ComposerHealthReadoutItem({ readout, onSelect })`

Render an individual health readout item with status coloring.

### `useScopedBrowserTabs(tabs, options)`

Manage scoped browser tabs associated with workspace/agent context.

**Returns:** `{ tabs, addTab, removeTab, getTab, updateTab, openSurface, focusAgentTab }`

### `useCompressedConnection(options?)`

Detect if running in a compressed connection mode. **Opt-in per plugin**: detection is off by default and only runs when the adopter passes `{ enabled: true }` (returns `false` with no DOM observation otherwise).

### `contributePluginUiFramework(client, shortcuts?)`

Default plugin contribution that sets up the UI framework. Call this in your plugin's client contribution, then extend as needed.

## Development

### Building

```bash
npm ci
npm run compile
```

### Testing

```bash
npm test
```

### Linting

```bash
npm run lint
```

## Smoke Test (50 Concurrent UI Interactions)

To run the load smoke test exercising 50 concurrent UI interactions:

```bash
npm run smoke-test
```

This test exercises:
- 50 concurrent keyboard shortcut registrations
- 50 concurrent sidebar renderings
- 50 concurrent composer pill interactions
- 50 concurrent scoped browser tab operations
- Verifies shortcut cleanup on unmount, non-mutation of caller modifier arrays, composer pill expansion, and sidebar toggle collapse/expand

Results are recorded in `EVIDENCE.md`.

## File Structure

```
plugin-ui-framework/
├── paseo-plugin.json    # Plugin manifest with requirements
├── package.json         # Node dependencies
├── tsconfig.json        # TypeScript configuration
├── src/
│   ├── client.tsx       # Plugin client contribution
│   ├── shared/
│   │   └── types.ts     # Shared type definitions
│   ├── components/      # Reusable React components
│   └── hooks/           # Custom React hooks
└── EVIDENCE.md          # Records all commands and test results
```

## Security

- No secrets are logged or exposed in any output
- Shortcut registration is idempotent per hook instance (re-renders do not double-register listeners)
- This framework is a **UI-only library**: it makes no network or RPC calls itself. Rate limiting, timeouts, and backpressure are the responsibility of the adopting plugin's own RPC handlers, not of this package.
- The framework does not emit telemetry. Any telemetry is emitted by the adopting plugin and must be PII-free by that plugin's own policy.
- Structured errors are the adopting plugin's contract; this package only renders the status/error values it is given
- Uninstall path is verified: `paseo plugin remove plugin-ui-framework` removes the plugin config; loading components unmount, and `useKeyboardShortcuts` cleanup removes every `keydown` listener it added (asserted in `smoke-test.test.ts`).