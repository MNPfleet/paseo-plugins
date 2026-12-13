import { useState } from "react";
import type { SidebarStatusItem } from "../shared/types";

/**
 * Sidebar view component.
 * Renders a status list under a header. When `showToggle` is set, the
 * header button collapses/expands the list. Mirrors SidebarViewTemplate
 * in src/client.tsx so adopters can import either the standalone
 * component or the template.
 */
export function SidebarView({
  title = "UI Framework",
  subtitle,
  items,
  showToggle = false,
  toggleLabel,
}: {
  title?: string;
  subtitle?: string;
  items: SidebarStatusItem[];
  showToggle?: boolean;
  toggleLabel?: string;
}) {
  const [collapsed, setCollapsed] = useState(false);
  return (
    <div className="paseo-sidebar-view">
      <header className="paseo-sidebar-view-header">
        <h3 className="paseo-sidebar-view-title">{title}</h3>
        {subtitle && <p className="paseo-sidebar-view-subtitle">{subtitle}</p>}
        {showToggle && (
          <button
            className="paseo-sidebar-view-toggle"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((c) => !c)}
          >
            {toggleLabel || "Toggle"}
          </button>
        )}
      </header>
      {!collapsed && (
        <ul className="paseo-sidebar-view-content">
          {items.map((item) => (
            <li
              key={item.id}
              className={`paseo-sidebar-status-item${item.status ? ` status-${item.status}` : ""}`}
            >
              <span className="paseo-sidebar-status-item-label">{item.label}</span>:{" "}
              <span className="paseo-sidebar-status-item-value">{String(item.value)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
