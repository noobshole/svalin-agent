"use client";

import {
  CONCENTRATION_FLAG_PCT,
  EXIT_SALE_SIZES_USD,
  largestSale,
  nearTokenIndexSchema,
  saleLoss,
  saleProceeds,
  type NearTokenIndex,
  type RatedTokenRow,
  type TokenGrade,
  type TokenNote,
} from "@svalin-agent/shared";
import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { useProPass } from "@/components/pro-status";
import { IndexDisc } from "@/components/seal";
import { TokenTrend } from "@/components/token-trend";
import { API_BASE_URL } from "@/lib/api";
import { gradeTone } from "@/lib/grades";
import { isRunning } from "@/lib/pro";
import { ageLabel } from "@/lib/scan-labels";
import { INDEX_COUNTS_FALLBACK, indexCounts } from "@/lib/seal";
import { cn } from "@/lib/utils/cn";
import { formatCompactUsd, formatPrice, formatUsd } from "@/lib/utils/formatting";

const GRADES: TokenGrade[] = ["A", "B", "C", "D", "F"];
const PAGE = 25;
/** The table's columns: the heading row and every token row share this one definition. */
const COLUMNS = "lg:grid-cols-[minmax(0,1fr)_3.5rem_6rem_8.5rem_6rem_5rem_5.5rem_7.5rem]";

type Notes = Record<string, TokenNote>;
type Edition = Pick<NearTokenIndex, "generatedAt" | "methodology">;

/** "4 Nov 2026, 01:20": when an edition was built, in UTC. */
function editionTime(generatedAt: string) {
  return new Date(generatedAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
}

/**
 * The latest Svalin Index edition, loaded from the API: every token as a dot beside the page's opening
 * words, then the table. The edition is rebuilt every few hours, so the page is static and the numbers are current.
 */
export function TokenIndex({ children }: { children: ReactNode }) {
  const [index, setIndex] = useState<NearTokenIndex | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`${API_BASE_URL}/v1/index/near-tokens`, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(`index ${response.status}`);
        return response.json();
      })
      .then((body) => setIndex(nearTokenIndexSchema.parse(body)))
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, []);

  const counts = index ? indexCounts(index.counts) : INDEX_COUNTS_FALLBACK;

  return (
    <div className="grid gap-12 lg:gap-16">
      <section className="grid4 items-center">
        <div className="grid content-start gap-6 lg:col-span-2">
          {children}
          {index ? (
            <EditionLine index={index} />
          ) : (
            <p className="text-sm text-mutedForeground">{failed ? "The index could not be loaded. Refresh to try again." : "Loading the latest edition…"}</p>
          )}
        </div>
        <figure className="half-seal">
          <IndexDisc counts={counts} />
          <figcaption className="mx-auto mt-4 max-w-[26em] text-center text-sm text-mutedForeground">
            Each dot is one token. The {counts.passing.toLocaleString("en-US")} in the middle can take a $1,000 sale and lose a quarter or less.
          </figcaption>
        </figure>
      </section>

      {index ? <TokenTable index={index} /> : null}
    </div>
  );
}

function EditionLine({ index }: { index: NearTokenIndex }) {
  return (
    <p className="max-w-[44em] text-sm text-mutedForeground">
      This edition was built {ageLabel(index.generatedAt)}, on {editionTime(index.generatedAt)} UTC.
      {index.provenance?.priceSource === "intear-near"
        ? " Rhea Finance’s price list cannot be read for now, so prices come from Intear and from the pools on NEAR."
        : null}
      {index.provenance ? (
        <>
          {" "}
          It is saved with its data, so you can{" "}
          <a className="link text-foreground" href="https://github.com/noobshole/svalin-index#dont-trust-it-verify-it" rel="noreferrer" target="_blank">
            recompute it yourself
          </a>
          .
        </>
      ) : null}
    </p>
  );
}

function TokenTable({ index }: { index: NearTokenIndex }) {
  const { rows } = index;
  const notes: Notes = index.notes ?? {};
  // Rendered only in the browser, once the edition has loaded, so the URL can be read directly.
  // The scanner links here with ?q=<contract> when someone scans a token instead of a wallet.
  const [linked] = useState(() => new URLSearchParams(window.location.search).get("q") ?? "");
  const [query, setQuery] = useState(linked);
  const [grade, setGrade] = useState<"All" | TokenGrade>("All");
  const [shown, setShown] = useState(PAGE);
  // Tokens opened so far: only their panels draw the last 30 days, so the daily file loads on the first open.
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set(linked ? [linked] : []));
  const table = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).has("q")) table.current?.scrollIntoView({ block: "start" });
  }, []);

  const symbols = useMemo(() => new Map(rows.map((row) => [row[0], row[1]] as const)), [rows]);
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rows.filter(
      ([contract, symbol, , , rowGrade]) =>
        (grade === "All" || rowGrade === grade) && (!needle || symbol.toLowerCase().includes(needle) || contract.includes(needle)),
    );
  }, [rows, query, grade]);

  return (
    <section className="grid scroll-mt-8 gap-6" ref={table}>
      <div className="grid gap-2">
        <h2 className="title">Every token, by real backing</h2>
        <p className="text-mutedForeground">Open one to see what selling it would bring in.</p>
      </div>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <input
          aria-label="Search tokens"
          className="field lg:max-w-md"
          onChange={(event) => {
            setQuery(event.target.value);
            setShown(PAGE);
          }}
          placeholder="Search a token or contract"
          value={query}
        />
        <div aria-label="Filter by grade" className="flex flex-wrap items-baseline gap-x-4 gap-y-1 sm:gap-x-6 lg:pb-2" role="group">
          {(["All", ...GRADES] as const).map((option) => (
            <button
              aria-pressed={grade === option}
              className={cn("border-b-2 pb-0.5", grade === option ? "border-foreground" : "border-transparent hover:border-border")}
              key={option}
              onClick={() => {
                setGrade(option);
                setShown(PAGE);
              }}
              type="button"
            >
              <span className={option === "All" ? undefined : gradeTone[option]}>{option}</span>{" "}
              <span className="text-sm tabular-nums text-mutedForeground">{(option === "All" ? rows.length : index.counts[option]).toLocaleString("en-US")}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="border-b border-border tabular-nums">
        <div className="flex justify-between border-b-2 border-foreground pb-2 text-sm lg:hidden">
          <span>Token</span>
          <span>Grade and real backing</span>
        </div>
        <div className={cn("hidden gap-x-4 border-b-2 border-foreground pb-2 text-sm lg:grid", COLUMNS)}>
          <span>Token</span>
          <span>Grade</span>
          <span className="text-right">Price</span>
          <span className="text-right">Market cap</span>
          <span className="text-right">Real backing</span>
          <span className="text-right">Top 10 own</span>
          <span className="text-right">Holders</span>
          <span className="text-right">$10K sale fetches</span>
        </div>

        {filtered.length === 0 ? (
          <p className="py-8 text-mutedForeground">No token matches that search.</p>
        ) : (
          filtered.slice(0, shown).map((row, position) => {
            const [contract, symbol, priceUsd, backingUsd, rowGrade, marketCap, top10, holders] = row;
            const note = notes[contract];
            const flagged = top10 !== null && top10 >= CONCENTRATION_FLAG_PCT;
            // A scanned token arrives with ?q=<contract> and opens on its exit prices.
            return (
              <details
                className={cn("group", position > 0 && "border-t border-border")}
                key={contract}
                onToggle={(event) => {
                  if (event.currentTarget.open && !opened.has(contract)) setOpened((before) => new Set(before).add(contract));
                }}
                open={contract === linked}
              >
                <summary className={cn("grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 py-3 lg:items-center", COLUMNS)}>
                  <div className="row-span-2 min-w-0 lg:row-span-1">
                    <p className="flex items-center gap-1.5">
                      <span className="truncate">{symbol}</span>
                      {note?.selfDeclaredTest ? (
                        <span className="shrink-0 text-sm text-riskMedium" title={note.name ? `Its on-chain name: ${note.name}` : "Its own name says it is a test"}>
                          Test token
                        </span>
                      ) : null}
                      <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-subtleForeground transition-transform group-open:rotate-180" />
                    </p>
                    <p className="truncate text-xs text-mutedForeground">{contract}</p>
                  </div>
                  <span className={cn("text-right text-lg leading-snug lg:text-left lg:text-base", gradeTone[rowGrade])}>{rowGrade}</span>
                  <Cell value={formatPrice(priceUsd)} />
                  <Cell value={marketCap === null ? "—" : formatCompactUsd(marketCap)} />
                  <Cell onPhone value={backingUsd > 0 ? formatCompactUsd(backingUsd) : "none"} />
                  <Cell flagged={flagged} value={top10 === null ? "—" : `${top10.toFixed(top10 < 10 ? 1 : 0)}%`} />
                  {/* Editions before 4 Nov 2026 record 0 when the count could not be read: unknown, not nobody. */}
                  <Cell value={!holders ? "—" : `${holders.toLocaleString("en-US")}${note?.holdersAtLeast ? "+" : ""}`} />
                  <Cell value={backingUsd > 0 ? formatUsd(saleProceeds(backingUsd, 10_000)) : "nothing"} />
                </summary>
                <ExitPanel edition={index} note={note} row={row} symbolOf={(other) => symbols.get(other)} trend={opened.has(contract)} />
              </details>
            );
          })
        )}
      </div>

      {filtered.length > shown ? (
        <button className="link justify-self-start" onClick={() => setShown((count) => count + PAGE)} type="button">
          Show more ({(filtered.length - shown).toLocaleString("en-US")} left)
        </button>
      ) : null}
    </section>
  );
}

/** One figure in a token's row. A phone shows only the grade and the real backing; the rest is in the opened row. */
function Cell({ value, flagged = false, onPhone = false }: { value: string; flagged?: boolean; onPhone?: boolean }) {
  return (
    <p
      className={cn("whitespace-nowrap text-right text-sm lg:block", !onPhone && "hidden", flagged && "text-riskMedium")}
      title={flagged ? `Ten wallets hold ${CONCENTRATION_FLAG_PCT}% or more of the supply` : undefined}
    >
      {value}
      {flagged ? <span className="sr-only"> (flagged)</span> : null}
    </p>
  );
}

/**
 * A token's exit prices: what selling it would actually fetch, how much can be sold near the
 * quoted price, and what the whole supply could fetch. The same numbers the API returns.
 */
function ExitPanel({
  row,
  note,
  edition,
  symbolOf,
  trend,
}: {
  row: RatedTokenRow;
  note: TokenNote | undefined;
  edition: Edition;
  symbolOf: (contract: string) => string | undefined;
  /** Draw the last 30 days; set once the token has been opened. */
  trend: boolean;
}) {
  const [contract, symbol, priceUsd, backingUsd, grade, marketCap, top10, holders] = row;
  const pro = isRunning(useProPass().status);
  const backed = backingUsd > 0;
  const wholeSupply = !backed ? 0 : marketCap === null ? null : saleProceeds(backingUsd, marketCap);
  const capacity = [
    { label: "Sells within 1% of the price", value: backed ? `up to ${formatCompactUsd(largestSale(backingUsd, 0.01))}` : "nothing" },
    { label: "Sells within 5% of the price", value: backed ? `up to ${formatCompactUsd(largestSale(backingUsd, 0.05))}` : "nothing" },
    {
      label: "The whole supply would fetch",
      value: wholeSupply === null ? "—" : wholeSupply === 0 ? "nothing" : `at most ${formatCompactUsd(wholeSupply)}`,
      sub: marketCap !== null && wholeSupply !== null ? `of a ${formatCompactUsd(marketCap)} market cap` : undefined,
    },
  ];

  return (
    <div className="grid gap-5 border-t border-border pb-8 pt-4">
      <p className="max-w-[50em] text-sm text-mutedForeground">
        Liquidity grade <span className={gradeTone[grade]}>{grade}</span> in the edition of {editionTime(edition.generatedAt)} UTC (<span className="font-mono text-xs">{edition.methodology}</span>). It measures how much a sale
        would lose. It says nothing about the project.
      </p>
      {note?.selfDeclaredTest ? (
        <p className="max-w-[50em] text-sm text-riskMedium">
          Its own on-chain name{note.name ? <> is “{note.name}”</> : " says it is a test"}. Test tokens often trade under a real project’s ticker, so check the contract address.
        </p>
      ) : null}
      <TokenAbout note={note} symbol={symbol} symbolOf={symbolOf} />
      <dl className="border-b border-border lg:hidden">
        <div className="line">
          <dt className="text-mutedForeground">Price</dt>
          <dd>{formatPrice(priceUsd)}</dd>
        </div>
        <div className="line">
          <dt className="text-mutedForeground">Market cap</dt>
          <dd>{marketCap === null ? "—" : formatCompactUsd(marketCap)}</dd>
        </div>
        <div className="line">
          <dt className="text-mutedForeground">Top 10 own</dt>
          <dd className={top10 !== null && top10 >= CONCENTRATION_FLAG_PCT ? "text-riskMedium" : undefined}>{top10 === null ? "—" : `${top10.toFixed(top10 < 10 ? 1 : 0)}%`}</dd>
        </div>
        <div className="line">
          <dt className="text-mutedForeground">Holders</dt>
          <dd>{!holders ? "—" : `${holders.toLocaleString("en-US")}${note?.holdersAtLeast ? "+" : ""}`}</dd>
        </div>
      </dl>
      {trend ? <TokenTrend contract={contract} /> : null}
      <h3 className="subtitle">Exit prices</h3>
      <div className="grid gap-x-[var(--gap)] gap-y-4 sm:grid-cols-3">
        {EXIT_SALE_SIZES_USD.map((saleUsd) => {
          const loss = saleLoss(backingUsd, saleUsd);
          return (
            <div className="grid content-start gap-0.5 border-t border-foreground pt-2" key={saleUsd}>
              <p className="text-sm text-mutedForeground">Selling {formatCompactUsd(saleUsd)} fetches</p>
              <p className="text-lg">{backed ? formatUsd(saleProceeds(backingUsd, saleUsd)) : "nothing"}</p>
              <p className="text-sm text-mutedForeground">{backed ? `${lossLabel(loss)} below the price, ${formatPrice(priceUsd * (1 - loss))} a token` : "no real money in its pools"}</p>
            </div>
          );
        })}
      </div>
      {pro && backed ? <OwnSaleSize backingUsd={backingUsd} priceUsd={priceUsd} /> : null}
      <dl className="grid gap-x-[var(--gap)] gap-y-4 sm:grid-cols-3">
        {capacity.map((item) => (
          <div className="grid content-start gap-0.5 border-t border-border pt-2" key={item.label}>
            <dt className="text-sm text-mutedForeground">{item.label}</dt>
            <dd>{item.value}</dd>
            {item.sub ? <dd className="text-sm text-mutedForeground">{item.sub}</dd> : null}
          </div>
        ))}
      </dl>
      <p className="max-w-[50em] text-sm text-mutedForeground">
        Estimated from the real money held for 24 hours in its Rhea Finance pools. Real fills depend on routing, and a token that also trades outside NEAR could fetch more there.{" "}
        <Link className="link text-foreground" href="/docs">
          Use it in your app
        </Link>
      </p>
    </div>
  );
}

/**
 * What the Index knows about the token beyond its numbers: the project behind it, a token that was
 * converted into another (REF into RHEA), or one that cannot be transferred (xRHEA, staked RHEA).
 */
function TokenAbout({ symbol, note, symbolOf }: { symbol: string; note: TokenNote | undefined; symbolOf: (contract: string) => string | undefined }) {
  if (!note?.project) return null;
  if (note.replacedBy) {
    return (
      <p className="max-w-[50em] text-sm">
        {note.project} converted this old token into{" "}
        <a className="link" href={`/ratings?q=${encodeURIComponent(note.replacedBy)}`}>
          {symbolOf(note.replacedBy) ?? note.replacedBy}
        </a>
        .
      </p>
    );
  }
  if (note.nonTransferable) {
    return (
      <p className="max-w-[50em] text-sm text-riskMedium">
        From {note.project}. {symbol} cannot be transferred, so it cannot be sold in a pool whatever its price, and none of the sales below can happen.
      </p>
    );
  }
  return (
    <p className="max-w-[50em] text-sm">From {note.project}.</p>
  );
}

/** Svalin Pro: what a sale of your own size would fetch, by the same formula as the sizes above. */
function OwnSaleSize({ backingUsd, priceUsd }: { backingUsd: number; priceUsd: number }) {
  const [value, setValue] = useState("");
  const saleUsd = Number(value.replace(/[$,s]/g, ""));
  const valid = Number.isFinite(saleUsd) && saleUsd > 0 && saleUsd <= 1e12;
  const loss = valid ? saleLoss(backingUsd, saleUsd) : 0;
  return (
    <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
      <div className="grid w-44 gap-0.5">
        <label className="text-sm text-mutedForeground" htmlFor="own-sale">
          Your sale size (Pro)
        </label>
        <input className="field" id="own-sale" inputMode="decimal" onChange={(event) => setValue(event.target.value)} placeholder="$25,000" value={value} />
      </div>
      {valid ? (
        <p className="pb-3">
          fetches {formatUsd(saleProceeds(backingUsd, saleUsd))}{" "}
          <span className="text-sm text-mutedForeground">
            {lossLabel(loss)} below the price, {formatPrice(priceUsd * (1 - loss))} a token
          </span>
        </p>
      ) : null}
    </div>
  );
}

function lossLabel(loss: number) {
  const pct = loss * 100;
  return pct < 0.1 ? "<0.1%" : `${pct < 10 ? pct.toFixed(1) : pct.toFixed(0)}%`;
}
