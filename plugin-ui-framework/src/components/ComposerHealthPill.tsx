import { useState } from "react";
import type { ComposerHealthReadout } from "../shared/types";

/**
 * Composer health pill component.
 * Renders health readouts in a pill; clicking expands/collapses the
 * readout details. Mirrors ComposerHealthPill in src/client.tsx so
 * adopters can import either the standalone component or the template.
 */
export function ComposerHealthPill({
  readouts,
}: {
  readouts: ComposerHealthReadout[];
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div
      className="paseo-composer-health-pill"
      onClick={() => setExpanded((e) => !e)}
    >
      <span className="paseo-composer-health-pill-label">Health</span>
      <span className="paseo-composer-health-pill-count">{readouts.length}</span>
      {expanded && (
        <ul className="paseo-composer-health-pill-details">
          {readouts.map((r) => (
            <li
              key={r.id}
              className={`paseo-composer-health-readout${r.status ? ` status-${r.status}` : ""}`}
            >
              <span className="paseo-composer-health-readout-label">{r.label}</span>:{" "}
              <span className="paseo-composer-health-readout-value">{r.value}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Individual health readout item with status coloring.
 */
export function ComposerHealthReadoutItemUI({
  readout,
  onSelect,
}: {
  readout: ComposerHealthReadout;
  onSelect?: () => void;
}) {
  const statusClass =
    readout.status === "good"
      ? "status-good"
      : readout.status === "warning"
      ? "status-warning"
      : readout.status === "error"
      ? "status-error"
      : "";
  return (
    <div
      className={`paseo-composer-health-readout ${statusClass}`}
      onClick={onSelect}
    >
      <span className="paseo-composer-health-readout-label">{readout.label}</span>:{" "}
      <span className="paseo-composer-health-readout-value">{readout.value}</span>
    </div>
  );
}
