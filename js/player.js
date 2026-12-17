/**
 * Plays a list of note events through the sound bank with a lookahead
 * scheduler, so loops repeat seamlessly and tempo can change mid-play.
 *
 * A plan is { events, start, end, loop } in score milliseconds; `events` are
 * sorted by onset and lie inside [start, end).
 */

const LOOKAHEAD_MS = 250; // how far ahead notes are handed to Web Audio
const TICK_MS = 25;
const VELOCITY = 88;

export class Player {
  constructor(bank) {
    this.bank = bank;
    this.state = 'stopped'; // stopped | playing | paused
    this.plan = null;
    this.rate = 1;
    this.voiceFor = () => null; // part index -> instrument, or null when muted
    this.onEnd = () => {};
    this.handles = [];
    this.pausedAt = null;
  }

  /** Starts `plan` from score time `from` (defaults to the plan's start). */
  start(plan, from = plan.start) {
    this._halt();
    const ctx = this.bank.ensureContext();
    this.plan = plan;
    this.length = Math.max(1, plan.end - plan.start);
    this.t0 = ctx.currentTime + 0.06;
    this.v0 = Math.min(Math.max(0, from - plan.start), this.length - 1); // virtual ms at t0
    this.iter = 0;
    this.idx = lowerBound(plan.events, plan.start + this.v0);
    this.state = 'playing';
    this.pausedAt = null;
    this._tick();
    this.timer = setInterval(() => this._tick(), TICK_MS);
  }

  pause() {
    if (this.state !== 'playing') return;
    const pos = this.position();
    this._halt();
    this.state = 'paused';
    this.pausedAt = pos;
  }

  resume() {
    if (this.state !== 'paused' || !this.plan) return;
    this.start(this.plan, this.pausedAt);
  }

  stop() {
    this._halt();
    this.state = 'stopped';
    this.pausedAt = null;
  }

  setRate(rate) {
    if (rate === this.rate) return;
    const wasPlaying = this.state === 'playing';
    const pos = wasPlaying ? this.position() : null;
    this.rate = rate;
    if (wasPlaying) this.start(this.plan, pos);
  }

  setLoop(loop) {
    if (!this.plan) return;
    this.plan = { ...this.plan, loop };
    if (this.state === 'playing') this.start(this.plan, this.position());
  }

  /** Current score time in ms. */
  position() {
    if (!this.plan) return 0;
    if (this.state === 'paused') return this.pausedAt;
    if (this.state !== 'playing') return this.plan.start;
    const ctx = this.bank.ctx;
    const v = Math.max(this.v0, this.v0 + (ctx.currentTime - this.t0) * 1000 * this.rate);
    if (this.plan.loop) return this.plan.start + (v % this.length);
    return Math.min(this.plan.start + v, this.plan.end);
  }

  _virtualNow() {
    return this.v0 + (this.bank.ctx.currentTime - this.t0) * 1000 * this.rate;
  }

  _ctxTime(v) {
    return this.t0 + (v - this.v0) / this.rate / 1000;
  }

  _tick() {
    const { events, start, end, loop } = this.plan;
    const now = this._virtualNow();
    const horizon = now + LOOKAHEAD_MS * this.rate;

    if (!loop && now >= this.length) {
      // Let the last notes ring out instead of cutting them at the end.
      this._halt(false);
      this.state = 'stopped';
      this.pausedAt = null;
      this.onEnd();
      return;
    }

    // Guard against an empty loop spinning forever
    if (!events.length) return;

    for (;;) {
      if (this.idx >= events.length) {
        if (!loop) break;
        this.iter += 1;
        this.idx = 0;
      }
      const ev = events[this.idx];
      const v = this.iter * this.length + (ev.on - start);
      if (v > horizon) break;
      this.idx += 1;
      if (v < now - 30) continue; // missed (e.g. the tab was in the background)
      const inst = this.voiceFor(ev.part);
      if (!inst) continue;
      // Sounding length (may be lengthened by the pedal); a loop cuts it at the loop point.
      const ring = ev.sdur ?? ev.dur;
      const dur = Math.max(0.03, (loop ? Math.min(ring, end - ev.on) : ring) / this.rate / 1000);
      try {
        const handle = inst.start({ note: ev.pitch, time: this._ctxTime(v), duration: dur, velocity: VELOCITY });
        if (handle) this.handles.push({ handle, until: this._ctxTime(v) + dur + 1 });
      } catch (err) {
        console.warn('Could not play note', ev, err);
      }
    }

    // Forget finished notes
    if (this.handles.length > 256) {
      const t = this.bank.ctx.currentTime;
      this.handles = this.handles.filter((h) => h.until > t);
    }
  }

  _halt(silence = true) {
    clearInterval(this.timer);
    this.timer = null;
    if (!silence) { this.handles = []; return; }
    for (const { handle } of this.handles) {
      try { handle(); } catch { /* already ended */ }
    }
    this.handles = [];
    this.bank.stopAll();
  }
}

/** First index whose onset is >= t. */
export function lowerBound(events, t) {
  let lo = 0;
  let hi = events.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (events[mid].on < t) lo = mid + 1; else hi = mid;
  }
  return lo;
}
