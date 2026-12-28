import { address, getAddressDecoder, getAddressEncoder, getProgramDerivedAddress } from "@solana/kit";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createApp } from "../src/app.js";
import { loadConfig } from "../src/env.js";
import { assessSale } from "../src/sell/engine.js";
import { ExchangePools, metaplexName, meteoraPool, orcaPool, POOLS_KEPT, pythPrice, raydiumPool } from "../src/sell/exchange-pools.js";
import { programAddress } from "../src/sell/program-address.js";
import { SolanaSellChecker } from "../src/sell/sell-check.js";
import { addressAt } from "../src/sell/vaults.js";
import { HeliusPortfolioSource } from "../src/sources/helius-source.js";
import { testConfig } from "./helpers.js";

const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const TOKEN = "FB2Fqm9GYvYi8FPfDMQ95NzRTGuuJxdH6a5fpT9oUvsw";
const PUMPSWAP = "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA";
const PUMP_FUN = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
const PYTH_RECEIVER = "rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ";
const PYTH = {
  "7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE": { feed: "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d", price: 60 },
  Dpw1EAVrSB1ibxiDQyTAW6Zip3J4Btk2x4SgApQCeFbX: { feed: "eaa020c61cc479712813461ce153894a96a6c00b21ed0cfc2798d1f9a9e9c94a", price: 1 },
  HT2PLQBcG5EiCcNSaMHAjSgd9F98ecpATbk4Sk5oYuM: { feed: "2b89b9dc8fdf9f34709a5b106b472f0f39bb6ca9ce04b0fd7f2e971688e2e53b", price: 1 },
};
const NOW = Date.parse("2026-12-26T16:30:00Z");
const HOUR = 60 * 60 * 1000;
/** A transaction made just over 24 hours ago: what Solana is asked about when a pool's age is in doubt. */
const ANCHOR = "signature-from-a-day-ago";

const mintAccount = { data: { program: "spl-token", parsed: { type: "mint", info: { decimals: 6, supply: "1000000000000", mintAuthority: null, freezeAuthority: null } } } };

/** A made-up but valid address for a number. */
const fake = (n: number): string => {
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let tail = "";
  for (let left = n + 58 ** 4; left > 0; left = Math.floor(left / 58)) tail = alphabet[left % 58] + tail;
  return `Poo${"L".repeat(40 - tail.length)}${tail}`;
};
const bytesOf = (parts: [number, Uint8Array | string][], size: number) => {
  const bytes = new Uint8Array(size);
  for (const [at, value] of parts) bytes.set(typeof value === "string" ? getAddressEncoder().encode(address(value)) : value, at);
  return bytes;
};
const base64 = (bytes: Uint8Array): [string, string] => [Buffer.from(bytes).toString("base64"), "base64"];

/** Where pump.fun opens a token's PumpSwap pool. The rule is pinned to real pools below. */
async function ownPool(token: string, money = SOL): Promise<string> {
  const bytes = (value: string) => getAddressEncoder().encode(address(value));
  const [creator] = await getProgramDerivedAddress({ programAddress: address(PUMP_FUN), seeds: ["pool-authority", bytes(token)] });
  const [pool] = await getProgramDerivedAddress({ programAddress: address(PUMPSWAP), seeds: ["pool", new Uint8Array(2), bytes(creator), bytes(token), bytes(money)] });
  return pool;
}
const OTHER_TOKEN = fake(900);
const [OWN, OWN_USDC, OTHERS_OWN] = await Promise.all([ownPool(TOKEN), ownPool(TOKEN, USDC), ownPool(OTHER_TOKEN)]);

const METAPLEX = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";
/** A Metaplex record of a token's name: the texts sit after a type byte and two addresses, each after its length. */
function nameRecord(name: string, symbol: string) {
  const field = (value: string, padded: number) => {
    const bytes = new Uint8Array(4 + padded);
    new DataView(bytes.buffer).setUint32(0, padded, true);
    bytes.set(new TextEncoder().encode(value), 4);
    return bytes;
  };
  return bytesOf([[65, field(name, 32)], [101, field(symbol, 10)]], 200);
}

function pythAccount(feed: string, price: number, ageSeconds = 5, spread = 0.0005, writtenFor = NOW) {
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
function curveAccount(sol: number) {
  const bytes = new Uint8Array(150);
  const view = new DataView(bytes.buffer);
  for (const [at, value] of [[8, 500_000_000e6], [16, (30 + sol) * 1e9], [24, 220_000_000e6], [32, sol * 1e9]] as const) view.setBigUint64(at, BigInt(value), true);
  return bytes;
}

type Pool = {
  address: string;
  exchange: "meteora" | "raydium" | "orca" | "pumpswap" | "zerofi";
  /** SOL in the pool, or units of `other`. */
  money: number;
  other?: string;
  ageHours?: number;
  volume?: number;
  lastTradeHours?: number;
  /** More transactions in the last day than one call reads. */
  busy?: boolean;
};

const PROGRAM = {
  meteora: "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo",
  raydium: "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C",
  orca: "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc",
  pumpswap: PUMPSWAP,
  zerofi: "ZERor4xhbUycZ6gb9ntrhqscUcZmAbQDjEAtCf4hbZY",
};
const PLACES = { meteora: [0, 0, 152, 184], raydium: [0, 0, 72, 104], orca: [0, 0, 133, 213], pumpswap: [43, 75, 139, 171], zerofi: [72, 104, 136, 200] };

/**
 * Solana, Meteora, Raydium and Orca, all answered from one list of pools; every outside call is recorded.
 * Solana answers as Helius does: it refuses a search of PumpSwap, and names a token's 20 largest accounts.
 * `publicNode` is the other way around.
 */
function world(byToken: Record<string, Pool[]>, options: { down?: string[]; pythAge?: number; symbols?: boolean; curve?: { address: string; sol: number }; publicNode?: boolean; noHolders?: boolean; refused?: string; record?: { address: string; bytes: Uint8Array } } = {}) {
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
        return {
          value: (params[0] as string[]).map((address) => {
            const held = vault.get(address);
            if (held) return { data: { parsed: { type: "account", info: { mint: held.mint, owner: held.owner, tokenAmount: { uiAmountString: String(held.amount) } } } } };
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
        const pool: Partial<Pool> = first === options.curve?.address ? {} : find(first)!;
        const newest = (state.now - (pool.lastTradeHours ?? 0.1) * HOUR) / 1000;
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
  const reader = new ExchangePools(chain, fetchImpl, 1_000, () => state.now);
  const checker = new SolanaSellChecker(reader, chain, () => state.now, undefined, "exchanges");
  return { calls, state, chain, reader, fetchImpl, check: async (mint = TOKEN) => assessSale(await checker.read(mint)) };
}

/** Of the 50 outside calls a free Worker may make: leaves a few the provider asks to repeat. */
const MOST_CALLS = 47;
const codes = (sale: { reasons: { code: string }[] }) => sale.reasons.map((reason) => reason.code);

describe("the sell check on the exchanges' own pools", () => {
  it("adds up Meteora, Raydium, Orca and PumpSwap, and says where the pools came from", async () => {
    const { check } = world({
      [TOKEN]: [
        { address: fake(1), exchange: "meteora", money: 100 },
        { address: fake(2), exchange: "raydium", money: 200 },
        { address: fake(3), exchange: "orca", money: 300 },
        { address: OWN, exchange: "pumpswap", money: 400 },
      ],
    });
    const sale = await check();
    expect(sale.realMoneyUsd).toBe(60_000);
    expect(sale.verdict).toBe("allow");
    expect(sale.pools.map((pool) => pool.dex)).toEqual(["pumpswap", "orca", "raydium", "meteora"]);
    expect(sale).toMatchObject({ symbol: "TKN", sells24h: null });
    // Raydium lists SOL as WSOL.
    expect(sale.pools.map((pool) => pool.pair)).toEqual(["TKN / SOL", "TKN / SOL", "SOL / TKN", "TKN / SOL"]);
    // PumpSwap's price: 400 SOL against 5,000,000 tokens.
    expect(sale.priceUsd).toBeCloseTo((400 / 5_000_000) * 60, 8);
    expect(sale.attribution).toContain("Meteora, Raydium, Orca and Solana");
    expect(sale.note).not.toContain("live from CoinGecko");
    // Only the volume is known, so an unknown number of sales is not read as none.
    expect(codes(sale)).toEqual([]);
    expect(sale.pools.find((pool) => pool.dex === "orca")).toMatchObject({ trades24h: null, sells24h: null, volume24hUsd: 5_000 });
  });

  it("does not call a token that trades only on PumpSwap unsellable", async () => {
    const { check, calls } = world({ [TOKEN]: [{ address: OWN, exchange: "pumpswap", money: 7_000 }] }, { symbols: false });
    const sale = await check();
    expect(sale.verdict).toBe("allow");
    expect(sale.realMoneyUsd).toBe(420_000);
    expect(calls.length).toBeLessThan(20);
    // Pump.fun opens pools against USDC too.
    expect(await world({ [TOKEN]: [{ address: OWN_USDC, exchange: "pumpswap", money: 200_000, other: USDC }] }).check()).toMatchObject({ verdict: "allow", realMoneyUsd: 200_000 });
  });

  it("finds a PumpSwap pool somebody else opened through the token's largest holders", async () => {
    const theirs: Pool = { address: fake(1), exchange: "pumpswap", money: 1_000 };
    const { check, calls } = world({ [TOKEN]: [theirs] });
    expect(await check()).toMatchObject({ verdict: "allow", realMoneyUsd: 60_000, pools: [{ address: theirs.address, dex: "pumpswap", counted: true }] });
    expect(calls.filter((call) => call === "getTokenLargestAccounts")).toHaveLength(1);
    // Solana's public node will not name the holders, and lets PumpSwap be searched.
    expect(await world({ [TOKEN]: [theirs] }, { publicNode: true }).check()).toMatchObject({ verdict: "allow", realMoneyUsd: 60_000 });
  });

  it("refuses to judge a token when Solana answers neither question, instead of calling it unsellable", async () => {
    const theirs: Pool = { address: fake(1), exchange: "pumpswap", money: 1_000 };
    await expect(world({ [TOKEN]: [theirs] }, { noHolders: true }).check()).rejects.toMatchObject({ status: 502, code: "upstream_error" });
    // Nobody needs that question answered when pump.fun's own pool is enough.
    expect(await world({ [TOKEN]: [{ ...theirs, address: OWN }] }, { noHolders: true }).check()).toMatchObject({ verdict: "allow", realMoneyUsd: 60_000 });
  });

  it("says PumpSwap did not answer, for the token and for one it is sold through", async () => {
    // JTO on 27 December 2026: with PumpSwap refused, the money behind JitoSOL was left out and the answer was wrong.
    const own: Pool = { address: fake(1), exchange: "orca", money: 10 };
    const refused = { status: 503, code: "pool_data_unavailable", message: expect.stringContaining("PumpSwap did not answer") };
    await expect(world({ [TOKEN]: [own] }, { refused: OWN }).check()).rejects.toMatchObject(refused);
    const through = { [TOKEN]: [own, { address: fake(2), exchange: "meteora", money: 3_000, other: OTHER_TOKEN } as const], [OTHER_TOKEN]: [{ address: fake(3), exchange: "raydium", money: 2_000 } as const] };
    await expect(world(through, { refused: OTHERS_OWN }).check()).rejects.toMatchObject(refused);
    expect((await world(through).check()).realMoneyUsd).toBeGreaterThan(600);
    // Enough money elsewhere, so PumpSwap's silence changes nothing.
    expect(await world({ [TOKEN]: [{ ...own, money: 1_000 }] }, { refused: OWN }).check()).toMatchObject({ verdict: "allow", realMoneyUsd: 60_000 });
  });

  it("spends no second question on a pool it already looked into", async () => {
    const own: Pool[] = [
      { address: OWN, exchange: "pumpswap", money: 12, busy: true },
      { address: OWN_USDC, exchange: "pumpswap", money: 700, other: USDC, busy: true },
    ];
    const sale = await world({ [TOKEN]: [...own, { address: fake(1), exchange: "pumpswap", money: 11, busy: true }] }).check();
    expect(sale.pools.map((pool) => [pool.address, pool.counted])).toEqual([[OWN, true], [OWN_USDC, true], [fake(1), true]]);
  });

  it("asks Solana for a pool's age, so a new pool that looks a week old is not counted", async () => {
    // Raydium's own numbers for real pools of 18 to 22 hours: a week's volume three times the day's, and no opening time.
    const { check } = world({
      [TOKEN]: [
        { address: fake(1), exchange: "raydium", money: 5_000, ageHours: 21.8 },
        { address: fake(2), exchange: "orca", money: 5_000, ageHours: 3 },
        { address: OWN, exchange: "pumpswap", money: 5_000, ageHours: 10 },
        { address: fake(4), exchange: "meteora", money: 5_000, ageHours: 23 },
      ],
    });
    const sale = await check();
    expect(sale.verdict).toBe("block");
    expect(sale.realMoneyUsd).toBe(0);
    expect(sale.pools.map((pool) => pool.leftOut)).toEqual(Array(4).fill("newer-than-a-day"));
    expect(codes(sale)).toContain("new-pools");
  });

  it("leaves out pools nobody traded in for a day, by volume or by Solana's records", async () => {
    const { check } = world({
      [TOKEN]: [
        { address: fake(1), exchange: "raydium", money: 1_000, volume: 0 },
        { address: OWN, exchange: "pumpswap", money: 1_000, lastTradeHours: 30 },
      ],
    });
    const sale = await check();
    expect(sale.pools.map((pool) => pool.leftOut)).toEqual(["no-trades-in-24h", "no-trades-in-24h"]);
    expect(codes(sale)).toEqual(["no-real-money", "idle-money", "shown-vs-real"]);
  });

  it("answers without an exchange that is down when the rest is enough, and refuses to judge when it is not", async () => {
    const pools: Pool[] = [
      { address: fake(1), exchange: "meteora", money: 1_000 },
      { address: fake(2), exchange: "raydium", money: 1_000 },
    ];
    const enough = await world({ [TOKEN]: pools }, { down: ["api-v3.raydium.io"] }).check();
    expect(enough).toMatchObject({ verdict: "allow", realMoneyUsd: 60_000 });

    const thin = world({ [TOKEN]: [{ ...pools[0]!, money: 10 }, pools[1]!] }, { down: ["api-v3.raydium.io"] });
    await expect(thin.check()).rejects.toMatchObject({ status: 503, code: "pool_data_unavailable", message: expect.stringContaining("Raydium did not answer") });
  });

  it("reads a pool again by its address when its exchange goes quiet within the hour", async () => {
    const { check, state } = world({ [TOKEN]: [{ address: fake(1), exchange: "raydium", money: 1_000 }] });
    expect((await check()).realMoneyUsd).toBe(60_000);
    state.now += 10 * 60_000;
    state.down.add("api-v3.raydium.io");
    const sale = await check();
    expect(sale).toMatchObject({ verdict: "allow", realMoneyUsd: 60_000 });
    expect(sale.pools[0]).toMatchObject({ remembered: true, counted: true });
    // An hour after it was last listed it is forgotten, and the outage is said.
    state.now += 61 * 60_000;
    await expect(check()).rejects.toMatchObject({ status: 503 });
  });

  it("looks at the smaller exchanges only when the first pools cannot carry a $1,000 sale", async () => {
    const thin = world({ [TOKEN]: [{ address: fake(1), exchange: "meteora", money: 10 }, { address: fake(2), exchange: "zerofi", money: 1_000 }] });
    const sale = await thin.check();
    expect(sale).toMatchObject({ verdict: "allow", realMoneyUsd: 60_600 });
    expect(sale.pools[0]!.dex).toBe("zerofi");

    const deep = world({ [TOKEN]: [{ address: fake(1), exchange: "meteora", money: 1_000 }, { address: fake(2), exchange: "zerofi", money: 1_000 }] });
    expect((await deep.check()).realMoneyUsd).toBe(60_000);
    expect(deep.calls).not.toContain("getProgramAccounts");
    expect(deep.calls).not.toContain("getTokenLargestAccounts");
  });

  it("follows one other token to its money, as before", async () => {
    const OTHER = fake(900);
    const { check } = world({
      [TOKEN]: [{ address: fake(1), exchange: "meteora", money: 2_000, other: OTHER }],
      [OTHER]: [{ address: fake(2), exchange: "raydium", money: 2_000 }],
    });
    const sale = await check();
    expect(sale.pools[0]).toMatchObject({ counted: true, via: { mint: OTHER } });
    // 2,000 of it at its own pool's price, sold into that pool's $120,000.
    expect(sale.realMoneyUsd).toBeGreaterThan(0);
    expect(sale.realMoneyUsd).toBeLessThan(120_000);
  });

  it("stays under the 50 outside calls a free Cloudflare Worker may make, for the most demanding token", async () => {
    const [first, second] = [fake(900), fake(901)];
    const many = (from: number, exchange: Pool["exchange"], money: number, other?: string): Pool[] =>
      Array.from({ length: 25 }, (_, index) => ({ address: fake(from + index), exchange, money: money + index / 100, other }));
    const own = (money: number, from: number): Pool[] => [...many(from, "raydium", money), ...many(from + 30, "orca", money), ...many(from + 60, "pumpswap", money)];
    const pumps = (money: number): Pool[] => [{ address: OWN, exchange: "pumpswap", money, busy: true }, { address: OWN_USDC, exchange: "pumpswap", money: money * 60, other: USDC, busy: true }];
    // Thin everywhere, so the second look runs, and paired with other tokens too, so one is followed.
    const thin = world(
      { [TOKEN]: [...pumps(0.1), ...own(0.1, 1_000), ...many(1_100, "zerofi", 0.1), ...many(1_200, "meteora", 90_000, first), ...many(1_300, "meteora", 80_000, second)], [first]: own(5, 2_000), [second]: own(5, 3_000) },
      { symbols: false },
    );
    const sale = await thin.check();
    expect(sale.pools.length).toBeLessThanOrEqual(2 * POOLS_KEPT);
    expect(thin.calls.length).toBeLessThanOrEqual(MOST_CALLS);

    // PumpSwap pools too busy for one call to say how old they are, so every question is asked.
    const busy = world(
      {
        [TOKEN]: [...pumps(0.1), ...many(1_200, "pumpswap", 90_000, first), ...many(1_030, "orca", 0.1), ...many(1_100, "zerofi", 0.1)].map((pool) => ({ ...pool, busy: true })),
        [first]: [{ address: OTHERS_OWN, exchange: "pumpswap" as const, money: 5 }, ...own(5, 2_000)].map((pool) => ({ ...pool, busy: true })),
      },
      { symbols: false },
    );
    await busy.check();
    expect(busy.calls.length).toBeLessThanOrEqual(MOST_CALLS);

    const alone = world({ [TOKEN]: [...pumps(0.1), ...own(0.1, 1_000), ...many(1_100, "zerofi", 0.1)] }, { symbols: false });
    await alone.check();
    expect(alone.calls.length).toBeLessThanOrEqual(MOST_CALLS);

    // Enough money of its own, so no second look, and one other token is read.
    const wide = world({ [TOKEN]: [...pumps(400), ...own(400, 1_000), ...many(1_200, "meteora", 90_000, first).slice(0, 10), ...many(1_300, "meteora", 80_000, second).slice(0, 10)], [first]: own(5, 2_000), [second]: own(5, 3_000) }, { symbols: false });
    await wide.check();
    expect(wide.calls.length).toBeLessThanOrEqual(MOST_CALLS);
  });

  it("keeps a real pool when many fake ones list billions beside it", async () => {
    // Orca's list gives no age, so there the fakes also compete for the few questions Solana is asked.
    for (const exchange of ["meteora", "orca"] as const) {
      const fakes = Array.from({ length: 10 }, (_, index): Pool => ({ address: fake(index + 100), exchange, money: 900_000_000, other: fake(900 + index), volume: 9_000_000 }));
      const sale = await world({ [TOKEN]: [...fakes, { address: fake(1), exchange: "raydium", money: 2_000 }] }).check();
      expect(sale).toMatchObject({ verdict: "caution", realMoneyUsd: 120_000 });
      expect(codes(sale)).toEqual(["shown-vs-real"]);
    }
  });

  it("follows a PumpSwap pool against a token no list has priced", async () => {
    // ZECT on 26 December 2026: most of its money sat in a PumpSwap pool against ZEC.
    const OTHER = fake(900);
    const [through, own] = [{ address: fake(1), exchange: "pumpswap", money: 3_000, other: OTHER } as const, { address: fake(2), exchange: "meteora", money: 10 } as const];
    const deep: Pool[] = [{ address: OTHERS_OWN, exchange: "pumpswap", money: 2_000 }];
    const priced = await world({ [TOKEN]: [through, own], [OTHER]: deep }).check();
    expect(priced.pools.find((pool) => pool.via)).toMatchObject({ dex: "pumpswap", counted: true });
    // With no pool of its own against money there is no price at all, and it is still followed.
    const unpriced = await world({ [TOKEN]: [through], [OTHER]: deep }).check();
    expect(unpriced.pools[0]).toMatchObject({ counted: true, via: { mint: OTHER } });
    expect(unpriced.realMoneyUsd).toBeGreaterThan(0);
  });

  it("finds the money on a smaller exchange even when a pool against another token could be followed", async () => {
    // Anyone can open a pool against a worthless token; it must not hide where the real money is.
    const JUNK = fake(900);
    const sale = await world({
      [TOKEN]: [{ address: fake(1), exchange: "meteora", money: 50_000, other: JUNK }, { address: fake(2), exchange: "zerofi", money: 1_000 }],
      [JUNK]: [{ address: fake(3), exchange: "raydium", money: 1 }],
    }).check();
    expect(sale.pools.find((pool) => pool.dex === "zerofi")).toMatchObject({ counted: true, realMoneyUsd: 60_000 });
    expect(sale.verdict).not.toBe("block");
  });

  it("asks a quiet pool once and a busy one twice, and looks past big new pools to the old one", async () => {
    const one = async (pool: Partial<Pool>) => {
      const { check, calls } = world({ [TOKEN]: [{ address: OWN, exchange: "pumpswap", money: 1_000, ...pool }] });
      return { sale: await check(), asked: calls.filter((call) => call === "getSignaturesForAddress").length };
    };
    expect(await one({})).toMatchObject({ asked: 1, sale: { realMoneyUsd: 60_000 } });
    expect(await one({ busy: true })).toMatchObject({ asked: 2, sale: { realMoneyUsd: 60_000 } });
    expect(await one({ ageHours: 5 })).toMatchObject({ asked: 1, sale: { realMoneyUsd: 0 } });
    expect(await one({ ageHours: 5, busy: true })).toMatchObject({ asked: 2, sale: { realMoneyUsd: 0 } });

    const fresh = Array.from({ length: 4 }, (_, index): Pool => ({ address: fake(index + 10), exchange: "orca", money: 5_000 + index, ageHours: 5 }));
    const listed = await world({ [TOKEN]: [...fresh, { address: OWN, exchange: "pumpswap", money: 1_000 }] }).check();
    expect(listed.realMoneyUsd).toBe(60_000);
    expect(listed.pools.filter((pool) => !pool.counted).map((pool) => pool.leftOut)).toEqual(Array(4).fill("newer-than-a-day"));
    // Among the holders' pools there are three questions for all, so what a quiet one saves decides.
    const held = await world({ [TOKEN]: [{ ...fresh[0]!, exchange: "pumpswap" }, { address: fake(1), exchange: "pumpswap", money: 1_000 }] }).check();
    expect(held.realMoneyUsd).toBe(60_000);
  });

  it("keeps a question for the pool paired with another token, however many pools of its own there are", async () => {
    const OTHER = fake(900);
    const own = Array.from({ length: 6 }, (_, index): Pool => ({ address: fake(index + 10), exchange: "orca", money: 3 + index / 10 }));
    const sale = await world({ [TOKEN]: [...own, { address: fake(1), exchange: "orca", money: 3_000, other: OTHER }], [OTHER]: [{ address: fake(2), exchange: "meteora", money: 2_000 }] }).check();
    expect(sale.pools.find((pool) => pool.via)).toMatchObject({ address: fake(1), counted: true });
  });

  it("counts a pool once when both looks find it", async () => {
    const { check, calls } = world({ [TOKEN]: [{ address: OWN, exchange: "pumpswap", money: 5 }] });
    const sale = await check();
    expect(calls).toContain("getTokenLargestAccounts");
    expect(sale).toMatchObject({ realMoneyUsd: 300, pools: [{ address: OWN }] });
    expect(sale.pools).toHaveLength(1);
  });

  it("marks a pool it did not spend a read on as too small, never as new", async () => {
    const pools = Array.from({ length: 12 }, (_, index): Pool => ({ address: fake(index + 1), exchange: "orca", money: 1_000 - index * 80 }));
    const sale = await world({ [TOKEN]: pools }).check();
    expect(sale.pools.filter((pool) => pool.counted)).toHaveLength(6);
    expect(sale.pools.filter((pool) => !pool.counted).map((pool) => pool.leftOut)).toEqual(Array(6).fill("too-small"));
  });
});

describe("when Solana's provider answers with nonsense", () => {
  it("asks the caller to try again, and never blames the token", async () => {
    for (const result of [null, undefined, "x", { value: "x" }, [null]]) {
      const chain = new HeliusPortfolioSource("https://rpc.example", async () => Response.json({ jsonrpc: "2.0", id: 1, result }));
      const asks = [chain.readMint(TOKEN), chain.poolsNaming(PUMPSWAP, 43, TOKEN), chain.largestOwners(TOKEN), chain.accountHeads([TOKEN]), chain.records(TOKEN), chain.usedBefore(TOKEN, "s"), chain.rawAccounts([TOKEN]), chain.transactionADayAgo(NOW)];
      for (const ask of asks) await expect(ask).rejects.toMatchObject({ status: 502, code: "upstream_error" });
    }
  });
});

describe("what Solana is asked about a pool's age and trades", () => {
  it("does not take a failed transaction for a trade", async () => {
    const [failed, traded] = [NOW / 1000 - 60, NOW / 1000 - 50 * 3_600];
    const chain = new HeliusPortfolioSource("https://rpc.example", async () => Response.json({ result: [{ err: { InstructionError: [] }, blockTime: failed }, { err: null, blockTime: traded }] }));
    expect(await chain.records(TOKEN)).toEqual({ last: traded, oldest: traded, all: true });
  });

  it("finds a transaction 24 hours old, or up to 10 minutes more, however fast Solana runs", async () => {
    for (const perSlot of [0.15, 0.216, 0.4, 0.6]) {
      const newest = 480_000_000;
      const chain = new HeliusPortfolioSource("https://rpc.example", async (_input, init) => {
        const { method, params } = JSON.parse(String(init!.body)) as { method: string; params: number[] };
        if (method === "getSlot") return Response.json({ result: newest });
        if (method === "getBlocksWithLimit") return Response.json({ result: [params[0]] });
        return Response.json({ result: { blockTime: NOW / 1000 - (newest - params[0]!) * perSlot, signatures: [`in-${params[0]}`] } });
      });
      const minutesPast = (NOW - (await chain.transactionADayAgo(NOW)).at) / 60_000 - 24 * 60;
      expect(minutesPast).toBeGreaterThanOrEqual(0);
      expect(minutesPast).toBeLessThanOrEqual(10);
    }
  });
});

describe("a crowd at the API's own door", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("spaces its calls and pool searches, and tells the fifth visitor to come back", async () => {
    vi.useFakeTimers({ now: NOW });
    const at: Record<string, number[]> = {};
    vi.stubGlobal("fetch", async (_input: string, init?: RequestInit) => {
      const method = init?.body ? (JSON.parse(String(init.body)) as { method: string }).method : "list";
      (at[method] ??= []).push(Date.now() - NOW);
      if (method === "getAccountInfo") return Response.json({ result: { context: { slot: 1 }, value: mintAccount } });
      if (method === "getProgramAccounts") return new Promise(() => {});
      if (method === "getTokenLargestAccounts") return Response.json({ result: { value: [] } });
      if (method === "getMultipleAccounts") {
        const [asked] = (JSON.parse(String(init!.body)) as { params: [string[]] }).params;
        return Response.json({ result: { value: asked.map((account) => { const feed = PYTH[account as keyof typeof PYTH]; return feed ? { owner: PYTH_RECEIVER, lamports: 1, data: base64(pythAccount(feed.feed, feed.price)) } : null; }) } });
      }
      return Response.json({ data: [] });
    });
    const app = createApp(testConfig({ SELL_POOLS: "exchanges" }), { clientIp: () => "1.2.3.4" });
    const asked = Array.from({ length: 5 }, (_, index) => app.request(`/v1/demo/sell/${fake(index + 1)}`));
    await vi.advanceTimersByTimeAsync(11_000);
    const last = await asked[4]!;
    expect(last.status).toBe(503);
    expect(await last.json()).toMatchObject({ code: "busy" });
    // Four searches and five other calls a second, so never two of a kind in the same moment.
    const gaps = (times: number[]) => Math.min(...times.slice(1).map((time, index) => time - times[index]!));
    expect(at.getAccountInfo).toHaveLength(4);
    expect(gaps(at.getAccountInfo!)).toBeGreaterThanOrEqual(199);
    expect(gaps([...at.getAccountInfo!, ...at.getMultipleAccounts!, ...at.getTokenLargestAccounts!].sort((a, b) => a - b))).toBeGreaterThanOrEqual(199);
    expect(at.getProgramAccounts!.length).toBeGreaterThanOrEqual(30);
    expect(gaps(at.getProgramAccounts!)).toBeGreaterThanOrEqual(249);
  });
});

describe("three running copies of the API at once", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("share the provider's 10 calls a second without failing a visitor", async () => {
    vi.useFakeTimers({ now: NOW });
    let seed = 7;
    vi.spyOn(Math, "random").mockImplementation(() => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647);
    const many = (from: number, exchange: Pool["exchange"], money: number): Pool[] => Array.from({ length: 12 }, (_, index) => ({ address: fake(from + index), exchange, money: money + index }));
    // Six of the nine are thin, so their checks search as well.
    const tokens = Array.from({ length: 9 }, (_, index) => fake(500 + index));
    const { fetchImpl } = world(Object.fromEntries(tokens.map((token, index) => [token, [...many(2_000 + index * 100, "raydium", index < 6 ? 1 : 300), ...many(2_050 + index * 100, "orca", index < 6 ? 1 : 300)]])));
    const taken: number[] = [];
    let refused = 0;
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      await new Promise((resume) => setTimeout(resume, 80));
      if (!init?.body) return fetchImpl(input, init);
      while (taken[0]! <= Date.now() - 1_000) taken.shift();
      if (taken.length >= 10) {
        refused += 1;
        return new Response("", { status: 429 });
      }
      taken.push(Date.now());
      return fetchImpl("https://rpc.example", init);
    });
    const copies = [0, 1, 2].map(() => createApp(testConfig({ SELL_POOLS: "exchanges" }), { clientIp: () => "1.2.3.4" }));
    const asked = tokens.map((token, index) => copies[index % 3]!.request(`/v1/demo/sell/${token}`));
    await vi.advanceTimersByTimeAsync(60_000);
    expect((await Promise.all(asked)).map((response) => response.status)).toEqual(Array(9).fill(200));
    // Each copy keeps to its own share, and together they still pass the limit. Before they paused, seven of the nine failed.
    expect(refused).toBeGreaterThan(0);
  });
});

describe("prices of SOL, USDC and USDT", () => {
  it("come from Pyth on Solana, or from Raydium when Pyth's are old", async () => {
    expect(await world({}).reader.moneyPrices()).toEqual({ SOL: 60, USDC: 1, USDT: 1 });
    expect(await world({}, { pythAge: 3_600 }).reader.moneyPrices()).toEqual({ SOL: 61, USDC: 1, USDT: 0.999 });
    await expect(world({}, { pythAge: 3_600, down: ["api-v3.raydium.io"] }).reader.moneyPrices()).rejects.toMatchObject({ status: 503, code: "pool_data_unavailable" });
  });

  it("refuses an account that is not Pyth's, carries another feed, or is too uncertain", () => {
    const { feed } = PYTH.Dpw1EAVrSB1ibxiDQyTAW6Zip3J4Btk2x4SgApQCeFbX;
    const account = (bytes: Uint8Array, owner = PYTH_RECEIVER) => ({ owner, bytes });
    expect(pythPrice(account(pythAccount(feed, 0.9998)), feed, NOW)).toBeCloseTo(0.9998, 8);
    expect(pythPrice(account(pythAccount(feed, 1), PUMPSWAP), feed, NOW)).toBeNull();
    expect(pythPrice(account(pythAccount("00".repeat(32), 1)), feed, NOW)).toBeNull();
    expect(pythPrice(account(pythAccount(feed, 1, 5, 0.05)), feed, NOW)).toBeNull();
    const partial = pythAccount(feed, 1);
    partial[40] = 0;
    expect(pythPrice(account(partial), feed, NOW)).toBeNull();
    expect(pythPrice(null, feed, NOW)).toBeNull();
  });
});

describe("reading each exchange's list", () => {
  it("skips an entry without its addresses instead of failing the list", () => {
    expect(meteoraPool("meteora", {})).toBeNull();
    expect(raydiumPool({ id: "x" })).toBeNull();
    expect(orcaPool({ address: fake(1) })).toBeNull();
    expect(orcaPool({ address: fake(1), tokenMintA: TOKEN, tokenMintB: SOL, tokenBalanceA: "12", tokenA: {} })!.base.balance).toBeNull();
    expect(orcaPool({ address: fake(1), tokenMintA: TOKEN, tokenMintB: SOL, tvlUsdc: "1e300", price: "-1" })).toMatchObject({ reserveUsd: 0, price: null });
    // Nor one whose address is not an address: Solana would refuse the whole read for it.
    for (const id of ["x", 5, {}, `${fake(1)}!`]) {
      expect(raydiumPool({ id: id as string, mintA: { address: SOL }, mintB: { address: TOKEN } })).toBeNull();
      expect(meteoraPool("meteora", { address: fake(1), token_x: { address: id as string }, token_y: { address: SOL } })).toBeNull();
      expect(orcaPool({ address: fake(1), tokenMintA: TOKEN, tokenMintB: id as string })).toBeNull();
    }
  });

  it("names an address the way Solana's own library does", () => {
    for (const mint of [SOL, USDC, TOKEN, "11111111111111111111111111111111", "1thX6LZfHDZZKUs92febYZhYRcXddmzfzF2NvTkPNE"]) {
      expect(addressAt(new Uint8Array([9, ...getAddressEncoder().encode(address(mint))]), 1)).toBe(mint);
    }
    // Repeatable noise, with runs of zero and full bytes among it.
    let seed = 7;
    for (let round = 0; round < 500; round += 1) {
      const bytes = Uint8Array.from({ length: 32 }, (_, index) => (seed = (seed * 48_271) % 2_147_483_647) % (index < round % 5 ? 1 : 256));
      if (round % 7 === 0) bytes.fill(255, 8);
      expect(addressAt(bytes, 0)).toBe(getAddressDecoder().decode(bytes));
    }
  });

  it("works out a program's address the way Solana's own library does", async () => {
    // Half of all candidates are refused for being on the curve, so 300 cases ask that question about 600 times.
    for (let round = 0; round < 300; round += 1) {
      const seeds = ["pool", Uint8Array.of(round % 256, round >> 8), getAddressEncoder().encode(address(fake(round))) as Uint8Array];
      const program = [PUMPSWAP, PUMP_FUN, METAPLEX][round % 3]!;
      expect(programAddress(program, seeds)).toBe((await getProgramDerivedAddress({ programAddress: address(program), seeds }))[0]);
    }
  });

  it("reads a name from its Metaplex record, and nothing from a broken one", async () => {
    const bytes = nameRecord("Jupiter", "JUP");
    expect(metaplexName(bytes)).toEqual({ name: "Jupiter", symbol: "JUP" });
    expect(metaplexName(bytes.subarray(0, 90))).toEqual({ name: null, symbol: null });
    expect(metaplexName(undefined)).toEqual({ name: null, symbol: null });
  });

  it("names a token no list names from its own record, without a call more", async () => {
    // JUP and the account Metaplex keeps for it on Solana, read there on 28 December 2026.
    const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
    const pools = { [JUP]: [{ address: fake(1), exchange: "orca", money: 1_000 } as const] };
    const [named, unnamed] = [world(pools, { symbols: false, record: { address: "5pddDLA4taryBwRYGdtKmS9qkwssXD8vHECeNbCZnwUy", bytes: nameRecord("Jupiter", "JUP") } }), world(pools, { symbols: false })];
    expect(await named.check(JUP)).toMatchObject({ symbol: "JUP", name: "Jupiter" });
    expect(await unnamed.check(JUP)).toMatchObject({ symbol: null, name: null });
    expect(named.calls).toHaveLength(unnamed.calls.length);
  });

  it("finds pump.fun's own PumpSwap pools where the program keeps them", async () => {
    // Two tokens and their pools, one against SOL and one against USDC, read on Solana on 28 December 2026.
    for (const [token, pool, other] of [
      ["H8xQ6poBjB9DTPMDTKWzWPrnxu4bDEhybxiouF8Ppump", "Ekv9HdumWqnXZgq5G6ge6bk1ZRHKXYC2WnSFL94sQmLJ", SOL],
      ["jY8DH3P138xCXCEiYLC359TJRwUo2GviQbu6R47pump", "HxUWRZGYNQWmYnSFmshyq8VHix8M5SMEnwzL7UXpDPRH", USDC],
    ] as const) {
      const { check, calls } = world({ [token]: [{ address: pool, exchange: "pumpswap", money: 50_000, other }] });
      expect((await check(token)).pools[0]).toMatchObject({ address: pool, counted: true });
      expect(calls).not.toContain("getTokenLargestAccounts");
    }
  });

  it("finds a pump.fun curve where the program keeps it", async () => {
    // TROLL and the account pump.fun keeps for it on Solana, read there on 27 December 2026.
    const TROLL = "5UUH9RTDiSpq6HKS6bp4NdU9PNJpXRXuiw6ShBTBhgH2";
    const curve = { address: "9v2bZjjz981ojybxtem7LdMb7aiygeVx4nLjtydyztvG", sol: 70 };
    const sale = await world({}, { curve }).check(TROLL);
    // The money is the curve's own 70 SOL, not the 100 it prices with.
    expect(sale.realMoneyUsd).toBeCloseTo(4_200, 6);
    expect(sale.priceUsd).toBeCloseTo((100 / 500_000_000) * 60, 12);
    expect(sale.pools).toHaveLength(1);
    expect(sale.pools[0]).toMatchObject({ address: curve.address });
    // Any other account in that place would not have been found.
    expect((await world({}, { curve: { ...curve, address: fake(1) } }).check(TROLL)).realMoneyUsd).toBe(0);
  });
});

describe("which pools the API reads", () => {
  it("uses CoinGecko while there is a key, the exchanges without one, and either when told", () => {
    const from = (env: Record<string, string>) => loadConfig({ NODE_ENV: "test", ...env }).sell.poolsFrom;
    expect(from({})).toBe("exchanges");
    expect(from({ COINGECKO_API_KEY: "key" })).toBe("coingecko");
    expect(from({ COINGECKO_API_KEY: "key", SELL_POOLS: "exchanges" })).toBe("exchanges");
    expect(from({ SELL_POOLS: "coingecko" })).toBe("coingecko");
    // The example file leaves both empty.
    expect(from({ SELL_POOLS: "", COINGECKO_API_KEY: "" })).toBe("exchanges");
    expect(() => from({ SELL_POOLS: "jupiter" })).toThrow();
  });

  it("lets fewer checks a day through when each one costs Helius credits", () => {
    const perDay = (env: Record<string, string>) => loadConfig({ NODE_ENV: "test", ...env }).sell.perDayGlobal;
    expect(perDay({ SELL_REQUESTS_PER_DAY_GLOBAL: "" })).toBe(400);
    expect(perDay({ COINGECKO_API_KEY: "key" })).toBe(1500);
    expect(perDay({ SELL_REQUESTS_PER_DAY_GLOBAL: "50" })).toBe(50);
  });
});
