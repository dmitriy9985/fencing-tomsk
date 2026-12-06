import { drain, type Job, maxApi, type Queue, validMaxId } from "./worker.ts";

async function verifiedNonce(request: Request, mode: "probe" | "dispatch") {
  const expected = Deno.env.get("MAX_DISPATCH_SECRET");
  const timestamp = request.headers.get("x-ffto-wake-time") ?? "";
  const nonce = request.headers.get("x-ffto-wake-nonce") ?? "";
  const signature = request.headers.get("x-ffto-wake-signature") ?? "";
  if (
    !expected || !/^[a-f0-9]{64}$/.test(expected) ||
    !/^\d{10}$/.test(timestamp) ||
    !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(nonce) ||
    !/^[a-f0-9]{64}$/.test(signature)
  ) return null;
  const age = Math.floor(Date.now() / 1000) - Number(timestamp);
  if (age < -10 || age >= 120) return null;

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(expected),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const bytes = Uint8Array.from(
    signature.match(/.{2}/g)!,
    (pair) => parseInt(pair, 16),
  );
  const message = encoder.encode(
    ["ffto-max/v1", mode, timestamp, nonce].join("\n"),
  );
  return await crypto.subtle.verify("HMAC", key, bytes, message) ? nonce : null;
}

function queueClient(): Queue & {
  consumeWake(nonce: string): Promise<boolean>;
} {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("missing_queue_configuration");

  const headers = {
    apikey: key,
    Authorization: "Bearer " + key,
    "Content-Type": "application/json",
  };

  async function rpc(name: string, args: object) {
    const response = await fetch(new URL("/rest/v1/rpc/" + name, url), {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      headers,
      body: JSON.stringify(args),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error("queue_rpc_failed");
    }
    return await response.json();
  }

  return {
    async consumeWake(nonce: string) {
      return await rpc("consume_max_dispatch_wake", { p_nonce: nonce }) ===
        true;
    },
    async claim() {
      const jobs: Job[] = await rpc("claim_max_training_notification", {
        p_include_regular: true,
      });
      return jobs[0];
    },
    async finish(job, delivery) {
      return await rpc("finish_max_training_notification", {
        p_id: job.id,
        p_attempt: job.attempts,
        p_result: delivery.result,
        p_retry_after: delivery.retryAfter ?? 0,
        p_message_id: delivery.messageId ?? null,
      }) === true;
    },
  };
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return new Response(null, { status: 405 });

  const probe = new URL(request.url).searchParams.get("mode") === "probe";
  const nonce = await verifiedNonce(request, probe ? "probe" : "dispatch");
  if (!nonce) return new Response(null, { status: 401 });
  if (!probe && Deno.env.get("MAX_DISPATCH_ENABLED") !== "true") {
    return new Response(null, { status: 503 });
  }

  const chatId = Deno.env.get("MAX_CHAT_ID") ?? "";
  const botId = Deno.env.get("MAX_BOT_ID") ?? "";
  const token = Deno.env.get("MAX_TOKEN");
  const caCerts = Deno.env.get("MAX_CA_PEM")?.match(
    /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g,
  );
  if (
    !token || !caCerts?.length || !validMaxId(chatId) || !validMaxId(botId) ||
    botId.startsWith("-")
  ) {
    return new Response(null, { status: 503 });
  }

  try {
    const client = Deno.createHttpClient({ caCerts });
    try {
      const api = maxApi(
        (url, init) => fetch(url, { ...init, client }),
        token,
        chatId,
      );
      if (probe) {
        return new Response(null, {
          status: await api.probe(botId) ? 204 : 502,
        });
      }
      const queue = queueClient();
      if (!await queue.consumeWake(nonce)) {
        return new Response(null, { status: 401 });
      }
      await drain(queue, api.send);
      return new Response(null, { status: 204 });
    } finally {
      client.close();
    }
  } catch {
    // Never log request headers, provider bodies or configuration.
    return new Response(null, { status: 502 });
  }
});
