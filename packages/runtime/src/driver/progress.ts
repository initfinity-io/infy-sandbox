// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { RunEvent } from '../events/index.js';
import type { BlobRef } from '../state/index.js';
import type { Clock } from './types.js';

/** At most this many progress events per second per activation. */
export const PROGRESS_PER_SECOND = 10;
/** Previews retained per activation. */
export const PREVIEWS_KEPT = 3;

type Info = { fraction?: number; message?: string };

/** Progress, preview and log hooks for one activation. None of them touches the reducer. */
export function createProgress(clock: Clock, signal: AbortSignal, append: (e: RunEvent) => void, activation: string, kept: { [activation: string]: BlobRef[] }, onEvict: (blob: BlobRef) => void = () => undefined) {
  const gap = 1000 / PROGRESS_PER_SECOND;
  let last = -Infinity;
  let latest: Info | undefined;
  let armed = false;
  const send = (): void => {
    if (!latest) return;
    append({ type: 'NodeProgress', activation, ...latest });
    latest = undefined;
    last = clock.now();
  };
  return {
    progress(info: Info): void {
      latest = info;
      const wait = last + gap - clock.now();
      if (wait <= 0) return send();
      if (armed) return;
      armed = true;
      void clock.sleep(wait, signal).then((ok) => { armed = false; if (ok) send(); });
    },
    preview(blob: BlobRef): void {
      append({ type: 'NodePreview', activation, blob: blob.$blob, mime: blob.mime, size: blob.size });
      const all = [...(kept[activation] ?? []), blob];
      kept[activation] = all.slice(-PREVIEWS_KEPT);
      all.slice(0, -PREVIEWS_KEPT).forEach(onEvict);
    },
    log(level: string, message: string): void { append({ type: 'LogWritten', activation, level, message }); },
    /** Sends the held value when the node ends. */
    flush: send,
  };
}
