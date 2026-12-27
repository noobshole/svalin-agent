/**
 * A token's mint as Solana's `getAccountInfo` (jsonParsed) returns it, turned into what its issuer
 * can do. Pure, so the rules are tested on real mints' parsed data.
 */
import { ApiError } from "../lib/errors.js";
import type { MintFacts } from "./engine.js";

/** The parts of a jsonParsed mint account the sell check reads. */
export type ParsedMintAccount = {
  owner?: string;
  data?: {
    program?: string;
    parsed?: {
      type?: string;
      info?: {
        decimals?: number;
        supply?: string;
        mintAuthority?: string | null;
        freezeAuthority?: string | null;
        extensions?: { extension: string; state?: Record<string, unknown> }[];
      };
    };
  } | [string, string];
};

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** How many bytes a base58 string decodes to (-1 if it is not base58). A Solana address is 32. */
export function base58Bytes(value: string): number {
  let number = 0n;
  for (const char of value) {
    const digit = BASE58.indexOf(char);
    if (digit < 0) return -1;
    number = number * 58n + BigInt(digit);
  }
  let bytes = 0;
  for (; number > 0n; number >>= 8n) bytes += 1;
  // Each leading "1" is a zero byte.
  return bytes + (value.match(/^1*/)?.[0].length ?? 0);
}

const PROGRAMS = { "spl-token": "spl-token", "spl-token-2022": "spl-token-2022" } as const;

const text = (value: unknown): string | null => (typeof value === "string" && value.length > 0 ? value : null);

/** Slots in a Solana mainnet epoch. Mainnet has no warm-up, so a slot's epoch is slot / 432,000. */
const SLOTS_PER_EPOCH = 432_000;

/**
 * The transfer fee a seller meets, in percent. Token-2022 keeps two fees: the newer one applies from
 * its epoch on, the older one before that. Once the newer fee's epoch has come, the older fee is
 * history (a token seen on 16 Dec 2026 went from 5% to 1% at epoch 1050). Before it, a seller may meet
 * either, so the higher counts, and so it does when an epoch cannot be read.
 */
function transferFeePct(state: Record<string, unknown> | undefined, slot: number): number {
  type Fee = { transferFeeBasisPoints?: unknown; epoch?: unknown } | undefined;
  const older = state?.olderTransferFee as Fee;
  const newer = state?.newerTransferFee as Fee;
  const bps = (fee: Fee) => Number(fee?.transferFeeBasisPoints ?? 0) || 0;
  const from = Number(newer?.epoch);
  const inForce = Number.isSafeInteger(from) && Number.isSafeInteger(slot) && slot > 0 && Math.floor(slot / SLOTS_PER_EPOCH) >= from;
  return (inForce ? bps(newer) : Math.max(bps(older), bps(newer))) / 100;
}

/** The name and symbol a Token-2022 mint carries itself. Chosen by whoever made it. */
export function mintName(account: ParsedMintAccount | null | undefined): { symbol: string | null; name: string | null } {
  const data = account?.data;
  const extensions = data && !Array.isArray(data) ? data.parsed?.info?.extensions : undefined;
  const state = extensions?.find((entry) => entry.extension === "tokenMetadata")?.state;
  return { symbol: text(state?.symbol), name: text(state?.name) };
}

export function mintFacts(account: ParsedMintAccount | null | undefined, slot: number): MintFacts {
  const data = account?.data;
  const parsed = data && !Array.isArray(data) ? data.parsed : undefined;
  const program = data && !Array.isArray(data) ? (PROGRAMS as Record<string, MintFacts["program"]>)[data.program ?? ""] : undefined;
  if (!account || !program || parsed?.type !== "mint" || !parsed.info) {
    throw new ApiError(
      400,
      "not_a_token",
      "This Solana address is not a token mint.",
      "The sell check takes a token's mint address. To check a wallet before paying it, use GET /v1/demo/check/{address}.",
    );
  }

  const info = parsed.info;
  const extension = (name: string) => info.extensions?.find((entry) => entry.extension === name);
  const fee = extension("transferFeeConfig")?.state;
  const hook = extension("transferHook")?.state;
  const pausable = extension("pausableConfig")?.state;
  const decimals = Number(info.decimals ?? 0);

  return {
    program,
    mintAuthority: text(info.mintAuthority),
    freezeAuthority: text(info.freezeAuthority),
    transferFeePct: transferFeePct(fee, slot),
    transferFeeAuthority: text(fee?.transferFeeConfigAuthority),
    transferHookProgram: text(hook?.programId),
    transferHookAuthority: text(hook?.authority),
    permanentDelegate: text(extension("permanentDelegate")?.state?.delegate),
    nonTransferable: extension("nonTransferable") !== undefined,
    pauseAuthority: text(pausable?.authority),
    paused: pausable?.paused === true,
    frozenByDefault: extension("defaultAccountState")?.state?.accountState === "frozen",
    supply: Number(info.supply ?? 0) / 10 ** decimals,
    slot,
  };
}
