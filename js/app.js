import { initTheme, cycleTheme } from './themes.js';
import { INSTRUMENTS, INSTRUMENT_BY_KEY, SoundBank, defaultInstrumentFor } from './instruments.js';
import {
  loadToolkit, loadScore, layoutOptions, renderPages, relayout, barRegion, occurrenceAt, declutterHarmony,
  pedalIntervals, sustainedDuration,
} from './score.js';
import { Player, lowerBound } from './player.js';

const $ = (id) => document.getElementById(id);

const ui = {
  title: $('title'),
  fileInput: $('file-input'),
  exampleBtn: $('example-btn'),
  filename: $('filename'),
  status: $('status'),
  play: $('play-btn'),
  stop: $('stop-btn'),
  loop: $('loop-toggle'),
  follow: $('follow-toggle'),
  tempo: $('tempo'),
  tempoLabel: $('tempo-label'),
  volume: $('volume'),
  time: $('time'),
  zoomIn: $('zoom-in'),
  chords: $('chords-toggle'),
  pedal: $('pedal-select'),
  zoomOut: $('zoom-out'),
  selInfo: $('sel-info'),
  barFrom: $('bar-from'),
  barTo: $('bar-to'),
  barApply: $('bar-apply'),
  onlySelected: $('only-selected'),
  clearSel: $('clear-sel'),
  scoreWrap: $('score-wrap'),
  score: $('score'),
  rubber: $('rubber'),
  empty: $('empty-msg'),
  partList: $('part-list'),
  allInstruments: $('all-instruments'),
  dropOverlay: $('drop-overlay'),
  loading: $('loading-overlay'),
  loadingText: $('loading-text'),
};

const bank = new SoundBank();
const player = new Player(bank);

const state = {
  tk: null,
  model: null,
  els: { noteEls: new Map(), measureEls: new Map() },
  scale: 55,
  renderedWidth: 0,
  parts: [], // { label, instrument, muted }
  sel: { kind: 'none', notes: new Set(), bars: null, anchorNote: null, anchorBar: null },
  playing: new Set(), // ids highlighted as sounding
  nowMeasure: null,
};

// ── Status / loading ─────────────────────────────────────────────────────────

function setStatus(text, kind = '') {
  ui.status.textContent = text;
  ui.status.className = `status ${kind}`;
}

function showLoading(text) {
  ui.loadingText.textContent = text;
  ui.loading.classList.remove('hidden');
}

function hideLoading() {
  ui.loading.classList.add('hidden');
}

// ── Loading a score ──────────────────────────────────────────────────────────

async function openBuffer(buffer, name) {
  stopPlayback();
  showLoading('Preparing the engraver…');
  try {
    const tk = state.tk || (state.tk = await loadToolkit());
    showLoading(`Reading ${name}…`);
    await nextFrame();
    const model = loadScore(tk, buffer, layoutOptions(scoreWidth(), state.scale));
    state.model = model;
    state.renderedWidth = scoreWidth();
    state.parts = model.parts.map((p) => ({
      label: p.label,
      instrument: defaultInstrumentFor(p.label, p.program),
      muted: false,
    }));
    clearSelection(false);
    applyPedal();
    render();
    buildPartsPanel();
    ui.filename.textContent = name;
    ui.filename.title = name;
    ui.empty.classList.add('hidden');
    ui.play.disabled = false;
    ui.stop.disabled = false;
    ui.barFrom.max = ui.barTo.max = model.measures.length;
    updateSelectionInfo();
    updateTime(0);
    const bars = model.measures.length;
    setStatus(`${model.parts.length} part${model.parts.length === 1 ? '' : 's'} · ${bars} bar${bars === 1 ? '' : 's'} · ${model.events.length} notes`);
    // Download and decode the samples now so the first Play starts straight away.
    preloadInstruments().catch(() => {});
  } catch (err) {
    console.error(err);
    setStatus(err.message || 'Could not open that file.', 'error');
  } finally {
    hideLoading();
  }
}

async function openFile(file) {
  if (!file) return;
  openBuffer(await file.arrayBuffer(), file.name);
}

// The score opened when the page loads, and the short demo behind the Example button.
const DEFAULT_SCORE = 'examples/161.01_Sposalizio.musicxml';
const EXAMPLE_SCORE = DEFAULT_SCORE;

async function openUrl(path) {
  const name = path.split('/').pop();
  try {
    const res = await fetch(path);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await openBuffer(await res.arrayBuffer(), name);
  } catch (err) {
    setStatus(`Could not load ${name} (${err.message}).`, 'error');
  }
}

function openExample() {
  return openUrl(EXAMPLE_SCORE);
}

// Fetch the default score while the engraver downloads, instead of after it.
const defaultScore = fetch(DEFAULT_SCORE).then((r) => {
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.arrayBuffer();
});
defaultScore.catch(() => {});

async function openDefault() {
  try {
    await openBuffer(await defaultScore, DEFAULT_SCORE.split('/').pop());
  } catch {
    openUrl(DEFAULT_SCORE);
  }
}

function nextFrame() {
  return new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
}

// ── Rendering ────────────────────────────────────────────────────────────────

function scoreWidth() {
  return Math.max(320, ui.scoreWrap.clientWidth - 36);
}

function render() {
  if (!state.model) return;
  const keepScroll = ui.scoreWrap.scrollTop / Math.max(1, ui.scoreWrap.scrollHeight);
  state.els = renderPages(state.tk, ui.score);
  declutterHarmony(ui.score);
  state.nowMeasure = null;
  state.playing.clear();
  applySelectionClasses();
  ui.scoreWrap.scrollTop = keepScroll * ui.scoreWrap.scrollHeight;
}

function reflow() {
  if (!state.model) return;
  relayout(state.tk, layoutOptions(scoreWidth(), state.scale));
  state.renderedWidth = scoreWidth();
  render();
}

let resizeTimer = null;
new ResizeObserver(() => {
  if (!state.model) return;
  if (Math.abs(scoreWidth() - state.renderedWidth) < 24) return;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(reflow, 200);
}).observe(ui.scoreWrap);

function zoom(delta) {
  state.scale = Math.min(90, Math.max(20, state.scale + delta));
  reflow();
}

// ── Parts panel ──────────────────────────────────────────────────────────────

function instrumentOptions(selected) {
  const groups = new Map();
  for (const inst of INSTRUMENTS) {
    if (!groups.has(inst.group)) groups.set(inst.group, []);
    groups.get(inst.group).push(inst);
  }
  let html = '';
  for (const [group, list] of groups) {
    html += `<optgroup label="${group}">`;
    for (const i of list) html += `<option value="${i.key}"${i.key === selected ? ' selected' : ''}>${i.label}</option>`;
    html += '</optgroup>';
  }
  return html;
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function buildPartsPanel() {
  ui.partList.innerHTML = state.parts.map((p, i) => `
    <div class="part" data-part="${i}">
      <div class="part-head">
        <span class="part-name" title="${escapeHtml(p.label)}">${escapeHtml(p.label)}</span>
        <label class="toggle-label mute"><input type="checkbox" data-mute="${i}"${p.muted ? ' checked' : ''}> Mute</label>
      </div>
      <select data-instrument="${i}">${instrumentOptions(p.instrument)}</select>
    </div>`).join('');
  ui.allInstruments.innerHTML = `<option value="">Set all parts to…</option>${instrumentOptions('')}`;
}

ui.partList.addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset.instrument !== undefined) {
    state.parts[+t.dataset.instrument].instrument = t.value;
    applyPedal();
    preloadInstruments();
    restartIfPlaying();
  } else if (t.dataset.mute !== undefined) {
    state.parts[+t.dataset.mute].muted = t.checked;
    t.closest('.part').classList.toggle('muted', t.checked);
  }
});

ui.allInstruments.addEventListener('change', () => {
  const key = ui.allInstruments.value;
  if (!key) return;
  state.parts.forEach((p) => { p.instrument = key; });
  applyPedal();
  buildPartsPanel();
  preloadInstruments();
  restartIfPlaying();
});

function neededInstruments() {
  return [...new Set(state.parts.map((p) => p.instrument))];
}

let loadingSounds = null;
async function preloadInstruments() {
  const keys = neededInstruments();
  const missing = keys.filter((k) => !bank.loaded(k));
  if (!missing.length) return;
  const names = missing.map((k) => INSTRUMENT_BY_KEY.get(k)?.label || k).join(', ');
  setStatus(`Loading sounds: ${names}…`, 'busy');
  const job = bank.loadAll(keys);
  loadingSounds = job;
  try {
    await job;
    if (loadingSounds === job) setStatus('Sounds ready.');
  } catch (err) {
    console.error(err);
    setStatus('Some sounds could not be downloaded. Check your connection and try again.', 'error');
    throw err;
  }
}

// ── Selection ────────────────────────────────────────────────────────────────

function clearSelection(update = true) {
  state.sel = { kind: 'none', notes: new Set(), bars: null, anchorNote: null, anchorBar: null };
  if (update) selectionChanged();
}

function selectNotes(ids, { add = false, toggle = false, anchor = null } = {}) {
  const sel = state.sel;
  if (sel.kind !== 'notes' || (!add && !toggle)) {
    state.sel = { kind: 'notes', notes: new Set(), bars: null, anchorNote: null, anchorBar: null };
  }
  const notes = state.sel.notes;
  for (const id of ids) {
    if (toggle && notes.has(id)) notes.delete(id); else notes.add(id);
  }
  if (anchor) state.sel.anchorNote = anchor;
  if (!notes.size) state.sel.kind = 'none';
  selectionChanged();
}

/** Notes between two notes in time, in the parts of both. */
function noteRange(a, b) {
  const m = state.model;
  const ta = m.firstOn.get(a) ?? 0;
  const tb = m.firstOn.get(b) ?? 0;
  const lo = Math.min(ta, tb);
  const hi = Math.max(ta, tb);
  const parts = new Set([m.noteInfo.get(a)?.part, m.noteInfo.get(b)?.part]);
  const ids = [];
  for (const [id, t] of m.firstOn) {
    if (t >= lo && t <= hi && parts.has(m.noteInfo.get(id)?.part)) ids.push(id);
  }
  return ids;
}

function selectBars(a, b, anchor = a) {
  const n = state.model.measures.length;
  const lo = Math.max(0, Math.min(a, b, n - 1));
  const hi = Math.min(n - 1, Math.max(a, b));
  state.sel = { kind: 'bars', notes: new Set(), bars: [lo, hi], anchorNote: null, anchorBar: anchor };
  selectionChanged();
}

function selectionChanged() {
  applySelectionClasses();
  updateSelectionInfo();
  if (player.state === 'playing') startPlayback();
  else if (player.state === 'paused') stopPlayback();
}

function barRect(measureEl) {
  let rect = measureEl.querySelector(':scope > rect.bar-hl');
  if (!rect) {
    let box = null;
    for (const staff of measureEl.querySelectorAll(':scope > g.staff')) {
      const b = staff.getBBox();
      if (!b.width && !b.height) continue;
      box = box
        ? { x: Math.min(box.x, b.x), y: Math.min(box.y, b.y), x2: Math.max(box.x2, b.x + b.width), y2: Math.max(box.y2, b.y + b.height) }
        : { x: b.x, y: b.y, x2: b.x + b.width, y2: b.y + b.height };
    }
    if (!box) {
      const b = measureEl.getBBox();
      box = { x: b.x, y: b.y, x2: b.x + b.width, y2: b.y + b.height };
    }
    const pad = 120; // Verovio units (tenths of a staff space × 10)
    rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    rect.setAttribute('class', 'bar-hl');
    rect.setAttribute('x', box.x);
    rect.setAttribute('y', box.y - pad);
    rect.setAttribute('width', box.x2 - box.x);
    rect.setAttribute('height', box.y2 - box.y + pad * 2);
    measureEl.insertBefore(rect, measureEl.firstChild);
  }
  return rect;
}

function applySelectionClasses() {
  const { noteEls, measureEls } = state.els;
  for (const el of ui.score.querySelectorAll('g.note.selected')) el.classList.remove('selected');
  for (const el of ui.score.querySelectorAll('rect.bar-hl.sel')) el.classList.remove('sel');
  const sel = state.sel;
  if (sel.kind === 'notes') {
    for (const id of sel.notes) noteEls.get(id)?.classList.add('selected');
  } else if (sel.kind === 'bars') {
    const [lo, hi] = sel.bars;
    for (let i = lo; i <= hi; i++) {
      const el = measureEls.get(state.model.measures[i].id);
      if (el) barRect(el).classList.add('sel');
    }
  }
}

function barLabel(i) {
  return state.model.measures[i]?.n ?? String(i + 1);
}

function updateSelectionInfo() {
  const sel = state.sel;
  const m = state.model;
  if (!m) { ui.selInfo.textContent = 'No score loaded'; return; }
  if (sel.kind === 'bars') {
    const [lo, hi] = sel.bars;
    ui.selInfo.textContent = lo === hi ? `Bar ${barLabel(lo)}` : `Bars ${barLabel(lo)}–${barLabel(hi)}`;
    ui.barFrom.value = lo + 1;
    ui.barTo.value = hi + 1;
  } else if (sel.kind === 'notes') {
    const bars = [...sel.notes].map((id) => m.noteInfo.get(id)?.measure ?? 0);
    const lo = Math.min(...bars);
    const hi = Math.max(...bars);
    const n = sel.notes.size;
    ui.selInfo.textContent = `${n} note${n === 1 ? '' : 's'} · ${lo === hi ? `bar ${barLabel(lo)}` : `bars ${barLabel(lo)}–${barLabel(hi)}`}`;
  } else {
    ui.selInfo.textContent = 'Whole piece';
    ui.barFrom.value = '';
    ui.barTo.value = '';
  }
  ui.onlySelected.disabled = sel.kind !== 'notes';
  ui.onlySelected.parentElement.classList.toggle('disabled', sel.kind !== 'notes');
}

// Pointer handling on the score: click, shift-click, cmd/ctrl-click, drag a box.
let drag = null;

ui.scoreWrap.addEventListener('pointerdown', (e) => {
  if (!state.model || e.button !== 0) return;
  drag = { x: e.clientX, y: e.clientY, moved: false, shift: e.shiftKey, meta: e.metaKey || e.ctrlKey };
  ui.scoreWrap.setPointerCapture(e.pointerId);
});

ui.scoreWrap.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.x;
  const dy = e.clientY - drag.y;
  if (!drag.moved && Math.hypot(dx, dy) < 5) return;
  drag.moved = true;
  const wrap = ui.scoreWrap.getBoundingClientRect();
  const x1 = Math.min(e.clientX, drag.x);
  const y1 = Math.min(e.clientY, drag.y);
  Object.assign(ui.rubber.style, {
    left: `${x1 - wrap.left + ui.scoreWrap.scrollLeft}px`,
    top: `${y1 - wrap.top + ui.scoreWrap.scrollTop}px`,
    width: `${Math.abs(dx)}px`,
    height: `${Math.abs(dy)}px`,
  });
  ui.rubber.hidden = false;
});

ui.scoreWrap.addEventListener('pointerup', (e) => {
  if (!drag) return;
  const d = drag;
  drag = null;
  ui.rubber.hidden = true;
  if (d.moved) {
    const box = {
      left: Math.min(e.clientX, d.x), right: Math.max(e.clientX, d.x),
      top: Math.min(e.clientY, d.y), bottom: Math.max(e.clientY, d.y),
    };
    const ids = [];
    for (const [id, el] of state.els.noteEls) {
      const r = el.getBoundingClientRect();
      if (r.right >= box.left && r.left <= box.right && r.bottom >= box.top && r.top <= box.bottom) ids.push(id);
    }
    if (ids.length) selectNotes(ids, { add: d.shift || d.meta, anchor: ids[0] });
    return;
  }
  // Two clicks close together in time and place make a double-click.
  const now = performance.now();
  if (lastTap && now - lastTap.t < 400 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 8) {
    lastTap = null;
    onDoubleClick(e);
    return;
  }
  lastTap = { t: now, x: e.clientX, y: e.clientY };
  rememberSelectionForDoubleClick();
  handleClick(e, d);
});

ui.scoreWrap.addEventListener('pointercancel', () => { drag = null; ui.rubber.hidden = true; });

function handleClick(e, mods) {
  const noteId = noteAtPoint(e);
  if (noteId) {
    if (mods.shift && state.sel.kind === 'notes' && state.sel.anchorNote) {
      selectNotes(noteRange(state.sel.anchorNote, noteId), { add: true });
    } else if (mods.meta) {
      selectNotes([noteId], { toggle: true, anchor: noteId });
    } else {
      selectNotes([noteId], { anchor: noteId });
    }
    return;
  }
  const bar = barAtPoint(e);
  if (bar !== null) {
    if (mods.shift && state.sel.kind === 'bars') selectBars(state.sel.anchorBar, bar, state.sel.anchorBar);
    else if (mods.shift && state.sel.kind === 'notes' && state.sel.anchorNote) {
      selectBars(state.model.noteInfo.get(state.sel.anchorNote)?.measure ?? bar, bar);
    } else if (state.sel.kind === 'bars' && state.sel.bars[0] === bar && state.sel.bars[1] === bar) clearSelection();
    else selectBars(bar, bar);
    return;
  }
  clearSelection();
}

/** The note under the pointer, or the nearest within a few pixels. */
function noteAtPoint(e) {
  const direct = e.target.closest?.('g.note');
  if (direct && state.els.noteEls.has(direct.id)) return direct.id;
  const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('g.note');
  if (hit && state.els.noteEls.has(hit.id)) return hit.id;
  // Nearest notehead within a few pixels; a click on a stem counts as a little further away.
  const distTo = (r) => Math.hypot(
    Math.max(r.left - e.clientX, 0, e.clientX - r.right),
    Math.max(r.top - e.clientY, 0, e.clientY - r.bottom),
  );
  let best = null;
  let bestD = 7;
  for (const [id, el] of state.els.noteEls) {
    const head = el.querySelector(':scope > .notehead');
    const dHead = head ? distTo(head.getBoundingClientRect()) : Infinity;
    const dNote = distTo(el.getBoundingClientRect()) + 3;
    const dist = Math.min(dHead, dNote);
    if (dist < bestD) { bestD = dist; best = id; }
  }
  return best;
}

function barAtPoint(e) {
  const m = state.model;
  for (const [id, el] of state.els.measureEls) {
    const r = barRect(el).getBoundingClientRect();
    if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
      const i = m.measures.findIndex((x) => x.id === id);
      if (i >= 0) return i;
    }
  }
  return null;
}

ui.barApply.addEventListener('click', applyBarInputs);
for (const input of [ui.barFrom, ui.barTo]) {
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') applyBarInputs(); });
}

function applyBarInputs() {
  if (!state.model) return;
  const n = state.model.measures.length;
  const from = parseInt(ui.barFrom.value, 10);
  const to = parseInt(ui.barTo.value || ui.barFrom.value, 10);
  if (!Number.isFinite(from)) return;
  const a = Math.min(n, Math.max(1, from)) - 1;
  const b = Math.min(n, Math.max(1, Number.isFinite(to) ? to : from)) - 1;
  selectBars(a, b);
  scrollToMeasure(state.model.measures[Math.min(a, b)].id, true);
}

ui.clearSel.addEventListener('click', () => clearSelection());
ui.onlySelected.addEventListener('change', () => { if (player.state === 'playing') startPlayback(); });

// ── Playback ─────────────────────────────────────────────────────────────────

// ── Pedal ────────────────────────────────────────────────────────────────────

/**
 * Sets each note's sounding length (ev.sdur) for the chosen pedal mode.
 * Only parts played with a piano sound use the pedal. Highlighting still
 * follows the written length.
 */
function applyPedal() {
  const m = state.model;
  if (!m) return;
  const intervals = pedalIntervals(m, ui.pedal.value);
  for (const ev of m.events) {
    const part = state.parts[ev.part];
    const isPiano = INSTRUMENT_BY_KEY.get(part?.instrument)?.group === 'Piano';
    ev.sdur = isPiano ? sustainedDuration(ev, intervals.get(ev.part)) : ev.dur;
  }
}

ui.pedal.addEventListener('change', () => {
  applyPedal();
  if (ui.pedal.value === 'score' && state.model && !state.model.pedalMarks.length) {
    setStatus('This score has no pedal marks, so nothing is held. Try Auto.', 'busy');
  }
  restartIfPlaying();
});

function buildPlan() {
  const m = state.model;
  const sel = state.sel;
  const loop = ui.loop.checked;
  if (sel.kind === 'bars') {
    const r = barRegion(m, sel.bars[0], sel.bars[1]);
    if (r) {
      return { start: r.start, end: r.end, loop, events: m.events.filter((ev) => ev.on >= r.start && ev.on < r.end) };
    }
  }
  if (sel.kind === 'notes') {
    const chosen = m.events.filter((ev) => ev.first && ev.hl.some((id) => sel.notes.has(id)));
    if (chosen.length) {
      const start = Math.min(...chosen.map((ev) => ev.on));
      const end = Math.max(...chosen.map((ev) => ev.on + ev.dur));
      const events = ui.onlySelected.checked
        ? chosen
        : m.events.filter((ev) => ev.on >= start && ev.on < end);
      return { start, end, loop, events };
    }
  }
  return { start: 0, end: m.duration, loop, events: m.events };
}

player.voiceFor = (partIndex) => {
  const p = state.parts[partIndex];
  if (!p || p.muted) return null;
  return bank.loaded(p.instrument);
};

player.onEnd = () => {
  clearPlaying();
  updatePlayButton();
};

async function startPlayback(from) {
  if (!state.model) return;
  bank.ensureContext();
  const plan = buildPlan();
  if (neededInstruments().some((k) => !bank.loaded(k))) {
    ui.play.disabled = true;
    try {
      await preloadInstruments();
    } catch {
      ui.play.disabled = false;
      return;
    } finally {
      ui.play.disabled = false;
    }
  }
  player.rate = ui.tempo.value / 100;
  player.start(plan, from ?? plan.start);
  updatePlayButton();
  animate();
}

function stopPlayback() {
  player.stop();
  clearPlaying();
  updatePlayButton();
  if (state.model) updateTime(buildPlan().start);
}

// ── Play from a point (double-click) ─────────────────────────────────────────
// A double-click starts playback at that note, or at that point in a bar, and
// plays to the end without looping. The selection is left as it was before the
// double-click (its two single clicks would otherwise have changed it).

let savedSelection = null;
let lastTap = null;

function rememberSelectionForDoubleClick() {
  const sel = state.sel;
  savedSelection = { ...sel, notes: new Set(sel.notes), bars: sel.bars ? [...sel.bars] : null };
}

/** Score time (ms) at a pointer position: a note's onset, or a point within a bar. */
function timeAtPoint(e) {
  const m = state.model;
  const noteId = noteAtPoint(e);
  if (noteId && m.firstOn.has(noteId)) return m.firstOn.get(noteId);
  const bar = barAtPoint(e);
  if (bar === null) return null;
  const occ = m.occurrences.find((o) => o.measure === bar);
  if (!occ) return null;
  const r = barRect(state.els.measureEls.get(m.measures[bar].id)).getBoundingClientRect();
  const frac = Math.min(1, Math.max(0, (e.clientX - r.left) / Math.max(1, r.width)));
  // Start on the first note at or after that point in the bar.
  const t = occ.start + frac * (occ.end - occ.start);
  const next = m.events[lowerBound(m.events, t - 1)];
  return next && next.on < occ.end ? next.on : occ.start;
}

function onDoubleClick(e) {
  if (!state.model) return;
  if (savedSelection) {
    state.sel = savedSelection;
    savedSelection = null;
    applySelectionClasses();
    updateSelectionInfo();
  }
  const t = timeAtPoint(e);
  if (t !== null) playFrom(t);
}

async function playFrom(t) {
  const m = state.model;
  const plan = { start: t, end: m.duration, loop: false, events: m.events.filter((ev) => ev.on >= t) };
  if (neededInstruments().some((k) => !bank.loaded(k))) {
    try { await preloadInstruments(); } catch { return; }
  }
  bank.ensureContext();
  player.rate = ui.tempo.value / 100;
  player.start(plan, t);
  updatePlayButton();
  animate();
}

function togglePlay() {
  if (!state.model) return;
  if (player.state === 'playing') {
    player.pause();
    updatePlayButton();
  } else if (player.state === 'paused') {
    player.resume();
    updatePlayButton();
    animate();
  } else {
    startPlayback();
  }
}

function restartIfPlaying() {
  if (player.state === 'playing') startPlayback(player.position());
}

function updatePlayButton() {
  const playing = player.state === 'playing';
  ui.play.innerHTML = playing ? '<span class="icon">❚❚</span> Pause' : '<span class="icon">▶</span> Play';
  ui.play.classList.toggle('active', playing);
}

ui.play.addEventListener('click', togglePlay);
ui.stop.addEventListener('click', stopPlayback);
ui.loop.addEventListener('change', () => player.setLoop(ui.loop.checked));
ui.tempo.addEventListener('input', () => {
  ui.tempoLabel.textContent = `${ui.tempo.value}%`;
  player.setRate(ui.tempo.value / 100);
});
ui.volume.addEventListener('input', () => bank.setVolume(ui.volume.value / 100));

// ── Playback display ─────────────────────────────────────────────────────────

let rafId = null;
function animate() {
  cancelAnimationFrame(rafId);
  const frame = () => {
    if (player.state !== 'playing') return;
    const pos = player.position();
    highlightAt(pos);
    updateTime(pos);
    rafId = requestAnimationFrame(frame);
  };
  rafId = requestAnimationFrame(frame);
}

function highlightAt(pos) {
  const events = player.plan.events;
  const now = new Set();
  const end = lowerBound(events, pos + 1);
  const from = lowerBound(events, pos - state.model.maxDur - 1);
  for (let i = from; i < end; i++) {
    const ev = events[i];
    if (ev.on <= pos && ev.on + ev.dur > pos && !state.parts[ev.part]?.muted) {
      for (const id of ev.hl) now.add(id);
    }
  }
  const { noteEls, measureEls } = state.els;
  for (const id of state.playing) if (!now.has(id)) noteEls.get(id)?.classList.remove('playing');
  for (const id of now) if (!state.playing.has(id)) noteEls.get(id)?.classList.add('playing');
  state.playing = now;

  const occ = occurrenceAt(state.model, pos);
  const mId = occ ? state.model.measures[occ.measure]?.id : null;
  if (mId !== state.nowMeasure) {
    if (state.nowMeasure) measureEls.get(state.nowMeasure)?.querySelector(':scope > rect.bar-hl')?.classList.remove('now');
    const el = mId && measureEls.get(mId);
    if (el) barRect(el).classList.add('now');
    state.nowMeasure = mId;
  }
  if (state.nowMeasure && ui.follow.checked) followSystem(state.nowMeasure);
}

function clearPlaying() {
  for (const id of state.playing) state.els.noteEls.get(id)?.classList.remove('playing');
  state.playing.clear();
  for (const el of ui.score.querySelectorAll('rect.bar-hl.now')) el.classList.remove('now');
  state.nowMeasure = null;
}

/**
 * Follow mode. The score scrolls once per line of music. When you scroll the
 * score yourself, following pauses, and resumes after 3 s without scrolling.
 */
const FOLLOW_IDLE_MS = 3000;
let lastUserScroll = -Infinity;
let lastFollowCheck = 0;

// Detect scrolling by the user from the input itself (wheel, touch, keys,
// scrollbar), so it is never confused with the score's own auto-scroll.
const userScrolled = () => { lastUserScroll = performance.now(); };
ui.scoreWrap.addEventListener('wheel', userScrolled, { passive: true });
ui.scoreWrap.addEventListener('touchmove', userScrolled, { passive: true });
ui.scoreWrap.addEventListener('pointerdown', (e) => {
  // A press on the scrollbar lands on the scroll container itself, outside its content box.
  if (e.target === ui.scoreWrap && e.offsetX > ui.scoreWrap.clientWidth) userScrolled();
});
window.addEventListener('keydown', (e) => {
  if (['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown'].includes(e.key)) userScrolled();
});

function followSystem(measureId) {
  const now = performance.now();
  if (now - lastUserScroll < FOLLOW_IDLE_MS || now - lastFollowCheck < 150) return;
  lastFollowCheck = now;
  const system = state.els.measureEls.get(measureId)?.closest('g.system');
  if (!system) return;
  const r = system.getBoundingClientRect();
  const w = ui.scoreWrap.getBoundingClientRect();
  const margin = 24;
  if (r.top >= w.top + margin && r.bottom <= w.bottom - margin) return;
  const target = ui.scoreWrap.scrollTop + (r.top - w.top) - Math.min(w.height * 0.15, 80);
  ui.scoreWrap.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
}

function scrollToMeasure(id, force = false) {
  const el = state.els.measureEls.get(id);
  if (!el) return;
  const r = barRect(el).getBoundingClientRect();
  const w = ui.scoreWrap.getBoundingClientRect();
  const margin = 40;
  if (force || r.top < w.top + margin || r.bottom > w.bottom - margin) {
    const target = ui.scoreWrap.scrollTop + (r.top - w.top) - Math.max(margin, (w.height - r.height) / 3);
    ui.scoreWrap.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
  }
}

function fmt(ms) {
  const s = Math.max(0, ms) / 1000;
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`;
}

function updateTime(pos) {
  const total = state.model ? state.model.duration : 0;
  ui.time.textContent = `${fmt(pos)} / ${fmt(total)}`;
}

// ── Files: picker and drag-and-drop ──────────────────────────────────────────

ui.fileInput.addEventListener('change', () => {
  openFile(ui.fileInput.files[0]);
  ui.fileInput.value = '';
});
ui.exampleBtn.addEventListener('click', openExample);

let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
  e.preventDefault();
  dragDepth += 1;
  ui.dropOverlay.classList.remove('hidden');
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) ui.dropOverlay.classList.add('hidden');
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  ui.dropOverlay.classList.add('hidden');
  openFile(e.dataTransfer?.files?.[0]);
});

// ── Keyboard ─────────────────────────────────────────────────────────────────

window.addEventListener('keydown', (e) => {
  const tag = (e.target.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
  if (e.key === ' ') { e.preventDefault(); togglePlay(); }
  else if (e.key === 'Escape') clearSelection();
  else if (e.key === 'r' || e.key === 'R') { ui.loop.checked = !ui.loop.checked; player.setLoop(ui.loop.checked); }
  else if (e.key === 's' || e.key === 'S') stopPlayback();
  else if (e.key === '+' || e.key === '=') zoom(5);
  else if (e.key === '-') zoom(-5);
});

// ── Start-up ─────────────────────────────────────────────────────────────────

ui.title.addEventListener('click', () => {
  const t = cycleTheme();
  ui.title.title = `Theme: ${t.name} (click to change)`;
});
ui.zoomIn.addEventListener('click', () => zoom(5));
ui.chords.addEventListener('change', () => ui.score.classList.toggle('hide-harm', !ui.chords.checked));
ui.zoomOut.addEventListener('click', () => zoom(-5));

const theme = initTheme();
ui.title.title = `Theme: ${theme.name} (click to change)`;
updatePlayButton();
updateSelectionInfo();

// Start downloading the engraver straight away so the first file opens quickly.
setStatus('Loading the engraver…', 'busy');
loadToolkit()
  .then((tk) => {
    state.tk = tk;
    // Open the default score unless the user has already opened one.
    if (!state.model) openDefault();
  })
  .catch((err) => {
    console.error(err);
    setStatus('Could not load the engraver. Check your connection and reload.', 'error');
  });

// Debug hook for automated tests
window.__scorePlayer = { state, player, bank, openBuffer };
