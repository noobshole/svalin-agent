import { address as solanaAddress, isOffCurveAddress } from "@solana/kit";
import { SOLANA_POOL_PROGRAMS, SOL_NATIVE_MINT, categoriseToken, lookupToken, x402Networks } from "@svalin-agent/chain-config";
import { FEW_TRANSACTIONS, portfolioOverviewSchema, SOLANA_BURN_ADDRESS, SOLANA_SYSTEM_PROGRAM, type ChainFamily, type PortfolioOverview, type RecipientKind } from "@svalin-agent/shared";

import { ApiError, tokenAddressError } from "../lib/errors.js";
import { callFetch } from "../lib/fetch.js";
import { HIDDEN_NAME, onChainLabel } from "../lib/text.js";
import type { RecipientSignals } from "../risk/check.js";
import type { ParsedMintAccount } from "../sell/mint.js";
import { headBytes, nativeHoldings, POOL_HEAD_BYTES, vaultAddresses, vaultHoldings, type PoolAccount, type PoolHoldings, type TokenAmount, type VaultAccount } from "../sell/vaults.js";
import { finaliseAssets, formatUnits, type PortfolioSource } from "./portfolio-source.js";

/** The subset of the Helius DAS `getAssetsByOwner` response Svalin relies on. */
export type HeliusAssetsResponse = {
  result?: {
    total?: number;
    items?: HeliusAsset[];
    nativeBalance?: {
      lamports?: number;
      price_per_sol?: number;
      total_price?: number;
    };
  };
  error?: { code?: number; message?: string };
};

export type HeliusAsset = {
  id: string;
  interface?: string;
  content?: { metadata?: { name?: string; symbol?: string } };
  token_info?: {
    symbol?: string;
    balance?: number | string;
    decimals?: number;
    price_info?: { price_per_token?: number; total_price?: number };
  };
};

/** The parts of `getAccountInfo` that tell a wallet from a token or a program. */
export type SolanaAccountInfo = { owner: string; executable: boolean; space?: number; data?: [string, string] };

/** `app-account` is an account some other program owns: a multisig's settings, a stake account, an app's data. */
export type SolanaAccountKind = "wallet" | "mint" | "token-account" | "program" | "pool" | "app-account";

const PAGE_LIMIT = 1000;
const MAX_PAGES = 3;
const FUNGIBLE = new Set(["FungibleToken", "FungibleAsset"]);
/** SPL Token and Token-2022. */
const TOKEN_PROGRAMS = new Set(["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"]);
const MINT_SIZE = 82;
/** Token-2022 accounts with extensions store their type after the 165-byte base: 1 is a mint. */
const ACCOUNT_TYPE_OFFSET = 165;
/** Signatures read for a recipient's age and activity; reaching the cap means "at least this many". */
const SIGNATURE_CAP = 1000;
/** The most accounts Solana's getMultipleAccounts reads in one call. */
const ACCOUNTS_PER_CALL = 100;
/** The payer's recent transactions read for the look-alike and first-payment checks. */
const PAYER_HISTORY = 15;
/** The newest Solana transaction version Svalin parses; older RPC defaults refuse version 1. */
const MAX_TRANSACTION_VERSION = 1;
/** Records read to find one that went through: bots leave long runs of failed transactions on a busy pool. */
const RECORDS_READ = 100;
const DAY_SECONDS = 24 * 60 * 60;
/** Seconds a Solana slot takes, to begin with (0.216 on 26 December 2026); the block found corrects it. */
const SLOT_SECONDS = 0.216;
/** How far past 24 hours the transaction from a day ago may be, and where it is aimed. */
const DAY_AGO_SLACK_SECONDS = 10 * 60;
const DAY_AGO_AIM_SECONDS = 4 * 60;
const USDC_MINT = x402Networks.mainnet.find((network) => network.family === "solana")!.usdc;

type FetchLike = typeof fetch;

const incomplete = () => new ApiError(502, "upstream_error", "Solana data provider gave an incomplete answer. Retry shortly.");
type SolanaSignature = { signature: string; blockTime?: number | null };

/** Records a provider error for the operator; the RPC URL (which holds the API key) is never logged. */
function upstreamLog(method: string, status: number, message: string | undefined) {
  console.error(JSON.stringify({ level: "error", msg: "helius_error", method, status, upstream: message?.slice(0, 200) }));
}

export class HeliusPortfolioSource implements PortfolioSource {
  constructor(
    private readonly rpcUrl: string,
    private readonly fetchImpl: FetchLike = callFetch,
    private readonly timeoutMs = 10_000,
    private readonly retryDelayMs = 500,
    /** Waits for its turn before each call, so a burst stays inside the provider's rate limit, and is told of a refusal. */
    private readonly pace: { turn(method: string): Promise<void>; refused(): void } = { turn: async () => undefined, refused: () => undefined },
  ) {}

  supports(family: ChainFamily) {
    return family === "solana";
  }

  async getOverview(wallet: string): Promise<PortfolioOverview> {
    // Who owns the address is read alongside the first page: a token mint, a token account or a
    // program would otherwise get a score as if it were a near-empty wallet.
    const firstPage = this.request(wallet, 1);
    firstPage.catch(() => undefined);
    const kind = await this.accountKind(wallet);
    if (kind === "mint") {
      throw tokenAddressError({ chain: "solana", address: wallet, symbol: lookupToken("solana", wallet)?.symbol ?? null, grade: null, backingUsd: null });
    }
    if (kind === "token-account") {
      throw new ApiError(422, "not_a_wallet", "This is a token account, not a wallet.", "A token account holds one token for a wallet. Send the wallet's address instead.");
    }
    if (kind === "program") {
      throw new ApiError(422, "not_a_wallet", "This is a program, not a wallet.", "Svalin scores wallets. Send a wallet address instead.");
    }
    if (kind === "pool") {
      throw new ApiError(422, "not_a_wallet", "This is a trading pool, not a wallet.", "To check the token it trades, send the token's own address.");
    }

    const pages = [await firstPage];
    for (let page = 2; page <= MAX_PAGES && (pages[pages.length - 1].result?.items?.length ?? 0) >= PAGE_LIMIT; page += 1) {
      pages.push(await this.request(wallet, page));
    }

    return mapHeliusToOverview(wallet, pages);
  }

  async inspectRecipient(recipient: string, payer: string | null): Promise<RecipientSignals> {
    const [account, signatures, history] = await Promise.all([
      this.rpc<{ value?: SolanaAccountInfo | null }>("getAccountInfo", [
        recipient,
        { encoding: "base64", dataSlice: { offset: ACCOUNT_TYPE_OFFSET, length: 1 } },
      ]),
      this.rpc<SolanaSignature[]>("getSignaturesForAddress", [recipient, { limit: SIGNATURE_CAP }]),
      payer ? this.payerHistory(payer).catch(() => null) : Promise.resolve(null),
    ]);

    const info = account.value ?? null;
    const classified = classifySolanaAccount(info);
    let kind: RecipientKind = classified === "mint" ? "token" : classified === "app-account" ? "contract" : classified;
    if (recipient === SOLANA_BURN_ADDRESS) kind = "burn";
    else if (kind === "wallet" && !info && signatures.length === 0) kind = "unused";
    // No key can exist for an address off the curve, so only a program can ever move what it holds.
    else if (kind === "wallet" && isOffCurveAddress(solanaAddress(recipient))) kind = "contract";

    // Under the cap, the oldest signature is the address's first activity.
    const times = signatures.map((entry) => entry.blockTime).filter((time): time is number => typeof time === "number");
    const complete = signatures.length < SIGNATURE_CAP;
    // USDC arrives in the wallet's token account without naming the wallet, so a seller paid hundreds
    // of times can look barely used. That account is read only when the wallet's own count is low.
    const usdc = (kind === "wallet" || kind === "contract") && signatures.length < FEW_TRANSACTIONS ? await this.usdcSignatures(recipient) : [];
    return {
      chain: "solana",
      recipient,
      payer,
      kind,
      createdAt: complete && times.length > 0 ? Math.min(...times) * 1000 : null,
      transactions: new Set([...signatures, ...usdc].map((entry) => entry.signature)).size,
      transactionsAtLeast: !complete || usdc.length >= SIGNATURE_CAP,
      payerSentTo: history?.sentTo ?? null,
      payerReceivedFrom: history?.receivedFrom ?? null,
      dataSource: "helius",
    };
  }

  /** The transactions of the wallet's USDC account, or none if it has no such account. */
  private async usdcSignatures(wallet: string): Promise<SolanaSignature[]> {
    const accounts = await this.rpc<{ value?: { pubkey: string }[] }>("getTokenAccountsByOwner", [
      wallet,
      { mint: USDC_MINT },
      { encoding: "base64", dataSlice: { offset: 0, length: 0 } },
    ]);
    const account = accounts.value?.[0]?.pubkey;
    return account ? this.rpc<SolanaSignature[]>("getSignaturesForAddress", [account, { limit: SIGNATURE_CAP }]) : [];
  }

  /** Whom the payer paid, and was paid by, in its last few transactions. */
  private async payerHistory(payer: string): Promise<{ sentTo: string[]; receivedFrom: string[] }> {
    const signatures = await this.rpc<{ signature: string }[]>("getSignaturesForAddress", [payer, { limit: PAYER_HISTORY }]);
    // One at a time: RPC providers rate-limit bursts. Any transaction that fails to load makes the
    // whole history unknown, since a gap could hide the very payment a look-alike imitates.
    const transactions: (SolanaParsedTransaction | null)[] = [];
    for (const { signature } of signatures) {
      transactions.push(
        await this.rpc<SolanaParsedTransaction | null>("getTransaction", [
          signature,
          { encoding: "jsonParsed", maxSupportedTransactionVersion: MAX_TRANSACTION_VERSION },
        ]),
      );
    }
    const sentTo = new Set<string>();
    const receivedFrom = new Set<string>();
    for (const transaction of transactions) {
      const parties = transferCounterparties(payer, transaction);
      parties.sentTo.forEach((address) => sentTo.add(address));
      parties.receivedFrom.forEach((address) => receivedFrom.add(address));
    }
    return { sentTo: [...sentTo], receivedFrom: [...receivedFrom] };
  }

  /** A token's mint, parsed by the RPC, with the slot it was read at (the sell check's view of the issuer). */
  async readMint(mint: string): Promise<{ slot: number; account: ParsedMintAccount | null }> {
    const result = await this.rpc<{ context?: { slot?: number }; value?: ParsedMintAccount | null }>("getAccountInfo", [
      mint,
      { encoding: "jsonParsed", commitment: "confirmed" },
    ]);
    // Only a plain "no such account" says something about the token.
    if (result?.value === undefined || (result.value !== null && typeof result.value !== "object")) throw incomplete();
    return { slot: Number(result.context?.slot ?? 0), account: result.value };
  }

  /** What each pool's own vaults hold (the sell check's view of a pool), in two calls for up to 50 pools. */
  async readVaults(pools: string[]): Promise<Map<string, PoolHoldings | null>> {
    const held = new Map<string, PoolHoldings | null>();
    const accounts = await this.readAccounts<PoolAccount>(pools, { encoding: "base64", dataSlice: { offset: 0, length: POOL_HEAD_BYTES } });
    const toRead: { pool: string; vaults: [string, string] }[] = [];
    accounts.forEach((account, index) => {
      const pool = pools[index]!;
      if (!account) {
        held.set(pool, null);
        return;
      }
      const native = nativeHoldings(account);
      const vaults = vaultAddresses(account);
      if (native) held.set(pool, native);
      else if (vaults) toRead.push({ pool, vaults });
    });
    const vaults = await this.readAccounts<VaultAccount>(toRead.flatMap((entry) => entry.vaults), { encoding: "jsonParsed" });
    toRead.forEach(({ pool }, index) => held.set(pool, vaultHoldings(vaults.slice(index * 2, index * 2 + 2))));
    return held;
  }

  /** The pools of one exchange that name `mint` at `offset` of their account, with the start of each account. */
  async poolsNaming(program: string, offset: number, mint: string): Promise<{ address: string; account: PoolAccount }[]> {
    const found = await this.list<{ pubkey: string; account: PoolAccount }>("getProgramAccounts", [
      program,
      { encoding: "base64", commitment: "confirmed", dataSlice: { offset: 0, length: headBytes(program) }, filters: [{ memcmp: { offset, bytes: mint } }] },
    ]);
    return found.map(({ pubkey, account }) => ({ address: pubkey, account }));
  }

  /** The start of each of these accounts that exists, in the form a search for pools gives. */
  async accountHeads(addresses: string[]): Promise<{ address: string; account: PoolAccount }[]> {
    const accounts = await this.readAccounts<PoolAccount>(addresses, { encoding: "base64", dataSlice: { offset: 0, length: POOL_HEAD_BYTES } });
    return accounts.flatMap((account, index) => (account ? [{ address: addresses[index]!, account }] : []));
  }

  /** Who holds the most of a token, from its 20 largest accounts. A pool that holds its tokens itself is one of them. */
  async largestOwners(mint: string): Promise<string[]> {
    const largest = (await this.rpc<{ value?: { address: string }[] } | null>("getTokenLargestAccounts", [mint, { commitment: "confirmed" }]))?.value;
    if (!Array.isArray(largest)) throw incomplete();
    const accounts = await this.readAccounts<VaultAccount>(largest.map((entry) => entry.address), { encoding: "jsonParsed" });
    return [...new Set(accounts.flatMap((account) => account?.data?.parsed?.info?.owner ?? []))];
  }

  /** What each token account holds, null for one that is gone or is not a token account. */
  async tokenAmounts(accounts: string[]): Promise<(TokenAmount | null)[]> {
    return (await this.readAccounts<VaultAccount>(accounts, { encoding: "jsonParsed" })).map((account) => {
      const info = account?.data?.parsed?.type === "account" ? account.data.parsed.info : undefined;
      const amount = Number(info?.tokenAmount?.uiAmountString ?? Number.NaN);
      return info?.mint && Number.isFinite(amount) ? { mint: info.mint, amount, raw: Number(info.tokenAmount?.amount) } : null;
    });
  }

  /** Raw accounts: owner program and bytes. */
  async rawAccounts(addresses: string[]): Promise<({ owner: string; lamports: number; bytes: Uint8Array } | null)[]> {
    return (await this.readAccounts<PoolAccount>(addresses, { encoding: "base64" })).map((account) =>
      account ? { owner: account.owner, lamports: account.lamports, bytes: Buffer.from(account.data[0], "base64") } : null,
    );
  }

  /**
   * The newest transactions at this address: when the last one that went through was made, when the oldest
   * one read was (Unix seconds, null for none), and whether there are no more than these.
   */
  async records(address: string): Promise<{ last: number | null; oldest: number | null; all: boolean }> {
    const records = await this.list<{ err: unknown; blockTime?: number | null }>("getSignaturesForAddress", [address, { limit: RECORDS_READ, commitment: "confirmed" }]);
    return {
      last: records.find((record) => record.err === null && record.blockTime)?.blockTime ?? null,
      oldest: records.at(-1)?.blockTime ?? null,
      all: records.length < RECORDS_READ,
    };
  }

  /** Whether anything had been done at this address before that transaction. */
  async usedBefore(address: string, signature: string): Promise<boolean> {
    return (await this.list("getSignaturesForAddress", [address, { limit: 1, before: signature, commitment: "confirmed" }])).length > 0;
  }

  /** A transaction made 24 hours ago, or up to 10 minutes more, whoever made it. */
  async transactionADayAgo(now: number): Promise<{ signature: string; at: number }> {
    const slot = await this.rpc<number>("getSlot", [{ commitment: "finalized" }]);
    let perSlot = SLOT_SECONDS;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const [target] = await this.list<number>("getBlocksWithLimit", [slot - Math.ceil((DAY_SECONDS + DAY_AGO_AIM_SECONDS) / perSlot), 1, { commitment: "finalized" }]);
      if (target === undefined) break;
      const block = await this.rpc<{ blockTime?: number | null; signatures?: string[] } | null>("getBlock", [
        target,
        { transactionDetails: "signatures", rewards: false, maxSupportedTransactionVersion: MAX_TRANSACTION_VERSION, commitment: "finalized" },
      ]);
      const age = now / 1000 - (block?.blockTime ?? now / 1000);
      const signature = block?.signatures?.[0];
      if (signature && age >= DAY_SECONDS && age <= DAY_SECONDS + DAY_AGO_SLACK_SECONDS) return { signature, at: block!.blockTime! * 1000 };
      if (age <= 0) break;
      perSlot = age / (slot - target);
    }
    throw new ApiError(502, "upstream_error", "Solana data provider gave no block from a day ago. Retry shortly.");
  }

  /** Accounts in the order asked for, null for one that does not exist. Solana reads at most 100 in a call. */
  private async readAccounts<T>(addresses: string[], options: object): Promise<(T | null)[]> {
    const accounts: (T | null)[] = [];
    for (let start = 0; start < addresses.length; start += ACCOUNTS_PER_CALL) {
      const batch = addresses.slice(start, start + ACCOUNTS_PER_CALL);
      const value = (await this.rpc<{ value?: (T | null)[] } | null>("getMultipleAccounts", [batch, { ...options, commitment: "confirmed" }]))?.value;
      // A short answer would pair balances with the wrong pools.
      if (!Array.isArray(value) || value.length !== batch.length) throw incomplete();
      accounts.push(...value);
    }
    return accounts;
  }

  /** A call that answers with a list. */
  private async list<T>(method: string, params: unknown[]): Promise<T[]> {
    const found = await this.rpc<T[] | null>(method, params);
    if (!Array.isArray(found) || found.some((entry) => entry === null)) throw incomplete();
    return found;
  }

  /** A JSON-RPC call. A rate-limited call is tried again up to three times, after a longer wait each time. */
  private async rpc<T>(method: string, params: unknown[], attempt = 1): Promise<T> {
    await this.pace.turn(method);
    let response: Response;
    try {
      response = await this.fetchImpl(this.rpcUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: `svalin-${method}`, method, params }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new ApiError(502, "upstream_unavailable", "Solana data provider did not respond.");
    }
    if (response.status === 429) {
      upstreamLog(method, 429, `refused, try ${attempt}`);
      this.pace.refused();
      if (attempt < 4) {
        await new Promise((resume) => setTimeout(resume, this.retryDelayMs * attempt));
        return this.rpc(method, params, attempt + 1);
      }
      throw new ApiError(503, "upstream_rate_limited", "Solana data provider is rate limiting. Retry shortly.");
    }
    const body = (await response.json().catch(() => ({}))) as { result?: T; error?: { message?: string } };
    if (!response.ok || body.error || !("result" in body)) {
      // The provider's own wording stays in our logs: callers (often agents) get ours, never theirs.
      upstreamLog(method, response.status, body.error?.message);
      throw new ApiError(502, "upstream_error", `Solana data provider returned an error (${response.status}).`);
    }
    return body.result as T;
  }

  /** Reads the account's owner program. If the lookup fails, the address is treated as a wallet. */
  private async accountKind(address: string): Promise<SolanaAccountKind> {
    try {
      const response = await this.fetchImpl(this.rpcUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "svalin-kind",
          method: "getAccountInfo",
          params: [address, { encoding: "base64", dataSlice: { offset: ACCOUNT_TYPE_OFFSET, length: 1 } }],
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!response.ok) return "wallet";
      const body = (await response.json()) as { result?: { value?: SolanaAccountInfo | null } };
      return classifySolanaAccount(body.result?.value);
    } catch {
      return "wallet";
    }
  }

  private async request(wallet: string, page: number): Promise<HeliusAssetsResponse> {
    let response: Response;
    try {
      response = await this.fetchImpl(this.rpcUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: `svalin-${page}`,
          method: "getAssetsByOwner",
          params: {
            ownerAddress: wallet,
            page,
            limit: PAGE_LIMIT,
            options: { showFungible: true, showNativeBalance: true },
          },
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new ApiError(502, "upstream_unavailable", "Solana data provider did not respond.");
    }

    if (response.status === 429) {
      throw new ApiError(503, "upstream_rate_limited", "Solana data provider is rate limiting. Retry shortly.");
    }
    if (!response.ok) {
      throw new ApiError(502, "upstream_error", `Solana data provider returned ${response.status}.`);
    }

    const body = (await response.json()) as HeliusAssetsResponse;
    if (body.error) {
      // A plain Solana node knows nothing of Helius's balances and prices: no such method, or no such option.
      if (body.error.code === -32601 || (body.error.code === -32602 && /unknown field/i.test(body.error.message ?? ""))) {
        throw new ApiError(501, "chain_not_supported", "Solana wallet reports need a Helius key on this copy of Svalin. Payee checks and sell checks work without one.");
      }
      // Helius returns -32602 for malformed owners; surface it as a client error.
      if (body.error.code === -32602) {
        throw new ApiError(400, "invalid_address", "Helius rejected this address.");
      }
      upstreamLog("getAssetsByOwner", response.status, body.error.message);
      throw new ApiError(502, "upstream_error", "Solana data provider error.");
    }
    return body;
  }
}

/**
 * Pure, exported for tests. Every wallet belongs to the System program, and a missing account is an
 * unused one. An account some other program owns is a trading pool, or that program's own account:
 * a report still scores the second as a wallet, and the payee check cautions on it.
 */
export function classifySolanaAccount(account: SolanaAccountInfo | null | undefined): SolanaAccountKind {
  if (!account) return "wallet";
  if (account.executable) return "program";
  if (account.owner === SOLANA_SYSTEM_PROGRAM) return "wallet";
  if (Object.hasOwn(SOLANA_POOL_PROGRAMS, account.owner)) return "pool";
  if (!TOKEN_PROGRAMS.has(account.owner)) return "app-account";
  const typeByte = account.data?.[0] ? atob(account.data[0]).charCodeAt(0) : undefined;
  return account.space === MINT_SIZE || typeByte === 1 ? "mint" : "token-account";
}

/** The parts of a `getTransaction` (jsonParsed) result that show who paid whom. */
export type SolanaParsedTransaction = {
  meta?: {
    err?: unknown;
    innerInstructions?: { instructions?: SolanaParsedInstruction[] }[] | null;
    preTokenBalances?: SolanaTokenBalance[] | null;
    postTokenBalances?: SolanaTokenBalance[] | null;
  } | null;
  transaction?: { message?: { instructions?: SolanaParsedInstruction[] } };
};
type SolanaParsedInstruction = { program?: string; parsed?: { type?: string; info?: { source?: string; destination?: string } } };
type SolanaTokenBalance = { accountIndex: number; mint?: string; owner?: string; uiTokenAmount?: { amount?: string } };

/**
 * Pure, exported for tests: from one transaction, the wallets the payer sent SOL or tokens to and
 * received them from. SOL comes from system transfers; tokens from balance changes per owner,
 * since token transfers name token accounts, not their owners.
 */
export function transferCounterparties(payer: string, transaction: SolanaParsedTransaction | null): { sentTo: string[]; receivedFrom: string[] } {
  const sentTo = new Set<string>();
  const receivedFrom = new Set<string>();
  if (!transaction || transaction.meta?.err) return { sentTo: [], receivedFrom: [] };

  const instructions = [
    ...(transaction.transaction?.message?.instructions ?? []),
    ...(transaction.meta?.innerInstructions ?? []).flatMap((inner) => inner.instructions ?? []),
  ];
  for (const instruction of instructions) {
    const type = instruction.parsed?.type;
    if (instruction.program !== "system" || (type !== "transfer" && type !== "transferWithSeed")) continue;
    const { source, destination } = instruction.parsed?.info ?? {};
    if (source === payer && destination && destination !== payer) sentTo.add(destination);
    if (destination === payer && source && source !== payer) receivedFrom.add(source);
  }

  // Net change per owner and mint, from the token balances before and after.
  const change = new Map<string, bigint>();
  const apply = (balances: SolanaTokenBalance[] | null | undefined, sign: bigint) => {
    for (const balance of balances ?? []) {
      if (!balance.owner || !balance.mint) continue;
      let amount: bigint;
      try {
        amount = BigInt(balance.uiTokenAmount?.amount ?? "0");
      } catch {
        continue;
      }
      const key = `${balance.mint} ${balance.owner}`;
      change.set(key, (change.get(key) ?? 0n) + sign * amount);
    }
  };
  apply(transaction.meta?.preTokenBalances, -1n);
  apply(transaction.meta?.postTokenBalances, 1n);
  for (const [key, delta] of change) {
    const [mint, owner] = key.split(" ");
    if (owner !== payer || delta === 0n) continue;
    for (const [otherKey, otherDelta] of change) {
      const [otherMint, other] = otherKey.split(" ");
      if (otherMint !== mint || other === payer) continue;
      if (delta < 0n && otherDelta > 0n) sentTo.add(other);
      if (delta > 0n && otherDelta < 0n) receivedFrom.add(other);
    }
  }
  return { sentTo: [...sentTo], receivedFrom: [...receivedFrom] };
}

/** Pure mapping, exported for tests. */
export function mapHeliusToOverview(
  wallet: string,
  pages: HeliusAssetsResponse[],
  now: Date = new Date(),
): PortfolioOverview {
  const drafts: Parameters<typeof finaliseAssets>[0] = [];
  let unpricedAssetCount = 0;
  let hiddenNameCount = 0;

  const native = pages[0]?.result?.nativeBalance;
  if (native?.lamports && native.lamports > 0) {
    const price = typeof native.price_per_sol === "number" ? native.price_per_sol : null;
    const sol = native.lamports / 1e9;
    drafts.push({
      chain: "solana",
      tokenAddress: SOL_NATIVE_MINT,
      symbol: "SOL",
      name: "Solana",
      balance: formatUnits(BigInt(Math.trunc(native.lamports)), 9),
      priceUsd: price,
      valueUsd: price === null ? 0 : (native.total_price ?? sol * price),
      category: "native",
    });
  }

  for (const page of pages) {
    for (const item of page.result?.items ?? []) {
      if (!item.interface || !FUNGIBLE.has(item.interface)) continue;
      const info = item.token_info;
      if (!info || info.balance === undefined || info.decimals === undefined) continue;

      let raw: bigint;
      try {
        raw = BigInt(typeof info.balance === "number" ? Math.trunc(info.balance) : info.balance);
      } catch {
        continue;
      }
      if (raw <= 0n) continue;

      const price = info.price_info?.price_per_token;
      const known = lookupToken("solana", item.id);
      const symbol =
        known?.symbol ?? onChainLabel(info.symbol) ?? onChainLabel(item.content?.metadata?.symbol) ?? `${item.id.slice(0, 4)}…`;
      const name = onChainLabel(item.content?.metadata?.name) ?? symbol;
      if (symbol === HIDDEN_NAME || name === HIDDEN_NAME) hiddenNameCount += 1;

      if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) {
        unpricedAssetCount += 1;
        continue;
      }

      const amount = Number(raw) / 10 ** info.decimals;
      drafts.push({
        chain: "solana",
        tokenAddress: item.id,
        symbol,
        name,
        balance: formatUnits(raw, info.decimals),
        priceUsd: price,
        valueUsd: info.price_info?.total_price ?? amount * price,
        category: categoriseToken("solana", item.id),
      });
    }
  }

  const { assets, totalValueUsd } = finaliseAssets(drafts);

  return portfolioOverviewSchema.parse({
    wallet,
    chain: "solana",
    totalValueUsd,
    assets,
    unpricedAssetCount,
    hiddenNameCount,
    dataSource: "helius",
    refreshedAt: now.toISOString(),
  });
}
