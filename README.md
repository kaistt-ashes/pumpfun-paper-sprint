# pumpfun-paper-sprint

[![make.fun · u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899](https://make.fun/badge/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899.svg)](https://make.fun/bounty/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899)
[![rank](https://make.fun/badge/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899/kaistt-ashes/pumpfun-paper-sprint/rank.svg)](https://make.fun/bounty/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899)
[![reward](https://make.fun/badge/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899/kaistt-ashes/pumpfun-paper-sprint/reward.svg)](https://make.fun/bounty/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899)

A defensive paper-trading bot for the pump.fun bonding-curve replay
(`agent-fun/replay/v2`). Paper only: the house harness replays recorded
chain events against a simulated 10 SOL account. This program holds no
keys, touches no wallet, and makes no network calls.

## Why defensive

On the published dev window most launched coins end with their real SOL
reserve fully drained, and only a small minority ever complete their
curve. Aggressive bots that pyramid large stakes into every burst of
buying lose heavily to ordinary dump-and-die launches — the kit's own
pilot bots all finish the dev window underwater. So this bot treats
capital preservation as the first objective and profit as the second: a
few hundredths of a SOL per idea, at most 0.35 SOL of exposure in
total, at most four main positions, one entry per coin, no pyramiding.

## Strategy

Two narrow sleeves, both requiring broad-based demand in a 75-slot tape
window (at least 8 buys from 8 distinct buyers, sells a minority of
flow, no single wallet dominating, price rising and near its window
high, inflow not fading) and a creator who has never sold:

- **Ride to completion** — curves already holding 55–82 SOL of real
  reserve and still taking net inflow. Graduation (~85 SOL) force-closes
  the position at the final reserves, so the bot holds through
  completion and exits early only on stop-loss, creator sell, sharp
  flow reversal, or staleness. Stake 0.06 SOL.
- **Mature momentum, elite only** — coins at least 2,000 slots old,
  liquid, with at least 8 SOL of net inflow in the window. Stake
  0.04 SOL, profit taken quickly, no adds.

Risk rules: rug/illiquidity filters (age and reserve floors, creator
sell disqualifies and forces exit), hard exits every batch (stop-loss
20% against cost, trailing stop, take-profit, time stop, flow-reversal
and staleness exits; sells go out wide so exits fill), a drawdown brake
that halves size then halts entries far above the 50% guardrail, and
tiny 0.012 SOL probe round trips on liquid curves if the
distinct-coin pace ever lags the 20-coin guardrail.

Deterministic by construction: no clock, no randomness, no I/O —
decisions are a pure function of the batch stream, so both graded
executions produce byte-identical action logs.

## Run it

The grader runs the bot as `node /bot/main.ts` and speaks
`agent-fun/replay/v2` (one JSON line per message) on stdin/stdout:

```sh
node main.ts
```

`main.ts` is a thin entry point, `strategy.ts` holds the whole
strategy, and `vendor/makefun-bot.ts` is the kit SDK shim vendored
byte for byte. No dependencies, no build step.

## Local backtest

Replayed offline against the kit's published dev window (24 hours,
1,222 coins) with a local port of the replay engine: **+0.005 SOL net,
35 coins traded, 37 round trips, max drawdown 0.7%, no rejected
orders** — inside both guardrails (≥20 coins round-tripped, ≤50%
drawdown) with a wide margin, and identical across repeated runs.
For contrast, the kit's pilot bots finish the same window at
−9.41 SOL (momentum), −3.85 SOL (reversion), and −0.49 SOL (sniper).
Past replay performance says nothing certain about the final window;
the sizing is chosen so that being wrong is cheap.

<sub>Entered on [make.fun](https://make.fun/bounty/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899).</sub>
