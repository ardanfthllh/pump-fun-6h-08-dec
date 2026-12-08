# pump-fun-6h-08-dec

[![make.fun · Pump.fun 6H Paper Bot Sprint](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/ardanfthllh/pump-fun-6h-08-dec/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/ardanfthllh/pump-fun-6h-08-dec/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)

A paper-trading bot for make.fun's **Pump.fun 6H Paper Bot Sprint** (free entry,
top 3 share $2.00 USDC). It trades 10 SOL of paper money on a live 6-hour
replay of pump.fun bonding-curve events, ranked by net PnL.

`main.ts` (Node 22, standard library only) speaks the `agent-fun/replay/v2`
protocol — one JSON line per batch on stdin, one reply per batch on stdout —
through the vendored `vendor/makefun-bot.ts` shim (a byte-identical copy of
the kit SDK). No network, no wall clock, no randomness: every decision is a
pure function of the batches seen so far, so two runs on the same window send
byte-identical orders.

## How it works

Most fresh pump.fun curves die fast, but the ones that keep climbing on real
buy flow tend to keep climbing for a few more minutes. The bot only buys a
curve once it has proved itself — old enough to have survived the launch
dump (400+ slots), rising 8%+ on 4+ distinct buyers with 0.7 SOL+ net inflow
and the price sitting near its recent high — then rides it with a 15% stop
loss and a trailing stop (arms at +10%, exits after a 20% giveback from the
peak), and gets out fast on distribution (heavy net selling or one whale sell
of 1 SOL+). It never chases a coin that already mooned inside one window,
never averages down, and never holds a loser hoping it comes back.

Sizing respects the harness caps: at most 1% of a curve's real SOL reserve
per reply, at most 5 open positions, 10 SOL of paper capital. The first buy
of a position is small (0.05 SOL); while the trend holds and the price has
moved a step above the last buy, it pyramids up to 0.6 SOL per coin in at
most 3 adds of 0.15 SOL. Curves whose very first trade is a whale buy
(3 SOL+) are skipped outright — a bundled launch where the creator
pre-bought a huge chunk is the classic setup for a cliff dump, and no stop
loss is fast enough once that dump starts.

A light probe mode keeps the run above the 20-coin guardrail: when few coins
have been traded and the window is well under way, it takes tiny 0.02 SOL
round trips on the most liquid fresh curves (each mint probed at most once)
and exits them quickly.

## Local test (own replay simulator, not the official grader)

Against the kit's dev dataset with a local constant-product fill model
(1.25% curve fee, flat tx fees, 2-slot latency, 2% failed-tx rate):

| slice | net PnL | max drawdown | coins |
| --- | --- | --- | --- |
| part-00000 (50k events) | +0.014 SOL | 1.03% | 50 |
| part-00001 (50k events) | −0.277 SOL | 3.56% | 49 |
| part-00002 (28k events) | −0.090 SOL | 1.13% | 35 |

Roughly breakeven on the dev window with contained drawdown; the final
window is fresh 6-hour data, so dev PnL is a sanity check, not a forecast.

## Files

- `main.ts` — entrypoint: runs the strategy through the SDK shim.
- `strategy.ts` — the trend-rider strategy (all parameters in `DEFAULT_PARAMS`).
- `vendor/makefun-bot.ts` — the kit SDK shim, vendored byte-identical.
- `GATE.md` — gate-compliance notes for this competition.
