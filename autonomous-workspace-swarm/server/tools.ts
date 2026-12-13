import { z } from "zod";
import { defineAgentTool, type AgentToolDefinition, type AgentToolResult } from "@getpaseo/plugin/server";
import { MailAddressSchema, SeatNameSchema, SwarmIdSchema, type MailAddress, type MailKind } from "../shared/protocol";
import type { SwarmEngine } from "./engine";
import { ErrorCode, SwarmError, toStructuredError } from "./errors";
import { assertNoSecretValues } from "./guard";
import { TokenBucket } from "./limits";

const InlineSwarmId = z.object({ swarmId: SwarmIdSchema.optional() });

function parseAddress(input: string): MailAddress {
  const value = input.trim();
  if (value.startsWith("seat:")) return { kind: "seat", seat: value.slice(5) };
  if (value.startsWith("role:")) return { kind: "role", role: value.slice(5) };
  if (value.startsWith("agent:")) return { kind: "agent", agentId: value.slice(6) };
  // Bare names are seat names - the common case.
  return { kind: "seat", seat: value };
}

function ok(text: string, structuredContent?: unknown): AgentToolResult {
  return { text, structuredContent };
}

function fail(error: unknown, engine: SwarmEngine): AgentToolResult {
  const structured = toStructuredError(error);
  engine.countError(structured.code);
  return { text: JSON.stringify(structured), isError: true, structuredContent: structured };
}

/**
 * Builds the swarm toolset handed to every agent on session open.
 *
 * Every handler is bounded: a per-agent token bucket, the engine's global
 * permit semaphore, the caller's abort signal, and structured errors that never
 * echo secrets.
 */
export function swarmTools(engine: SwarmEngine): AgentToolDefinition[] {
  const rate = new TokenBucket(engine.settingsSnapshot.rateLimitPerMinute, engine.settingsSnapshot.rateLimitPerMinute / 60_000);

  const bounded = <Input extends z.ZodType>(input: z.output<Input>, agentId: string): void => {
    assertNoSecretValues(input);
    const allowance = rate.take(agentId);
    if (!allowance.ok) {
      throw new SwarmError(ErrorCode.RATE_LIMITED, `rate limited; retry in ${Math.ceil(allowance.retryAfterMs / 1000)}s`, {
        retryable: true,
        details: { retryAfterMs: Math.ceil(allowance.retryAfterMs) },
      });
    }
  };

  const tool = <Input extends z.ZodType>(spec: {
    name: string;
    title: string;
    description: string;
    input: Input;
    run: (input: z.output<Input>, context: Parameters<Parameters<typeof defineAgentTool>[0]["execute"]>[1]) => Promise<AgentToolResult>;
  }): AgentToolDefinition =>
    defineAgentTool({
      name: spec.name,
      title: spec.title,
      description: spec.description,
      input: spec.input,
      execute: async (input, context) => {
        try {
          if (context.signal.aborted) throw new SwarmError(ErrorCode.ABORTED, "turn was stopped");
          bounded(input, context.agent.id);
          const result = await engine.globalPermits.withPermit(() => spec.run(input, context), context.signal);
          return result;
        } catch (error) {
          return fail(error, engine);
        }
      },
    });

  return [
    tool({
      name: "swarm_join",
      title: "Join a swarm seat",
      description:
        "Register this agent in a named seat of a swarm. Call once at the start. If another agent holds the seat you get E_SEAT_TAKEN - pick another seat or report to the leader. Pass no secret values.",
      input: InlineSwarmId.extend({
        seat: SeatNameSchema,
        roles: z.array(z.string().max(64)).max(8).default([]),
      }),
      run: async (input, context) => {
        const swarmId = input.swarmId ?? engine.listSwarms()[0]?.id;
        if (!swarmId) throw new SwarmError(ErrorCode.NOT_FOUND, "no swarm exists; a human must create one in the dashboard");
        const seat = await engine.join({
          swarmId,
          seat: input.seat,
          agentId: context.agent.id,
          agentTitle: context.agent.title,
          workspaceId: context.agent.workspaceId,
          labels: Object.fromEntries(input.roles.map((role) => [`role:${role}`, "1"])),
        });
        return ok(`joined seat "${seat.seat}" (generation ${seat.generation}) of swarm ${swarmId}`, seat);
      },
    }),
    tool({
      name: "swarm_status",
      title: "Swarm status",
      description: "Show your seat, the leader term, mail backlog, open tasks and open proposals for your swarm.",
      input: InlineSwarmId,
      run: async (input, context) => {
        const swarm = engine.resolveSwarm(context.agent.id, input.swarmId);
        const status = await engine.status(swarm.id);
        const seat = swarm.seats.findByAgent(context.agent.id);
        return ok(
          JSON.stringify({
            swarmId: swarm.id,
            seat: seat?.seat ?? null,
            leader: status.leader ? { seat: status.leader.seat, term: status.leader.term } : null,
            backlog: status.backlog,
            openTasks: status.tasks.filter((task) => task.status === "queued").length,
            openProposals: status.proposals.filter((proposal) => proposal.status === "open").length,
          }),
        );
      },
    }),
    tool({
      name: "swarm_mail_send",
      title: "Send swarm mail",
      description:
        "Send durable, ordered mail to another seat (seat:name), role (role:name) or agent (agent:id). Mail survives daemon restarts. Never include secrets; pass file paths instead.",
      input: InlineSwarmId.extend({
        to: z.string().min(1).max(160),
        kind: z.enum(["report", "request", "reply", "task", "result", "heartbeat"]).default("report"),
        subject: z.string().max(200).default(""),
        body: z.string().min(1).max(65536),
        inReplyTo: z.string().max(160).nullable().default(null),
      }),
      run: async (input, context) => {
        const swarm = engine.resolveSwarm(context.agent.id, input.swarmId);
        const mail = await engine.sendMail({
          swarmId: swarm.id,
          agentId: context.agent.id,
          to: parseAddress(input.to),
          kind: input.kind as MailKind,
          subject: input.subject,
          body: input.body,
          inReplyTo: input.inReplyTo,
        });
        return ok(`sent ${mail.id} to ${input.to}`, { id: mail.id, lamport: mail.lamport, senderSeq: mail.senderSeq });
      },
    }),
    tool({
      name: "swarm_mail_read",
      title: "Read swarm mail",
      description: "Read unacknowledged mail addressed to your seat, agent id or roles, in total order.",
      input: InlineSwarmId.extend({ limit: z.number().int().min(1).max(100).default(20), unackedOnly: z.boolean().default(true) }),
      run: async (input, context) => {
        const swarm = engine.resolveSwarm(context.agent.id, input.swarmId);
        const mails = engine.readMail({ swarmId: swarm.id, agentId: context.agent.id, limit: input.limit, unackedOnly: input.unackedOnly });
        return ok(
          mails.length === 0
            ? "no mail"
            : mails
                .map((mail) => `[${mail.id}] from ${mail.from.seat} (${mail.kind}) lamport=${mail.lamport}\n${mail.subject ? `${mail.subject}\n` : ""}${mail.body}`)
                .join("\n---\n"),
          mails.map((mail) => ({ id: mail.id, from: mail.from.seat, kind: mail.kind, lamport: mail.lamport, subject: mail.subject })),
        );
      },
    }),
    tool({
      name: "swarm_mail_ack",
      title: "Acknowledge swarm mail",
      description: "Mark mail as read so it stops being redelivered. Idempotent.",
      input: InlineSwarmId.extend({ ids: z.array(z.string().max(160)).min(1).max(100) }),
      run: async (input, context) => {
        const swarm = engine.resolveSwarm(context.agent.id, input.swarmId);
        const acked = await engine.ackMail({ swarmId: swarm.id, agentId: context.agent.id, ids: input.ids });
        return ok(`acknowledged ${acked} mail(s)`);
      },
    }),
    tool({
      name: "swarm_task_create",
      title: "Create a swarm task",
      description: "Put a task on the durable board. Any seat can create; claims are exclusive.",
      input: InlineSwarmId.extend({
        title: z.string().min(1).max(200),
        description: z.string().max(65536).default(""),
        maxAttempts: z.number().int().min(1).max(10).default(3),
      }),
      run: async (input, context) => {
        const swarm = engine.resolveSwarm(context.agent.id, input.swarmId);
        const task = await engine.createTask({ swarmId: swarm.id, agentId: context.agent.id, title: input.title, description: input.description, maxAttempts: input.maxAttempts });
        return ok(`created task ${task.id}`, task);
      },
    }),
    tool({
      name: "swarm_task_claim",
      title: "Claim a swarm task",
      description: "Claim the oldest available task. Returns a claim nonce you must pass to complete or fail it.",
      input: InlineSwarmId,
      run: async (input, context) => {
        const swarm = engine.resolveSwarm(context.agent.id, input.swarmId);
        const task = await engine.claimTask({ swarmId: swarm.id, agentId: context.agent.id });
        if (!task) return ok("no task available");
        return ok(`claimed ${task.id}: ${task.title}\nnonce: ${task.claimNonce}`, task);
      },
    }),
    tool({
      name: "swarm_task_complete",
      title: "Complete a swarm task",
      description: "Complete a claimed task. Idempotent for the same claim nonce.",
      input: InlineSwarmId.extend({ taskId: z.string().min(1).max(160), claimNonce: z.string().min(1).max(64), result: z.string().max(65536) }),
      run: async (input, context) => {
        engine.resolveSwarm(context.agent.id, input.swarmId);
        const task = await engine.completeTask({ swarmId: input.swarmId ?? engine.resolveSwarm(context.agent.id).id, taskId: input.taskId, claimNonce: input.claimNonce, result: input.result });
        return ok(`completed ${task.id}`, { id: task.id, status: task.status });
      },
    }),
    tool({
      name: "swarm_task_fail",
      title: "Fail a swarm task",
      description: "Report a task failure. Retryable failures return to the queue while attempts remain.",
      input: InlineSwarmId.extend({
        taskId: z.string().min(1).max(160),
        claimNonce: z.string().min(1).max(64),
        error: z.string().min(1).max(4096),
        retryable: z.boolean().default(true),
      }),
      run: async (input, context) => {
        const swarmId = input.swarmId ?? engine.resolveSwarm(context.agent.id).id;
        const task = await engine.failTask({ swarmId, taskId: input.taskId, claimNonce: input.claimNonce, error: input.error, retryable: input.retryable });
        return ok(`task ${task.id} is ${task.status}`, { id: task.id, status: task.status });
      },
    }),
    tool({
      name: "swarm_propose",
      title: "Propose a swarm change",
      description: "Open a quorum proposal (rotate, assign, spawn, archive, policy). Decisions are fenced by the leader term.",
      input: InlineSwarmId.extend({
        kind: z.enum(["rotate", "assign", "spawn", "archive", "policy"]),
        payload: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).default({}),
      }),
      run: async (input, context) => {
        const swarm = engine.resolveSwarm(context.agent.id, input.swarmId);
        const proposal = await engine.propose({ swarmId: swarm.id, agentId: context.agent.id, kind: input.kind, payload: input.payload });
        return ok(`proposed ${proposal.id} (term ${proposal.term})`, { id: proposal.id, term: proposal.term });
      },
    }),
    tool({
      name: "swarm_vote",
      title: "Vote on a proposal",
      description: "Approve or reject an open proposal. One vote per seat; a later vote replaces an earlier one.",
      input: InlineSwarmId.extend({ proposalId: z.string().min(1).max(160), approve: z.boolean(), reason: z.string().max(500).default("") }),
      run: async (input, context) => {
        const swarm = engine.resolveSwarm(context.agent.id, input.swarmId);
        const proposal = await engine.vote({ swarmId: swarm.id, agentId: context.agent.id, proposalId: input.proposalId, approve: input.approve });
        return ok(`voted on ${proposal.id}; ${Object.keys(proposal.votes).length} vote(s) so far`, { id: proposal.id, votes: proposal.votes });
      },
    }),
    tool({
      name: "swarm_heartbeat",
      title: "Renew my seat lease",
      description: "Extend your seat lease. Call between long steps so your seat is not reaped.",
      input: InlineSwarmId,
      run: async (input, context) => {
        const swarm = engine.resolveSwarm(context.agent.id, input.swarmId);
        const seat = await engine.heartbeat({ swarmId: swarm.id, agentId: context.agent.id });
        return ok(`seat ${seat.seat} renewed until ${seat.leaseExpiresAt}`, { seat: seat.seat, leaseExpiresAt: seat.leaseExpiresAt });
      },
    }),
    tool({
      name: "swarm_stop",
      title: "Stop work",
      description:
        "Request a stop. scope=self stops your own background work and releases your seat. scope=swarm is leader-only and stops every task in the swarm. The Stop button does this to you; honor it.",
      input: InlineSwarmId.extend({ scope: z.enum(["self", "swarm"]).default("self"), reason: z.string().max(500).default("stop requested") }),
      run: async (input, context) => {
        const swarm = engine.resolveSwarm(context.agent.id, input.swarmId);
        if (input.scope === "swarm") {
          const leader = await swarm.leader.liveLeader();
          const seat = swarm.seats.findByAgent(context.agent.id);
          if (!leader || seat?.seat !== leader.seat) {
            throw new SwarmError(ErrorCode.UNAUTHORIZED, "only the current leader may stop the whole swarm from a tool; use the dashboard for a human stop");
          }
        }
        const result = await engine.stop({ swarmId: swarm.id, agentId: input.scope === "self" ? context.agent.id : undefined, reason: input.reason });
        return ok(`stop recorded: ${result.report.aborted} task(s) aborted, ${result.seatsReleased} seat(s) released, ${result.tasksCancelled} task(s) cancelled. End your turn now.`);
      },
    }),
    tool({
      name: "swarm_report",
      title: "Report to the protocol seat",
      description: "Send a status report to seat:ellis (or another target). Use it to close a work item.",
      input: InlineSwarmId.extend({
        summary: z.string().min(1).max(65536),
        to: z.string().max(160).default("seat:ellis"),
        kind: z.enum(["report", "result"]).default("report"),
      }),
      run: async (input, context) => {
        const swarm = engine.resolveSwarm(context.agent.id, input.swarmId);
        const mail = await engine.sendMail({
          swarmId: swarm.id,
          agentId: context.agent.id,
          to: parseAddress(input.to),
          kind: input.kind,
          subject: "status report",
          body: input.summary,
        });
        return ok(`reported to ${input.to} as ${mail.id}`, { id: mail.id });
      },
    }),
  ];
}

export { MailAddressSchema };
