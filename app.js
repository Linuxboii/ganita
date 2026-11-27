// Ganita: plotting UI. All math lives in engine.js.
import { parse, compile, derivative, simplify, toString, freeVariables, findRoots, MathError } from './engine.js';

const $ = (s, r = document) => r.querySelector(s);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

const PALETTE = ['#c0392b', '#1f5fad', '#7b3fa6', '#c77c00', '#0e8a86', '#5b5b5b'];
const DARK_PALETTE = ['#ff7a6b', '#79aef7', '#c79bf0', '#f0b44a', '#4fd1c5', '#c8c8c8'];
const NAMES = ['f', 'g', 'h', 'p', 'q', 'r', 'u', 'v', 'w'];
const STORE = 'ganita-state-v1';

/* ---------------- state ---------------- */
let seq = 0;
const state = {
  fns: [],
  vars: {},              // name -> { value, min, max, step }
  view: { cx: 0, cy: 0, ppu: 60 },
  showPoints: true,
};
const DEFAULT_VIEW = { cx: 0, cy: 0, ppu: 60 };

function load() {
  try {
    const raw = localStorage.getItem(STORE);
    if (!raw) return false;
    const s = JSON.parse(raw);
    if (!Array.isArray(s.fns)) return false;
    s.fns.forEach(f => addFn(String(f.src || ''), { visible: f.visible !== false, showD: !!f.showD, render: false }));
    state.vars = s.vars && typeof s.vars === 'object' ? s.vars : {};
    if (s.view && Number.isFinite(s.view.ppu)) state.view = { cx: +s.view.cx || 0, cy: +s.view.cy || 0, ppu: clamp(+s.view.ppu, 1e-3, 1e7) };
    state.showPoints = s.showPoints !== false;
    return state.fns.length > 0;
  } catch (e) { return false; }
}
let saveTimer = 0;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(STORE, JSON.stringify({
        fns: state.fns.map(f => ({ src: f.src, visible: f.visible, showD: f.showD })),
        vars: state.vars, view: state.view, showPoints: state.showPoints,
      }));
    } catch (e) { /* storage unavailable */ }
  }, 250);
}

/* ---------------- theme ---------------- */
function isDark() {
  const t = document.documentElement.dataset.theme;
  return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
}
const themeBtn = $('#themeToggle');
function paintTheme() {
  themeBtn.textContent = isDark() ? 'Graph paper' : 'Chalkboard';
  themeBtn.setAttribute('aria-pressed', String(isDark()));
  state.fns.forEach(f => f.row.style.setProperty('--c', colorOf(f)));
  requestDraw();
  renderPoints();
}
themeBtn.addEventListener('click', () => {
  const next = isDark() ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('ganita-theme', next); } catch (e) { /* ignore */ }
  paintTheme();
});
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', paintTheme);
const colorOf = f => (isDark() ? DARK_PALETTE : PALETTE)[f.colorIndex % PALETTE.length];
const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/* ---------------- function rows ---------------- */
const fnList = $('#fnList');
const tpl = $('#fnTemplate');

function usedNames() { return new Set(state.fns.map(f => f.name)); }

function addFn(src, opts = {}) {
  const used = usedNames();
  const name = NAMES.find(n => !used.has(n)) || `f${state.fns.length + 1}`;
  const usedColors = new Set(state.fns.map(f => f.colorIndex));
  let colorIndex = 0;
  while (usedColors.has(colorIndex) && colorIndex < PALETTE.length) colorIndex++;
  const f = {
    id: ++seq, name, src, colorIndex: colorIndex % PALETTE.length,
    visible: opts.visible !== false, showD: !!opts.showD,
    ast: null, fn: null, dAst: null, dfn: null, error: '', dError: '',
  };
  const row = tpl.content.firstElementChild.cloneNode(true);
  f.row = row;
  const input = $('.expr', row);
  const inputId = `expr-${f.id}`;
  input.id = inputId;
  $('.fn-label', row).htmlFor = inputId;
  $('.fn-name', row).textContent = name;
  input.value = src;
  input.setAttribute('aria-describedby', `err-${f.id} der-${f.id}`);
  $('.fn-error', row).id = `err-${f.id}`;
  $('.fn-deriv', row).id = `der-${f.id}`;
  $('.vis', row).checked = f.visible;
  $('.showD', row).checked = f.showD;
  row.style.setProperty('--c', colorOf(f));

  input.addEventListener('input', () => { f.src = input.value; compileFn(f); afterChange(); });
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const idx = state.fns.indexOf(f);
      const nextFn = state.fns[idx + 1];
      if (nextFn) $('.expr', nextFn.row).focus();
      else { const nf = addFn(''); afterChange(); $('.expr', nf.row).focus(); }
    }
  });
  $('.vis', row).addEventListener('change', e => { f.visible = e.target.checked; row.classList.toggle('is-hidden', !f.visible); afterChange(); });
  $('.showD', row).addEventListener('change', e => { f.showD = e.target.checked; afterChange(); });
  $('.remove', row).addEventListener('click', () => {
    const idx = state.fns.indexOf(f);
    state.fns.splice(idx, 1);
    row.remove();
    const target = state.fns[Math.min(idx, state.fns.length - 1)];
    if (target) $('.expr', target.row).focus(); else $('#addFn').focus();
    afterChange();
  });
  row.classList.toggle('is-hidden', !f.visible);
  fnList.append(row);
  state.fns.push(f);
  compileFn(f);
  return f;
}

function compileFn(f) {
  const row = f.row;
  const errEl = $('.fn-error', row), dEl = $('.fn-deriv', row), input = $('.expr', row);
  f.ast = f.fn = f.dAst = f.dfn = null;
  f.error = f.dError = '';
  if (!f.src.trim()) {
    errEl.textContent = ''; dEl.textContent = ''; input.removeAttribute('aria-invalid');
    return;
  }
  try {
    f.ast = parse(f.src);
    f.fn = compile(f.ast);
  } catch (e) {
    f.ast = f.fn = null;
    f.error = e instanceof MathError ? e.message + (e.pos >= 0 ? ` (at character ${e.pos + 1})` : '') : 'Could not read this expression';
  }
  if (f.ast) {
    try {
      f.dAst = simplify(derivative(f.ast, 'x'));
      f.dfn = compile(f.dAst);
    } catch (e) {
      f.dError = e instanceof MathError ? e.message : 'No derivative available';
    }
  }
  errEl.textContent = f.error;
  input.setAttribute('aria-invalid', String(!!f.error));
  dEl.replaceChildren();
  if (f.dAst) {
    const v = document.createElement('var');
    v.textContent = `${f.name}′(x)`;
    dEl.append(v, ' = ' + toString(f.dAst));
  } else if (f.dError) {
    dEl.textContent = f.dError;
  }
  $('.showD', row).disabled = !f.dfn;
}

$('#addFn').addEventListener('click', () => {
  if (state.fns.length >= NAMES.length) return;
  const f = addFn('');
  afterChange();
  $('.expr', f.row).focus();
});

$('#clearAll').addEventListener('click', () => {
  state.fns.forEach(f => f.row.remove());
  state.fns = [];
  state.vars = {};
  state.view = { ...DEFAULT_VIEW };
  seed();
  afterChange();
});

/* ---------------- variables ---------------- */
function syncVariables() {
  const needed = new Set();
  for (const f of state.fns) if (f.ast) for (const v of freeVariables(f.ast)) if (v !== 'x') needed.add(v);
  for (const n of needed) if (!state.vars[n]) state.vars[n] = { value: 1, min: -5, max: 5, step: 0.1 };
  const list = $('#varList');
  const shown = [...needed].sort();
  $('#varBlock').hidden = shown.length === 0;
  // rebuild only when the set of variables changes, so sliders keep focus while dragging
  const key = shown.join(',');
  if (list.dataset.key === key) return;
  list.dataset.key = key;
  list.replaceChildren();
  for (const n of shown) {
    const v = state.vars[n];
    const id = `var-${n}`;
    const row = document.createElement('div');
    row.className = 'var';
    const label = document.createElement('label');
    label.htmlFor = id; label.textContent = n;
    const range = Object.assign(document.createElement('input'), { type: 'range', id, min: v.min, max: v.max, step: v.step, value: v.value });
    const numIn = Object.assign(document.createElement('input'), { type: 'number', step: v.step, value: v.value });
    numIn.setAttribute('aria-label', `${n} value`);
    range.addEventListener('input', () => { v.value = +range.value; numIn.value = range.value; afterChange(false); });
    numIn.addEventListener('input', () => {
      const x = parseFloat(numIn.value);
      if (!Number.isFinite(x)) return;
      v.value = x;
      if (x < v.min) { v.min = Math.floor(x); range.min = v.min; }
      if (x > v.max) { v.max = Math.ceil(x); range.max = v.max; }
      range.value = x;
      afterChange(false);
    });
    row.append(label, range, numIn);
    list.append(row);
  }
}
function scope() {
  const s = { x: 0 };
  for (const [k, v] of Object.entries(state.vars)) s[k] = v.value;
  return s;
}

/* ---------------- canvas & view ---------------- */
const canvas = $('#plot');
const ctx = canvas.getContext('2d');
const wrap = $('#canvasWrap');
let W = 0, H = 0, DPR = 1;

function resize() {
  DPR = window.devicePixelRatio || 1;
  W = wrap.clientWidth; H = wrap.clientHeight;
  canvas.width = Math.max(1, Math.round(W * DPR));
  canvas.height = Math.max(1, Math.round(H * DPR));
  requestDraw();
  schedulePoints();
}
new ResizeObserver(resize).observe(wrap);

const toPx = x => (x - state.view.cx) * state.view.ppu + W / 2;
const toPy = y => (state.view.cy - y) * state.view.ppu + H / 2;
const fromPx = px => (px - W / 2) / state.view.ppu + state.view.cx;
const fromPy = py => state.view.cy - (py - H / 2) / state.view.ppu;

function zoomAt(px, py, factor) {
  const v = state.view;
  const x = fromPx(px), y = fromPy(py);
  v.ppu = clamp(v.ppu * factor, 1e-3, 1e7);
  v.cx = x - (px - W / 2) / v.ppu;
  v.cy = y + (py - H / 2) / v.ppu;
  viewChanged();
}
function viewChanged() { requestDraw(); schedulePoints(); save(); }

// pointer: pan with one pointer, pinch with two
const pointers = new Map();
let pinch = null;
canvas.addEventListener('pointerdown', e => {
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
  canvas.classList.add('is-panning');
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) };
  }
});
canvas.addEventListener('pointermove', e => {
  hover = { x: e.offsetX, y: e.offsetY };
  const p = pointers.get(e.pointerId);
  if (p) {
    if (pointers.size === 1) {
      state.view.cx -= (e.offsetX - p.x) / state.view.ppu;
      state.view.cy += (e.offsetY - p.y) / state.view.ppu;
      p.x = e.offsetX; p.y = e.offsetY;
      viewChanged();
    } else if (pointers.size === 2 && pinch) {
      p.x = e.offsetX; p.y = e.offsetY;
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch.d > 0 && d > 0) zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, d / pinch.d);
      pinch.d = d;
    }
  }
  updateReadout();
  requestDraw();
});
const endPointer = e => {
  pointers.delete(e.pointerId);
  if (pointers.size < 2) pinch = null;
  if (pointers.size === 0) canvas.classList.remove('is-panning');
};
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('pointerleave', () => { if (!pointers.size) { hover = null; requestDraw(); } });
canvas.addEventListener('wheel', e => {
  e.preventDefault();
  const factor = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015));
  zoomAt(e.offsetX, e.offsetY, factor);
}, { passive: false });
canvas.addEventListener('keydown', e => {
  const step = 80 / state.view.ppu;
  let handled = true;
  switch (e.key) {
    case 'ArrowLeft': state.view.cx -= step; viewChanged(); break;
    case 'ArrowRight': state.view.cx += step; viewChanged(); break;
    case 'ArrowUp': state.view.cy += step; viewChanged(); break;
    case 'ArrowDown': state.view.cy -= step; viewChanged(); break;
    case '+': case '=': zoomAt(W / 2, H / 2, 1.25); break;
    case '-': case '_': zoomAt(W / 2, H / 2, 0.8); break;
    case '0': state.view = { ...DEFAULT_VIEW }; viewChanged(); break;
    default: handled = false;
  }
  if (handled) e.preventDefault();
});
$('#zoomIn').addEventListener('click', () => zoomAt(W / 2, H / 2, 1.4));
$('#zoomOut').addEventListener('click', () => zoomAt(W / 2, H / 2, 1 / 1.4));
$('#resetView').addEventListener('click', () => { state.view = { ...DEFAULT_VIEW }; viewChanged(); });

let hover = null;
const readout = $('#readout');
function fmt(v) {
  if (!Number.isFinite(v)) return v > 0 ? '∞' : v < 0 ? '-∞' : 'undefined';
  if (Math.abs(v) < 1e-10) return '0';
  const a = Math.abs(v);
  if (a >= 1e6 || a < 1e-4) return v.toExponential(3);
  return String(Number(v.toPrecision(6)));
}
function updateReadout() {
  if (!hover) return;
  readout.textContent = `x ${fmt(fromPx(hover.x))}, y ${fmt(fromPy(hover.y))}`;
}

/* ---------------- drawing ---------------- */
let drawQueued = false;
function requestDraw() {
  if (drawQueued) return;
  drawQueued = true;
  requestAnimationFrame(() => { drawQueued = false; draw(); });
}

function niceStep(raw) {
  const p = 10 ** Math.floor(Math.log10(raw));
  const m = raw / p;
  if (m <= 1) return { major: p, minor: p / 5 };
  if (m <= 2) return { major: 2 * p, minor: p / 2 };
  if (m <= 5) return { major: 5 * p, minor: p };
  return { major: 10 * p, minor: 2 * p };
}
function labelFor(v, step) {
  if (Math.abs(v) < step * 1e-6) return '0';
  const decimals = Math.max(0, -Math.floor(Math.log10(step)));
  if (Math.abs(v) >= 1e6 || (Math.abs(v) < 1e-4)) return v.toExponential(1);
  return v.toFixed(decimals).replace('-', '−');
}

function drawGrid() {
  const { major, minor } = niceStep(90 / state.view.ppu);
  const x0 = fromPx(0), x1 = fromPx(W), y0 = fromPy(H), y1 = fromPy(0);
  const lines = (step, color, width) => {
    ctx.strokeStyle = color; ctx.lineWidth = width;
    ctx.beginPath();
    for (let x = Math.ceil(x0 / step) * step; x <= x1; x += step) { const px = Math.round(toPx(x)) + 0.5; ctx.moveTo(px, 0); ctx.lineTo(px, H); }
    for (let y = Math.ceil(y0 / step) * step; y <= y1; y += step) { const py = Math.round(toPy(y)) + 0.5; ctx.moveTo(0, py); ctx.lineTo(W, py); }
    ctx.stroke();
  };
  lines(minor, css('--grid-minor'), 1);
  lines(major, css('--grid-major'), 1);

  // axes
  const ax = toPx(0), ay = toPy(0);
  ctx.strokeStyle = css('--axis'); ctx.lineWidth = 1.5;
  ctx.beginPath();
  if (ax >= 0 && ax <= W) { ctx.moveTo(Math.round(ax) + 0.5, 0); ctx.lineTo(Math.round(ax) + 0.5, H); }
  if (ay >= 0 && ay <= H) { ctx.moveTo(0, Math.round(ay) + 0.5); ctx.lineTo(W, Math.round(ay) + 0.5); }
  ctx.stroke();

  // labels, pinned to the edge when the axis is off screen
  ctx.fillStyle = css('--muted');
  ctx.font = '11px "IBM Plex Mono", ui-monospace, monospace';
  const ly = clamp(ay + 14, 14, H - 6);
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  for (let x = Math.ceil(x0 / major) * major; x <= x1; x += major) {
    if (Math.abs(x) < major * 1e-6) continue;
    ctx.fillText(labelFor(x, major), toPx(x), ly);
  }
  const lx = clamp(ax - 6, 40, W - 6);
  ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  for (let y = Math.ceil(y0 / major) * major; y <= y1; y += major) {
    if (Math.abs(y) < major * 1e-6) continue;
    ctx.fillText(labelFor(y, major), lx, toPy(y));
  }
  if (ax >= 0 && ax <= W && ay >= 0 && ay <= H) { ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic'; ctx.fillText('0', ax - 5, ay + 14); }
}

// Adaptive sampler: subdivide where the chord misses the midpoint by more than a fraction of a pixel,
// and lift the pen at discontinuities and outside the domain.
function plot(fn, color, dashed) {
  const sc = scope();
  const evalAt = x => { sc.x = x; return fn(sc); };
  const N = Math.max(60, Math.ceil(W / 5));
  const xa0 = fromPx(-2), xb0 = fromPx(W + 2);
  const MAX_DEPTH = 9;
  let budget = 80000;
  const LIM = H * 4;
  let pen = false;
  ctx.beginPath();
  const emit = (x, y) => {
    if (!Number.isFinite(y)) { pen = false; return; }
    const px = toPx(x), py = clamp(toPy(y), -LIM, H + LIM);
    if (pen) ctx.lineTo(px, py); else { ctx.moveTo(px, py); pen = true; }
  };
  const refine = (xa, ya, xb, yb, depth) => {
    const fa = Number.isFinite(ya), fb = Number.isFinite(yb);
    if (budget-- <= 0) { emit(xb, yb); return; }
    const xm = (xa + xb) / 2, ym = evalAt(xm), fm = Number.isFinite(ym);
    if (depth < MAX_DEPTH) {
      if (fa && fb && fm) {
        const pa = toPy(ya), pb = toPy(yb), pm = toPy(ym);
        const offAbove = pa < -10 && pb < -10 && pm < -10, offBelow = pa > H + 10 && pb > H + 10 && pm > H + 10;
        if (offAbove || offBelow) { pen = false; emit(xb, yb); return; }
        if (Math.abs(pm - (pa + pb) / 2) < 0.3) { emit(xb, yb); return; }
      } else if (!fa && !fb && !fm) { emit(xb, yb); return; }
      refine(xa, ya, xm, ym, depth + 1);
      refine(xm, ym, xb, yb, depth + 1);
      return;
    }
    if (fa && fb) {
      const pa = toPy(ya), pb = toPy(yb), jump = Math.abs(pa - pb);
      if (jump > 3) {
        const continuous = fm && Math.abs(toPy(ym) - pa) < 0.85 * jump && Math.abs(toPy(ym) - pb) < 0.85 * jump;
        if (!continuous) pen = false;
      }
    }
    emit(xb, yb);
  };
  let xa = xa0, ya = evalAt(xa);
  emit(xa, ya);
  for (let i = 1; i <= N; i++) {
    const xb = xa0 + (xb0 - xa0) * (i / N);
    const yb = evalAt(xb);
    refine(xa, ya, xb, yb, 0);
    xa = xb; ya = yb;
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = dashed ? 1.75 : 2.5;
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.setLineDash(dashed ? [7, 6] : []);
  ctx.stroke();
  ctx.setLineDash([]);
}

function draw() {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.fillStyle = css('--paper');
  ctx.fillRect(0, 0, W, H);
  drawGrid();
  for (const f of state.fns) {
    if (!f.visible || !f.fn) continue;
    if (f.showD && f.dfn) plot(f.dfn, colorOf(f), true);
    plot(f.fn, colorOf(f), false);
  }
  if (state.showPoints) drawPoints();
  drawTrace();
}

function drawPoints() {
  const ring = css('--pt-ring');
  for (const p of points) {
    const px = toPx(p.x), py = toPy(p.y);
    if (px < -10 || px > W + 10 || py < -10 || py > H + 10) continue;
    ctx.beginPath();
    if (p.kind === 'root') ctx.arc(px, py, 5, 0, Math.PI * 2);
    else { ctx.moveTo(px, py - 6.5); ctx.lineTo(px + 6.5, py); ctx.lineTo(px, py + 6.5); ctx.lineTo(px - 6.5, py); ctx.closePath(); }
    ctx.fillStyle = p.color; ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = ring; ctx.stroke();
  }
}

function drawTrace() {
  if (!hover || pointers.size) return;
  // point label if near a marked point
  if (state.showPoints) {
    const near = points.find(p => Math.hypot(toPx(p.x) - hover.x, toPy(p.y) - hover.y) < 9);
    if (near) { tag(toPx(near.x), toPy(near.y), `${near.label}  (${fmt(near.x)}, ${fmt(near.y)})`); return; }
  }
  const x = fromPx(hover.x);
  const sc = scope(); sc.x = x;
  ctx.strokeStyle = css('--muted'); ctx.lineWidth = 1; ctx.setLineDash([3, 4]);
  ctx.beginPath(); ctx.moveTo(Math.round(hover.x) + 0.5, 0); ctx.lineTo(Math.round(hover.x) + 0.5, H); ctx.stroke();
  ctx.setLineDash([]);
  for (const f of state.fns) {
    if (!f.visible || !f.fn) continue;
    const y = f.fn(sc);
    if (!Number.isFinite(y)) continue;
    const py = toPy(y);
    if (py < 0 || py > H) continue;
    ctx.beginPath(); ctx.arc(hover.x, py, 4, 0, Math.PI * 2);
    ctx.fillStyle = colorOf(f); ctx.fill();
    ctx.fillStyle = css('--ink');
    ctx.font = '12px "IBM Plex Mono", ui-monospace, monospace';
    ctx.textAlign = hover.x > W - 140 ? 'right' : 'left'; ctx.textBaseline = 'bottom';
    ctx.fillText(`${f.name} = ${fmt(y)}`, hover.x + (hover.x > W - 140 ? -8 : 8), py - 4);
  }
}

function tag(px, py, text) {
  ctx.font = '12px "IBM Plex Mono", ui-monospace, monospace';
  const w = ctx.measureText(text).width + 14;
  let bx = px + 10, by = py - 30;
  if (bx + w > W - 4) bx = px - 10 - w;
  if (by < 4) by = py + 10;
  ctx.fillStyle = css('--rail'); ctx.strokeStyle = css('--line'); ctx.lineWidth = 1;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(bx, by, w, 22, 5); else ctx.rect(bx, by, w, 22);
  ctx.fill(); ctx.stroke();
  ctx.fillStyle = css('--ink'); ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText(text, bx + 7, by + 11);
}

/* ---------------- roots & intersections ---------------- */
let points = [];
let pointsTimer = 0;
function schedulePoints() {
  clearTimeout(pointsTimer);
  pointsTimer = setTimeout(computePoints, 140);
}
function computePoints() {
  const x0 = fromPx(0), x1 = fromPx(W);
  const sc = scope();
  const live = state.fns.filter(f => f.visible && f.fn);
  const evalF = f => x => { sc.x = x; return f.fn(sc); };
  const out = [];
  for (const f of live) {
    const g = evalF(f);
    for (const r of findRoots(g, x0, x1, 900, 40)) out.push({ kind: 'root', x: r, y: 0, color: colorOf(f), c2: colorOf(f), label: `${f.name} = 0` });
  }
  for (let i = 0; i < live.length; i++) {
    for (let j = i + 1; j < live.length; j++) {
      const a = evalF(live[i]), b = evalF(live[j]);
      const diff = x => a(x) - b(x);
      for (const r of findRoots(diff, x0, x1, 900, 40)) {
        const y = a(r);
        // an intersection on the x-axis that is already a root of one curve adds nothing
        const dup = Math.abs(y) < 1e-6 && out.some(p => p.kind === 'root' && Math.abs(p.x - r) < (x1 - x0) * 1e-4);
        if (Number.isFinite(y) && !dup) out.push({ kind: 'cross', x: r, y, color: colorOf(live[i]), c2: colorOf(live[j]), label: `${live[i].name} = ${live[j].name}` });
      }
    }
  }
  out.sort((p, q) => p.x - q.x);
  points = out.slice(0, 80);
  renderPoints();
  requestDraw();
}
function renderPoints() {
  const list = $('#ptList');
  list.replaceChildren();
  if (!points.length) {
    const li = document.createElement('li');
    li.className = 'pt-empty';
    li.textContent = state.fns.some(f => f.fn) ? 'No roots or intersections in this window. Zoom out to search wider.' : 'Add a function to find its roots.';
    list.append(li);
    return;
  }
  for (const p of points) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    const dot = document.createElement('span');
    dot.className = 'pt-dot' + (p.kind === 'cross' ? ' cross' : '');
    dot.style.setProperty('--c', p.color); dot.style.setProperty('--c2', p.c2);
    const name = document.createElement('span'); name.textContent = p.label;
    const coord = document.createElement('span'); coord.className = 'pt-coord'; coord.textContent = `(${fmt(p.x)}, ${fmt(p.y)})`;
    b.append(dot, name, coord);
    b.setAttribute('aria-label', `${p.kind === 'root' ? 'Root' : 'Intersection'} ${p.label} at x ${fmt(p.x)}, y ${fmt(p.y)}. Center the graph here.`);
    b.addEventListener('click', () => { state.view.cx = p.x; state.view.cy = p.y; viewChanged(); });
    li.append(b);
    list.append(li);
  }
}
$('#showPoints').addEventListener('change', e => { state.showPoints = e.target.checked; save(); requestDraw(); });

/* ---------------- glue ---------------- */
function afterChange(rebuildVars = true) {
  if (rebuildVars) syncVariables();
  $('#addFn').disabled = state.fns.length >= NAMES.length;
  requestDraw();
  schedulePoints();
  save();
}

function seed() {
  addFn('sin(x)');
  addFn('x^2/4 - 1');
  addFn('a*exp(-x^2)');
  state.vars.a = { value: 1.5, min: -5, max: 5, step: 0.1 };
}

if (!load()) seed();
$('#showPoints').checked = state.showPoints;
syncVariables();
paintTheme();
resize();
afterChange();
