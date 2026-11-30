import { describe, expect, it } from "vitest";

import { readUrl } from "../src/ratings/read-url.js";

/** A 200 whose connection closes part way through the body, as Rhea's did on 30 November 2026. */
function cutOff(): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"wrap.near":{"pri'));
      controller.error(new TypeError("terminated"));
    },
  });
  return new Response(stream, { status: 200 });
}

/** A fetch that gives each answer in turn and counts the calls. */
function scripted(...answers: (() => Response)[]) {
  const calls: string[] = [];
  const fetchImpl = async (url: string) => {
    calls.push(url);
    const next = answers[Math.min(calls.length, answers.length) - 1];
    return next();
  };
  return { calls, fetchImpl };
}

const ok = () => Response.json({ "wrap.near": { price: "2.1" } });
const fast = { retryMs: 0 };

describe("readUrl (the Index scripts' downloads)", () => {
  it("tries again when the connection drops part way through the body, and returns the whole body", async () => {
    const { calls, fetchImpl } = scripted(cutOff, ok);
    const response = await readUrl("https://api.example/list-token-price", {}, { ...fast, fetchImpl });
    expect(await response.json()).toEqual({ "wrap.near": { price: "2.1" } });
    expect(calls).toHaveLength(2);
  });

  it("tries again when the connection fails before an answer, and on 429 and 5xx", async () => {
    const refused = () => {
      throw new TypeError("fetch failed");
    };
    const { calls, fetchImpl } = scripted(refused, () => new Response("busy", { status: 503 }), () => new Response(null, { status: 429 }), ok);
    const response = await readUrl("https://api.example/x", {}, { ...fast, fetchImpl });
    expect(response.status).toBe(200);
    expect(calls).toHaveLength(4);
  });

  it("returns any other answer at once for the caller to judge, 404 and 403 included", async () => {
    for (const status of [404, 403]) {
      const { calls, fetchImpl } = scripted(() => new Response("no", { status }), ok);
      const response = await readUrl("https://api.example/x", {}, { ...fast, fetchImpl });
      expect(response.status).toBe(status);
      expect(await response.text()).toBe("no");
      expect(calls).toHaveLength(1);
    }
  });

  it("returns the last answer when the server keeps answering 5xx, and throws naming the host when every try failed", async () => {
    const busy = scripted(() => new Response("down", { status: 502 }));
    const last = await readUrl("https://api.example/x", {}, { ...fast, tries: 3, fetchImpl: busy.fetchImpl });
    expect(last.status).toBe(502);
    expect(busy.calls).toHaveLength(3);

    const dropped = scripted(cutOff);
    await expect(readUrl("https://api.example/x", {}, { ...fast, tries: 3, fetchImpl: dropped.fetchImpl })).rejects.toThrow(
      /api\.example failed 3 times: TypeError: terminated/,
    );
    expect(dropped.calls).toHaveLength(3);
  });

  it("sends the same request on every try, POST body included, with a time limit on each", async () => {
    const seen: RequestInit[] = [];
    const answers = [cutOff, ok];
    const fetchImpl = async (_url: string, init?: RequestInit) => {
      seen.push(init ?? {});
      return answers[seen.length - 1]();
    };
    const body = JSON.stringify({ jsonrpc: "2.0", id: "svalin-index", method: "query" });
    await readUrl("https://rpc.example", { method: "POST", body }, { ...fast, fetchImpl });
    expect(seen.map((init) => [init.method, init.body])).toEqual([
      ["POST", body],
      ["POST", body],
    ]);
    expect(seen.every((init) => init.signal instanceof AbortSignal)).toBe(true);
  });
});
