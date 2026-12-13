import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  BoardWorkflowSchema,
  GetBoardWorkflowRpc,
  GetNoteRpc,
  NoteSchema,
  PlaceBoardCardRpc,
  SaveNoteRpc,
} from "./shared/contracts";
import { JsonStore, pluginDataDirectory, workspaceFile } from "./server/store";
import { createBoardWorkflow, placeBoardCard } from "./shared/workflow";

let boardWorkflow: ReturnType<typeof createBoardWorkflowStore> | undefined;
const noteStores = new Map<string, ReturnType<typeof createNoteStore>>();

export default function contribute(server: PluginServerContext) {
  server.handle(GetNoteRpc, async ({ workspaceId }) =>
    noteStore(workspaceId).read(),
  );
  server.handle(SaveNoteRpc, async ({ workspaceId, markdown }) =>
    noteStore(workspaceId).write({
      workspaceId,
      markdown,
      updatedAt: new Date().toISOString(),
    }),
  );
  server.handle(GetBoardWorkflowRpc, () => boardWorkflowStore().read());
  server.handle(PlaceBoardCardRpc, (placement) =>
    boardWorkflowStore().update((current) =>
      placeBoardCard(current, placement),
    ),
  );

  return () => {};
}

function noteStore(workspaceId: string) {
  const existing = noteStores.get(workspaceId);
  if (existing) return existing;
  const store = createNoteStore(workspaceId);
  noteStores.set(workspaceId, store);
  return store;
}

function createNoteStore(workspaceId: string) {
  return new JsonStore(
    workspaceFile(
      pluginDataDirectory("workspace-companion"),
      workspaceId,
      "note",
    ),
    NoteSchema,
    () => ({ workspaceId, markdown: "", updatedAt: new Date(0).toISOString() }),
  );
}

function boardWorkflowStore() {
  boardWorkflow ??= createBoardWorkflowStore();
  return boardWorkflow;
}

function createBoardWorkflowStore() {
  return new JsonStore(
    `${pluginDataDirectory("workspace-companion")}/review-states.json`,
    BoardWorkflowSchema,
    () => createBoardWorkflow({}),
  );
}
