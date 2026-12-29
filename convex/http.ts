import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { httpAction } from "./_generated/server";
import { toUtcDateString } from "./lib/dates";
import { verifySignedRequest } from "./lib/hmac";

const http = httpRouter();

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

async function verifyN8nRequest(
  request: Request,
  rawBody: string
): Promise<{ ok: true } | { ok: false; response: Response }> {
  const url = new URL(request.url);
  const pathWithQuery = `${url.pathname}${url.search}`;
  const check = await verifySignedRequest({
    secret: process.env.N8N_TO_CONVEX_HMAC_SECRET,
    timestampHeader: request.headers.get("X-LendLoop-Timestamp"),
    signatureHeader: request.headers.get("X-LendLoop-Signature"),
    method: request.method,
    pathWithQuery,
    rawBody,
  });

  if (!check.ok) {
    console.warn(`[http] rejected signed request on ${pathWithQuery}: ${check.reason}`);
    return {
      ok: false,
      response: jsonResponse({ error: "unauthorized" }, 401),
    };
  }

  return { ok: true };
}

http.route({
  path: "/api/n8n/overdue-loans",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const auth = await verifyN8nRequest(request, "");
    if (!auth.ok) return auth.response;

    const today = toUtcDateString();
    const loans = await ctx.runMutation(internal.automation.claimOverdue, { today });
    return jsonResponse({ asOf: today, loans }, 200);
  }),
});

http.route({
  path: "/api/n8n/reminders/record",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const rawBody = await request.text();
    const auth = await verifyN8nRequest(request, rawBody);
    if (!auth.ok) return auth.response;

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      return jsonResponse({ error: "invalid_body" }, 400);
    }

    if (!parsed || typeof parsed !== "object") {
      return jsonResponse({ error: "invalid_body" }, 400);
    }

    const body = parsed as Record<string, unknown>;
    const idempotencyKey = body.idempotencyKey;
    const loanId = body.loanId;
    const status = body.status;
    const error = body.error;

    if (
      typeof idempotencyKey !== "string" ||
      typeof loanId !== "string" ||
      (status !== "sent" && status !== "failed") ||
      (error !== undefined && typeof error !== "string")
    ) {
      return jsonResponse({ error: "invalid_body" }, 400);
    }

    try {
      const result = await ctx.runMutation(internal.automation.recordReminder, {
        idempotencyKey,
        loanId: loanId as Id<"loans">,
        status,
        error,
        today: toUtcDateString(),
      });
      return jsonResponse(result, 200);
    } catch (err) {
      console.warn(`[http] invalid reminder record body: ${String(err)}`);
      return jsonResponse({ error: "invalid_body" }, 400);
    }
  }),
});

http.route({
  path: "/api/n8n/errors",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const rawBody = await request.text();
    const auth = await verifyN8nRequest(request, rawBody);
    if (!auth.ok) return auth.response;

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      return jsonResponse({ error: "invalid_body" }, 400);
    }

    if (!parsed || typeof parsed !== "object") {
      return jsonResponse({ error: "invalid_body" }, 400);
    }

    const body = parsed as Record<string, unknown>;
    const workflowId = body.workflowId;
    const workflowName = body.workflowName;
    const message = body.message;
    const executionId = body.executionId;
    const lastNode = body.lastNode;

    if (
      typeof workflowId !== "string" ||
      typeof workflowName !== "string" ||
      typeof message !== "string" ||
      (executionId !== undefined && typeof executionId !== "string") ||
      (lastNode !== undefined && typeof lastNode !== "string")
    ) {
      return jsonResponse({ error: "invalid_body" }, 400);
    }

    const result = await ctx.runMutation(internal.automation.recordWorkflowError, {
      executionId,
      workflowId,
      workflowName,
      lastNode,
      message,
    });
    return jsonResponse(result, 200);
  }),
});

export default http;
