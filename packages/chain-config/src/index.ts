import type { AssetCategory, ChainFamily, SupportedChainKey } from "@svalin-agent/shared";

export type SupportedChain = {
  key: SupportedChainKey;
  family: ChainFamily;
  name: string;
  explorerUrl: string;
  nativeSymbol: string;
};

export const supportedChains: readonly SupportedChain[] = [
  {
    key: "solana",
    family: "solana",
    name: "Solana",
    explorerUrl: "https://solscan.io",
    nativeSymbol: "SOL",
  },
  {
    key: "near",
    family: "near",
    name: "NEAR",
    explorerUrl: "https://nearblocks.io",
    nativeSymbol: "NEAR",
  },
] as const;

/* -------------------------------------------------------------------------- */
/* x402 payment networks (CAIP-2)                                             */
/* -------------------------------------------------------------------------- */

export type PaymentEnvironment = "mainnet" | "testnet";

export type X402NetworkConfig = {
  family: ChainFamily;
  /** CAIP-2 network id used by x402 v2. */
  caip2: string;
  label: string;
  /** Native USDC there (Solana mint or NEAR token contract): what x402 calls and Svalin Pro are paid in. */
  usdc: string;
};

export const x402Networks: Record<PaymentEnvironment, X402NetworkConfig[]> = {
  mainnet: [
    { family: "solana", caip2: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", label: "Solana", usdc: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" },
    { family: "near", caip2: "near:mainnet", label: "NEAR", usdc: "17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1" },
  ],
  testnet: [
    { family: "solana", caip2: "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1", label: "Solana Devnet", usdc: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU" },
    { family: "near", caip2: "near:testnet", label: "NEAR Testnet", usdc: "3e2210e1184b45b64c8a434c0a7e7b23cc04ea7eb7a6c3c32520d03d4afcb8af" },
  ],
};

/**
 * Default facilitator for Solana. PayAI supports exact-scheme USDC on Solana mainnet
 * without an API key; x402.org is testnet-only. Override with X402_FACILITATOR_URL.
 */
export const defaultFacilitatorUrl: Record<PaymentEnvironment, string> = {
  mainnet: "https://facilitator.payai.network",
  testnet: "https://x402.org/facilitator",
};

/**
 * Default facilitator for NEAR: the FastNEAR reference facilitator. /supported is public;
 * /verify and /settle need an API key issued per network and payee
 * (https://github.com/fastnear/x402-facilitator). Override with NEAR_FACILITATOR_URL.
 */
export const defaultNearFacilitatorUrl: Record<PaymentEnvironment, string> = {
  mainnet: "https://x402.mikedotexe.com",
  testnet: "https://test.x402.mikedotexe.com",
};

/* -------------------------------------------------------------------------- */
/* Token registry — drives risk categorisation                                */
/* -------------------------------------------------------------------------- */

export type KnownToken = {
  chain: SupportedChainKey;
  address: string;
  symbol: string;
  category: Exclude<AssetCategory, "long-tail">;
};

/** Native SOL is reported by Helius separately; this pseudo-mint keeps it addressable. */
export const SOL_NATIVE_MINT = "So11111111111111111111111111111111111111111";

export type SolanaPoolProgram = {
  name: string;
  /** Where a pool account names its two token vaults, as byte offsets; null when it does not say. */
  vaults: readonly [number, number] | null;
  /** The pool keeps its SOL in its own account instead of a vault. */
  holdsNativeSol?: true;
  /**
   * Where a pool account names its two tokens, for finding a token's pools on Solana, the one a new
   * token usually sits at first. Set only for exchanges without a free pool list.
   */
  mints?: readonly number[];
  /** Where a pool account records its size (a u64), to rank a token's many pools before reading what they hold. */
  size?: number;
};

/**
 * Programs that own Solana trading pools: a payment to an account of theirs is a payment into a pool, and
 * their pools' vaults show what is really in them. Both were read from the pools of all 40 exchanges
 * CoinGecko listed on 13 December 2026: the owners of their accounts, and where those accounts name a
 * token account. Exchanges that do neither, or had no trades, are left out.
 */
export const SOLANA_POOL_PROGRAMS: Readonly<Record<string, SolanaPoolProgram>> = {
  pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA: { name: "PumpSwap", vaults: [139, 171], mints: [43, 75], size: 203 },
  "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P": { name: "pump.fun", vaults: null, holdsNativeSol: true },
  "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8": { name: "Raydium", vaults: [336, 368] },
  CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C: { name: "Raydium CPMM", vaults: [72, 104] },
  CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK: { name: "Raydium CLMM", vaults: [137, 169] },
  LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo: { name: "Meteora DLMM", vaults: [152, 184] },
  cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG: { name: "Meteora DAMM v2", vaults: [232, 264] },
  dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN: { name: "Meteora DBC", vaults: [168, 200], mints: [136] },
  dPro1D5wiqnGMH8vMDG23jh35btTHoWdyqXjqkqxe8n: { name: "Meteora DLMM Pro", vaults: [72, 104], mints: [8, 40] },
  whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc: { name: "Orca", vaults: [133, 213] },
  // Orca's first pools, which its list leaves out: $1.2 million of SOL, USDC and USDT on 28 December 2026.
  "9W959DqEETiGZocYWCQPaJ6sBmUzgfxXfqGeTEdp3aQP": { name: "Orca", vaults: [35, 67], mints: [131, 163] },
  HpNfyc2Saw7RKkQd8nEL4khUcuPhQ7WwY1B2qjx8jxFq: { name: "PancakeSwap", vaults: [137, 169], mints: [73, 105] },
  MNFSTqtC93rEfYHB6hF82sKdZpUDFWkViLByLd1k1Ms: { name: "Manifest", vaults: [80, 112] },
  REALQqNEomY6cQGZJUGwywTBD2UmDT32rZcNnfxQ5N2: { name: "Byreal", vaults: [137, 169], mints: [73, 105] },
  ZERor4xhbUycZ6gb9ntrhqscUcZmAbQDjEAtCf4hbZY: { name: "ZeroFi", vaults: [136, 200], mints: [72, 104] },
  LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj: { name: "Raydium LaunchLab", vaults: [269, 301], mints: [205, 237] },
  FUTARELBfJfQ8RDGhg1wdhddq1odMAJUePHFuBYfUxKq: { name: "MetaDAO", vaults: [221, 253] },
  FLUXubRmkEi2q6K3Y9kBPg9248ggaZVsoSFhtJHSrm1X: { name: "FluxBeam", vaults: [35, 67] },
  DSwpgjMvXhtGn6BsbqmacdBZyfLj6jSWf3HJpdJtmg6N: { name: "DexLab", vaults: [35, 67] },
  SSwapUtytfBdBn1b9NUGG6foMVPtcWgpRU32HToDUZr: { name: "Saros", vaults: [35, 67] },
  fUSioN9YKKSa3CUC2YUc4tPkHJ5Y6XW1yz8y6F7qWz9: { name: "DefiTuna", vaults: [75, 107] },
  "9H6tua7jkLhdm3w8BvgpTn5LZNU7g4ZynDmCiNN3q6Rp": { name: "HumidiFi", vaults: null },
};
export const WSOL_MINT = "So11111111111111111111111111111111111111112";

/** Native NEAR is an account balance, not a token; this pseudo-contract keeps it addressable. */
export const NEAR_NATIVE_TOKEN = "near";
export const WNEAR_TOKEN = "wrap.near";

export const knownTokens: readonly KnownToken[] = [
  // Solana — native & wrapped
  { chain: "solana", address: SOL_NATIVE_MINT, symbol: "SOL", category: "native" },
  { chain: "solana", address: WSOL_MINT, symbol: "wSOL", category: "native" },
  // Solana — stablecoins
  { chain: "solana", address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", symbol: "USDC", category: "stablecoin" },
  { chain: "solana", address: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", symbol: "USDT", category: "stablecoin" },
  { chain: "solana", address: "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo", symbol: "PYUSD", category: "stablecoin" },
  // Solana — liquid staking tokens
  { chain: "solana", address: "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn", symbol: "JitoSOL", category: "liquid-staking" },
  { chain: "solana", address: "mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So", symbol: "mSOL", category: "liquid-staking" },
  { chain: "solana", address: "bSo13r4TkiE4KumL71LsHTPpL2euBYLFx6h9HP3piy1", symbol: "bSOL", category: "liquid-staking" },
  { chain: "solana", address: "jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v", symbol: "JupSOL", category: "liquid-staking" },
  { chain: "solana", address: "5oVNBeEEQvYi1cX3ir8Dx5n1P7pdxydbGF2X4TxVusJm", symbol: "INF", category: "liquid-staking" },
  // Solana — majors
  { chain: "solana", address: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", symbol: "JUP", category: "major" },
  { chain: "solana", address: "jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL", symbol: "JTO", category: "major" },
  { chain: "solana", address: "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3", symbol: "PYTH", category: "major" },
  { chain: "solana", address: "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R", symbol: "RAY", category: "major" },
  // Solana — large-cap memes (liquid, but still memes)
  { chain: "solana", address: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", symbol: "BONK", category: "meme" },
  { chain: "solana", address: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", symbol: "WIF", category: "meme" },
  // NEAR — native & wrapped
  { chain: "near", address: NEAR_NATIVE_TOKEN, symbol: "NEAR", category: "native" },
  { chain: "near", address: WNEAR_TOKEN, symbol: "wNEAR", category: "native" },
  // NEAR — stablecoins (native Circle USDC, Tether USDt, and the Rainbow-bridged versions)
  { chain: "near", address: "17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1", symbol: "USDC", category: "stablecoin" },
  { chain: "near", address: "usdt.tether-token.near", symbol: "USDt", category: "stablecoin" },
  { chain: "near", address: "a0b86991c6218b36c1d19d4a2e9eb0ce3606eb48.factory.bridge.near", symbol: "USDC.e", category: "stablecoin" },
  { chain: "near", address: "dac17f958d2ee523a2206206994597c13d831ec7.factory.bridge.near", symbol: "USDT.e", category: "stablecoin" },
  // NEAR — liquid staking tokens
  { chain: "near", address: "meta-pool.near", symbol: "stNEAR", category: "liquid-staking" },
  { chain: "near", address: "linear-protocol.near", symbol: "LiNEAR", category: "liquid-staking" },
  { chain: "near", address: "lst.rhealab.near", symbol: "rNEAR", category: "liquid-staking" },
  // NEAR — majors (bridged BTC and ETH)
  { chain: "near", address: "2260fac5e5542a773aa44fbcfedf7c193bc2c599.factory.bridge.near", symbol: "WBTC", category: "major" },
  { chain: "near", address: "nbtc.bridge.near", symbol: "nBTC", category: "major" },
  { chain: "near", address: "aurora", symbol: "ETH", category: "major" },
  { chain: "near", address: "eth.bridge.near", symbol: "ETH", category: "major" },
  // NEAR — large-cap memes
  { chain: "near", address: "blackdragon.tkn.near", symbol: "BLACKDRAGON", category: "meme" },
  { chain: "near", address: "token.0xshitzu.near", symbol: "SHITZU", category: "meme" },
];

/**
 * NEAR addresses nobody controls: tokens sent there are burned. Left out of holder concentration.
 * The all-zero implicit account has no key, so nothing can ever move out of it.
 */
export const NEAR_BURN_ACCOUNTS: ReadonlySet<string> = new Set(["0".repeat(64)]);

/**
 * NEAR accounts that hold tokens on behalf of many users: exchange pools, bridges, NEAR Intents,
 * lending and launchpads. They are left out when measuring how concentrated a token's holders are.
 */
export const NEAR_SHARED_CUSTODY_ACCOUNTS: ReadonlySet<string> = new Set([
  "v2.ref-finance.near",
  "dclv2.ref-labs.near",
  "boostfarm.ref-labs.near",
  "v2.ref-farming.near",
  "intents.near",
  "omni.bridge.near",
  "factory.bridge.near",
  "aurora",
  "contract.main.burrow.near",
  "meme-cooking.near",
]);

/**
 * Well-known NEAR accounts that people and agents pay or use: the named tokens of the registry
 * above, plus protocol, bridge and DAO contracts. Each was checked on 28 Oct 2026 to exist on
 * mainnet and run a contract. Names whose owner could not be confirmed (an exchange-sounding name
 * with no contract, say) are left out, so a squatter's name is never protected. The recipient check
 * blocks names made to look like these, even on a first payment.
 */
const NEAR_PROTOCOL_ACCOUNTS = [
  "intents.near",
  "v2.ref-finance.near",
  "token.v2.ref-finance.near",
  "dclv2.ref-labs.near",
  "contract.main.burrow.near",
  "token.burrow.near",
  "token.rhealab.near",
  "factory.bridge.near",
  "omft.near",
  "poolv1.near",
  "lockup.near",
  "social.near",
  "game.hot.tg",
  "token.sweat",
  "sputnik-dao.near",
  "astro.sputnik-dao.near",
  "v1.signer",
] as const;

export const NEAR_WELL_KNOWN_ACCOUNTS: readonly string[] = [
  ...new Set([
    ...knownTokens
      .filter((token) => token.chain === "near" && token.address !== NEAR_NATIVE_TOKEN && !/^[0-9a-f]{64}$/.test(token.address))
      .map((token) => token.address),
    ...NEAR_PROTOCOL_ACCOUNTS,
  ]),
];

// Solana base58 and NEAR account IDs are both case-sensitive exact strings.
const tokenIndex = new Map(knownTokens.map((token) => [`${token.chain}:${token.address}`, token]));

export function lookupToken(chain: SupportedChainKey, address: string): KnownToken | undefined {
  return tokenIndex.get(`${chain}:${address}`);
}

/**
 * Curated facts about NEAR tokens that a price list cannot show. Ref Finance merged with Burrow in
 * 2025 and is now Rhea Finance: REF and xREF were converted to RHEA, BRRR holders were offered RHEA,
 * and xRHEA (staked RHEA) and oRHEA (its reward token) cannot be transferred, so neither can be sold
 * in a pool. Checked against guide.rhea.finance on 26 Nov 2026. The Index copies them into its
 * notes; they never change a grade.
 */
export type NearTokenFact = {
  /** The project behind the token. */
  project: string;
  /** The token was retired and converted into this one. */
  replacedBy?: string;
  /** The token cannot be transferred, so a pool sale is impossible whatever its price. */
  nonTransferable?: true;
};

export const RHEA_TOKEN = "token.rhealab.near";

export const NEAR_TOKEN_FACTS: Readonly<Record<string, NearTokenFact>> = {
  [RHEA_TOKEN]: { project: "Rhea Finance (formerly Ref Finance and Burrow)" },
  "xtoken.rhealab.near": { project: "Rhea Finance", nonTransferable: true },
  "otoken.rhealab.near": { project: "Rhea Finance", nonTransferable: true },
  "lst.rhealab.near": { project: "Rhea Finance" },
  "token.v2.ref-finance.near": { project: "Rhea Finance (formerly Ref Finance)", replacedBy: RHEA_TOKEN },
  "xtoken.ref-finance.near": { project: "Rhea Finance (formerly Ref Finance)", replacedBy: RHEA_TOKEN },
  "token.burrow.near": { project: "Rhea Finance (formerly Burrow)", replacedBy: RHEA_TOKEN },
};

export function categoriseToken(chain: SupportedChainKey, address: string): AssetCategory {
  return lookupToken(chain, address)?.category ?? "long-tail";
}

export { lookupIssuedToken, SOLANA_ISSUED_TOKENS, SOLANA_ISSUERS, type IssuedKind, type IssuedToken, type SolanaIssuer } from "./issuers.js";
