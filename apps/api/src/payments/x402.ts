import { createFacilitatorConfig } from "@coinbase/x402";
import { defaultFacilitatorUrl, defaultNearFacilitatorUrl } from "@svalin-agent/chain-config";
import { HTTPFacilitatorClient, type FacilitatorClient } from "@x402/core/server";
import { bazaarResourceServerExtension, declareDiscoveryExtension } from "@x402/extensions/bazaar";
import { paymentMiddleware, x402ResourceServer } from "@x402/hono";
import { ExactNearScheme } from "@x402/near/exact/server";
import { ExactSvmScheme } from "@x402/svm/exact/server";
import type { Context, MiddlewareHandler } from "hono";

import { ADDRESS_PATTERN, KEY_PLAN_IDS, keyRouteDescription, paidRoutes, paymentNetworks, type PaidRouteKey } from "../catalog.js";
import type { AppConfig } from "../env.js";
import { ApiError } from "../lib/errors.js";
import type { PaymentLedger } from "./ledger.js";

export type PaymentLayerOptions = {
  /** Injected in tests so no network call is made to a real facilitator. */
  facilitator?: FacilitatorClient;
  ledger: PaymentLedger;
  /**
   * When the facilitators' supported payment kinds are fetched. "startup" (the default) fetches
   * them when the server starts. "first-paid-request" fetches them inside the first paid
   * request: Cloudflare Workers needs this, because I/O started in one request cannot be awaited
   * by another.
   */
  initialization?: "startup" | "first-paid-request";
  /**
   * Bazaar discovery metadata on paid routes (default true). Its schema validation compiles code
   * at runtime, which Cloudflare Workers forbid. Bazaar listing only applies with CDP keys.
   */
  discovery?: boolean;
};

const outputExamples: Record<PaidRouteKey, unknown> = {
  portfolio: { wallet: "<address>", chain: "solana", totalValueUsd: 12873.4, assets: [{ symbol: "SOL", valueUsd: 8310.7, allocationBps: 6456, category: "native" }] },
  risk: { score: 58, grade: "C", level: "elevated", findings: [{ kind: "concentration", severity: "medium", title: "SOL (incl. staked) is 79.3% of the portfolio" }] },
  brief: { headline: "Grade C: elevated risk (58/100). SOL (incl. staked) is 79.3% of the portfolio", actions: ["If SOL halved and nothing else moved, the wallet would lose about 39.6% of its value."] },
  check: {
    verdict: "block",
    kind: "wallet",
    reasons: [{ code: "lookalike", severity: "block", message: "This address imitates 7xKX…AsU, which this wallet paid recently…" }],
  },
  scan: {
    check: { verdict: "allow", kind: "wallet", reasons: [{ code: "established", severity: "info", message: "Nothing unusual. It is 300 days old and has 250 transactions." }] },
    report: { score: 58, grade: "C", level: "elevated" },
    reportError: null,
  },
  exit: {
    contract: "token.v2.ref-finance.near",
    grade: "B",
    exit: { quotes: [{ saleUsd: 10000, fetchesUsd: 9292.95, lossPct: 7.07 }], within1PctUsd: 1327.61, wholeSupplyUsd: 128493.1 },
  },
  proof: {
    token: "token.rhealab.near",
    grade: { day: "2026-11-04", grade: "B", backing_usd: 515904, proof: [{ hash: "6bb6e8416482da44c407365c3f0b4f7e5ad604d6e7246d1e5d1023ba026141c7", left: false }] },
    registry: "svalin-ratings-v1.testnet",
  },
};

/**
 * Facilitators in priority order: x402ResourceServer routes each network to the first one that
 * supports it, and skips any that fail at startup.
 * - CDP (with keys) settles Solana first, since settling through it lists the API in Coinbase's
 *   x402 Bazaar.
 * - The NEAR facilitator (when a NEAR payTo is set) settles NEAR; its API key goes in X-API-Key.
 * - The default facilitator (PayAI on mainnet, x402.org on testnet) covers Solana otherwise.
 */
export function facilitatorClients(config: AppConfig): { name: string; client: FacilitatorClient }[] {
  const { cdp, networks, facilitatorUrl, payToNear, nearFacilitator } = config.payments;
  const clients: { name: string; client: FacilitatorClient }[] = [];

  if (cdp) {
    clients.push({ name: "cdp", client: new HTTPFacilitatorClient(createFacilitatorConfig(cdp.apiKeyId, cdp.apiKeySecret)) });
  }

  if (payToNear) {
    const apiKey = nearFacilitator.apiKey;
    const auth = apiKey ? { "X-API-Key": apiKey } : undefined;
    clients.push({
      name: "near",
      client: new HTTPFacilitatorClient({
        url: nearFacilitator.url ?? defaultNearFacilitatorUrl[networks.near],
        ...(auth ? { createAuthHeaders: async () => ({ verify: auth, settle: auth }) } : {}),
      }),
    });
  }

  clients.push({
    name: facilitatorUrl ? "custom" : networks.solana === "mainnet" ? "payai" : "x402.org",
    client: new HTTPFacilitatorClient({ url: facilitatorUrl ?? defaultFacilitatorUrl[networks.solana] }),
  });

  return clients;
}

/**
 * Builds the x402 paywall for /v1/portfolio, /v1/risk and /v1/brief. Every paid route
 * accepts USDC on every configured network (Solana and/or NEAR), so any agent wallet can pay.
 */
export function createPaymentLayer(config: AppConfig, options: PaymentLayerOptions): MiddlewareHandler {
  const networks = paymentNetworks(config);
  if (networks.length === 0) {
    throw new Error("createPaymentLayer called without any configured payTo address.");
  }

  const facilitators = options.facilitator
    ? [options.facilitator]
    : facilitatorClients(config).map((entry) => entry.client);

  const server = new x402ResourceServer(facilitators);
  for (const network of networks) {
    server.register(
      network.caip2 as `${string}:${string}`,
      network.family === "solana" ? new ExactSvmScheme() : new ExactNearScheme(),
    );
  }
  const discovery = options.discovery ?? true;
  if (discovery) server.registerExtension(bazaarResourceServerExtension);

  server.onAfterSettle(async (context) => {
    const requirements = context.requirements;
    await options.ledger.record({
      route: String((context.paymentPayload as { resource?: { url?: string } }).resource?.url ?? "unknown"),
      network: String(context.result.network ?? requirements.network),
      payer: context.result.payer ? String(context.result.payer) : null,
      payTo: String(requirements.payTo),
      amount: String(requirements.amount),
      asset: String(requirements.asset),
      transaction: String(context.result.transaction ?? ""),
      settledAt: new Date().toISOString(),
    });
  });

  const accepts = (price: string) =>
    networks.map((network) => ({
      scheme: "exact",
      price,
      network: network.caip2 as `${string}:${string}`,
      payTo: network.payTo,
      maxTimeoutSeconds: 120,
    }));

  // Svalin passes (Pro, Business). The key is made by the handler and only sent once the payment settles.
  const keyRoutes = Object.fromEntries(
    KEY_PLAN_IDS.map((plan) => [
      `POST /v1/keys/${plan}`,
      {
        accepts: accepts(config.payments.keyPrices[plan]),
        description: keyRouteDescription(plan, config.pro.callsPerDay),
        mimeType: "application/json",
        serviceName: "Svalin",
        tags: ["keys", "subscription", "agent"],
      },
    ]),
  );

  const routes = Object.fromEntries(
    (Object.keys(paidRoutes) as PaidRouteKey[]).map((key) => {
      const route = paidRoutes[key];
      // A named parameter (not "*") so Bazaar discovery lists it as "address", not "var1".
      const pattern = `GET ${route.path.replace("{address}", ":address")}`;
      return [
        pattern,
        {
          accepts: accepts(config.payments.prices[key]),
          description: route.description,
          mimeType: "application/json",
          serviceName: "Svalin",
          tags: route.tags,
          ...(discovery && {
            extensions: declareDiscoveryExtension({
              pathParams: { address: route.address?.example ?? "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM" },
              pathParamsSchema: {
                type: "object",
                properties: {
                  address: {
                    type: "string",
                    pattern: ADDRESS_PATTERN,
                    description: route.address?.description ?? "Solana wallet address (base58) or NEAR account ID to analyse",
                  },
                },
                required: ["address"],
              },
              output: { example: outputExamples[key] },
            }),
          }),
        },
      ];
    }),
  );

  const allRoutes = { ...routes, ...keyRoutes };
  if (options.initialization !== "first-paid-request") {
    return paymentMiddleware(allRoutes, server);
  }

  // Fetch supported kinds inside the paid request that first needs them. A failure is retried on the
  // next paid request. Requests arriving meanwhile wait for the same fetch, because a second one would
  // empty what the first has loaded.
  const middleware = paymentMiddleware(allRoutes, server, undefined, undefined, false);
  const paidPrefixes = Object.values(paidRoutes).map((route) => route.path.replace("{address}", ""));
  const keyPaths = new Set(KEY_PLAN_IDS.map((plan) => `/v1/keys/${plan}`));
  let ready: Promise<void> | undefined;
  return async (c, next) => {
    const isKeyPurchase = c.req.method === "POST" && keyPaths.has(c.req.path);
    if (!isKeyPurchase && !paidPrefixes.some((prefix) => c.req.path.startsWith(prefix))) return next();
    try {
      if (!ready) {
        ready = server.initialize().catch((error: unknown) => {
          ready = undefined;
          throw error;
        });
        finishEvenIfCallerLeaves(c, ready);
      }
      await ready;
    } catch {
      throw new ApiError(503, "facilitator_unavailable", "Payments are temporarily unavailable. Retry shortly.");
    }
    return middleware(c, next);
  };
}

/**
 * Cloudflare Workers cancels a request's work when its caller leaves, which would leave everyone else
 * waiting on it for good. Node has no execution context and needs none.
 */
function finishEvenIfCallerLeaves(c: Context, work: Promise<unknown>) {
  const settled = work.catch(() => undefined);
  try {
    c.executionCtx.waitUntil(settled);
  } catch {
    // Not on Workers.
  }
}
