/**
 * Score loading, engraving and the playback model, built on Verovio.
 *
 * Verovio reads MusicXML (and compressed .mxl, MEI and ABC), engraves it to
 * SVG and gives a timemap: when every note starts and stops, in milliseconds,
 * with repeats written out. From that we build:
 *   - parts:    the instruments in the score, each with one or more staves
 *   - measures: the bars in written order
 *   - events:   every note to play, in performance order, with tied notes merged
 *   - occurrences: every bar in performance order (a repeated bar appears twice)
 */

const VEROVIO_VERSION = '6.4.1';
const VEROVIO_BASE = `https://cdn.jsdelivr.net/npm/verovio@${VEROVIO_VERSION}/dist`;

let toolkitPromise = null;

/** Loads the Verovio engraver once (about 7 MB, cached by the browser after the first visit). */
export function loadToolkit() {
  if (!toolkitPromise) {
    toolkitPromise = (async () => {
      const [{ default: createVerovioModule }, { VerovioToolkit }] = await Promise.all([
        import(`${VEROVIO_BASE}/verovio-module.mjs`),
        import(`${VEROVIO_BASE}/verovio.mjs`),
      ]);
      const module = await createVerovioModule();
      return new VerovioToolkit(module);
    })();
    toolkitPromise.catch(() => { toolkitPromise = null; });
  }
  return toolkitPromise;
}

const BASE_OPTIONS = {
  breaks: 'auto',
  adjustPageHeight: true,
  pageHeight: 60000,
  pageMarginTop: 40,
  pageMarginBottom: 40,
  pageMarginLeft: 40,
  pageMarginRight: 40,
  footer: 'none',
  header: 'auto',
};

export function layoutOptions(widthPx, scale) {
  return {
    ...BASE_OPTIONS,
    scale,
    pageWidth: Math.max(600, Math.round((widthPx * 100) / scale)),
  };
}

function isZip(bytes) {
  return bytes.length > 3 && bytes[0] === 0x50 && bytes[1] === 0x4b;
}

function decodeText(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  return new TextDecoder('utf-8').decode(bytes);
}

/**
 * Loads a score into the toolkit and builds the playback model.
 * `buffer` is the file's ArrayBuffer.
 */
export function loadScore(tk, buffer, options) {
  const bytes = new Uint8Array(buffer);
  tk.setOptions(options);
  let ok;
  if (isZip(bytes)) {
    ok = tk.loadZipDataBuffer(buffer);
  } else {
    ok = tk.loadData(decodeText(bytes));
  }
  if (!ok || tk.getPageCount() < 1) {
    throw new Error('This file could not be read as a score. Check that it is MusicXML (.musicxml, .xml or .mxl).');
  }
  return buildModel(tk);
}

// ── Model ────────────────────────────────────────────────────────────────────

function xmlId(el) {
  return el.getAttribute('xml:id');
}

function ancestor(el, name) {
  let p = el.parentElement;
  while (p && p.localName !== name) p = p.parentElement;
  return p;
}

function childByName(el, name) {
  for (const c of el.children) if (c.localName === name) return c;
  return null;
}

function labelOf(el) {
  const label = childByName(el, 'label');
  if (label && label.textContent.trim()) return label.textContent.trim();
  if (el.getAttribute('label')) return el.getAttribute('label');
  return '';
}

function programOf(el) {
  const instr = childByName(el, 'instrDef');
  if (!instr) return null;
  const n = parseInt(instr.getAttribute('midi.instrnum'), 10);
  return Number.isFinite(n) ? n : null;
}

/** Parts from the first scoreDef: a labelled staffGrp is one part with several staves. */
function readParts(doc) {
  const scoreDef = doc.getElementsByTagName('scoreDef')[0];
  const parts = [];
  if (!scoreDef) return parts;

  const staffNs = (el) => [...el.getElementsByTagName('staffDef')].map((s) => s.getAttribute('n'));

  function walk(grp) {
    for (const child of grp.children) {
      if (child.localName === 'staffDef') {
        const n = child.getAttribute('n');
        parts.push({ label: labelOf(child) || `Staff ${n}`, staffNs: [n], program: programOf(child) });
      } else if (child.localName === 'staffGrp') {
        if (labelOf(child) || childByName(child, 'instrDef')) {
          const ns = staffNs(child);
          const firstDef = child.getElementsByTagName('staffDef')[0];
          parts.push({
            label: labelOf(child) || (firstDef && labelOf(firstDef)) || `Staves ${ns.join('–')}`,
            staffNs: ns,
            program: programOf(child) ?? (firstDef ? programOf(firstDef) : null),
          });
        } else {
          walk(child);
        }
      }
    }
  }
  walk(scoreDef);
  return parts.map((p, i) => ({ ...p, index: i }));
}

const STEP_SEMITONES = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const ACCID_SEMITONES = { n: 0, s: 1, f: -1, ss: 2, x: 2, ff: -2, xs: 3, sx: 3, ts: 3, tf: -3 };

/** MIDI pitch of an MEI note from pname, octave and the sounding accidental. */
function meiPitch(note, trans) {
  const pname = note.getAttribute('pname');
  const oct = parseInt(note.getAttribute('oct.ges') ?? note.getAttribute('oct'), 10);
  if (!pname || !Number.isFinite(oct)) return null;
  let acc = note.getAttribute('accid.ges') ?? note.getAttribute('accid');
  if (acc == null) {
    const child = childByName(note, 'accid');
    if (child) acc = child.getAttribute('accid.ges') ?? child.getAttribute('accid');
  }
  return 12 * (oct + 1) + STEP_SEMITONES[pname] + (ACCID_SEMITONES[acc] || 0) + trans;
}

function buildModel(tk) {
  const meiText = tk.getMEI({});
  const doc = new DOMParser().parseFromString(meiText, 'application/xml');

  const parts = readParts(doc);
  const staffToPart = new Map();
  parts.forEach((p) => p.staffNs.forEach((n) => staffToPart.set(n, p.index)));

  // Bars in written order
  const measures = [...doc.getElementsByTagName('measure')].map((m, i) => ({
    id: xmlId(m),
    n: m.getAttribute('n') || String(i + 1),
    index: i,
  }));
  const measureIndex = new Map(measures.map((m) => [m.id, m.index]));

  // Transposing instruments: sounding pitch = written + trans.semi
  const staffTrans = new Map();
  for (const def of doc.getElementsByTagName('staffDef')) {
    const semi = parseInt(def.getAttribute('trans.semi'), 10);
    if (Number.isFinite(semi) && !staffTrans.has(def.getAttribute('n'))) staffTrans.set(def.getAttribute('n'), semi);
  }

  // Where each written note lives, and its pitch read straight from the MEI
  const noteInfo = new Map(); // id -> { part, measure, pitch }
  for (const note of doc.getElementsByTagName('note')) {
    const staff = ancestor(note, 'staff');
    const measure = ancestor(note, 'measure');
    const staffN = staff ? staff.getAttribute('n') : null;
    noteInfo.set(xmlId(note), {
      part: staffN ? staffToPart.get(staffN) ?? 0 : 0,
      measure: measure ? measureIndex.get(xmlId(measure)) ?? 0 : 0,
      pitch: meiPitch(note, staffTrans.get(staffN) || 0),
      staff: staffN,
    });
  }

  const pedalMarks = readPedalMarks(doc, measureIndex, staffToPart);

  // Ties: start note id -> end note id
  const tieEnd = new Map();
  const tieEnds = new Set();
  for (const tie of doc.getElementsByTagName('tie')) {
    const s = (tie.getAttribute('startid') || '').replace(/^#/, '');
    const e = (tie.getAttribute('endid') || '').replace(/^#/, '');
    if (s && e) { tieEnd.set(s, e); tieEnds.add(e); }
  }

  const notated = (id) => {
    try {
      const n = tk.getNotatedIdForElement(id);
      if (n) return n;
    } catch { /* older API */ }
    return id.replace(/-rend\d+$/, '');
  };

  const timemap = tk.renderToTimemap({ includeMeasures: true, includeRests: false });

  // Note-off times from the timemap give durations without asking Verovio per note.
  const offAt = new Map();
  for (const entry of timemap) for (const id of entry.off || []) offAt.set(id, entry.tstamp);

  // Reading pitch from the MEI is ~200x faster than getMIDIValuesForElement
  // (about 2 ms per call). Spot-check it against Verovio and fall back to the
  // slow path for any file where it disagrees.
  const onIds = timemap.flatMap((e) => (e.on || []).map((id) => [id, e.tstamp]));
  const step = Math.max(1, Math.floor(onIds.length / 60));
  let fast = true;
  for (let i = 0; i < onIds.length && fast; i += step) {
    const [id, t] = onIds[i];
    const midi = tk.getMIDIValuesForElement(id) || {};
    const mine = noteInfo.get(notated(id))?.pitch;
    const off = offAt.get(id);
    if (midi.pitch && (mine !== midi.pitch || (off !== undefined && Math.abs(off - t - midi.duration) > 3))) fast = false;
  }
  const valuesFor = (id, t) => {
    if (!fast) {
      const midi = tk.getMIDIValuesForElement(id) || {};
      return { pitch: midi.pitch, dur: midi.duration || 0 };
    }
    const off = offAt.get(id);
    return { pitch: noteInfo.get(notated(id))?.pitch, dur: off !== undefined ? off - t : 0 };
  };
  const events = [];
  const occurrences = [];
  const pendingTie = new Map(); // notated end id -> event it extends
  const seen = new Set();
  let duration = 0;

  for (const entry of timemap) {
    const t = entry.tstamp;
    duration = Math.max(duration, t);
    if (entry.measureOn) {
      if (occurrences.length) occurrences[occurrences.length - 1].end = t;
      const mId = notated(entry.measureOn);
      occurrences.push({ measure: measureIndex.get(mId) ?? 0, start: t, end: t });
    }
    for (const id of entry.on || []) {
      const nid = notated(id);
      const values = valuesFor(id, t);
      const pitch = values.pitch;
      const dur = Math.max(30, values.dur);
      if (!pitch) continue;
      duration = Math.max(duration, t + dur);

      if (tieEnds.has(nid) && pendingTie.has(nid)) {
        // Continuation of a tied note: extend the sounding note instead of re-striking it.
        const ev = pendingTie.get(nid);
        pendingTie.delete(nid);
        ev.dur = Math.max(ev.dur, t + dur - ev.on);
        if (!ev.hl.includes(nid)) ev.hl.push(nid);
        if (tieEnd.has(nid)) pendingTie.set(tieEnd.get(nid), ev);
        continue;
      }

      const info = noteInfo.get(nid) || { part: 0, measure: 0 };
      const ev = {
        id: nid,
        pitch,
        on: t,
        dur,
        part: info.part,
        staff: info.staff,
        measure: info.measure,
        hl: [nid],
        first: !seen.has(nid),
      };
      seen.add(nid);
      events.push(ev);
      if (tieEnd.has(nid)) pendingTie.set(tieEnd.get(nid), ev);
    }
  }
  if (occurrences.length) occurrences[occurrences.length - 1].end = duration;
  events.sort((a, b) => a.on - b.on || a.pitch - b.pitch);

  // First time each written note sounds (for ordering and range selection)
  const firstOn = new Map();
  for (const ev of events) {
    if (!ev.first) continue;
    for (const id of ev.hl) if (!firstOn.has(id)) firstOn.set(id, ev.on);
  }

  if (!parts.length) parts.push({ label: 'Score', staffNs: [], program: null, index: 0 });

  return {
    fastPitch: fast,
    pedalMarks,
    parts,
    measures,
    events,
    occurrences,
    noteInfo,
    firstOn,
    duration,
    maxDur: events.reduce((m, e) => Math.max(m, e.dur), 0),
    title: (doc.querySelector('titleStmt > title') || {}).textContent || '',
  };
}

// ── Pedal ────────────────────────────────────────────────────────────────────

/**
 * Pedal marks written in the score, as { part, measure, frac, dir }, where
 * frac is the position inside the bar (0 = barline) and dir is down, up or
 * bounce. Positions come from @tstamp (beats) or from the note in @startid.
 */
function readPedalMarks(doc, measureIndex, staffToPart) {
  const marks = [];
  let beats = 4;
  // Walk in document order so each bar knows the time signature in force.
  for (const el of doc.querySelectorAll('scoreDef, staffDef, meterSig, measure')) {
    const name = el.localName;
    if (name === 'meterSig' || name === 'scoreDef' || name === 'staffDef') {
      const count = parseFloat(el.getAttribute(name === 'meterSig' ? 'count' : 'meter.count'));
      if (Number.isFinite(count) && count > 0) beats = count;
      continue;
    }
    const measure = measureIndex.get(xmlId(el));
    for (const pedal of el.getElementsByTagName('pedal')) {
      const dir = pedal.getAttribute('dir') || 'down';
      const staffN = (pedal.getAttribute('staff') || '').split(' ')[0];
      const part = staffToPart.get(staffN) ?? 0;
      const tstamp = parseFloat(pedal.getAttribute('tstamp'));
      const startid = (pedal.getAttribute('startid') || '').replace(/^#/, '');
      marks.push({ part, measure, dir, frac: Number.isFinite(tstamp) ? Math.max(0, (tstamp - 1) / beats) : null, startid });
    }
  }
  return marks;
}

/**
 * Intervals [start, end) in performance ms during which the sustain pedal is
 * down, per part. A note still sounding when the pedal goes down, or struck
 * while it is down, rings on until the pedal comes up.
 *   mode 'score': the pedal marks in the file
 *   mode 'auto':  pedal changed at every barline and every new note in the
 *                 part's lowest staff (the usual "change with the bass")
 */
export function pedalIntervals(model, mode) {
  const byPart = new Map();
  if (mode === 'off') return byPart;
  const occ = model.occurrences;

  if (mode === 'auto') {
    const barStarts = occ.map((o) => o.start);
    for (const part of model.parts) {
      const low = part.staffNs[part.staffNs.length - 1];
      const changes = new Set(barStarts);
      for (const ev of model.events) if (ev.part === part.index && ev.staff === low) changes.add(ev.on);
      const times = [...changes].sort((a, b) => a - b);
      const intervals = [];
      for (let i = 0; i < times.length; i++) intervals.push([times[i], times[i + 1] ?? model.duration]);
      byPart.set(part.index, intervals);
    }
    return byPart;
  }

  // From the score: place each mark in every performance of its bar.
  const firstOcc = new Map();
  for (const o of occ) if (!firstOcc.has(o.measure)) firstOcc.set(o.measure, o);
  const timed = [];
  for (const mark of model.pedalMarks) {
    let frac = mark.frac;
    if (frac === null && mark.startid) {
      const first = firstOcc.get(mark.measure);
      const on = model.firstOn.get(mark.startid);
      if (first && on !== undefined) frac = (on - first.start) / Math.max(1, first.end - first.start);
    }
    if (frac === null) frac = 0;
    for (const o of occ) {
      if (o.measure === mark.measure) timed.push({ part: mark.part, dir: mark.dir, t: o.start + frac * (o.end - o.start) });
    }
  }
  timed.sort((a, b) => a.t - b.t);
  const downAt = new Map();
  for (const m of timed) {
    if (!byPart.has(m.part)) byPart.set(m.part, []);
    const list = byPart.get(m.part);
    if (m.dir === 'up' || m.dir === 'bounce') {
      if (downAt.has(m.part)) { list.push([downAt.get(m.part), m.t]); downAt.delete(m.part); }
    }
    if (m.dir === 'down' || m.dir === 'bounce') downAt.set(m.part, m.t);
  }
  for (const [part, t] of downAt) byPart.get(part).push([t, model.duration]);
  return byPart;
}

/** How long a note should sound given the pedal intervals of its part. */
export function sustainedDuration(ev, intervals, maxRing = 8000) {
  if (!intervals || !intervals.length) return ev.dur;
  const end = ev.on + ev.dur;
  // Last interval that starts at or before the note's natural end
  let lo = 0;
  let hi = intervals.length - 1;
  let k = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (intervals[mid][0] <= end) { k = mid; lo = mid + 1; } else hi = mid - 1;
  }
  if (k < 0) return ev.dur;
  const [down, up] = intervals[k];
  // The pedal must be down while the note is still sounding.
  if (end <= down || end >= up || up <= ev.on) return ev.dur;
  return Math.min(Math.max(ev.dur, up - ev.on), ev.dur + maxRing);
}

// ── Regions ──────────────────────────────────────────────────────────────────

/**
 * The performance time span of bars a..b (written indices, inclusive): the
 * first run of performed bars that starts at bar a and stays inside the
 * range, without jumping back at a repeat.
 */
export function barRegion(model, a, b) {
  const occ = model.occurrences;
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  let i = occ.findIndex((o) => o.measure === lo);
  if (i < 0) i = occ.findIndex((o) => o.measure >= lo && o.measure <= hi);
  if (i < 0) return null;
  const start = occ[i].start;
  let end = occ[i].end;
  let last = occ[i].measure;
  for (let j = i + 1; j < occ.length; j++) {
    const m = occ[j].measure;
    if (m < lo || m > hi || m < last) break;
    end = occ[j].end;
    last = m;
    if (m === hi) break;
  }
  return { start, end };
}

/** Index of the performed bar sounding at time t (ms). */
export function occurrenceAt(model, t) {
  const occ = model.occurrences;
  let lo = 0;
  let hi = occ.length - 1;
  let ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (occ[mid].start <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return occ[ans];
}

// ── Rendering ────────────────────────────────────────────────────────────────

/** Engraves every page into `container`. Returns lookup maps for notes and bars. */
export function renderPages(tk, container) {
  const pages = tk.getPageCount();
  const html = [];
  for (let p = 1; p <= pages; p++) {
    html.push(`<div class="page" data-page="${p}">${tk.renderToSVG(p, false)}</div>`);
  }
  container.innerHTML = html.join('');

  const noteEls = new Map();
  for (const g of container.querySelectorAll('g.note')) noteEls.set(g.id, g);
  const measureEls = new Map();
  for (const g of container.querySelectorAll('g.measure')) measureEls.set(g.id, g);
  return { noteEls, measureEls };
}

/**
 * Spreads out chord / harmony labels that Verovio has drawn on top of each
 * other. That happens when a file puts several labels at the same beat (as
 * MuseScore does when labels were positioned by hand). Colliding labels are
 * moved right, into a row like "V7(64) V7"; if the row would run off the
 * system, the label is stacked underneath instead.
 */
export function declutterHarmony(container) {
  for (const system of container.querySelectorAll('g.system')) {
    const labels = [...system.querySelectorAll('g.harm')];
    if (labels.length < 2) continue;
    const sysBox = system.getBBox();
    const sysRight = sysBox.x + sysBox.width;
    const placed = [];
    const items = labels
      .map((el, order) => ({ el, order, box: el.getBBox() }))
      .filter((it) => it.box.width > 0)
      .sort((a, b) => a.box.x - b.box.x || a.order - b.order);

    for (const it of items) {
      const { x, y, width, height } = it.box;
      const gap = height * 0.35;
      const hits = (bx, by) => placed.some((p) => bx < p.x2 + gap && bx + width > p.x - gap && by < p.y2 && by + height > p.y);
      let nx = x;
      let ny = y;
      // Move right past any label it collides with.
      for (let guard = 0; guard < 12 && hits(nx, ny); guard++) {
        const blocker = placed.filter((p) => nx < p.x2 + gap && nx + width > p.x - gap && ny < p.y2 && ny + height > p.y);
        nx = Math.max(...blocker.map((p) => p.x2)) + gap;
      }
      // Off the end of the system: stack below the original position instead.
      if (nx + width > sysRight) {
        nx = x;
        ny = y;
        for (let guard = 0; guard < 6 && hits(nx, ny); guard++) ny += height * 1.1;
      }
      if (nx !== x || ny !== y) it.el.setAttribute('transform', `translate(${nx - x}, ${ny - y})`);
      placed.push({ x: nx, y: ny, x2: nx + width, y2: ny + height });
    }
  }
}

export function relayout(tk, options) {
  tk.setOptions(options);
  tk.redoLayout();
}
