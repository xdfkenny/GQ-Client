/**
 * Spoken Chinese S-wave countdown — port of the validated gq-countdown-cn
 * plugin logic (long mode):
 *
 *   100 s -> 一百 (full phrase on the first announcement), then a ding every
 *   second, a spoken number every multiple of ten (九十秒, 八十秒 ...), the
 *   final ten seconds digit by digit (十、九、…、一) and the arrival cue.
 *
 * Clips are the Di Niu Wake Up bank (assets copied from the plugin jar into
 * public/clips), played through WebAudio with a small cache.
 */

const CLIP_NAMES = [
  "0",
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "10",
  "x0",
  "x1",
  "x2",
  "x3",
  "x4",
  "x5",
  "x6",
  "x7",
  "x8",
  "x9",
  "2x",
  "3x",
  "4x",
  "5x",
  "6x",
  "7x",
  "8x",
  "9x",
  "1xx",
  "2xx",
  "second",
  "ding",
  "arrive",
  "alert",
] as const;

export type ClipName = (typeof CLIP_NAMES)[number];

/** A cue more than this late is skipped rather than heard out of time. */
const MAX_LATE_MS = 1200;

const DIGITS = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];

/**
 * What a clip says, to show the spoken words on screen next to the sound.
 * The naming was measured against the audio, not guessed:
 *   "4x" is the digit 四, "x0" is 十, "x5" is the compound 十五.
 */
export function clipToText(name: string): string {
  if (/^\d$/.test(name)) return DIGITS[Number(name)];
  if (name === "x0") return "十";
  if (/^x[1-9]$/.test(name)) return "十" + DIGITS[Number(name[1])];
  if (/^[2-9]x$/.test(name)) return DIGITS[Number(name[0])];
  if (name === "10") return "十";
  if (name === "1xx") return "一百";
  if (name === "2xx") return "二百";
  if (name === "second") return "秒";
  if (name === "ding") return "";
  if (name === "arrive") return "地震到达";
  if (name === "alert") return "警报";
  return "";
}

/** A whole phrase as the text it speaks, e.g. ["4x", "x5", "second"] -> 四十五秒. */
export function phraseText(names: string[]): string {
  return names.map(clipToText).join("");
}

/** Spanish gloss for the spoken clip phrase shown alongside the Chinese cue. */
export function phraseGlossEs(names: string[]): string {
  if (names.length === 0) return "";
  const hasAlert = names.includes("alert");
  if (names.includes("arrive")) {
    return hasAlert ? "Alerta · Llegada de onda S" : "Llegada de onda S";
  }
  const hasSecond = names.includes("second");
  let hundreds: number | null = null;
  let tensDigit: number | null = null;
  let teen: number | null = null;
  let hasTen = false;
  let single: number | null = null;

  for (const t of names) {
    if (t === "1xx") hundreds = 100;
    else if (t === "2xx") hundreds = 200;
    else if (/^[2-9]x$/.test(t)) tensDigit = Number(t[0]);
    else if (/^x[1-9]$/.test(t)) teen = Number(t[1]);
    else if (t === "x0" || t === "10") hasTen = true;
    else if (/^[0-9]$/.test(t)) single = Number(t);
  }

  let value: number | null = null;
  if (hundreds !== null) value = hundreds;
  else if (tensDigit !== null) value = tensDigit * 10 + (teen ?? 0);
  else if (teen !== null) value = 10 + teen;
  else if (hasTen) value = 10;
  else if (single !== null) value = single;

  if (value === null) return hasAlert ? "Alerta sísmica" : "";
  if (hasAlert) return `Alerta · ${value} s`;
  if (hasSecond) return `${value} segundos`;
  return String(value);
}

export class CountdownPlayer {
  /** exposed read-only so the UI can tell whether audio is ready */
  audioCtx: AudioContext | null = null;
  buffers = new Map<string, AudioBuffer>();
  /** called when a phrase actually starts playing */
  onSpeak: ((names: string[]) => void) | null = null;
  private ready: Promise<void> | null = null;
  private chain: Promise<void> = Promise.resolve();
  private masterGain: GainNode | null = null;
  /** audio-clock time at which the last scheduled phrase ends */
  private busyUntil = 0;
  /** ticks that may still be sounding, so a number can cut them */
  private ticks: AudioBufferSourceNode[] = [];
  /** non-tick spoken clips currently scheduled/playing */
  private phraseNodes: AudioBufferSourceNode[] = [];
  /** delayed visual-caption callbacks tied to scheduled audio start */
  private speakTimers: number[] = [];
  volume = 1.0;
  enabled = true;
  /** number of clips decoded and ready */
  loaded = 0;

  /** Load and decode every clip once; safe to call many times. */
  init(): Promise<void> {
    if (!this.ready) this.ready = this.load();
    return this.ready;
  }

  private async load(): Promise<void> {
    const ctx = new AudioContext();
    this.audioCtx = ctx;
    const master = ctx.createGain();
    master.gain.value = this.enabled ? this.volume : 0;
    master.connect(ctx.destination);
    this.masterGain = master;

    await Promise.all(
      CLIP_NAMES.map(async (name) => {
        try {
          const res = await fetch(`/clips/${name}.wav`);
          const data = await res.arrayBuffer();
          this.buffers.set(name, await ctx.decodeAudioData(data));
        } catch {
          // a missing clip only costs that cue
        }
      }),
    );
    this.loaded = this.buffers.size;
  }

  /** Live-update master gain and silence immediately if muted. */
  setAudioParams(volume: number, enabled: boolean): void {
    this.volume = volume;
    this.enabled = enabled;
    if (this.masterGain && this.audioCtx) {
      this.masterGain.gain.setValueAtTime(enabled ? volume : 0, this.audioCtx.currentTime);
    }
    if (!enabled) {
      this.stopAll();
    }
  }

  /** Stop all scheduled ticks, spoken phrases, and pending caption callbacks. */
  stopAll(): void {
    for (const src of this.ticks) {
      try {
        src.stop();
      } catch {
        // already finished
      }
    }
    this.ticks = [];

    for (const src of this.phraseNodes) {
      try {
        src.stop();
      } catch {
        // already finished
      }
    }
    this.phraseNodes = [];

    for (const id of this.speakTimers) {
      window.clearTimeout(id);
    }
    this.speakTimers = [];
    this.busyUntil = 0;
  }

  /**
   * Speak a phrase, at `whenMs` (a time on the same clock as Date.now()) or
   * right away. The first phrase waits for the clips to finish loading, so an
   * alert that arrives during start-up is spoken rather than dropped.
   */
  play(names: string[], whenMs?: number): void {
    if (!this.enabled || names.length === 0) return;
    this.chain = this.chain
      .then(() => this.init())
      .then(() => this.schedule(names, whenMs))
      .catch(() => undefined);
  }

  /**
   * Place a phrase on the audio clock instead of in a queue.
   *
   * A plain queue drifts: a number like 四十五秒 lasts well over a second
   * while a tick arrives every second, so the voice falls behind the real
   * countdown and the arrival cue would sound after the shaking began.
   * Here every number starts at its own instant, a tick that would talk over
   * a number is dropped, and a tick or prior phrase still sounding is cut when
   * the next number is due.
   */
  private schedule(names: string[], whenMs?: number): void {
    const ctx = this.audioCtx;
    if (!ctx || !this.enabled) return;
    // a context created before the first click starts suspended
    if (ctx.state === "suspended") ctx.resume().catch(() => undefined);

    // same clock as `whenMs` (wall-clock ms): performance.now() is not
    const nowMs = Date.now();
    let at = ctx.currentTime + 0.02;
    if (whenMs !== undefined) {
      if (nowMs - whenMs > MAX_LATE_MS) {
        // too late to be worth saying
        console.debug(`vrem-audio: dropped (late ${Math.round(nowMs - whenMs)} ms) ${phraseText(names)}`);
        return;
      }
      at = Math.max(at, ctx.currentTime + (whenMs - nowMs) / 1000);
    }
    const isTick = names.length === 1 && names[0] === "ding";
    if (isTick && at < this.busyUntil) {
      console.debug("vrem-audio: tick skipped (a number is still sounding)");
      return;
    }
    const delayMs = Math.max(0, (at - ctx.currentTime) * 1000);
    console.debug(`vrem-audio: ${phraseText(names) || "tick"} starts in ${Math.round(delayMs)} ms`);

    if (!isTick) {
      for (const src of this.ticks) {
        try {
          src.stop(at);
        } catch {
          // already finished
        }
      }
      this.ticks = [];

      for (const src of this.phraseNodes) {
        try {
          src.stop(at);
        } catch {
          // already finished
        }
      }
      this.phraseNodes = [];
    }

    if (delayMs <= 35) {
      this.onSpeak?.(names);
    } else {
      const timerId = window.setTimeout(() => {
        this.speakTimers = this.speakTimers.filter((id) => id !== timerId);
        if (this.enabled) this.onSpeak?.(names);
      }, delayMs);
      this.speakTimers.push(timerId);
    }

    const dest = this.masterGain ?? ctx.destination;
    let cursor = at;
    for (const name of names) {
      const buf = this.buffers.get(name);
      if (!buf) continue;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(dest);
      src.start(cursor);
      if (isTick) {
        this.ticks.push(src);
        src.onended = () => {
          this.ticks = this.ticks.filter((s) => s !== src);
        };
      } else {
        this.phraseNodes.push(src);
        src.onended = () => {
          this.phraseNodes = this.phraseNodes.filter((s) => s !== src);
          console.debug(`vrem-audio: sounded ${name}`);
        };
      }
      cursor += buf.duration;
    }
    this.busyUntil = cursor;
  }
}

/** Bare countdown mapping (matches CnCountdown.parts). */
export function partsOf(n: number): string[] {
  if (n <= 0) return ["arrive"];
  if (n < 10) return [String(n)];
  if (n === 10) return ["10"];
  if (n % 10 !== 0) return ["ding"];
  if (n >= 100) return [`${Math.floor(n / 100)}xx`];
  return [`${Math.floor(n / 10)}x`, "x0", "second"];
}

/** First announcement of an event above ten seconds (matches longParts). */
export function longParts(n: number, first: boolean): string[] {
  const tens = Math.floor(n / 10);
  const ones = n % 10;
  if (!first) return partsOf(n);
  if (n < 20) {
    // 11-19 is 十X in Mandarin, never 一十X: the bank has each one recorded
    return ones === 0 ? ["10", "second"] : [`x${ones}`, "second"];
  }
  if (n < 100) {
    // "4x" is the digit 四, "x0" is 十, "x5" is 十五: 40 -> 四十秒, 45 -> 四十五秒
    return ones === 0 ? [`${tens}x`, "x0", "second"] : [`${tens}x`, `x${ones}`, "second"];
  }
  return partsOf(n);
}
