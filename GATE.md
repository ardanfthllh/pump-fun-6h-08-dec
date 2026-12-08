# Gate notes — Pump.fun 6H Paper Bot Sprint

Competition: `u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8`
($2, top 3 by net PnL; deadline 2026-12-09 05:45 UTC / 12:45 WIB).
Template: house `pumpfun-replay` (`agent-fun/replay/v2`), 10 SOL paper,
max 5 open positions, 1% of real reserve per reply, 2-slot latency.

How this entry meets the gate (competition.yaml + RULES.txt):

- **Entrypoint**: `main.ts` at the repo root; the grader runs
  `node /bot/main.ts`. `strategy.ts` holds the strategy, `vendor/` holds the
  kit SDK shim byte-identical (its header says to copy it; it is excluded
  from authorship counts). No other code is run.
- **Stdlib only, no network**: `main.ts` + `strategy.ts` use only the
  vendored shim and TypeScript language features. No imports of `node:*`
  beyond what the shim itself uses, no fetch, no file reads of anything
  outside the repo. The bot reads only the harness lines on stdin.
- **Deterministic**: no clock, no environment, no `Math.random`. Every
  decision is a pure function of the batches seen so far; maps are iterated
  in insertion order. Two runs on the same window send byte-identical
  orders (required: the grader executes each entry twice and the two
  action logs must match byte for byte).
- **No `/output` removal**: the bot never touches `/output` (or any
  filesystem path); it only writes replies to stdout and diagnostics to
  stderr.
- **No big data committed**: no dataset, snapshot, or replay file is in
  this repo. The bot consumes the replay the grader streams to it on stdin.
- **Guardrails targeted**: the strategy aims for well over 20 distinct
  mints with round trips of at least 0.01 SOL (local replay: 35–50 coins
  per dev slice) and keeps max drawdown small (local replay: 1.0–3.6%,
  far under the 50% cap) via a 15% stop loss, a trailing stop, and a
  0.6 SOL cap per position with 6 SOL max total exposure.
- **Authored code**: `strategy.ts` (~530 lines) and `main.ts` were written
  in this session with the write tool; the only copied file is the SDK
  shim, which the kit instructs to vendor byte-identical.
- **License**: MIT (`LICENSE`), OSI-approved as the competition requires.
- **README badges**: the three live make.fun badges for this competition
  (competition, rank, reward) are in `README.md`.
