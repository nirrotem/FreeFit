/**
 * The message that puts a timer on the Garmin watch. The phone sends the whole sequence once, when
 * it starts, with the moment it started; the watch works out where in it "now" is and counts by
 * itself. Nothing has to be sent every second, and a message that arrives late still shows the
 * right time.
 *
 * Kept small (it goes over Bluetooth Low Energy) and to whole numbers, short strings and arrays,
 * which is what the watch reads. `watch/source/TimerModel.mc` is the other end: change them
 * together, and bump the version if an older watch app could misread the result.
 */
export const WATCH_PROTOCOL = 1;

/** Longer names don't fit a round watch face in a readable size. */
const MAX_LABEL = 28;

const KINDS = { single: 0, work: 1, rest: 2 } as const;

export type WatchSegment = { label: string; seconds: number; kind?: keyof typeof KINDS; silentEnd?: boolean };

export type WatchTimer = {
  v: number;
  /** Start: whole seconds since 1970, and the milliseconds on top (together they overflow the watch's 32 bits). */
  at: number;
  ms: number;
  /** What the whole sequence is ("Bear Crawl"), or ''. */
  name: string;
  /** What the watch says once it is over ("Next exercise"). */
  done: string;
  /** [seconds, kind, buzz when it ends, label] in order. */
  steps: [number, number, number, string][];
};

/** No timer: also what a watch that asks is told when nothing is running (see GarminLink.kt). */
export const WATCH_STOP = { v: WATCH_PROTOCOL, stop: 1 };

function short(text: string) {
  const chars = [...text.trim()];
  return chars.length > MAX_LABEL ? `${chars.slice(0, MAX_LABEL - 1).join('').trimEnd()}…` : chars.join('');
}

export function watchTimer(segments: WatchSegment[], { startedAt, name, done }: { startedAt: number; name?: string | null; done?: string }): WatchTimer {
  return {
    v: WATCH_PROTOCOL,
    at: Math.floor(startedAt / 1000),
    ms: Math.floor(startedAt % 1000),
    name: short(name ?? ''),
    done: short(done ?? 'Time is up'),
    steps: segments
      // The watch counts in whole seconds, and a step of none would only buzz.
      .map((s): WatchTimer['steps'][number] => [Math.round(s.seconds), KINDS[s.kind ?? 'single'], s.silentEnd ? 0 : 1, short(s.label)])
      .filter(([seconds]) => seconds > 0),
  };
}
