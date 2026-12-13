import type { PluginClientContext } from "@getpaseo/plugin/client";
import {
  ADVISOR_SUGGESTION_KIND,
  ADVISOR_SUGGESTION_VERSION,
  AdvisorSuggestionCard,
  advisorSuggestionSchema,
} from "./client/advisor/card";
import { AdvisorSuggestionsSettings } from "./client/advisor/panel-settings";
import { startPlaceholderPoller } from "./client/advisor/placeholder";
import { installComposerPlaceholder } from "./client/web";
import { getLatestAdvisorSuggestions } from "./shared/advisor";

export default function contribute(client: PluginClientContext) {
  client.addSettingsScreen({
    // Distinct from the server-side settings document id ("advisor-suggestions")
    // so the host does not confuse the info screen with the settings editor.
    id: "advisor-suggestions-overview",
    title: "Advisor Suggestions",
    icon: "Lightbulb",
    Component: AdvisorSuggestionsSettings,
  });

  // Note: no timeline transformer — transformers only accept built-in
  // item types, and our advisor rows are plugin rows drawn by the
  // renderer below. Forward-compat is handled by the Zod schema
  // (optional fields, unknown keys stripped).

  client.addTimelineRenderer({
    kind: ADVISOR_SUGGESTION_KIND,
    version: ADVISOR_SUGGESTION_VERSION,
    schema: advisorSuggestionSchema,
    Component: AdvisorSuggestionCard,
  });

  const controller = installComposerPlaceholder();
  const stopPolling = controller
    ? startPlaceholderPoller({
        controller,
        listPrimaries: async () => {
          const list = await client.paseo.agents.list();
          return list.entries
            .map((entry) => entry.agent as { id: string; status?: string; parentAgentId?: string | null })
            .filter((agent) => agent.status !== "closed" && agent.status !== "error" && !agent.parentAgentId)
            .map((agent) => agent.id);
        },
        fetchSuggestions: async (primaryId) => {
          const { suggestions } = await client.rpc(getLatestAdvisorSuggestions, { primaryId });
          return suggestions;
        },
      })
    : null;

  return () => {
    stopPolling?.();
    controller?.dispose();
  };
}