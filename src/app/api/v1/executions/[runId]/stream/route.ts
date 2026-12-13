import { requireBearer, verifyBearerToken, fail } from "@/lib/supagent/api";
import { controlPlaneAdmin, assertOwned } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(request: Request, ctx: { params: Promise<{ runId: string }> }) {
  let auth = await requireBearer(request);
  if (!auth) {
    const url = new URL(request.url);
    const queryToken = url.searchParams.get("auth");
    if (queryToken) {
      auth = await verifyBearerToken(queryToken);
    }
  }
  if (!auth) return fail("UNAUTHORIZED", "Bearer JWT required", 401);
  const { runId } = await ctx.params;
  const run = await assertOwned("execution_runs", runId, auth.userId);
  if (!run) return fail("NOT_FOUND", "Execution run not found", 404);

  const encoder = new TextEncoder();
  let closed = false;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: string, payload: unknown) => {
        if (closed) return;
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`));
      };

      let lastSeq = 0;
      const pollMs = 1200;
      const maxDurationMs = 10 * 60 * 1000;
      const started = Date.now();

      const tick = async () => {
        const { data: logs } = await controlPlaneAdmin()
          .from("execution_step_logs")
          .select("*")
          .eq("run_id", runId)
          .gt("seq", lastSeq)
          .order("seq");
        for (const log of logs ?? []) {
          lastSeq = Math.max(lastSeq, log.seq);
          send("step", log);
        }
        const { data: current } = await controlPlaneAdmin().from("execution_runs").select("status,steps_completed,steps_total,steps_failed").eq("id", runId).single();
        send("status", current);
        if (current && current.status !== "running" && current.status !== "pending") {
          send("done", current);
          closed = true;
          controller.close();
          return true;
        }
        return false;
      };

      send("open", { runId });

      while (!closed && Date.now() - started < maxDurationMs) {
        try {
          const finished = await tick();
          if (finished) return;
        } catch {
          send("error", { message: "stream poll failed" });
        }
        await new Promise((resolve) => setTimeout(resolve, pollMs));
      }
      if (!closed) {
        send("done", { status: "timeout" });
        controller.close();
      }
    },
    cancel() {
      closed = true;
    }
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive"
    }
  });
}
