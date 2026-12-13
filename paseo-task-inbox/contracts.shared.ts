import { defineRpc } from "@getpaseo/plugin/server";
import { z } from "zod";

// Minimal task shape we surface to client — keep strict to avoid Zod validation failures
const taskSchema = z.object({
  id: z.number(),
  uuid: z.string(),
  description: z.string(),
  project: z.string().optional(),
  status: z.string(),
  urgency: z.number().optional(),
  priority: z.string().optional(),
  tags: z.array(z.string()).optional(),
  entry: z.string().optional(),
  due: z.string().optional(),
  annotations: z
    .array(z.object({ entry: z.string(), description: z.string() }))
    .optional(),
});

export const listTasks = defineRpc({
  name: "tasks.list",
  input: z.object({ filter: z.enum(["pending", "all"]).optional() }),
  output: z.object({ tasks: z.array(taskSchema) }),
});

export const listInbox = defineRpc({
  name: "inbox.list",
  input: z.object({}),
  output: z.object({ tasks: z.array(taskSchema) }),
});

export const doneTask = defineRpc({
  name: "tasks.done",
  input: z.object({ uuid: z.string() }),
  output: z.object({ success: z.boolean(), message: z.string().optional() }),
});

export type Task = z.infer<typeof taskSchema>;
