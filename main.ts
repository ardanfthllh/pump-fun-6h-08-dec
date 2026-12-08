// Pump.fun 6H Paper Bot Sprint — trend-rider entry.
//
// The grader runs `node /bot/main.ts` with this directory mounted at /bot.
// The strategy lives in strategy.ts; the wire shim is the kit SDK vendored
// beside it (vendor/makefun-bot.ts, a byte-identical copy of sdk/ts).

import { runBot } from './vendor/makefun-bot.ts';
import { createPumpTrendBot } from './strategy.ts';

await runBot(createPumpTrendBot());
