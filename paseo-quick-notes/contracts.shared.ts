import { defineRpc } from "@getpaseo/plugin/server";
import { z } from "zod";

const noteSchema = z.object({
  id: z.string(),
  content: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const listNotes = defineRpc({
  name: "notes.list",
  input: z.object({}),
  output: z.object({ notes: z.array(noteSchema) }),
});

export const createNote = defineRpc({
  name: "notes.create",
  input: z.object({ content: z.string().min(1) }),
  output: z.object({ note: noteSchema }),
});

export const updateNote = defineRpc({
  name: "notes.update",
  input: z.object({ id: z.string(), content: z.string().min(1) }),
  output: z.object({ note: noteSchema }),
});

export const deleteNote = defineRpc({
  name: "notes.delete",
  input: z.object({ id: z.string() }),
  output: z.object({ success: z.boolean() }),
});

export type Note = z.infer<typeof noteSchema>;
