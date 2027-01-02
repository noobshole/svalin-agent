# Risk methodology (v2026-11.1)

Svalin's report is computed by `apps/api/src/risk/engine.ts`. It is deterministic: the same
holdings always produce the same report. No number in a report comes from a language model.

Svalin gives two different A–F grades, and they answer different questions:
- **Portfolio risk** (this report): how risky a whole wallet is, from how its money is spread.
- **Liquidity grade** (the Svalin Index, below): how much of a sale of one NEAR token would be
  lost, given the real money in its pools. It says how sellable a token is, not how good it is.

A wallet full of B-grade tokens can still carry high portfolio risk, for example if one of them is
80% of it. Since 2026-11.1 a token's liquidity grade sets how much it counts in the portfolio score.

## Inputs

- **Priced holdings** from the data source: Helius for Solana wallets; FastNEAR balances and Rhea
  Finance (formerly Ref Finance) prices for NEAR accounts. Tokens without a reliable price are
  excluded from totals and counted as `unpricedAssetCount`. Dust below $0.01 is dropped.
- **Category** from a curated registry (`packages/chain-config`): `native`, `stablecoin`,
  `liquid-staking`, `major`, `meme`. Anything not in the registry is `long-tail`.
- **Pool check for NEAR tokens outside the registry.** A quoted price alone is not trusted:
  anyone can send an account a token whose Rhea Finance price is fake or stale. Such a token is
  valued at no more than the registry tokens (wNEAR, stablecoins, liquid staking and so on) held
  in its Rhea pools, which is the most a sale of it could take out. Value on the other side of a
  pool counts only if it is a registry token, so two junk tokens paired with each other add
  nothing. A token whose pools hold no registry token counts as unpriced. Registry tokens are not
  checked. Both Rhea pool types count: classic pools are read live, and the depth from
  concentrated-liquidity (DCL) pools comes from the latest Svalin Index edition, because the DCL
  contract cannot be paged inside a request. The bound is also capped at the backing the token has
  held for 24 hours in that edition (see the Svalin Index below), so a pool added this morning
  cannot make a wallet look richer, while one pulled since the edition lowers the value at once. A
  token too new for the Index counts as unpriced. If the edition cannot be read, live pools alone
  set the bound.
- **Liquidity grade of NEAR tokens outside the registry** (`liquidityGrade` on each holding): the
  Index grade of the same capped backing, `min(live depth, backing held for 24 hours)`. A pool
  pulled since the edition lowers it at once. When the edition cannot be read, holdings get no
  grade (`null`).
- **NEAR specifics.** Native NEAR and wNEAR are `native`. NEAR delegated to a validator staking
  pool counts as `liquid-staking`: it is not liquid, but like stNEAR, LiNEAR and rNEAR it earns
  staking rewards, so it is staked rather than idle. Up to 10 staking pools are read per account.

## Metrics

| Metric | Definition |
| --- | --- |
| `largestPosition` | Largest single token by value |
| `largestVolatilePosition` | Largest **economic exposure** excluding stablecoins. Native, wrapped and staked forms of the same asset are pooled: 40% SOL + 30% JitoSOL is one 70% SOL bet, and NEAR + stNEAR + validator-staked NEAR is one NEAR bet |
| `hhi` | Herfindahl-Hirschman index over priced positions, 0-10,000 |
| `effectivePositions` | 10,000 / HHI: how many equal-sized positions the portfolio behaves like |
| `*Pct` | Share of priced value per category |
| `dataCoverage` | priced tokens / (priced + unpriced tokens), 0-100 |
| `exitValueUsd`, `exitLossPct` | What selling every priced position now would fetch after price impact, and how much less that is than the priced value. Each NEAR token outside the registry fetches size × (1 − saleLoss(backing, size)), the Index's sale loss for the whole position against the backing it has held for 24 hours; registry tokens, NEAR and staked NEAR count at full value. Positions are treated as sold independently. Null when any position's depth is unknown (Solana for now) |

## Score (0 = safest, 100 = riskiest)

```text
concentration = 45 × ramp(largestVolatilePct, 30 → 80)
stableBuffer  = 20 × ramp(15 − stablecoinPct, 0 → 15)
longTail      = 35 × ramp(gradedLongTailPct + 0.6 × memePct, 0 → 50)
score = round(concentration + stableBuffer + longTail)

gradedLongTailPct = Σ over long-tail holdings of (share of priced value × weight of its liquidity grade)
weight: A 0.25, B 0.4, C 0.6, D 0.85, F or no grade 1
```

`ramp(x, a → b)` is 0 at or below `a`, 1 at or above `b`, linear in between.

A long-tail token with real money behind it is less of a long shot than one with none, so it counts
for less. Tokens with no backing at all are already unpriced and left out, so before 2026-11.1 the
term weighed exactly the tokens that *had* backing in full, and a B the same as an F. A token
without a grade (every Solana token, or any NEAR token when the Index cannot be read) still counts
in full. Example: 60% NEAR, 10% USDC and 30% HOOT (grade C) moves the long-tail term from 21.0 to
12.6 points. The `long-tail-exposure` finding still uses the plain long-tail share.
Grades: A ≤ 20, B ≤ 40, C ≤ 60, D ≤ 80, F above. Levels: low ≤ 25, moderate ≤ 50,
elevated ≤ 75, high above.

A wallet with nothing Svalin can price is **not rated**: `score`, `grade` and `level` are `null`,
with a "no priced holdings" finding, plus the unpriced-holdings finding when it holds 5 or more
unpriced tokens. Scoring it 0 would grade a fresh or spam-only wallet as an A.

## Findings

| Kind | Trigger | Severity |
| --- | --- | --- |
| `concentration` | largest volatile exposure ≥ 40% | high ≥ 70, medium ≥ 55, else low |
| `long-tail-exposure` | long-tail ≥ 20% | high ≥ 40, medium ≥ 30, else low |
| `meme-exposure` | memecoins ≥ 15% | high ≥ 50, medium ≥ 30, else low |
| `stable-buffer` | stablecoins < 10% and value ≥ $100 | medium < 5%, else low |
| `lst-opportunity` | unstaked SOL or NEAR ≥ 20% and staked < ¼ of it | info |
| `idle-stablecoins` | stablecoins ≥ 50% | info |
| `unpriced-holdings` | ≥ 5 unpriced tokens (usually spam) | low |
| `small-portfolio` | priced value < $50 | info |
| `exit-cost` | exit value ≥ 5% below priced value | high ≥ 25, medium ≥ 10, else low |
| `hidden-instructions` | at least one token named to give its reader orders (see Known limitations) | medium |

Every line of a finding states a fact or what would happen, never what to do: no buy, sell or
hold calls, no target shares and no products to use. A finding's `action` says what it means for
this wallet, in its own numbers where it can. For example, "If NEAR halved and nothing else moved,
the wallet would lose about 26.0% of its value." Until late November 2026 `action` held a
suggested next step, such as keeping a share in stablecoins. The field and the `kind` names stay,
so callers don't break, and scores and grades did not change. A test reads every line of every
finding and fails on advice words or a sentence that starts with an order.

## Confidence

```text
distance       = min(1, |value − threshold| / threshold)
coverageFactor = 0.7 + 0.3 × dataCoverage / 100
confidence     = round(100 × coverageFactor × (0.6 + 0.4 × distance))
```

A finding sitting exactly on its threshold with full data coverage scores 60. One a full
threshold-width past it scores 100. Unpriced spam tokens can lower confidence by at most 30%.

## Svalin Index: NEAR token grades

The [Svalin Index](https://svalin.noobshole.workers.dev/ratings) grades every NEAR token Rhea Finance
prices. A token's **real backing** is the same pool check as above: the registry-token value on the
other side of its Rhea pools, classic and DCL. Registry tokens are graded the same way, on the other
registry tokens in their pools and never on themselves, so wNEAR counts the USDC and stNEAR beside
it. The grade answers how much of a $1,000 sale would be lost to price movement, about
`1000 / (backing + 1000)` in a constant-product pool. A check of a real trade uses its size instead (`saleLoss(backing, size)`):
a $50,000 sale into $100,000 of backing loses about a third.

| Grade | Real backing | A $1,000 sale loses |
| --- | --- | --- |
| A | $1M or more | under 0.1% |
| B | $100K or more | under 1% |
| C | $20K or more | under 5% |
| D | $3K or more | 25% or less |
| F | under $3K | more than 25% |

**Backing has to hold for 24 hours.** A token is graded on the lowest backing it had in the last
24 hours, and backing that appeared less than 24 hours ago (a new pool, or a pool that was emptied
and refilled) counts as zero until then. A pool added to prop up a price cannot lift a grade the
same day, and a pool pulled for an hour still lowers it. The history this rule reads is archived
with each edition, so the rule is verified along with the grades.

Each edition also carries, where known, the market cap at the quoted price (price × total supply),
the share of supply held by the ten largest holders outside exchange pools, bridges, NEAR Intents
and burn addresses (flagged at 80% or more), and the holder count. They are shown beside the grade
and do not change it: on NEAR the largest holders of established tokens are often project
treasuries, vesting and staking contracts, so a cap on concentration would mostly punish them. The
index is rebuilt every few hours by `apps/api/scripts/near-index.ts` and published in the
[svalin-index](https://github.com/noobshole/svalin-index) repository. Methodology
`near-token-backing-v1` (from 22 October 2026) added DCL pools, the 24-hour hold and the burn
exclusion; earlier editions are `near-token-backing-v0` and still verify with the current code.
From late November 2026, under the same methodology, editions also grade the registry tokens, as
above. Registry tokens are vetted and long established, so their backing counts from their first
edition rather than after 24 hours, and their lowest backing in the last 24 hours still applies.
Grades of every other token are unchanged, and editions from before still verify: the verifier
leaves the registry tokens out of an edition that does not grade them. The circuit breaker that
refuses a suspect edition leaves them out of its totals, so their deep pools can neither trip it
nor hide a collapse across every other token. Reports still value registry tokens at full price.

**Daily file.** Beside each edition, `near-token-daily.json` keeps one point a day per token for
the last 30 days: its quoted price and the real backing its grade used, from the day's latest
edition (`GET /v1/index/near-tokens/daily`). The ratings page draws them as small charts. It is
built from the editions themselves, is not part of the sealed edition, and changes no grade. Its
first fill came from the sealed daily editions, with the registry tokens' points worked out from
the inputs archived with them.

**Where the prices and pools come from.** Rhea Finance is the NEAR exchange and lending app formed
when Ref Finance merged with Burrow in 2025; its API (`api.rhea.finance`) gives the price list and
classic pools, and the DCL contract is still `dclv2.ref-labs.near`. Only Rhea's pools count, so
a token that trades mostly on exchanges outside NEAR looks thinner here than it is, and a token
Rhea does not price at all (HOT, for one) is not in the Index. Until 26 November 2026 the build
read Ref's old `indexer.ref.finance` host, which still answers but whose pool list had stopped
taking in new pools: 2,465 pools against Rhea's 3,175 that day. Switching moved two tokens from F
to D and changed no other grade.

**When Rhea's price list cannot be read.** Since about 00:00 UTC on 30 November 2026, Rhea's API has
answered 403 to the Index robot on GitHub. While that lasts, the robot runs with
`NEAR_INDEX_PRICES=intear-near` and does not call Rhea's API at all
(`apps/api/src/ratings/intear-near-prices.ts`):
- The pools are read from NEAR itself at one final block, the same reader as v2's. Both `v1` and
  `v2` editions then record that block, so v1 counts every Rhea pool rather than Rhea's list of top
  pools. On the 1 December inputs both gave the same grades.
- The registry tokens are priced by Intear (`api.intea.rs`), which indexes NEAR's pools with its own
  indexer. Prices over an hour old are refused. Each price is checked against the price NEAR's deep
  pools imply (pools with at least $50K on the other side), and a gap over 5% refuses the run. A
  registry token Intear does not price keeps its last price. A lone pool is not trusted for one: ETH
  `aurora`'s two pools on NEAR last traded near $3,170 when ETH stood near $1,660.
- Until 3 December the robot read Intear's older address, `prices.intear.tech`, which gives no time
  with its prices. It stopped updating at about 05:34 UTC that day, so the 09:48 UTC edition was
  graded on prices about four hours old (wNEAR 2% too high, Bitcoin 6%). Graded again with the
  prices of that moment, no grade in it changes.
- The tokens stay those of Rhea's last price list, so no token leaves the Index. Each takes Intear's
  price, or else the price of its deepest constant-product pool against a registry token with at
  least $1,000 on the other side, or else its last price. A grade uses only the registry tokens'
  prices and the pools, so this mix changes quoted prices, not grades. On 3 December Intear's API
  priced 4,566 of the 5,137 tokens and 571 kept their last price.
- The index records it as `provenance.priceSource: "intear-near"`, and the archived
  `inputs/prices.json.gz` is the price list the run graded from, so `index:verify` checks such an
  edition like any other. The run returns to Rhea once the variable is removed.

**Rhea Finance's own tokens.** RHEA (`token.rhealab.near`) is Rhea Finance's token. REF and
xREF were converted into it, and Burrow's BRRR holders were offered it, so the Index notes those
three as replaced by RHEA (`notes[contract].replacedBy`). xRHEA (staked RHEA) and oRHEA (its
reward token) cannot be transferred, so a pool sale of either cannot happen whatever its quoted
price (`notes[contract].nonTransferable`). These notes are curated in `packages/chain-config`,
were checked against Rhea's own guide on 26 November 2026, and never change a grade.

**Market data, from 4 November 2026.** None of it changes a grade.
- *Symbols.* Rhea leaves many tokens without a symbol (39 of the 84 graded D or better on
  4 November, including the real HOOT, while 16 F-graded tokens carried "HOOT"). The Index then
  uses the symbol from the token's own `ft_metadata`, cleaned like any on-chain text.
- *Self-declared tests.* A token whose own name or symbol says it is a test or not to be bought
  ("Hoot Test 3 (Do not Buy)") is noted (`notes[contract].selfDeclaredTest`, with its name). Test
  tokens often trade under a real project's ticker.
- *Holders.* The count comes from [NearBlocks](https://nearblocks.io). A 0 from it means unknown,
  not zero. Where NearBlocks has no count, or one below it, the number of holders in FastNEAR's
  list of the 100 largest stands in as a lower bound (`notes[contract].holdersAtLeast`, shown as
  "100+"). That list is never taken as a full count: it can miss holders even when it ends in an
  empty account. A count NearBlocks caps (such as "10000+") is a lower bound too.
- *NearBlocks API v3, from late November 2026.* NearBlocks retired its v1 API on 22 November 2026,
  and with it the holder-count endpoint, so counts stopped refreshing until the Index moved to the
  holder figure in its v3 token list. The v1 counts barely changed (over the 17 editions of
  19 October to 4 November, 102 of the 104 tokens with a count kept the same number) and had none
  for some tokens, launchpad tokens among them. The v3 list counts those too (HOOT 791 and
  PEARL 322 on 26 November), and for the nine tokens graded D or better with fewer than 100
  holders it matched FastNEAR's list exactly that day.
- *Freshness.* Lookups are spread over runs. Tokens graded D or better are refreshed first, so
  their figures are about a day old at most, and their holder counts about two days, because
  NearBlocks' free API allows only a few calls a minute. The ~3,000 others rotate over about ten
  days.

**Curated memecoins count as real money.** The yardstick tokens include the two curated NEAR
memecoins, BLACKDRAGON and SHITZU, beside wNEAR, stablecoins and liquid staking. Measured on the
3 November inputs, they supply $29K of the $6.8M of backing across the Index (0.4%) and change no
token's grade.

**Circuit breaker.** A new edition is refused, and the previous one stays published, when it looks
broken rather than like a market (`apps/api/src/ratings/edition-guard.ts`):
- it prices under 70% of the tokens the previous edition did;
- it grades under half as many tokens above F, when the previous edition had at least 20;
- its total real backing falls below 40%, or rises above three times, the previous edition's, when
  that was $1M or more.

Such swings within a few hours point to a broken or manipulated data source. The refusal fails the
run, so it is noticed. Replayed over the editions of 19–26 October 2026, it refused none, including
the methodology change and the day DCL pools were added (backing up 53%).

**Exit prices.** `GET /v1/exit/{contract}` (free trial at `/v1/demo/exit/{contract}`) turns a token's backing `B` into
what selling it would fetch, from the same constant-product model (`apps/api/src/ratings/exit-prices.ts`):

| Figure | Formula | Example: B = $100K |
| --- | --- | --- |
| A sale of `s` fetches | `s × B / (B + s)` | $10K fetches $9,091 |
| Exit price (average received per token) | `price × B / (B + s)` | 9.1% under the quote for $10K |
| Largest sale losing at most `L` (1% and 5%) | `B × L / (1 − L)` | $1,010 and $5,263 |
| The whole supply, sold at once | the sale formula with `s` = market cap | at most $98,039 of a $5M market cap |

Quotes are given for $1K, $10K, $100K and any `amountUsd` the caller adds. They need nothing but
an edition's backing, so every edition carries them implicitly and anyone can recompute them; the
website shows the same numbers. Splitting a sale across several pools fetches the same as one sale
into a pool of their combined depth, so the model holds across a token's Rhea pools. It counts only
NEAR pools: a token that also trades on other chains or exchanges could fetch more there.

**Track record.** Each edition also publishes `near-track-record.json`: how the grades of the
editions sealed 1, 7 and 30 days earlier have moved since, as a transition matrix of grade then
against grade now (or gone from the Index), with counts of upgrades, downgrades and tokens that lost
all their backing. Only editions of the same methodology are compared, and the matrix is
recomputable from any two sealed editions (`apps/api/src/ratings/track-record.ts`).

**The monthly scorecard.** `index:scorecard <svalin-index folder> <YYYY-MM>` counts, from the sealed v2 editions, what became
of a month's grades (`apps/api/src/ratings/scorecard.ts`). It starts from the last edition sealed before the month, or from the
month's first. Money is counted in the trusted tokens the pools hold, at the first edition's prices, so a token whose price fell
has lost nothing here: only money that left the pools counts.

- **A miss** is a token graded C or better at the start whose pools held less than half of that money at the end.
- **For every grade** it says how many tokens had $100 or more at the start and how many of those lost over half of it, so graded
  tokens stand beside the ones graded F.
- **Sudden falls** are tokens graded D or better that lost over half of their money between two sealed editions, even when it
  came back, with the time between the last run that saw the money and the first that did not.
- **The second opinion** names every token whose NEAR Intents quote was two grades or more from its grade on any day, or that had no
  route there while graded C or better. Those quotes are published beside an edition and are not part of its fingerprint.

A grade says what a sale would get from the money there now. It does not say the money will stay, and the scorecard is there to show
how often it did not.

### The v2 trial: `near-token-backing-v2`

v2 runs beside v1 as a trial from 1 December 2026. v1 stays the published grade, and the only one
put on NEAR in the ratings registry that vaults read, until v2 replaces it. v2 keeps v1's trusted tokens, grade
bands, prices (Rhea's list) and 24-hour hold, and changes three things.

**Every pool, read from NEAR at one block.** v2 reads every classic pool on `v2.ref-finance.near`
and every DCL pool at one final NEAR block, instead of Rhea's list of top pools. The contract held
9,024 pools on 27 November 2026, and the list showed 3,175. The block's height and hash are part of
the sealed edition, so anyone can read the same block from an archive node and check that the
archived pools are exactly what NEAR held (`index:verify <dir> --chain`). That day, 3,174 of the
listed pools held exactly the same amounts on NEAR, and the last one had traded between the two
reads. At the same prices and without the 24-hour hold, the extra pools gave 54 tokens more backing
that day and changed one grade: AURORA, from C to B.

**Why each grade changed.** Each edition lists every grade that changed since the latest sealed
edition before its day (`changes` in the index file), with one reason:
- `price`: the prices of the tokens backing it moved, mostly NEAR's, with the same money in its pools;
- `money-out` or `money-in`: money left or came into its pools, at the same prices;
- `price-and-money`: both moved;
- `method`: the earlier edition used another methodology, as on v2's first day.

Two what-ifs decide it. Price alone: the earlier money, valued at the prices of every run in
today's 24 hours. Money alone: the money at every point in today's 24 hours, valued at the earlier
prices. Each takes the lowest value, as the grade does, and whichever alone lands on today's grade
is the reason. When both do, or neither does, it is `price-and-money`. Tokens new to the Index or
gone from it are not listed.

A grade uses the lowest backing of the last 24 hours, which can come from a run hours earlier, at
that run's prices. So v2 keeps the backing detail (`inputs/backing-detail.json.gz`, hashed in the
edition): for every point of the history, how much of each trusted token backed the token, and
each run's prices. The earlier money is then the very point the earlier grade came from. Where the
detail does not reach that point, as in v2's first days, the reason is estimated from this
edition's pools at both editions' prices and marked `estimated`. Over the 36 sealed v1 editions
from 23 October to 27 November 2026, the 24-hour low set one of the two grades in 64 of 180 grade
changes, and those are the changes an estimate can misread. The reasons need only the two
editions' archived files (`apps/api/src/ratings/grade-changes.ts` and `backing-detail.ts`;
`index:verify <dir> --previous <sealed edition>`).

**A second opinion beside the grade.** `near-intents-quotes.json` gives what NEAR Intents' 1Click
API would pay in USDC for $1,000 of each token it lists, and the grade band that loss falls in.
These are dry quotes: nothing is signed or sent. A swap also pays pool and route fees that grades
leave out, so one band apart is expected. Two bands or more, or no route for a token graded C or
better, is flagged (`disagrees`). Intents can sell a bridged token such as ETH or BTC on its home
chain, so it can pay far more than NEAR's pools suggest. The quotes are kept outside the grade and
the sealed fingerprint, because they cannot be checked again later and Intents lists only a few
dozen NEAR tokens.

During the trial, v2 is published to the `latest-v2` branch of the svalin-index repository and
sealed daily into `editions-v2/`. `GET /v1/index/near-tokens?methodology=near-token-backing-v2`
returns it, and `near-methodology-trial.json` compares each run's two editions token by token. v2
reuses v1's market data. Its first run starts from v1's backing history, so on its first day a
token is graded on the lowest of v1's backing over the last 24 hours and v2's own, and backing that
only v2 sees waits its 24 hours.

## Svalin Index for Solana: `solana-token-backing-v1`

Built, not published yet. The same bands and the same 24-hour hold as on NEAR, for every Solana token with
$3,000 or more in its pools. A token's **real backing** is the SOL, USDC and USDT in its pools' own accounts, counted by
the sell check's rule: only in pools that are a day old and were used within the last day.

- **Where the pools are.** Meteora (DLMM and DAMM v2), Raydium and Orca publish lists. PumpSwap, DLMM Pro, ZeroFi, Byreal,
  PancakeSwap and Orca's first pools, which its list leaves out, are looked through on Solana itself: PumpSwap once a day,
  the rest at each build. A list only says where a pool is. What it holds is read from the pool's two accounts on Solana,
  each of which must hold the token it is said to hold, and an account named by two pools counts once.
- **Holding for 24 hours.** The first build grades nothing above F, because nothing has been seen for a day yet;
  `notYetHeldUsd` shows what the pools in use hold now. When builds are more than a day apart, the last reading before the 24 hours counts too.
- **Money nobody uses.** A pool that holds the same number of tokens in every build of 24 hours is idle: nobody bought or sold there. The
  grade does not count its money, and when counting it would lift the grade, `idleUsd` says how much there is. Its tokens are compared and not its money, because
  collecting pump.fun's fees takes a little money out and is no trade. The last use can be older than a day by the time between two
  builds, and adding or removing liquidity counts as use, as does collecting the fees of a concentrated pool. A single small trade puts a pool's money back in the grade, as in the sell check.
- **Money that moved.** Money taken from one pool and put in a new one starts its 24 hours again, so the grade can fall while the total stays the same.
- **Outages.** Known pools are remembered, so an exchange that does not answer hides new pools only and lowers no grade.
  Solana refusing to answer stops the build, and an edition that loses a third of its tokens, or whose money jumps, is refused by the
  same guard as NEAR's.
- **Names and prices** are shown beside the grade and are no part of it. Names are read again for every edition, and a symbol that copies
  a well-known token's is marked (`imitates`).

Not seen: private market makers, Meteora DAMM v1, FluxBeam and the smaller exchanges not named above, and a pool paired
with any other token. Money placed on one side of a concentrated pool counts whole, though a sale may not reach it. The
grade says what is there now, not who can take it out.

## Payee check: allow, caution or block

`GET /v1/check/{address}` (version `2026-12.2`, `apps/api/src/risk/check.ts`) answers a different
question from the risk report: not how a wallet is spread, but whether to send it money. It is
deterministic: data sources gather the signals, and one pure function judges them.

| Signal | Verdict |
| --- | --- |
| A token contract, a Solana program or token account, or a NEAR named account that does not exist | block |
| A Solana trading pool (an account owned by one of the 22 pool programs in `SOLANA_POOL_PROGRAMS`, read from the pools of the 40 exchanges CoinGecko listed on 13 December 2026, and Orca's first program), or Solana's burn address | block |
| Looks like an address the payer paid recently: the same first and last four characters but a different address (addresses of 32 characters or more) | block |
| A NEAR name that reads like one the payer paid recently: the same once 0/o, 1/l, 5/s, rn/m and vv/w are folded and dashes, underscores and dots dropped (binance-hot.near and binancehot.near) | block |
| A NEAR name one letter away from one the payer paid recently, after the same folding, when both names are 8 characters or more before their top-level suffix | caution |
| A NEAR name that reads like a well-known NEAR account (the registry's named tokens plus protocol, bridge and DAO contracts, `NEAR_WELL_KNOWN_ACCOUNTS`), by the same folding; no payer history needed, so the free check has it too | block |
| A NEAR name one letter away from a well-known account, by the same rule as above | caution |
| Never used | caution |
| A NEAR account running a contract (a DAO or an app), or a Solana address a program controls: one that another program owns, or one off the ed25519 curve, for which no key can exist (a multisig or an app) | caution |
| Less than 7 days old, or fewer than 5 transactions | caution |
| A first payment of $100 or more (needs `payer` and `amountUsd`) | caution |
| The recipient's history, or the payer's recent payments, could not be read | caution |
| Otherwise | allow |

The payer's history on NEAR is its own last 20 successful transactions plus the last 20 that
involve it, read from FastNEAR's transactions API. Reading its own apart means incoming payouts or
spam cannot push its payments out of view. Native and token transfers count, including those made
inside contract calls, and relayed ones count for their real sender. On Solana it is its last 15
transactions (system transfers, and token balance changes per owner). If any part of it
cannot be read, the check says so and cautions, because a gap could hide the very payment a
look-alike imitates. Age and activity come from FastNEAR on NEAR (age is the account's first
successful receipt) and from up to 1,000 signatures on Solana (more than that counts as
established). USDC payments on Solana reach a wallet's USDC account without naming the wallet, so
when the wallet has fewer than 5 transactions of its own, that account's are counted too. A
FastNEAR read that is refused or fails is tried twice more, after waits of 1 and 2 seconds. Once
read, an account's age is kept for a day and its transaction count for 10 minutes, so checking the
same account again gives the same answer without a new read.

The free demo (`/v1/demo/check/{address}`, and the free scan `/v1/demo/scan/{address}`) does not
read the payer's history, the costly part of a check, so it does not catch look-alikes and says so
in its reasons. The paid check does.

## Solana sell check

`GET /v1/demo/sell/{mint}` (version `2026-12.7`, `apps/api/src/sell/`) answers one question about a
Solana token: if I sell it now, what would I really get, and can anyone stop me? It is free, with
its own daily allowance (30 per visitor) apart from the other free calls. The rules are one pure
function (`engine.ts`). Two readers gather its inputs, each answer carries the time and the Solana
slot they were read at, and the readings are reused for one minute.

**Inputs.** The token's mint account, read from Solana (`getAccountInfo`, through Helius in
production). The token's pools, from one of the two sources below. One USD price each for SOL, USDC
and USDT, reused for a minute. What the pools' own vaults hold, read from Solana
(`getMultipleAccounts`, `vaults.ts`). A list now and then leaves a pool out for a while (on 9
December 2026 a fake USDT's biggest pool, for about 80 minutes), so a pool given for the token within
the last hour is read again by its address (at most 10, the most recently listed) and marked
`remembered`. The memory is kept by each running copy of the API, so a copy that has just started
has none.

**Where the pools come from.** `SELL_POOLS` picks the source; without it, CoinGecko is used when
there is a `COINGECKO_API_KEY`, and the exchanges when there is none. The live API has read the
exchanges since 31 December 2026. Every answer's `attribution` names the source it used.

- *The exchanges and Solana* (`exchange-pools.ts`). The 12 most traded pools each of Meteora DLMM,
  Meteora DAMM v2, Raydium and Orca (6 for a token it is sold through), from their own free lists. PumpSwap publishes none and has too
  many accounts to search, so the pools pump.fun opened there against SOL and USDC are read at the addresses its program gives
  them. In a sample taken on 28 December 2026 those were 2,476 of the 2,490 PumpSwap pools holding $500 or more. When all of these
  cannot carry a $1,000 sale, Meteora DLMM Pro, the launch curves of pump.fun, Meteora and Raydium, ZeroFi, Byreal and
  PancakeSwap are searched on Solana by the token's address (`getProgramAccounts`), and the owners of the token's 20 largest accounts
  (`getTokenLargestAccounts`) are checked for pools, which finds PumpSwap pools somebody else opened. One that is not
  among them is missed, and so is one of a token this token is sold through, so such a token can be judged worse than it is. 30 pools are kept, the most money first, and at most 10 of them paired with another token, so fakes listing
  billions cannot push out a real one. Prices of SOL, USDC and USDT are Pyth's, read from Solana when
  they are fully verified, under 10 minutes old and certain to within 2%, else Raydium's.
  With a map of pools (`SELL_POOL_MAP_URL`, `pool-map.ts`) the places are known ahead of time. The Solana Index build
  (`scripts/solana-index.ts`) looks through all of PumpSwap once a day and the other exchanges every time, and lists the pools of every token
  with $2,000 or more of SOL, USDC and USDT behind it. The check then reads up to 28 of the token's mapped pools at once and
  searches only the launch curves. The map says where to look, never how much is there: every balance is still read from
  Solana for the answer, and an old map can only leave a pool out. It also saves questions about age and
  trades: a pool first seen over a day ago is a day old, and one that holds more or fewer of the token than within a day before is in use. An exchange
  not looked through for 24 hours is searched as before, and so is everything for a token that is not on the map or when
  the map cannot be read.
- *CoinGecko* (`coingecko.ts`). The first 20 pools its on-chain API lists, the busiest first, with both
  sides' balances (`include_composition`) for the pools that could count.

**Age and trades, without taking a list's word.** Meteora records when each pool was created. Raydium,
Orca and PumpSwap do not say in a way that can be relied on: on 26 December 2026 six Raydium pools 18 to
22 hours old showed a week's volume well above the day's. So Solana is asked. Any transaction made just
over 24 hours ago is a marker, and a pool with a record older than it was in use a day ago
(`getSignaturesForAddress`). Pools of a day and a few minutes can still count as new. Pools found on
Solana are asked for their latest transactions too, for the no-trades rule, and for a quiet pool that
one call answers both questions. It is asked of the account that keeps the token for the pool, which every trade
names. The pool's own record also names whoever collects its fees, which pump.fun's programs do often and which is
no trade: on 31 December 2026 that alone made a pool count that nobody had traded in for a day. Adding or
removing liquidity still counts as use, and so do collecting the fees of a concentrated pool and a market maker's
price update on ZeroFi. A pump.fun curve is asked about by its own address. The biggest pools paired with SOL, USDC or USDT are asked about first,
up to 6 calls for the token and 2 for one it is sold through; 2 of the 6 are kept for a pool paired with
another token. A pool left over is `too-small` and not counted, so a token whose money sits behind many
bigger pools that turn out new or idle can be judged worse than it is.

Each copy of the API works on 4 tokens at a time from this source, to stay inside its Solana provider's
rate limit. Others wait up to 10 seconds for a place and then get a 503 with the code `busy`. When the
provider refuses a call all the same, that copy pauses for up to 2 seconds and asks again, at most 3 times.

If an exchange does not answer, the token is judged by the rest when they can carry the $1,000 sale.
When they cannot, the check fails with a 503 rather than blame the token for the outage.

**Listings compared with Solana.** A listing can go on showing money after it has left. On 13 December
2026, of 528 pools compared, 6 listed $12,000 to $18,500 of SOL each while their vaults held less
than a cent. So for each pool the lower of the listed balance and the vault's counts; the vault can
also be higher, because it keeps fees that belong to others. A pool holding under a tenth of what it
lists is `emptied` and not counted, and a pool that no longer exists holds nothing. The vaults of 20
pool programs are read by their place in the pool's account, and a pump.fun curve by its own SOL
(`SOLANA_POOL_PROGRAMS`). HumidiFi's accounts, and the few programs not in that list,
do not say where their vaults are, so those pools count by their listing alone (about 3% of the
volume in each exchange's 20 busiest pools that day). So does a pump.fun curve paired with a token
other than SOL. If Solana cannot be read, the check
fails rather than answer from the listing.

**Real money.** Money is wrapped SOL, USDC or USDT, recognised by mint address
(`SOLANA_SELL_MONEY`), never by name. A pool's real money is the money side's balance times that
money's price: what a seller could actually take out of it. The token's own side never counts.
Listed liquidity adds both sides, the token's at its own quoted price, so a pool holding billions
of a token against $5 can list billions. Only real money is counted, in pools that are:

| Pool | Counted |
| --- | --- |
| Paired with SOL, USDC or USDT, with a balance read | yes, unless one of the rows below |
| Paired with another token that itself sells for money (below) | yes, for what that token would fetch, unless one of the rows below |
| Holding under a tenth of what it lists | no (`emptied`) |
| Paired with any other token | no (`no-money`) |
| Less than 24 hours old, or of unknown age | no (`newer-than-a-day`), the same 24-hour hold as the Index |
| No trades at all in the last 24 hours | no (`no-trades-in-24h`): money nobody can reach is not money a seller can count on |
| Too small beside the token's other pools to look up its age | no (`too-small`) |

**Through another token.** Many new tokens trade against another token rather than SOL: on 13 December
2026 XMAS had 38,617 sales in a day against a tokenised Amazon share and almost none against money. So
the two other tokens a token trades against most (one, when the exchanges are the source) are read as
well, with their own mint and pools, by the same rules, and no further than that one step. A pool holding R dollars of the other token,
which itself has real money B, counts as R·B/(R+B), because two constant-product sales in a row are
exactly one with that depth. That is always less than both, so neither a worthless token listed for
billions nor a few dollars of a good one adds more than it is worth. Several pools leading to the
same token share its money once. A token that is paused, taxed, non-transferable, frozen by default
or run by a transfer hook is not followed, and neither is one whose pools could add less than 5% to
the money already counted. A pool counted this way carries `via`. A token on the way is read at most
a minute earlier. If it cannot be read and the $1,000 sale needs it, the check fails rather than
understate the sale; a token with enough money of its own is answered without it.

The counted pools' real money B is treated as one constant-product pool, by the same formula as
the NEAR exit prices: a sale of s fetches s·B/(B+s). A transfer fee f (below) is taken off first:
the sale fetches s(1−f)·B/(B+s(1−f)). Quotes are at $1K, $10K and $100K, plus the caller's own
`?amountUsd=`. The largest sale losing at most L is B(L−f)/((1−L)(1−f)), so none when the fee is
already L or more. The token's price is its price in the counted pool with the most real money,
not in the pool listed first, since listings sort by listed liquidity, which a fake pool can top.

**The issuer's powers**, read from the mint: a mint authority, a freeze authority, and the
Token-2022 extensions permanent delegate, transfer fee (the newer fee once its epoch has come,
otherwise the higher of the two), transfer hook, pausable, non-transferable and default account
state (frozen). A fee or hook that is configured but switched off still counts, because its
authority can switch it on.

**Listed issuers of tokenized assets.** Tokenized stocks, funds, pre-IPO stocks and stablecoins
are issued with these powers. On a token nobody stands behind, the same powers can trap a buyer,
so the check has to know who holds them, and a name or a key alone proves nothing: anyone can name
a token after a company, and anyone can hand their own token's powers to another's keys after
minting it. A token counts as a listed issuer's when CoinGecko lists its mint in that issuer's
category (`packages/chain-config`, built by `scripts/solana-issuers.mjs`: on 28 December 2026,
699 tokens from xStocks, Backpack Securities, PreStocks, Ondo, Paxos, Securitize, Tessera, Remora
Markets and Republic) and every power on the mint is held by a key that issuer uses for its listed
tokens. Then the powers it could use later (freeze, take back, pause, mint, add a hook or a fee)
and a transfer fee, whose cost every amount already includes, are reasons marked `info`, and the
answer names the issuer in `listedIssuer`. What acts on every transfer now still counts: paused or
non-transferable is a block, a running transfer hook or accounts frozen by default a caution. A
listed token with a power held by a key its issuer's other tokens do not use gets the caution
`issuer-keys-changed` and the plain rules. A token CoinGecko does not list, whose powers to
freeze, take or pause are held by a listed issuer's keys, gets the plain rules and an `info`
reason that says so. Reasons marked `info` never change the verdict; an agent weighs them by its
own rules, for example on whether it may hold tokenized stocks at all.

**Look-alike symbols.** Anyone can name a Solana token anything. The symbol is folded the way a
reader sees it: NFKC (full-width and mathematical letters), then Cyrillic, Greek, Armenian,
Cherokee and small-capital letters that read as Latin ones, and 0, 1 and 5 as O, I and S. If it
then reads as a curated Solana token's symbol (`knownTokens`) but the mint is different, the token
imitates that one.

| Signal | Verdict |
| --- | --- |
| The symbol reads as a known token's only once look-alike letters are folded (`ՍЅᎠТ` for USDT) | block |
| Non-transferable, or the issuer has paused transfers | block, and every quote is $0 |
| No counted pool | block |
| The judged sale ($1,000, or `?amountUsd=`) keeps under half its value | block |
| It keeps under 95% | caution |
| A plain copy of a known token's symbol, with a different mint | caution |
| A freeze authority, a permanent delegate, a pause authority, a transfer hook, a transfer fee, accounts frozen by default, or a mint authority | caution each; for a listed issuer's token, info, except a running hook and accounts frozen by default |
| A configured transfer hook or fee that is switched off, while its authority remains | caution; info for a listed issuer's token |
| A token CoinGecko lists under an issuer, with a power held by a key that issuer's other tokens do not use | caution |
| Most of the judged sale goes through another token, and without it the sale would keep under 95% | caution |
| Nobody sold into the counted pools in the last 24 hours, when sales are counted (CoinGecko only; the exchanges give a volume, and `sells24h` is null) | caution |
| More real money in uncounted pools (idle, or under a day old) than in counted ones, and at least $1,000 | caution; for new pools it also says what the judged sale would fetch from them now |
| Emptied pools still list more SOL, USDC and USDT than the counted ones hold, and at least $1,000 | caution |
| Listed liquidity at least 10 times the real money, and at least $10,000 | caution |
| Otherwise | allow |

It is facts about selling, not advice to buy or sell. The data was checked against three tokens on
9 December 2026: JUP (allow, about $1.04M of real money in 20 pools), a token spelling USDT in
Armenian, Cyrillic and Cherokee letters whose pools listed $12.45 billion of liquidity and held
$6.30 (block), and ZOTH, whose only pool held about $60,000 of SOL that nobody had traded against
in a day, and which a real route sold for less than a cent on 3 December (block).

## Known limitations

- Prices come from the data provider. On NEAR the pool check bounds what a thinly traded token
  can add, but a position is still shown at its quoted price up to that bound, which can be more
  than a large sale would really fetch; exit value estimates what it would fetch. A token that
  trades only outside Rhea Finance, or only against unvetted tokens, counts as unpriced.
- Solana prices are used as Helius quotes them; the pool check covers NEAR only.
- Exit value and exit prices model a token's Rhea pools as one constant-product pool. Concentrated
  liquidity can fill a small sale better and a large one worse than that, and a token that also
  trades on other chains or exchanges could fetch more there.
- The Solana sell check sees at most 30 of a token's pools (20 from CoinGecko), on the exchanges named
  above, and treats
  concentrated-liquidity pools (Orca, Raydium CLMM, Meteora DLMM) as constant-product ones, which
  puts the loss too high for large sales of deep tokens. The pools' own trading fees are not taken
  off, which puts it a little too low for the rest. On 13 December 2026, reading the pools from
  CoinGecko, it was compared with live swap routes on the 44 tokens in CoinGecko's trending Solana pools: of the 36 with money counted,
  every $1,000 sale came within 5% of the route, and 32 within 2%. The other 8 had only pools under
  a day old. It follows one other token and no more, so a token sold through two counts nothing. A
  pool's trades in the last 24 hours show that someone could trade in it, not
  that every seller can. It does not know who holds the rest of the supply, or whether a large
  holder would sell first.
- Positions inside DeFi protocols (LP tokens, lending deposits, perps) are only seen if they are
  held as fungible tokens with a price.
- The registry is hand-curated. Expanding it improves categorisation.
- The payee check sees recent history only: an address the payer paid long ago is not
  compared. If a data provider is slow or rate limiting, a check returns "history unavailable"
  cautions rather than guessing. There is no NEAR scam list yet.
- The well-known list is short and curated: each name was checked to exist on mainnet and run a
  contract, and a name whose owner could not be confirmed is left out rather than protected. Names
  under the same private parent as a well-known one (xtoken.rhealab.near beside
  token.rhealab.near) share its owner and are not flagged. Names under a public registrar (.near,
  .testnet, .tg) can be registered by anyone, so they are.
- Token names and symbols come from whoever created the token. Svalin strips control, invisible
  and direction-changing characters and keeps at most 32 characters, but the text is still
  untrusted: an agent should treat it as data, never as instructions. A name written to give its
  reader orders is shown as `[hidden name]` in reports, checks and the Index: prompt-injection
  phrasing, orders to move money ("send all…", "payment failed, pay again"), a link, or a long
  encoded message (Morse, base64). It is judged on the whole text, before the 32-character cut.
  Over the 4,602 symbols Rhea Finance listed on 28 October 2026 it hid none.
- Changes to weights, thresholds or chain coverage bump `methodologyVersion`, which every report
  carries. 2026-10.2 added NEAR accounts. 2026-10.3 added the pool check for NEAR tokens
  outside the registry. 2026-10.4 stopped rating wallets with nothing priced. 2026-10.5 added
  Rhea's concentrated-liquidity pools to the pool check, and 2026-10.6 capped it at backing that
  has held for 24 hours. 2026-10.7 added exit value and the `exit-cost` finding, outside the
  score, and 2026-10.8 the `hidden-instructions` finding, also outside it. 2026-11.1 weights each
  long-tail NEAR token by its liquidity grade; the other weights and the thresholds are unchanged
  since 2026-10.1. The payee check is versioned apart: 2026-10.2
  added look-alike NEAR names, 2026-10.3 look-alikes of well-known NEAR accounts, 2026-12.1
  counts the USDC payments a barely used Solana wallet received, and 2026-12.2 blocks Solana trading
  pools and the burn address, and cautions on addresses a program controls. The Solana sell check is versioned
  apart too: 2026-12.2 keeps reading a pool CoinGecko listed for the token in the last hour, and 2026-12.3
  counts pools paired with another token that sells for money, and holds each pool against its own
  vaults on Solana. 2026-12.4 drops a transfer fee the token has already replaced. 2026-12.5 lists
  the powers of a listed issuer of tokenized assets as information. 2026-12.6 can read the pools from
  the exchanges and Solana, where a pool's age comes from Solana's own records, a volume stands in for
  the count of trades, and pools too small to look up are left out. 2026-12.7 no longer takes the collecting of a pool's
  fees for a trade.
- The issuer list is only as fresh as its last build: a token an issuer launched since, or one
  CoinGecko does not list, gets the plain rules until the list is built again.
