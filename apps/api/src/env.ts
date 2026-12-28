import { isNearAccountId, isSolanaAddress } from "@svalin-agent/shared";
import { z } from "zod";

const usdPrice = z
  .string()
  .regex(/^\$\d+(\.\d+)?$/, 'Prices look like "$0.01"');

const optionalString = z
  .string()
  .optional()
  .transform((value) => (value && value.trim().length > 0 ? value.trim() : undefined));

/** Solana's free public node. It answers the payee and sell checks, but lists no prices, so it can't make a wallet report. */
const PUBLIC_SOLANA_RPC = "https://api.mainnet-beta.solana.com";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  PUBLIC_BASE_URL: optionalString,
  ALLOWED_ORIGINS: optionalString,

  // "live": Helius for Solana and FastNEAR for NEAR. "mock": labelled sample data.
  PORTFOLIO_SOURCE: z.enum(["live", "mock"]).optional(),
  HELIUS_API_KEY: optionalString,
  HELIUS_RPC_URL: optionalString,
  FASTNEAR_API_URL: z.url().default("https://api.fastnear.com"),
  NEAR_RPC_URL: z.url().default("https://rpc.mainnet.fastnear.com"),
  // Rhea Finance (formerly Ref Finance) prices and pools. The pools show what NEAR tokens outside the
  // curated registry could sell for.
  NEAR_PRICE_API_URL: z.url().default("https://api.rhea.finance/list-token-price"),
  NEAR_POOLS_API_URL: z.url().default("https://api.rhea.finance/list-top-pools"),
  // Where the scheduled job publishes the latest Svalin Index edition for NEAR tokens, and the
  // daily prices and backing behind the ratings page's small charts.
  NEAR_INDEX_URL: z.url().default("https://raw.githubusercontent.com/noobshole/svalin-index/latest/near-token-index.json"),
  NEAR_INDEX_DAILY_URL: z.url().default("https://raw.githubusercontent.com/noobshole/svalin-index/latest/near-token-daily.json"),
  // The trial edition of the next methodology (near-token-backing-v2), served on request beside the current one.
  NEAR_INDEX_TRIAL_URL: z.url().default("https://raw.githubusercontent.com/noobshole/svalin-index/latest-v2/near-token-index.json"),
  // The Svalin Ratings registry on NEAR that grade proofs are made against, and where its RPC and
  // the sealed editions are.
  NEAR_RATINGS_REGISTRY: z.string().default("svalin-ratings-v1.testnet"),
  NEAR_RATINGS_RPC_URL: z.url().default("https://rpc.testnet.fastnear.com"),
  NEAR_INDEX_SEALED_URL: z.url().default("https://raw.githubusercontent.com/noobshole/svalin-index/main/editions"),
  // Depth from Rhea's concentrated-liquidity pools, published with each edition.
  NEAR_DCL_DEPTH_URL: z.url().default("https://raw.githubusercontent.com/noobshole/svalin-index/latest/near-dcl-depth.json"),
  // Account age, activity and recent transfers on NEAR, for the recipient check.
  FASTNEAR_TX_API_URL: z.url().default("https://tx.main.fastnear.com"),
  // A FastNEAR API key for the transactions API (the free trial key works). Without one, FastNEAR
  // refuses many reads made from Cloudflare Workers, and payee checks lose the account's history.
  FASTNEAR_API_KEY: optionalString,
  PORTFOLIO_CACHE_SECONDS: z.coerce.number().int().nonnegative().default(60),

  X402_ENV: z.enum(["mainnet", "testnet"]).optional(),
  // Per-chain overrides of X402_ENV, so one chain can take real USDC while the other is still on
  // its test network (a NEAR facilitator key, for one, is issued per network).
  X402_ENV_SOLANA: z.enum(["mainnet", "testnet"]).optional(),
  X402_ENV_NEAR: z.enum(["mainnet", "testnet"]).optional(),
  X402_FACILITATOR_URL: optionalString,
  // Coinbase Developer Platform keys. When set, payments settle through the CDP facilitator
  // first, which is what lists the API in Coinbase's x402 Bazaar.
  CDP_API_KEY_ID: optionalString,
  CDP_API_KEY_SECRET: optionalString,
  PAY_TO_SOLANA: optionalString,
  PAY_TO_NEAR: optionalString,
  // NEAR payments settle through a NEAR facilitator. The default (FastNEAR reference
  // facilitator) issues one API key per network and payee.
  NEAR_FACILITATOR_URL: optionalString,
  NEAR_FACILITATOR_API_KEY: optionalString,
  PRICE_PORTFOLIO_USD: usdPrice.default("$0.002"),
  PRICE_RISK_USD: usdPrice.default("$0.002"),
  PRICE_BRIEF_USD: usdPrice.default("$0.02"),
  PRICE_CHECK_USD: usdPrice.default("$0.002"),
  // The check and the risk report together: their two prices for agents paying per call, one call with a pass.
  PRICE_SCAN_USD: usdPrice.default("$0.004"),
  PRICE_EXIT_USD: usdPrice.default("$0.002"),
  PRICE_PROOF_USD: usdPrice.default("$0.002"),

  // Svalin Business for heavy agent use, bought over x402: 200,000 calls over 30 days (catalog.ts).
  PRICE_KEY_BUSINESS_USD: usdPrice.default("$79"),
  // Svalin Pro: people pay by QR code (Solana Pay) or an exact amount on NEAR, agents over x402.
  PRO_PRICE_MONTH_USD: z.coerce.number().positive().default(9),
  PRO_PRICE_YEAR_USD: z.coerce.number().positive().default(90),
  PRO_CALLS_PER_DAY: z.coerce.number().int().positive().default(100),
  // Where Pro payments are looked up. Defaults: Helius (devnet on testnet) and FastNEAR's
  // transactions API for the network each chain takes payments on.
  PRO_SOLANA_RPC_URL: optionalString,
  PRO_NEAR_TX_API_URL: optionalString,

  // The Solana sell check finds a token's pools through CoinGecko's onchain API with a key, and without
  // one through the exchanges' own lists and Solana. SELL_POOLS picks one regardless of the key.
  // It has its own free budget, apart from the 10 shared calls.
  COINGECKO_API_KEY: optionalString,
  SELL_POOLS: optionalString.pipe(z.enum(["coingecko", "exchanges"]).optional()),
  // The folder with the Solana Index build's map of pools (00.json to ff.json), for SELL_POOLS=exchanges. Without it every token is searched for.
  SELL_POOL_MAP_URL: optionalString.pipe(z.url().optional()),
  SELL_REQUESTS_PER_DAY: z.coerce.number().int().nonnegative().default(30),
  SELL_REQUESTS_PER_DAY_GLOBAL: optionalString.transform((value) => (value === undefined ? undefined : Number(value))).pipe(z.number().int().nonnegative().optional()),

  DEMO_REQUESTS_PER_DAY: z.coerce.number().int().nonnegative().default(10),
  DEMO_REQUESTS_PER_DAY_GLOBAL: z.coerce.number().int().nonnegative().default(2000),
  // "true" leaves each finding's action line (what it means for the wallet) out of the free risk report; the paid report keeps it.
  LOCK_FREE_NEXT_STEPS: z.enum(["true", "false"]).default("false"),
  // How many proxies your host puts in front of the API (Railway, Render and Fly.io: 1).
  TRUSTED_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
  // Shared with the web app so it can pass each visitor's IP for the per-visitor demo limit.
  WEB_FORWARDING_SECRET: optionalString.refine((value) => !value || value.length >= 24, {
    error: "WEB_FORWARDING_SECRET must be at least 24 characters.",
  }),

  ANTHROPIC_API_KEY: optionalString,
  ANTHROPIC_MODEL: z.string().default("claude-haiku-5-5"),

  SUPABASE_URL: optionalString,
  SUPABASE_SERVICE_ROLE_KEY: optionalString,
});

export type AppConfig = ReturnType<typeof loadConfig>;

export function loadConfig(source: Record<string, string | undefined> = process.env) {
  // A line left blank in .env (`X402_ENV_SOLANA=`) means "not set", so it gets the default.
  const env = envSchema.parse(Object.fromEntries(Object.entries(source).filter(([, value]) => typeof value !== "string" || value.trim() !== "")));
  const isProduction = env.NODE_ENV === "production";

  if (env.PAY_TO_SOLANA && !isSolanaAddress(env.PAY_TO_SOLANA)) {
    throw new Error("PAY_TO_SOLANA is not a valid Solana address.");
  }
  if (env.PAY_TO_NEAR && !isNearAccountId(env.PAY_TO_NEAR)) {
    throw new Error("PAY_TO_NEAR is not a valid NEAR account ID.");
  }

  const poolsFrom = env.SELL_POOLS ?? (env.COINGECKO_API_KEY ? "coingecko" : "exchanges");

  // Without a key, a developer's copy reads Solana through the public node. Production needs its own.
  const heliusRpcUrl =
    env.HELIUS_RPC_URL ??
    (env.HELIUS_API_KEY
      ? `https://mainnet.helius-rpc.com/?api-key=${encodeURIComponent(env.HELIUS_API_KEY)}`
      : isProduction
        ? undefined
        : PUBLIC_SOLANA_RPC);
  const portfolioSource = env.PORTFOLIO_SOURCE ?? (heliusRpcUrl ? "live" : "mock");

  if (portfolioSource === "live" && !heliusRpcUrl) {
    throw new Error("PORTFOLIO_SOURCE=live needs HELIUS_API_KEY (or HELIUS_RPC_URL) for Solana data.");
  }
  if (isProduction && portfolioSource === "mock") {
    // Never charge real money for sample data.
    throw new Error("Refusing to start in production with mock portfolio data. Set HELIUS_API_KEY.");
  }

  if (Boolean(env.CDP_API_KEY_ID) !== Boolean(env.CDP_API_KEY_SECRET)) {
    throw new Error("Set both CDP_API_KEY_ID and CDP_API_KEY_SECRET, or neither.");
  }

  const paymentsConfigured = Boolean(env.PAY_TO_SOLANA || env.PAY_TO_NEAR);
  const defaultPaymentEnvironment = env.X402_ENV ?? (isProduction ? "mainnet" : "testnet");
  const networks = {
    solana: env.X402_ENV_SOLANA ?? defaultPaymentEnvironment,
    near: env.X402_ENV_NEAR ?? defaultPaymentEnvironment,
  };
  const fastnearTxApiUrl = env.FASTNEAR_TX_API_URL.replace(/\/+$/, "");

  return {
    nodeEnv: env.NODE_ENV,
    isProduction,
    port: env.PORT,
    publicBaseUrl: (env.PUBLIC_BASE_URL ?? `http://localhost:${env.PORT}`).replace(/\/+$/, ""),
    allowedOrigins: env.ALLOWED_ORIGINS
      ? env.ALLOWED_ORIGINS.split(",").map((origin) => origin.trim()).filter(Boolean)
      : ["http://localhost:3000", "http://127.0.0.1:3000"],

    portfolio: {
      source: portfolioSource,
      heliusRpcUrl,
      fastnearApiUrl: env.FASTNEAR_API_URL.replace(/\/+$/, ""),
      nearRpcUrl: env.NEAR_RPC_URL,
      nearPriceApiUrl: env.NEAR_PRICE_API_URL,
      nearPoolsApiUrl: env.NEAR_POOLS_API_URL,
      nearIndexUrl: env.NEAR_INDEX_URL,
      nearIndexDailyUrl: env.NEAR_INDEX_DAILY_URL,
      nearIndexTrialUrl: env.NEAR_INDEX_TRIAL_URL,
      nearDclDepthUrl: env.NEAR_DCL_DEPTH_URL,
      ratings: { registry: env.NEAR_RATINGS_REGISTRY, rpcUrl: env.NEAR_RATINGS_RPC_URL, sealedUrl: env.NEAR_INDEX_SEALED_URL.replace(/\/+$/, "") },
      fastnearTxApiUrl,
      fastnearApiKey: env.FASTNEAR_API_KEY,
      cacheSeconds: env.PORTFOLIO_CACHE_SECONDS,
    },

    payments: {
      /**
       * "x402"     → paid routes require a USDC payment.
       * "disabled" → no payTo configured. Paid routes are free in dev, 503 in production.
       */
      mode: paymentsConfigured ? ("x402" as const) : ("disabled" as const),
      environment: defaultPaymentEnvironment,
      /** Which network each chain takes payments on: X402_ENV unless overridden per chain. */
      networks,
      facilitatorUrl: env.X402_FACILITATOR_URL,
      cdp:
        env.CDP_API_KEY_ID && env.CDP_API_KEY_SECRET
          ? { apiKeyId: env.CDP_API_KEY_ID, apiKeySecret: env.CDP_API_KEY_SECRET }
          : undefined,
      payToSolana: env.PAY_TO_SOLANA,
      payToNear: env.PAY_TO_NEAR,
      nearFacilitator: {
        url: env.NEAR_FACILITATOR_URL,
        apiKey: env.NEAR_FACILITATOR_API_KEY,
      },
      prices: {
        portfolio: env.PRICE_PORTFOLIO_USD,
        risk: env.PRICE_RISK_USD,
        brief: env.PRICE_BRIEF_USD,
        check: env.PRICE_CHECK_USD,
        scan: env.PRICE_SCAN_USD,
        exit: env.PRICE_EXIT_USD,
        proof: env.PRICE_PROOF_USD,
      },
      /** What each pass costs over x402: Pro at its monthly price, and Business. */
      keyPrices: {
        pro: `$${env.PRO_PRICE_MONTH_USD}`,
        business: env.PRICE_KEY_BUSINESS_USD,
      },
    },

    pro: {
      plans: {
        month: { usd: env.PRO_PRICE_MONTH_USD, days: 30 },
        year: { usd: env.PRO_PRICE_YEAR_USD, days: 365 },
      },
      callsPerDay: env.PRO_CALLS_PER_DAY,
      solanaRpcUrl:
        env.PRO_SOLANA_RPC_URL ??
        (networks.solana === "mainnet"
          ? (heliusRpcUrl ?? PUBLIC_SOLANA_RPC)
          : env.HELIUS_API_KEY
            ? `https://devnet.helius-rpc.com/?api-key=${encodeURIComponent(env.HELIUS_API_KEY)}`
            : "https://api.devnet.solana.com"),
      nearTxApiUrl: (env.PRO_NEAR_TX_API_URL ?? (networks.near === "mainnet" ? fastnearTxApiUrl : "https://tx.test.fastnear.com")).replace(/\/+$/, ""),
    },

    sell: {
      coingeckoApiKey: env.COINGECKO_API_KEY,
      poolsFrom,
      poolMapUrl: env.SELL_POOL_MAP_URL?.replace(/\/+$/, ""),
      // Mints are read from the same Solana RPC as wallets; Solana's public RPC when none is set.
      solanaRpcUrl: heliusRpcUrl ?? PUBLIC_SOLANA_RPC,
      perDay: env.SELL_REQUESTS_PER_DAY,
      // Finding pools on Solana costs 40 to 120 Helius credits a check, of 1,000,000 a month on its free plan.
      perDayGlobal: env.SELL_REQUESTS_PER_DAY_GLOBAL ?? (poolsFrom === "exchanges" ? 400 : 1500),
    },

    demo: {
      perDay: env.DEMO_REQUESTS_PER_DAY,
      perDayGlobal: env.DEMO_REQUESTS_PER_DAY_GLOBAL,
      lockNextSteps: env.LOCK_FREE_NEXT_STEPS === "true",
      trustedProxyHops: env.TRUSTED_PROXY_HOPS,
      forwardingSecret: env.WEB_FORWARDING_SECRET,
    },

    narrator: {
      anthropicApiKey: env.ANTHROPIC_API_KEY,
      model: env.ANTHROPIC_MODEL,
    },

    ledger: {
      supabaseUrl: env.SUPABASE_URL,
      supabaseServiceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
    },
  };
}
