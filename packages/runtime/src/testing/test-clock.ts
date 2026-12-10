// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Clock } from '../driver/index.js';

export interface TestClock extends Clock {
  /** Moves time forward, firing due timers in order and letting their continuations run. */
  advance(ms: number): Promise<void>;
}

const turn = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

/** A manual clock: nothing happens until `advance` is called. */
export function testClock(start = 0): TestClock {
  let t = start;
  let timers: Array<{ at: number; fire: (ok: boolean) => void }> = [];
  return {
    now: () => t,
    sleep: (ms, signal) => new Promise<boolean>((resolve) => {
      if (signal?.aborted) return resolve(false);
      const timer = { at: t + ms, fire: resolve };
      timers.push(timer);
      signal?.addEventListener('abort', () => { timers = timers.filter((x) => x !== timer); resolve(false); }, { once: true });
    }),
    async advance(ms) {
      const end = t + ms;
      await turn();
      for (;;) {
        const due = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        timers = timers.filter((x) => x !== due);
        t = Math.max(t, due.at);
        due.fire(true);
        await turn();
      }
      t = end;
      await turn();
    },
  };
}
