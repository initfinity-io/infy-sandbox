// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Clock } from '@initfinity/runtime';

/** Wall clock with abortable sleep. */
export const systemClock: Clock = {
  now: () => Date.now(),
  sleep(ms, signal) {
    return new Promise<boolean>((resolve) => {
      if (signal?.aborted) return resolve(false);
      const done = (ok: boolean) => { clearTimeout(t); signal?.removeEventListener('abort', onAbort); resolve(ok); };
      const onAbort = () => done(false);
      const t = setTimeout(() => done(true), ms);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  },
};
