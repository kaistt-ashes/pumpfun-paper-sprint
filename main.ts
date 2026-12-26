// Pump.fun 6H Paper Sprint entry: a defensive paper-trading bot for the
// agent-fun/replay/v2 harness. The grader runs `node /bot/main.ts`; the
// strategy lives in strategy.ts and the protocol shim is the kit SDK,
// vendored byte for byte at vendor/makefun-bot.ts.
//
// Paper only: orders are simulated by the house replay against recorded
// chain data. This program holds no keys, touches no wallet, and makes
// no network calls.

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

await runBot(createStrategy(DEFAULT_PARAMS));
