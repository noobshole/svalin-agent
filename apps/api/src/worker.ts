/**
 * Cloudflare Workers entry point. The Node server (index.ts) is unchanged; this file serves
 * the same app on Workers, where settings arrive as bindings instead of process.env.
 */
import { createApp } from "./app.js";
import { loadConfig } from "./env.js";
import { createClientIpResolver } from "./lib/client-ip.js";
import { DurableDemoLimiter, type DemoLimiterNamespace } from "./lib/durable-demo-limiter.js";
import { DurableKeyStore } from "./lib/durable-key-store.js";
import { startIfLate, TIMED_WORKFLOWS } from "./lib/index-timer.js";
import { AnalyticsUsage, type AnalyticsDataset } from "./lib/usage.js";
import { startupSummary } from "./startup-log.js";

export { DemoLimiterObject } from "./lib/durable-demo-limiter.js";
export { KeyStoreObject } from "./lib/durable-key-store.js";

type Bindings = Record<string, unknown>;

let app: ReturnType<typeof createApp> | undefined;

function stringBindings(env: Bindings) {
  return Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  );
}

export default {
  fetch(request: Request, env: Bindings, ctx: unknown) {
    if (!app) {
      const config = loadConfig(stringBindings(env));
      const namespace = env.DEMO_LIMITER as DemoLimiterNamespace | undefined;
      if (!namespace) {
        console.error(JSON.stringify({ level: "error", msg: "demo_limiter_binding_missing" }));
      }
      const keyNamespace = env.KEY_STORE as DemoLimiterNamespace | undefined;
      // Usage counts (counts only, see lib/usage.ts); without the binding nothing is counted.
      const usageDataset = env.USAGE as AnalyticsDataset | undefined;
      if (!keyNamespace) {
        console.error(JSON.stringify({ level: "error", msg: "key_store_binding_missing" }));
      }
      app = createApp(config, {
        clientIp: createClientIpResolver({
          trustedProxyHops: 0,
          forwardingSecret: config.demo.forwardingSecret,
          cloudflare: true,
        }),
        // Without the binding, limits fall back to per-isolate memory, which Workers cannot enforce.
        demoLimiter: namespace
          ? new DurableDemoLimiter(namespace, config.demo.perDay, config.demo.perDayGlobal)
          : undefined,
        // The sell check's own allowance, in its own object so it never shares counts with the free calls.
        sellLimiter: namespace
          ? new DurableDemoLimiter(namespace, config.sell.perDay, config.sell.perDayGlobal, Date.now, "sell")
          : undefined,
        // Without the binding, every key route answers 503: keys kept in one isolate's memory would be lost.
        keyStore: new DurableKeyStore(keyNamespace),
        usage: usageDataset ? new AnalyticsUsage(usageDataset) : undefined,
        paymentInitialization: "first-paid-request",
        paymentDiscovery: false,
      });
      // Logged on the first request each isolate serves (Workers have no startup phase).
      console.log(
        JSON.stringify({
          level: "info",
          msg: "svalin_api_started",
          runtime: "cloudflare-workers",
          demoLimiter: namespace ? "durable-object" : "memory",
          keyStore: keyNamespace ? "durable-object" : "memory",
          usage: usageDataset ? "analytics-engine" : "off",
          ...startupSummary(config),
        }),
      );
    }
    return app.fetch(request, env, ctx as never);
  },

  /** Cloudflare's half-hourly timer (wrangler.toml): starts the Index robot and the Monitor when GitHub's own timer has not. */
  async scheduled(_event: unknown, env: Bindings) {
    const token = env.INDEX_ROBOT_TOKEN;
    if (typeof token !== "string" || token === "") return;
    // Each on its own, so one that cannot be started never keeps the other from starting.
    for (const timed of TIMED_WORKFLOWS) {
      const { workflow } = timed;
      try {
        console.log(JSON.stringify({ level: "info", msg: "index_timer", workflow, ...(await startIfLate(token, timed)) }));
      } catch (error) {
        console.error(JSON.stringify({ level: "error", msg: "index_timer_failed", workflow, error: error instanceof Error ? error.message : "unknown" }));
      }
    }
  },
};
