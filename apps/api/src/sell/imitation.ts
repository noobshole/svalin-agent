/**
 * Tokens that dress up as well-known ones. Anyone can name a Solana token anything, so a symbol
 * proves nothing; only the mint address does. Pure.
 */
import { SOL_NATIVE_MINT, WSOL_MINT, knownTokens } from "@svalin-agent/chain-config";

/**
 * Letters from other scripts that read as Latin ones (Cyrillic, Greek, Armenian, Cherokee, small
 * capitals), and the digits fakes swap in. Full-width and mathematical letters are folded by NFKC first.
 */
const CONFUSABLES: Readonly<Record<string, string>> = Object.fromEntries(
  [
    // Cyrillic
    "АA", "аA", "ВB", "вB", "СC", "сC", "ЕE", "еE", "НH", "һH", "ІI", "іI", "ӀI", "ӏI", "ЈJ", "јJ", "КK", "кK", "МM", "мM",
    "ОO", "оO", "РP", "рP", "ЅS", "ѕS", "ТT", "тT", "ХX", "хX", "УY", "уY", "ҮY", "үY", "ԀD", "ԁD", "ԌG", "ԚQ", "ԛQ", "ԜW",
    "ԝW", "пN",
    // Greek
    "ΑA", "αA", "ΒB", "ΕE", "ΖZ", "ΗH", "ΙI", "ιI", "ΚK", "κK", "ΜM", "ΝN", "νV", "ΟO", "οO", "ΡP", "ρP", "ΤT", "τT",
    "ΥY", "υU", "ΧX", "χX",
    // Armenian
    "ՍU", "սU", "ՏS", "ՕO", "օO", "ԼL", "ոN", "հH",
    // Cherokee
    "ᎪA", "ᏴB", "ᏟC", "ᎠD", "ᎬE", "ᏀG", "ᎻH", "ᏆI", "ᎫJ", "ᏦK", "ᏞL", "ᎷM", "ᏢP", "ᎡR", "ᏚS", "ᎢT", "ᏙV", "ᎳW", "ᏔW",
    "ᎩY", "ᏃZ",
    // Small capitals
    "ᴀA", "ʙB", "ᴄC", "ᴅD", "ᴇE", "ɢG", "ʜH", "ɪI", "ᴊJ", "ᴋK", "ʟL", "ᴍM", "ɴN", "ᴏO", "ᴘP", "ʀR", "ꜱS", "ᴛT", "ᴜU",
    "ᴠV", "ᴡW", "ʏY", "ᴢZ",
    // Digits
    "0O", "1I", "5S",
  ].map((pair) => [Array.from(pair)[0]!, Array.from(pair)[1]!]),
);

const fold = (text: string) => Array.from(text, (char) => CONFUSABLES[char] ?? char).join("");
const plain = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** A symbol as a reader sees it: look-alike letters folded into Latin ones, case and separators dropped. */
export function symbolSkeleton(symbol: string): string {
  // Folded before and after upper-casing: Cherokee small letters only become look-alikes as capitals.
  return plain(fold(fold(symbol.normalize("NFKC")).toUpperCase()));
}

/** The curated Solana tokens, with SOL under its wrapped mint (the one pools hold). */
const KNOWN = knownTokens
  .filter((token) => token.chain === "solana")
  .map((token) => ({ symbol: token.symbol, mint: token.address === SOL_NATIVE_MINT ? WSOL_MINT : token.address, skeleton: plain(token.symbol) }));

export type Imitation = { symbol: string; mint: string; disguised: boolean };

/**
 * The well-known token this one's symbol copies, if any. `disguised` when the copy needs look-alike
 * letters to read the same, which has no innocent reason; a plain copy may be a coincidence.
 */
export function imitatedToken(mint: string, symbol: string | null): Imitation | null {
  if (!symbol) return null;
  const skeleton = symbolSkeleton(symbol);
  if (!skeleton) return null;
  const known = KNOWN.find((token) => token.skeleton === skeleton);
  if (!known || known.mint === mint || KNOWN.some((token) => token.mint === mint)) return null;
  // Any letter outside plain ASCII, or a digit standing in for a letter, is a disguise.
  return { symbol: known.symbol, mint: known.mint, disguised: plain(symbol) !== skeleton || /[^\x20-\x7e]/.test(symbol) };
}
