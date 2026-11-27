// Frame order: put shuffled video frames back in order.
//
// Idea: consecutive frames look alike, so the right order is (close to) the
// shortest path through all frames, where "distance" is how different two
// frames look. We build a distance matrix, find a short open path (nearest
// neighbour starts + 2-opt + Or-opt), then guess which end is the beginning.

import {readdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {PNG} from 'pngjs';

const dir = process.argv[2] ?? '/frames';
const TIME_BUDGET_MS = 25000;
const startTime = Date.now();
const timeLeft = () => TIME_BUDGET_MS - (Date.now() - startTime);

// ---------------------------------------------------------------- features

const FINE_SMALL = 64;  // fine grid (cells per side) for normal-length videos
const FINE_LARGE = 32;  // coarser grid for long videos (n > LONG_VIDEO), to stay fast
const LONG_VIDEO = 500;
const COARSE = 8;
const POW = 2;     // 2 = RMS distance: localized changes (small moving things, text) count more

// Average RGB over a g x g grid of cells. Returns Float32Array(g*g*3).
function gridAverage(data, w, h, g) {
  const out = new Float32Array(g * g * 3);
  for (let cy = 0; cy < g; cy++) {
    const y0 = Math.floor(cy * h / g), y1 = Math.max(y0 + 1, Math.floor((cy + 1) * h / g));
    for (let cx = 0; cx < g; cx++) {
      const x0 = Math.floor(cx * w / g), x1 = Math.max(x0 + 1, Math.floor((cx + 1) * w / g));
      let r = 0, gg = 0, b = 0, n = 0;
      for (let y = y0; y < Math.min(y1, h); y++) {
        for (let x = x0; x < Math.min(x1, w); x++) {
          const i = (y * w + x) * 4;
          r += data[i]; gg += data[i + 1]; b += data[i + 2]; n++;
        }
      }
      const o = (cy * g + cx) * 3;
      if (n) { out[o] = r / n; out[o + 1] = gg / n; out[o + 2] = b / n; }
    }
  }
  return out;
}

function featuresOf(file, FINE) {
  const png = PNG.sync.read(readFileSync(file));
  const {width: w, height: h, data} = png; // always RGBA
  const fine = gridAverage(data, w, h, FINE);
  const coarse = gridAverage(data, w, h, COARSE);
  const f = new Float32Array(fine.length + coarse.length);
  f.set(fine, 0);
  // Coarse part is weighted up so that it counts about as much as the fine part.
  const k = fine.length / coarse.length;
  for (let i = 0; i < coarse.length; i++) f[fine.length + i] = coarse[i] * Math.sqrt(k);
  // Mean brightness, used later to guess the direction.
  let sum = 0;
  for (let i = 0; i < fine.length; i += 3) sum += 0.299 * fine[i] + 0.587 * fine[i + 1] + 0.114 * fine[i + 2];
  return {f, luma: sum / (fine.length / 3)};
}

function distanceMatrix(feats) {
  const n = feats.length;
  const D = new Float32Array(n * n);
  for (let a = 0; a < n; a++) {
    const fa = feats[a].f;
    for (let b = a + 1; b < n; b++) {
      const fb = feats[b].f;
      let s = 0;
      for (let i = 0; i < fa.length; i++) { const x = Math.abs(fa[i] - fb[i]); s += POW === 2 ? x * x : x; }
      D[a * n + b] = D[b * n + a] = POW === 2 ? Math.sqrt(s / fa.length) : s / fa.length;
    }
  }
  return D;
}

// ------------------------------------------------------------------ solver

function makeSolver(D, n) {
  // Distance with "-1" meaning "no neighbour" (path end): costs nothing.
  const d = (a, b) => (a < 0 || b < 0 ? 0 : D[a * n + b]);

  const pathLength = p => {
    let s = 0;
    for (let i = 0; i + 1 < p.length; i++) s += D[p[i] * n + p[i + 1]];
    return s;
  };

  function nearestNeighbour(start) {
    const used = new Uint8Array(n);
    const p = [start];
    used[start] = 1;
    let cur = start;
    for (let k = 1; k < n; k++) {
      let best = -1, bd = Infinity;
      for (let j = 0; j < n; j++) {
        if (!used[j] && D[cur * n + j] < bd) { bd = D[cur * n + j]; best = j; }
      }
      used[best] = 1; p.push(best); cur = best;
    }
    return p;
  }

  // Reverse path[i..j] if that shortens the path. Works for open paths.
  function twoOpt(p) {
    let improved = false;
    for (let i = 0; i < n - 1; i++) {
      for (let j = i + 1; j < n; j++) {
        const before = i > 0 ? p[i - 1] : -1;
        const after = j < n - 1 ? p[j + 1] : -1;
        const delta = d(before, p[j]) + d(p[i], after) - d(before, p[i]) - d(p[j], after);
        if (delta < -1e-9) {
          for (let a = i, b = j; a < b; a++, b--) { const t = p[a]; p[a] = p[b]; p[b] = t; }
          improved = true;
        }
      }
      if (timeLeft() < 0) return improved;
    }
    return improved;
  }

  // Move a short segment (1..3 frames, maybe reversed) somewhere else.
  function orOpt(p) {
    let improved = false;
    for (let L = 1; L <= 3; L++) {
      for (let i = 0; i + L <= p.length; i++) {
        const s0 = p[i], sL = p[i + L - 1];
        const pr = i > 0 ? p[i - 1] : -1;
        const nx = i + L < p.length ? p[i + L] : -1;
        const gain = d(pr, s0) + d(sL, nx) - d(pr, nx);
        const rem = p.slice(0, i).concat(p.slice(i + L));
        let bestDelta = -1e-9, bestK = -2, bestRev = false;
        for (let k = -1; k < rem.length; k++) {
          const a = k >= 0 ? rem[k] : -1;
          const b = k + 1 < rem.length ? rem[k + 1] : -1;
          const base = -d(a, b);
          const fwd = d(a, s0) + d(sL, b) + base - gain;
          const rev = d(a, sL) + d(s0, b) + base - gain;
          if (fwd < bestDelta) { bestDelta = fwd; bestK = k; bestRev = false; }
          if (rev < bestDelta) { bestDelta = rev; bestK = k; bestRev = true; }
        }
        if (bestK > -2) {
          const seg = p.slice(i, i + L);
          if (bestRev) seg.reverse();
          rem.splice(bestK + 1, 0, ...seg);
          for (let t = 0; t < p.length; t++) p[t] = rem[t];
          improved = true;
        }
      }
      if (timeLeft() < 0) return improved;
    }
    return improved;
  }

  function localSearch(p) {
    while (timeLeft() > 0) {
      const a = twoOpt(p);
      const b = orOpt(p);
      if (!a && !b) break;
    }
    return p;
  }

  function solve() {
    if (n <= 2) return [...Array(n).keys()];
    // Try several starting frames; keep the best result.
    const maxStarts = n <= 200 ? n : 40;
    const cands = [];
    for (let k = 0; k < maxStarts; k++) cands.push(nearestNeighbour(Math.floor(k * n / maxStarts)));
    // Cheap first pass: NN only, then refine the most promising few.
    cands.sort((x, y) => pathLength(x) - pathLength(y));
    let best = null, bestLen = Infinity;
    for (const c of cands.slice(0, Math.min(5, cands.length))) {
      if (best && timeLeft() < 0) break;
      localSearch(c);
      const len = pathLength(c);
      if (len < bestLen) { bestLen = len; best = c; }
    }
    return best;
  }

  return {solve};
}

// ----------------------------------------------------------------- direction

// A path has no built-in direction. Videos very often fade in from black (or
// out to black), so if one end is clearly darker we put it first.
function orient(path, feats) {
  const k = Math.max(1, Math.min(3, Math.floor(path.length / 4)));
  const mean = idx => idx.reduce((s, i) => s + feats[i].luma, 0) / idx.length;
  const head = mean(path.slice(0, k));
  const tail = mean(path.slice(-k));
  if (tail < head - 1) path.reverse();
  return path;
}

// ---------------------------------------------------------------------- main

const names = readdirSync(dir).filter(name => name.toLowerCase().endsWith('.png')).sort();
const n = names.length;
const fineGrid = n > LONG_VIDEO ? FINE_LARGE : FINE_SMALL;
const feats = names.map(name => featuresOf(join(dir, name), fineGrid));
const order = n === 0 ? [] : makeSolver(distanceMatrix(feats), n).solve();
orient(order, feats);

if (new Set(order).size !== n) throw new Error('bug: not a permutation');
for (const i of order) console.log(names[i]);
