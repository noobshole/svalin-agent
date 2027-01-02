/** A pretend Solana with its exchanges, for the sell check's tests: every outside call is answered here and recorded. */
import { address, getAddressEncoder, getProgramDerivedAddress } from "@solana/kit";
import { SOLANA_POOL_PROGRAMS } from "@svalin-agent/chain-config";
import { expect } from "vitest";

import { mapParts } from "../src/ratings/solana-index.js";
import { assessSale } from "../src/sell/engine.js";
import { ExchangePools } from "../src/sell/exchange-pools.js";
import { PoolMap, type MapPart } from "../src/sell/pool-map.js";
import { SolanaSellChecker } from "../src/sell/sell-check.js";
import { HeliusPortfolioSource } from "../src/sources/helius-source.js";

export const SOL = "So11111111111111111111111111111111111111112";
export const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const TOKEN = "FB2Fqm9GYvYi8FPfDMQ95NzRTGuuJxdH6a5fpT9oUvsw";
export const PUMPSWAP = "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA";
export const PUMP_FUN = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
export const PYTH_RECEIVER = "rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ";
export const PYTH = {
  "7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE": { feed: "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d", price: 60 },
  Dpw1EAVrSB1ibxiDQyTAW6Zip3J4Btk2x4SgApQCeFbX: { feed: "eaa020c61cc479712813461ce153894a96a6c00b21ed0cfc2798d1f9a9e9c94a", price: 1 },
  HT2PLQBcG5EiCcNSaMHAjSgd9F98ecpATbk4Sk5oYuM: { feed: "2b89b9dc8fdf9f34709a5b106b472f0f39bb6ca9ce04b0fd7f2e971688e2e53b", price: 1 },
};
export const NOW = Date.parse("2026-12-26T16:30:00Z");
export const HOUR = 60 * 60 * 1000;
/** A transaction made just over 24 hours ago: what Solana is asked about when a pool's age is in doubt. */
export const ANCHOR = "signature-from-a-day-ago";

export const mintAccount = { data: { program: "spl-token", parsed: { type: "mint", info: { decimals: 6, supply: "1000000000000", mintAuthority: null, freezeAuthority: null } } } };

/** A made-up but valid address for a number. */
export const fake = (n: number): string => {
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let tail = "";
  for (let left = n + 58 ** 4; left > 0; left = Math.floor(left / 58)) tail = alphabet[left % 58] + tail;
  return `Poo${"L".repeat(40 - tail.length)}${tail}`;
};
export const bytesOf = (parts: [number, Uint8Array | string][], size: number) => {
  const bytes = new Uint8Array(size);
  for (const [at, value] of parts) bytes.set(typeof value === "string" ? getAddressEncoder().encode(address(value)) : value, at);
  return bytes;
};
export const base64 = (bytes: Uint8Array): [string, string] => [Buffer.from(bytes).toString("base64"), "base64"];

/** Where pump.fun opens a token's PumpSwap pool. The rule is pinned to real pools below. */
export async function ownPool(token: string, money = SOL): Promise<string> {
  const bytes = (value: string) => getAddressEncoder().encode(address(value));
  const [creator] = await getProgramDerivedAddress({ programAddress: address(PUMP_FUN), seeds: ["pool-authority", bytes(token)] });
  const [pool] = await getProgramDerivedAddress({ programAddress: address(PUMPSWAP), seeds: ["pool", new Uint8Array(2), bytes(creator), bytes(token), bytes(money)] });
  return pool;
}
export const OTHER_TOKEN = fake(900);
export const [OWN, OWN_USDC, OTHERS_OWN] = await Promise.all([ownPool(TOKEN), ownPool(TOKEN, USDC), ownPool(OTHER_TOKEN)]);

export const METAPLEX = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";
/** A Metaplex record of a token's name: the texts sit after a type byte and two addresses, each after its length. */
export function nameRecord(name: string, symbol: string) {
  const field = (value: string, padded: number) => {
    const bytes = new Uint8Array(4 + padded);
    new DataView(bytes.buffer).setUint32(0, padded, true);
    bytes.set(new TextEncoder().encode(value), 4);
    return bytes;
  };
  return bytesOf([[65, field(name, 32)], [101, field(symbol, 10)]], 200);
}

export function pythAccount(feed: string, price: number, ageSeconds = 5, spread = 0.0005, writtenFor = NOW) {
  const bytes = new Uint8Array(134);
  const view = new DataView(bytes.buffer);
  bytes[40] = 1;
  bytes.set(Buffer.from(feed, "hex"), 41);
  view.setBigInt64(73, BigInt(Math.round(price * 1e8)), true);
  view.setBigUint64(81, BigInt(Math.round(price * spread * 1e8)), true);
  view.setInt32(89, -8, true);
  view.setBigInt64(93, BigInt(Math.floor(writtenFor / 1000) - ageSeconds), true);
  return bytes;
}

/** A pump.fun curve holding this much SOL: what it prices with, then what it really has. */
export function curveAccount(sol: number) {
  const bytes = new Uint8Array(150);
  const view = new DataView(bytes.buffer);
  for (const [at, value] of [[8, 500_000_000e6], [16, (30 + sol) * 1e9], [24, 220_000_000e6], [32, sol * 1e9]] as const) view.setBigUint64(at, BigInt(value), true);
  return bytes;
}

export type Pool = {
  address: string;
  exchange: "meteora" | "raydium" | "orca" | "pumpswap" | "zerofi" | "orca-old";
  /** SOL in the pool, or units of `other`. */
  money: number;
  other?: string;
  ageHours?: number;
  volume?: number;
  lastTradeHours?: number;
  /** When pump.fun last collected its fees: a record at the pool, and none at the account of its tokens. */
  feesHours?: number;
  /** More transactions in the last day than one call reads. */
  busy?: boolean;
};

export const PROGRAM = {
  "orca-old": "9W959DqEETiGZocYWCQPaJ6sBmUzgfxXfqGeTEdp3aQP",
  meteora: "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo",
  raydium: "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C",
  orca: "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc",
  pumpswap: PUMPSWAP,
  zerofi: "ZERor4xhbUycZ6gb9ntrhqscUcZmAbQDjEAtCf4hbZY",
};
export const PLACES = { meteora: [0, 0, 152, 184], raydium: [0, 0, 72, 104], orca: [0, 0, 133, 213], pumpswap: [43, 75, 139, 171], zerofi: [72, 104, 136, 200], "orca-old": [131, 163, 35, 67] };

/**
 * Solana, Meteora, Raydium and Orca, all answered from one list of pools; every outside call is recorded.
 * Solana answers as Helius does: it refuses a search of PumpSwap, and names a token's 20 largest accounts.
 * `publicNode` is the other way around.
 */
export function world(byToken: Record<string, Pool[]>, options: { down?: string[]; pythAge?: number; symbols?: boolean; curve?: { address: string; sol: number }; publicNode?: boolean; /** The map of pools, by part. */ map?: (part: string) => unknown; noHolders?: boolean; refused?: string; record?: { address: string; bytes: Uint8Array } } = {}) {
  const calls: string[] = [];
  const state = { now: NOW, down: new Set(options.down ?? []) };
  const pools = Object.entries(byToken).flatMap(([token, list]) => list.map((pool) => ({ token, ...pool })));
  const find = (address: string) => pools.find((pool) => pool.address === address);
  const vault = new Map<string, { mint: string; amount: number; owner: string }>();
  pools.forEach((pool, index) => {
    // ZeroFi keeps every pool's tokens under one address of its own.
    const owner = pool.exchange === "zerofi" ? fake(99_999) : pool.address;
    vault.set(fake(100_000 + index * 2), { mint: pool.token, amount: 5_000_000, owner });
    vault.set(fake(100_001 + index * 2), { mint: pool.other ?? SOL, amount: pool.money, owner });
  });
  // A person who holds the token too, more of it than any pool.
  for (const token of Object.keys(byToken)) vault.set(fake(90_000 + vault.size), { mint: token, amount: 9_000_000, owner: fake(80_000) });
  const accountOf = (address: string) => {
    const index = pools.findIndex((pool) => pool.address === address);
    if (index < 0) return null;
    const pool = pools[index]!;
    const [token, other, base, quote] = PLACES[pool.exchange] as [number, number, number, number];
    const mints: [number, string][] = token ? [[token, pool.token], [other, pool.other ?? SOL]] : [];
    return { owner: PROGRAM[pool.exchange], lamports: 1, data: base64(bytesOf([...mints, [base, fake(100_000 + index * 2)], [quote, fake(100_001 + index * 2)]], 400)) };
  };
  const usd = (pool: Pool) => pool.money * (pool.other === USDC ? 1 : 60);
  const listed = (mint: string, exchange: Pool["exchange"]) => pools.filter((pool) => pool.token === mint && pool.exchange === exchange);

  const rpc = (method: string, params: unknown[]): unknown => {
    const [first, second] = params as [string, { before?: string; filters?: { memcmp: { offset: number; bytes: string } }[]; encoding?: string }];
    switch (method) {
      case "getAccountInfo":
        return { context: { slot: 1_000_000 }, value: mintAccount };
      case "getTokenLargestAccounts":
        if (options.publicNode || options.noHolders) throw new Error("Too many requests");
        return { value: [...vault].filter(([, held]) => held.mint === first).sort(([, a], [, b]) => b.amount - a.amount).slice(0, 20).map(([address]) => ({ address })) };
      case "getProgramAccounts": {
        if (first === PUMPSWAP && !options.publicNode) throw new Error("Too many accounts requested (10000001 pubkeys)");
        const { offset, bytes } = second.filters![0]!.memcmp;
        return pools
          .filter((pool) => PROGRAM[pool.exchange] === first && ((PLACES[pool.exchange][0] === offset && pool.token === bytes) || (PLACES[pool.exchange][1] === offset && (pool.other ?? SOL) === bytes)))
          .map((pool) => ({ pubkey: pool.address, account: accountOf(pool.address) }));
      }
      case "getMultipleAccounts":
        if (options.refused && (params[0] as string[]).includes(options.refused)) throw new Error("Too many requests");
        // Solana refuses the whole call for one address that is none.
        if (!(params[0] as string[]).every((address) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address))) throw new Error("Invalid param: Invalid");
        return {
          value: (params[0] as string[]).map((address) => {
            const held = vault.get(address);
            if (held) return { data: { parsed: { type: "account", info: { mint: held.mint, owner: held.owner, tokenAmount: { amount: String(held.amount * 1e6), uiAmountString: String(held.amount) } } } } };
            const feed = PYTH[address as keyof typeof PYTH];
            if (address === options.curve?.address) return { owner: PUMP_FUN, lamports: options.curve.sol * 1e9, data: base64(curveAccount(options.curve.sol)) };
            if (address === options.record?.address) return { owner: METAPLEX, lamports: 1, data: base64(options.record.bytes) };
            if (feed) return { owner: PYTH_RECEIVER, lamports: 1, data: base64(pythAccount(feed.feed, feed.price, options.pythAge, undefined, state.now)) };
            return accountOf(address);
          }),
        };
      case "getSlot":
        return 10_000_000;
      case "getBlocksWithLimit":
        return [params[0]];
      case "getBlock":
        // The first guess is off; the rate it reveals corrects the second.
        return { blockTime: Math.floor((state.now - ((10_000_000 - (params[0] as number)) * 215)) / 1000), signatures: [ANCHOR] };
      case "getSignaturesForAddress": {
        const holds = pools.find((_, index) => fake(100_000 + index * 2) === first);
        const pool: Partial<Pool> = first === options.curve?.address ? {} : (holds ?? find(first)!);
        const lastTrade = pool.lastTradeHours ?? 0.1;
        const newest = (state.now - (holds ? lastTrade : Math.min(lastTrade, pool.feesHours ?? lastTrade)) * HOUR) / 1000;
        const oldest = (state.now - Math.max(pool.ageHours ?? 1_000, pool.lastTradeHours ?? 0) * HOUR) / 1000;
        if (!second.before && pool.busy) return Array.from({ length: 100 }, (_, index) => ({ err: null, blockTime: newest - index }));
        if (!second.before) return [{ err: { InstructionError: [] }, blockTime: newest + 60 }, { err: null, blockTime: newest }, { err: null, blockTime: oldest }];
        expect(second.before).toBe(ANCHOR);
        return (pool.ageHours ?? 1_000) > 24.1 ? [{ err: null, blockTime: (state.now - 25 * HOUR) / 1000 }] : [];
      }
      default:
        throw new Error(`unexpected ${method}`);
    }
  };

  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.host === "rpc.example") {
      const { method, params } = JSON.parse(String(init!.body)) as { method: string; params: unknown[] };
      calls.push(method);
      try {
        return Response.json({ result: rpc(method, params) });
      } catch (error) {
        if (!String(error).includes("Too many")) throw error;
        return Response.json({ error: { code: -32_600, message: String(error) } });
      }
    }
    calls.push(url.host);
    if (state.down.has(url.host)) return new Response("busy", { status: 503 });
    if (url.host === "map.example") return Response.json(options.map!(url.pathname.slice(7, 9)));
    const mint = url.searchParams.get("query") ?? url.searchParams.get("mint1") ?? url.searchParams.get("token") ?? "";
    const symbol = options.symbols === false ? undefined : "TKN";
    const size = Number(url.searchParams.get("page_size") ?? url.searchParams.get("pageSize") ?? url.searchParams.get("size"));
    if (url.host === "dlmm.datapi.meteora.ag") {
      return Response.json({
        data: listed(mint, "meteora").slice(0, size).map((pool) => ({
          address: pool.address,
          token_x: { address: pool.token, symbol, name: "Token", price: 0.012 },
          token_y: { address: pool.other ?? SOL, symbol: "OTH", price: 60 },
          token_x_amount: 5_000_000,
          token_y_amount: pool.money,
          created_at: state.now - (pool.ageHours ?? 1_000) * HOUR,
          tvl: 2 * usd(pool),
          current_price: 0.0002,
          volume: { "24h": pool.volume ?? 5_000 },
        })),
      });
    }
    if (url.host === "damm-v2.datapi.meteora.ag") return Response.json({ data: [] });
    if (url.pathname === "/mint/price") return Response.json({ data: { [SOL]: "61", [USDC]: "1", Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: "0.999" } });
    if (url.host === "api-v3.raydium.io") {
      return Response.json({
        data: {
          data: listed(mint, "raydium").slice(0, size).map((pool) => ({
            id: pool.address,
            programId: PROGRAM.raydium,
            mintA: { address: pool.other ?? SOL, symbol: "WSOL" },
            mintB: { address: pool.token, symbol, name: "Token" },
            price: 5_000,
            mintAmountA: pool.money,
            mintAmountB: 5_000_000,
            tvl: 2 * usd(pool),
            openTime: "0",
            day: { volume: pool.volume ?? 5_000 },
            week: { volume: 3 * (pool.volume ?? 5_000) },
          })),
        },
      });
    }
    if (url.host === "api.orca.so") {
      return Response.json({
        data: listed(mint, "orca").slice(0, size).map((pool) => ({
          address: pool.address,
          tokenMintA: pool.token,
          tokenMintB: pool.other ?? SOL,
          tokenA: { symbol, decimals: 6 },
          tokenB: { symbol: "SOL", decimals: 9 },
          tokenBalanceA: "5000000000000",
          tokenBalanceB: String(pool.money * 1e9),
          price: "0.0002",
          tvlUsdc: String(2 * usd(pool)),
          stats: { "24h": { volume: String(pool.volume ?? 5_000) } },
        })),
      });
    }
    throw new Error(`unexpected ${url}`);
  }) as typeof fetch;

  const chain = new HeliusPortfolioSource("https://rpc.example", fetchImpl);
  const map = options.map ? new PoolMap("https://map.example/pools", fetchImpl, 1_000, () => state.now) : null;
  const reader = new ExchangePools(chain, fetchImpl, 1_000, () => state.now, map);
  const checker = new SolanaSellChecker(reader, chain, () => state.now, undefined, "exchanges");
  return { calls, state, chain, reader, fetchImpl, check: async (mint = TOKEN) => assessSale(await checker.read(mint)) };
}

/** The map a robot would have made of all these pools an hour ago, having first seen them at `since` (Unix seconds). */
export function mapOfWorld(byToken: Record<string, Pool[]>, since: number): (part: string) => MapPart {
  const pools = Object.entries(byToken).flatMap(([token, list]) =>
    list
      .filter((pool) => !pool.other || pool.other === USDC)
      .map((pool) => ({ address: pool.address, program: PROGRAM[pool.exchange], token, money: pool.other ?? SOL, tokenVault: "", moneyVault: "", since, movedSince: 0, sameSince: since, moneyRaw: Math.round(pool.money * (pool.other ? 1e6 : 1e9)), tokenRaw: 5e12 - 1 })),
  );
  const at = NOW / 1000 - 3_600;
  const read = Object.fromEntries(["meteora", "meteora-damm-v2", "raydium", "orca", ...Object.keys(SOLANA_POOL_PROGRAMS)].map((name) => [name, at]));
  const parts = mapParts(pools, { SOL: 60_000, USDC: 1_000, USDT: 1_000 }, at, read);
  return (part) => parts.get(part)!;
}
