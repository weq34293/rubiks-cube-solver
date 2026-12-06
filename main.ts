// Token-free cube solver for rubiks-cube-solver-01: Kociemba two-phase search with complete
// phase-1 enumeration, optimal phase-2 per candidate, an inverse-cube view, and a deterministic
// node budget shared across the set. Tables are generated at startup; the repo ships code only.
//
// Run locally:  MAKEFUN_INPUT_DIR=<input> MAKEFUN_OUTPUT_DIR=<output> node main.ts

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ------------------------------------------------------------------ cubie model
// Corners URF UFL ULB UBR DFR DLF DBL DRB (0..7); edges UR UF UL UB DR DF DL DB FR FL BL BR (0..11).
// A state is cp/co (8) and ep/eo (12). Move numbers are face*3+power, faces U R F D L B,
// power 0/1/2 = quarter / half / counter-quarter (half-turn metric).

const FACES = 'URFDLB';
const fi = (f, n) => 9 * FACES.indexOf(f) + n - 1;
const CORNER_FACELET = [
  [fi('U', 9), fi('R', 1), fi('F', 3)], [fi('U', 7), fi('F', 1), fi('L', 3)],
  [fi('U', 1), fi('L', 1), fi('B', 3)], [fi('U', 3), fi('B', 1), fi('R', 3)],
  [fi('D', 3), fi('F', 9), fi('R', 7)], [fi('D', 1), fi('L', 9), fi('F', 7)],
  [fi('D', 7), fi('B', 9), fi('L', 7)], [fi('D', 9), fi('R', 9), fi('B', 7)],
];
const EDGE_FACELET = [
  [fi('U', 6), fi('R', 2)], [fi('U', 8), fi('F', 2)], [fi('U', 4), fi('L', 2)], [fi('U', 2), fi('B', 2)],
  [fi('D', 6), fi('R', 8)], [fi('D', 2), fi('F', 8)], [fi('D', 4), fi('L', 8)], [fi('D', 8), fi('B', 8)],
  [fi('F', 6), fi('R', 4)], [fi('F', 4), fi('L', 6)], [fi('B', 6), fi('L', 4)], [fi('B', 4), fi('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six clockwise quarter turns as cubie permutations with orientation deltas (the kit's cube definition).
const QUARTER = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

function solvedCubie() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
function cloneCubie(c) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}
// c := c * m (apply cubie move m after c).
function multiplyInto(c, m) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let to = 0; to < 8; to++) { const from = m.cp[to]; cp[to] = c.cp[from]; co[to] = (c.co[from] + m.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const from = m.ep[to]; ep[to] = c.ep[from]; eo[to] = (c.eo[from] + m.eo[to]) & 1; }
  c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
  return c;
}
// All 18 moves as cubie moves, built by composing quarter turns.
const MOVE_CUBIE = [];
for (let face = 0; face < 6; face++) {
  let cur = solvedCubie();
  for (let p = 0; p < 3; p++) { cur = multiplyInto(cloneCubie(cur), QUARTER[face]); MOVE_CUBIE.push(cur); }
}
function applyMove(c, m) { return multiplyInto(c, MOVE_CUBIE[m]); }

function inverseCubie(c) {
  const inv = solvedCubie();
  for (let i = 0; i < 8; i++) { inv.cp[c.cp[i]] = i; inv.co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { inv.ep[c.ep[i]] = i; inv.eo[c.ep[i]] = c.eo[i]; }
  return inv;
}
function isSolvedCubie(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

function cubieToFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) & 1]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}
function cubieFromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCubie();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); c.cp[i] = j; c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); c.ep[i] = j; c.eo[i] = o;
  }
  return cubieToFacelets(c) === s ? c : null;
}
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ------------------------------------------------------------------ coordinates

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800, 479001600];
const CNK = [];
for (let n = 0; n <= 12; n++) { CNK.push([]); for (let k = 0; k <= 12; k++) CNK[n].push(k > n ? 0 : FACT[n] / (FACT[k] * FACT[n - k])); }

function getTwist(c) { let v = 0; for (let i = 0; i < 7; i++) v = v * 3 + c.co[i]; return v; }
function setTwist(c, v) {
  let sum = 0;
  for (let i = 6; i >= 0; i--) { c.co[i] = v % 3; sum += c.co[i]; v = (v / 3) | 0; }
  c.co[7] = (3 - (sum % 3)) % 3;
}
function getFlip(c) { let v = 0; for (let i = 0; i < 11; i++) v = v * 2 + c.eo[i]; return v; }
function setFlip(c, v) {
  let sum = 0;
  for (let i = 10; i >= 0; i--) { c.eo[i] = v & 1; sum += c.eo[i]; v >>= 1; }
  c.eo[11] = sum & 1;
}
// Slice coordinate: which 4 of the 12 edge positions hold slice edges (ids 8..11), colex-ranked then
// complemented so the solved arrangement (positions 8,9,10,11) is 0.
function getSlice(c) {
  let rank = 0, k = 0;
  for (let p = 0; p < 12; p++) if (c.ep[p] >= 8) { rank += CNK[p][k + 1]; k++; }
  return 494 - rank;
}
function setSlice(c, v) {
  let rank = 494 - v;
  const pos = [];
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (CNK[p + 1][k] <= rank) p++;
    pos.push(p); rank -= CNK[p][k];
  }
  pos.reverse();
  const isSlicePos = new Array(12).fill(false);
  for (const p of pos) isSlicePos[p] = true;
  let s = 8, u = 0;
  for (let p = 0; p < 12; p++) c.ep[p] = isSlicePos[p] ? s++ : u++;
}
// Lehmer rank of a permutation array (values 0..n-1), bitmask form.
function permRank(a) {
  let rank = 0;
  let avail = (1 << a.length) - 1;
  for (let i = 0; i < a.length; i++) {
    const v = a[i];
    let smaller = 0;
    let bits = avail & ((1 << v) - 1);
    while (bits) { bits &= bits - 1; smaller++; }
    rank += smaller * FACT[a.length - 1 - i];
    avail &= ~(1 << v);
  }
  return rank;
}
function permUnrank(rank, n, base) {
  let avail = (1 << n) - 1;
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    let idx = (rank / FACT[i]) | 0;
    rank %= FACT[i];
    let v = 0;
    while (true) {
      if (avail & (1 << v)) { if (idx === 0) break; idx--; }
      v++;
    }
    out.push(base + v);
    avail &= ~(1 << v);
  }
  return out;
}
function getCornerPerm(c) { return permRank(c.cp); }
function setCornerPerm(c, v) { c.cp = permUnrank(v, 8, 0); }
function getUdEdgePerm(c) { return permRank(c.ep.slice(0, 8)); }
function setUdEdgePerm(c, v) {
  const p = permUnrank(v, 8, 0);
  for (let i = 0; i < 8; i++) c.ep[i] = p[i];
  for (let i = 8; i < 12; i++) c.ep[i] = i;
}
function getSlicePerm(c) { return permRank(c.ep.slice(8, 12).map((x) => x - 8)); }
function setSlicePerm(c, v) {
  const p = permUnrank(v, 4, 0);
  for (let i = 0; i < 8; i++) c.ep[i] = i;
  for (let i = 0; i < 4; i++) c.ep[8 + i] = p[i] + 8;
}
// Edge-6 coordinate: positions (colex rank) and order (Lehmer rank) of edges 0..5.
const edge6Seq = new Int8Array(6);
function getEdge6(c) {
  let comb = 0, k = 0;
  for (let i = 0; i < 12; i++) if (c.ep[i] < 6) { comb += CNK[i][k + 1]; edge6Seq[k] = c.ep[i]; k++; }
  return comb * 720 + permRank(edge6Seq);
}
function setEdge6(c, v) {
  let comb = Math.floor(v / 720);
  const order = permUnrank(v % 720, 6, 0);
  const pos = [0, 0, 0, 0, 0, 0];
  for (let k = 5; k >= 0; k--) {
    let p = k;
    while (CNK[p + 1][k + 1] <= comb) p++;
    pos[k] = p;
    comb -= CNK[p][k + 1];
  }
  let next = 6;
  for (let i = 0; i < 12; i++) c.ep[i] = -1;
  for (let k = 0; k < 6; k++) c.ep[pos[k]] = order[k];
  for (let i = 0; i < 12; i++) if (c.ep[i] < 0) c.ep[i] = next++;
}

// ------------------------------------------------------------------ tables

const N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 495, N_PERM = 40320, N_SPERM = 24, N_EDGE6 = 665280;
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16]; // U U2 U' R2 F2 D D2 D' L2 B2
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

// Allowed next moves by last face (6 = none): no same face twice, opposite faces only U<D, R<L, F<B.
function allowedMoves(moves) {
  const out = [];
  for (let last = 0; last < 7; last++) {
    out.push(moves.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3)));
  }
  return out;
}
const NEXT1 = allowedMoves(Array.from({ length: 18 }, (_, m) => m));
const NEXT2 = allowedMoves(MOVES2);
const NEXT2K = NEXT2.map((list) => list.map((m) => MOVES2.indexOf(m)));

function buildMoveTable(size, setter, getter, moves) {
  const table = new Uint32Array(size * moves.length);
  const c = solvedCubie();
  const tcp = new Array(8), tco = new Array(8), tep = new Array(12), teo = new Array(12);
  const applyInPlace = (m) => {
    const mv = MOVE_CUBIE[m];
    for (let to = 0; to < 8; to++) { const from = mv.cp[to]; tcp[to] = c.cp[from]; tco[to] = (c.co[from] + mv.co[to]) % 3; }
    for (let to = 0; to < 12; to++) { const from = mv.ep[to]; tep[to] = c.ep[from]; teo[to] = (c.eo[from] + mv.eo[to]) & 1; }
    for (let i = 0; i < 8; i++) { c.cp[i] = tcp[i]; c.co[i] = tco[i]; }
    for (let i = 0; i < 12; i++) { c.ep[i] = tep[i]; c.eo[i] = teo[i]; }
  };
  for (let i = 0; i < size; i++) {
    setter(c, i);
    for (let k = 0; k < moves.length; k++) {
      const m = moves[k];
      applyInPlace(m);
      table[i * moves.length + k] = getter(c);
      applyInPlace(((m / 3) | 0) * 3 + (2 - (m % 3)));
    }
  }
  return table;
}
// Dedicated edge-6 move table: unrank each coordinate into a scratch ep, apply each move by
// gathering, and rank the result inline (no allocation, no inverse moves).
function buildEdge6Move() {
  const table = new Uint32Array(N_EDGE6 * 18);
  const ep = new Int8Array(12);
  const order = new Int8Array(6), pos = new Int8Array(6), seq = new Int8Array(6);
  const POP6 = new Int8Array(64);
  for (let i = 1; i < 64; i++) POP6[i] = POP6[i >> 1] + (i & 1);
  const mvEp = MOVE_CUBIE.map((mv) => Int8Array.from(mv.ep));
  for (let v = 0; v < N_EDGE6; v++) {
    let comb = (v / 720) | 0, r = v % 720;
    for (let k = 5; k >= 0; k--) {
      let p = k;
      while (CNK[p + 1][k + 1] <= comb) p++;
      pos[k] = p;
      comb -= CNK[p][k + 1];
    }
    let avail = 63;
    for (let i = 5; i >= 0; i--) {
      let idx = (r / FACT[i]) | 0;
      r %= FACT[i];
      let e = 0;
      while (true) { if (avail & (1 << e)) { if (idx === 0) break; idx--; } e++; }
      order[5 - i] = e;
      avail &= ~(1 << e);
    }
    let next = 6;
    for (let i = 0; i < 12; i++) ep[i] = -1;
    for (let k = 0; k < 6; k++) ep[pos[k]] = order[k];
    for (let i = 0; i < 12; i++) if (ep[i] < 0) ep[i] = next++;
    for (let m = 0; m < 18; m++) {
      const me = mvEp[m];
      let c2 = 0, k2 = 0;
      for (let to = 0; to < 12; to++) {
        const e = ep[me[to]];
        if (e < 6) { c2 += CNK[to][k2 + 1]; seq[k2] = e; k2++; }
      }
      let av = 63, rank = 0;
      for (let i = 0; i < 6; i++) {
        const vv = seq[i];
        rank += POP6[av & ((1 << vv) - 1)] * FACT[5 - i];
        av &= ~(1 << vv);
      }
      table[v * 18 + m] = c2 * 720 + rank;
    }
  }
  return table;
}
// Dedicated permutation move tables: unrank into scratch, gather, rank inline.
function unrankPermInto(rank, n, base, out, off) {
  let avail = (1 << n) - 1;
  for (let i = n - 1; i >= 0; i--) {
    let idx = (rank / FACT[i]) | 0;
    rank %= FACT[i];
    let v = 0;
    while (true) { if (avail & (1 << v)) { if (idx === 0) break; idx--; } v++; }
    out[off + (n - 1 - i)] = base + v;
    avail &= ~(1 << v);
  }
}
function buildCornerMove(moves) {
  const table = new Uint32Array(N_PERM * moves.length);
  const cp = new Int8Array(8), ncp = new Int8Array(8);
  for (let v = 0; v < N_PERM; v++) {
    unrankPermInto(v, 8, 0, cp, 0);
    for (let k = 0; k < moves.length; k++) {
      const mv = MOVE_CUBIE[moves[k]];
      for (let to = 0; to < 8; to++) ncp[to] = cp[mv.cp[to]];
      table[v * moves.length + k] = permRank(ncp);
    }
  }
  return table;
}
function buildUdEdgeMove() {
  const table = new Uint32Array(N_PERM * 10);
  const ep = new Int8Array(12), nep = new Int8Array(12);
  for (let i = 8; i < 12; i++) ep[i] = i;
  for (let v = 0; v < N_PERM; v++) {
    unrankPermInto(v, 8, 0, ep, 0);
    for (let k = 0; k < 10; k++) {
      const mv = MOVE_CUBIE[MOVES2[k]];
      for (let to = 0; to < 12; to++) nep[to] = ep[mv.ep[to]];
      table[v * 10 + k] = permRank(nep.subarray(0, 8));
    }
  }
  return table;
}
function buildSlicePermMove() {
  const table = new Uint32Array(N_SPERM * 10);
  const ep = new Int8Array(12), nep = new Int8Array(12), sub = new Int8Array(4);
  for (let i = 0; i < 8; i++) ep[i] = i;
  for (let v = 0; v < N_SPERM; v++) {
    unrankPermInto(v, 4, 8, ep, 8);
    for (let k = 0; k < 10; k++) {
      const mv = MOVE_CUBIE[MOVES2[k]];
      for (let to = 0; to < 12; to++) nep[to] = ep[mv.ep[to]];
      for (let i = 0; i < 4; i++) sub[i] = nep[8 + i] - 8;
      table[v * 10 + k] = permRank(sub);
    }
  }
  return table;
}
function buildPruning(size, expand) {
  const dist = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  dist[0] = 0; queue[0] = 0;
  let head = 0, tail = 1;
  while (head < tail) {
    const cur = queue[head++];
    const d = dist[cur] + 1;
    expand(cur, (nxt) => { if (dist[nxt] === 255) { dist[nxt] = d; queue[tail++] = nxt; } });
  }
  return dist;
}
// Inlined BFS variants for the large tables (no per-neighbour callback).
function bfsPair(sizeA, sizeB, moveA, moveB, moves) {
  const size = sizeA * sizeB;
  const dist = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  dist[0] = 0; queue[0] = 0;
  let head = 0, tail = 1;
  const nm = moves.length;
  while (head < tail) {
    const cur = queue[head++];
    const d = dist[cur] + 1;
    const a = (cur / sizeB) | 0, b = cur % sizeB;
    const aBase = a * nm, bBase = b * nm;
    for (let k = 0; k < nm; k++) {
      const nxt = moveA[aBase + k] * sizeB + moveB[bBase + k];
      if (dist[nxt] === 255) { dist[nxt] = d; queue[tail++] = nxt; }
    }
  }
  return dist;
}
function bfsPairParity(sizeA, sizeB, moveA, moveB) {
  const size = sizeA * sizeB * 2;
  const dist = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  dist[0] = 0; queue[0] = 0;
  let head = 0, tail = 1;
  while (head < tail) {
    const cur = queue[head++];
    const d = dist[cur] + 1;
    const parity = cur & 1, b = ((cur / 2) | 0) % sizeB, a = (cur / (2 * sizeB)) | 0;
    for (let k = 0; k < 10; k++) {
      const nxt = (moveA[a * 10 + k] * sizeB + moveB[b * 10 + k]) * 2 + (parity ^ PARITY_FLIP2[k]);
      if (dist[nxt] === 255) { dist[nxt] = d; queue[tail++] = nxt; }
    }
  }
  return dist;
}

let twistMove, flipMove, sliceMove, cornerMove2, edgeMove2, slicePermMove, cornerMove18, edge6Move;
let pruneTS, pruneFS, pruneTF, pruneCS, pruneES, cornerDist, edge6Dist, edge6OfEdge;
// Corner-permutation parity flips under quarter turns, stays under half turns. Phase-2 pruning
// tables carry parity because a parity mismatch makes an exact phase-2 bound unreachable.
const PARITY_FLIP2 = MOVES2.map((m) => (m % 3 === 1 ? 0 : 1));
function cornerParity(c) {
  let inv = 0;
  for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) if (c.cp[j] < c.cp[i]) inv++;
  return inv & 1;
}
function initTables() {
  const all18 = Array.from({ length: 18 }, (_, m) => m);
  twistMove = buildMoveTable(N_TWIST, setTwist, getTwist, all18);
  flipMove = buildMoveTable(N_FLIP, setFlip, getFlip, all18);
  sliceMove = buildMoveTable(N_SLICE, setSlice, getSlice, all18);
  cornerMove2 = buildCornerMove(MOVES2);
  cornerMove18 = buildCornerMove(all18);
  edgeMove2 = buildUdEdgeMove();
  slicePermMove = buildSlicePermMove();
  pruneTS = bfsPair(N_TWIST, N_SLICE, twistMove, sliceMove, all18);
  pruneFS = bfsPair(N_FLIP, N_SLICE, flipMove, sliceMove, all18);
  pruneTF = bfsPair(N_TWIST, N_FLIP, twistMove, flipMove, all18);
  pruneCS = bfsPairParity(N_PERM, N_SPERM, cornerMove2, slicePermMove);
  pruneES = bfsPairParity(N_PERM, N_SPERM, edgeMove2, slicePermMove);
  // Corner-permutation pattern database over all 18 moves: an admissible bound on the moves
  // any solution still needs, used to prune phase-1 branches that cannot beat the incumbent.
  cornerDist = buildPruning(N_PERM * 2, (i, emit) => {
    const parity = i & 1, c = (i / 2) | 0;
    for (let m = 0; m < 18; m++) emit(cornerMove18[c * 18 + m] * 2 + (parity ^ (m % 3 === 1 ? 0 : 1)));
  });
  // Edge pattern database: positions and order of the six UD edges 0..5 under all 18 moves.
  edge6Move = buildEdge6Move();
  edge6Dist = buildPruning(N_EDGE6, (i, emit) => {
    for (let m = 0; m < 18; m++) emit(edge6Move[i * 18 + m]);
  });
  edge6OfEdge = new Int32Array(N_PERM);
  {
    const ep = new Int8Array(12);
    const base = solvedCubie();
    for (let e = 0; e < N_PERM; e++) {
      const p = permUnrank(e, 8, 0);
      for (let i = 0; i < 8; i++) ep[i] = p[i];
      for (let i = 8; i < 12; i++) ep[i] = i;
      edge6OfEdge[e] = getEdge6({ cp: base.cp, co: base.co, ep, eo: base.eo });
    }
  }
  buildPhase2Table();
}

// Meet-in-the-middle table for phase 2: every phase-2 state within MITM_R moves of solved,
// keyed by (corner, edge, slicePerm, parity), storing its exact distance and the next move
// toward solved. A state absent from the table is more than MITM_R moves away, which also
// strengthens the heuristic everywhere else.
const MITM_R = 6;
const MITM_CAP = 1 << 23;
const mitmKeys = new Float64Array(MITM_CAP);
const mitmVals = new Uint8Array(MITM_CAP);
const INV2 = MOVES2.map((m) => MOVES2.indexOf(((m / 3) | 0) * 3 + (2 - (m % 3))));
const phase2Key = (corner, edge, sp, parity) => ((corner * N_PERM + edge) * N_SPERM + sp) * 2 + parity;
function mitmSlot(key) {
  let h = (Math.imul(key % 4294967296, 2654435761) ^ Math.imul(Math.floor(key / 4294967296), 40503)) & (MITM_CAP - 1);
  while (mitmVals[h] !== 0 && mitmKeys[h] !== key) h = (h + 1) & (MITM_CAP - 1);
  return h;
}
function mitmLookup(key) {
  const h = mitmSlot(key);
  return mitmVals[h] === 0 ? -1 : mitmVals[h];
}
function buildPhase2Table() {
  mitmKeys[mitmSlot(0)] = 0;
  mitmVals[mitmSlot(0)] = 1; // solved
  let frontier = [0];
  for (let d = 0; d < MITM_R; d++) {
    const next = [];
    for (const key of frontier) {
      const parity = key % 2;
      const sp = Math.floor(key / 2) % N_SPERM;
      const edge = Math.floor(key / (2 * N_SPERM)) % N_PERM;
      const corner = Math.floor(key / (2 * N_SPERM * N_PERM));
      for (let k = 0; k < 10; k++) {
        const nkey = phase2Key(cornerMove2[corner * 10 + k], edgeMove2[edge * 10 + k], slicePermMove[sp * 10 + k], parity ^ PARITY_FLIP2[k]);
        const h = mitmSlot(nkey);
        if (mitmVals[h] === 0) {
          mitmKeys[h] = nkey;
          mitmVals[h] = (d + 1) * 16 + INV2[k] + 1;
          next.push(nkey);
        }
      }
    }
    frontier = next;
  }
}
// Exact phase-2 distance when the state is in the table, else a lower bound above MITM_R.
function dist2x(corner, edge, sp, parity) {
  const v = mitmLookup(phase2Key(corner, edge, sp, parity));
  if (v === 1) return 0;
  if (v > 0) return (v / 16) | 0;
  return Math.max(dist2(corner, edge, sp, parity), edge6Dist[edge6OfEdge[edge]], MITM_R + 1);
}

// ------------------------------------------------------------------ search

const dist1 = (twist, flip, slice) => Math.max(pruneTS[twist * N_SLICE + slice], pruneFS[flip * N_SLICE + slice], pruneTF[twist * N_FLIP + flip]);
const dist2 = (corner, edge, sp, parity) => Math.max(pruneCS[(corner * N_SPERM + sp) * 2 + parity], pruneES[(edge * N_SPERM + sp) * 2 + parity]);

// Search one view of a cube. Returns {best, moves, spent, completed}.
// bestInit: only solutions strictly shorter than this are kept. firstOnly: stop at the first solution.
// Phase-1 solutions at each depth are collected with their phase-2 coordinates tracked incrementally
// along the path, sorted by phase-2 lower bound, and tried most-promising first.
function searchView(cubie, nodeCap, bestInit, firstOnly) {
  const twist0 = getTwist(cubie), flip0 = getFlip(cubie), slice0 = getSlice(cubie);
  const path = new Int8Array(32);
  const path2 = new Int8Array(32);
  // Scratch cubie for replaying a phase-1 path at a leaf (no allocation in the hot loop).
  const rcp = new Array(8), rco = new Array(8), rep = new Array(12), reo = new Array(12);
  const tcp = new Array(8), tco = new Array(8), tep = new Array(12), teo = new Array(12);
  function replayCoords(moves1) {
    for (let i = 0; i < 8; i++) { rcp[i] = cubie.cp[i]; rco[i] = cubie.co[i]; }
    for (let i = 0; i < 12; i++) { rep[i] = cubie.ep[i]; reo[i] = cubie.eo[i]; }
    for (const m of moves1) {
      const mv = MOVE_CUBIE[m];
      for (let to = 0; to < 8; to++) { const from = mv.cp[to]; tcp[to] = rcp[from]; tco[to] = (rco[from] + mv.co[to]) % 3; }
      for (let to = 0; to < 12; to++) { const from = mv.ep[to]; tep[to] = rep[from]; teo[to] = (reo[from] + mv.eo[to]) & 1; }
      for (let i = 0; i < 8; i++) { rcp[i] = tcp[i]; rco[i] = tco[i]; }
      for (let i = 0; i < 12; i++) { rep[i] = tep[i]; reo[i] = teo[i]; }
    }
    const corner = permRank(rcp);
    const edge = permRank(rep.slice(0, 8));
    const sp = permRank(rep.slice(8, 12).map((x) => x - 8));
    let inv = 0;
    for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) if (rcp[j] < rcp[i]) inv++;
    return { corner, edge, sp, parity: inv & 1 };
  }
  let best = bestInit;
  let bestMoves = null;
  let spent = 0;
  let aborted = false;
  let finished = false; // firstOnly early exit

  // Phase-2 scratch, one row per depth: candidate moves ordered by child heuristic.
  const sDist = new Int8Array(32 * 10), sMove = new Int8Array(32 * 10);
  const sC = new Int32Array(32 * 10), sE = new Int32Array(32 * 10), sS = new Int8Array(32 * 10), sP = new Int8Array(32 * 10);
  function orderMoves(depth, corner, edge, sp, parity, lastFace) {
    const allowed = NEXT2K[lastFace];
    const base = depth * 10;
    let n = 0;
    for (let k = 0; k < allowed.length; k++) {
      const mi = allowed[k];
      const nc = cornerMove2[corner * 10 + mi];
      const ne = edgeMove2[edge * 10 + mi];
      const ns = slicePermMove[sp * 10 + mi];
      const np = parity ^ PARITY_FLIP2[mi];
      sDist[base + n] = Math.max(dist2(nc, ne, ns, np), edge6Dist[edge6OfEdge[ne]]);
      sMove[base + n] = MOVES2[mi];
      sC[base + n] = nc; sE[base + n] = ne; sS[base + n] = ns; sP[base + n] = np;
      n++;
    }
    for (let i = 1; i < n; i++) {
      let j = i;
      while (j > 0 && (sDist[base + j] < sDist[base + j - 1] || (sDist[base + j] === sDist[base + j - 1] && sMove[base + j] < sMove[base + j - 1]))) {
        let t;
        t = sDist[base + j]; sDist[base + j] = sDist[base + j - 1]; sDist[base + j - 1] = t;
        t = sMove[base + j]; sMove[base + j] = sMove[base + j - 1]; sMove[base + j - 1] = t;
        t = sC[base + j]; sC[base + j] = sC[base + j - 1]; sC[base + j - 1] = t;
        t = sE[base + j]; sE[base + j] = sE[base + j - 1]; sE[base + j - 1] = t;
        t = sS[base + j]; sS[base + j] = sS[base + j - 1]; sS[base + j - 1] = t;
        t = sP[base + j]; sP[base + j] = sP[base + j - 1]; sP[base + j - 1] = t;
        j--;
      }
    }
    return n;
  }
  // Branch-and-bound phase 2: first solution of length at most `limit`, or -1. Finding a short
  // incumbent fast beats proving exact bounds candidate by candidate; the caller re-runs with a
  // tighter limit to squeeze.
  // Phase-2 fail memo: state+lastFace -> largest remaining bound already proven unsolvable.
  // Phase-2 states repeat heavily across candidates, so proven failures are reused.
  const MEMO_CAP = 1 << 22;
  const memoKeys = new Float64Array(MEMO_CAP);
  const memoVals = new Int8Array(MEMO_CAP);
  function memoSlot(key) {
    let h = (Math.imul(key % 4294967296, 2654435761) ^ Math.imul(Math.floor(key / 4294967296), 40503)) & (MEMO_CAP - 1);
    while (memoVals[h] !== 0 && memoKeys[h] !== key) h = (h + 1) & (MEMO_CAP - 1);
    return h;
  }
  function dfs2bb(depth, remaining, corner, edge, sp, parity, lastFace) {
    if (++spent > nodeCap) { aborted = true; return -1; }
    const v = mitmLookup(phase2Key(corner, edge, sp, parity));
    if (v === 1) return depth;
    if (v > 0) {
      const d = (v / 16) | 0;
      if (d > remaining) return -1;
      // Reconstruct the table path to solved.
      let dd = depth, c = corner, e = edge, s = sp, p = parity, vv = v;
      while (vv !== 1) {
        const k = (vv % 16) - 1;
        path2[dd++] = MOVES2[k];
        c = cornerMove2[c * 10 + k]; e = edgeMove2[e * 10 + k]; s = slicePermMove[s * 10 + k]; p ^= PARITY_FLIP2[k];
        vv = mitmLookup(phase2Key(c, e, s, p));
      }
      return dd;
    }
    if (Math.max(dist2(corner, edge, sp, parity), edge6Dist[edge6OfEdge[edge]], MITM_R + 1) > remaining) return -1;
    const mkey = phase2Key(corner, edge, sp, parity) * 7 + lastFace;
    const mslot = memoSlot(mkey);
    if (memoVals[mslot] > remaining) return -1; // proven: no solution within remaining (stored value = proven bound + 1)
    const base = depth * 10;
    const n = orderMoves(depth, corner, edge, sp, parity, lastFace);
    for (let k = 0; k < n; k++) {
      if (sDist[base + k] > remaining - 1) continue;
      path2[depth] = sMove[base + k];
      const found = dfs2bb(depth + 1, remaining - 1, sC[base + k], sE[base + k], sS[base + k], sP[base + k], (sMove[base + k] / 3) | 0);
      if (found >= 0) return found;
      if (aborted) return -1;
    }
    if (!aborted) { memoKeys[mslot] = mkey; if (remaining + 1 > memoVals[mslot]) memoVals[mslot] = remaining + 1; }
    return -1;
  }

  function tryCandidate(cand) {
    const { d1, moves1, corner, edge, sp, parity, d2min } = cand;
    const lastFace = d1 === 0 ? 6 : (moves1[d1 - 1] / 3) | 0;
    const limit = best - 1 - d1;
    // Tight bounds first: each bound's search prunes hard, and the first hit is candidate-optimal.
    for (let bound = d2min; bound <= limit; bound++) {
      const found = dfs2bb(0, bound, corner, edge, sp, parity, lastFace);
      if (found >= 0) {
        best = d1 + found;
        bestMoves = moves1.concat(Array.from(path2.subarray(0, found)));
        if (firstOnly) finished = true;
        return;
      }
      if (aborted) return;
    }
  }

  // Phase-1 batches by depth: collect every G1 candidate at this depth. Promising
  // candidates are tried at the leaf and the rest in periodic lower-bound drains, so the
  // incumbent bound prunes the remainder of the batch as best falls.
  const d1min = dist1(twist0, flip0, slice0);
  const corner0 = getCornerPerm(cubie), parity0 = cornerParity(cubie), e60 = getEdge6(cubie);
  const seenStates = new Set();
  const pending = [];
  function consider(cand) {
    if (cand.d1 + cand.d2min >= best) return;
    const key = (((cand.corner * N_PERM + cand.edge) * N_SPERM + cand.sp) * 2 + cand.parity) * 7 + (cand.d1 === 0 ? 6 : (cand.moves1[cand.d1 - 1] / 3) | 0);
    if (seenStates.has(key)) return;
    seenStates.add(key);
    tryCandidate(cand);
  }
  function drainPending() {
    if (pending.length === 0) return;
    pending.sort((a, b) => (a.d1 + a.d2min) - (b.d1 + b.d2min) || a.d1 - b.d1);
    for (const cand of pending) {
      consider(cand);
      if (aborted || finished) break;
    }
    pending.length = 0;
  }
  let nextDrain = 100000;
  function collect1(depth, remaining, twist, slice, flip, corner, parity, e6, lastFace) {
    if (spent >= nextDrain && !firstOnly) { nextDrain = spent + 100000; drainPending(); if (aborted || finished) return; }
    if (remaining === 0) {
      if (twist === 0 && flip === 0 && slice === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) {
        spent += 20;
        const moves1 = Array.from(path.subarray(0, depth));
        const rc = replayCoords(moves1);
        const cand = { d1: depth, moves1, corner: rc.corner, edge: rc.edge, sp: rc.sp, parity: rc.parity, d2min: dist2x(rc.corner, rc.edge, rc.sp, rc.parity) };
        if (firstOnly || cand.d2min <= 10) consider(cand);
        else pending.push(cand);
      }
      return;
    }
    const allowed = NEXT1[lastFace];
    spent += allowed.length;
    if (spent > nodeCap) { aborted = true; return; }
    const nd = depth + 1, nr = remaining - 1;
    for (let k = 0; k < allowed.length; k++) {
      const m = allowed[k];
      const nt = twistMove[twist * 18 + m];
      const ns = sliceMove[slice * 18 + m];
      const nf = flipMove[flip * 18 + m];
      const h1 = Math.max(pruneTS[nt * N_SLICE + ns], pruneFS[nf * N_SLICE + ns], pruneTF[nt * N_FLIP + nf]);
      if (h1 > nr) continue;
      const nc = cornerMove18[corner * 18 + m];
      const np = parity ^ (m % 3 === 1 ? 0 : 1);
      const ne6 = edge6Move[e6 * 18 + m];
      if (nd + Math.max(h1, cornerDist[nc * 2 + np], edge6Dist[ne6]) >= best) continue;
      path[depth] = m;
      collect1(nd, nr, nt, ns, nf, nc, np, ne6, (m / 3) | 0);
      if (aborted || finished) return;
    }
  }
  let d1 = d1min;
  for (; d1 <= Math.min(d1min + 8, best - 7) && !aborted && !finished; d1++) {
    collect1(0, d1, twist0, slice0, flip0, corner0, parity0, e60, 6);
    if (!aborted && !finished) drainPending();
  }
  // Table-hunt batches: only meet-in-the-middle candidates can still win here.
  for (; d1 <= Math.min(d1min + 12, best - 4) && !aborted && !finished; d1++) {
    collect1(0, d1, twist0, slice0, flip0, corner0, parity0, e60, 6);
    if (!aborted && !finished) drainPending();
  }
  const completed = !aborted && !finished;
  return { best, moves: bestMoves, spent: Math.min(spent, nodeCap), completed };
}


// Merge adjacent same-face moves (safety net; complete enumeration should already avoid them).
function simplify(moves) {
  const out = [];
  for (const m of moves) {
    if (out.length && ((out[out.length - 1] / 3) | 0) === ((m / 3) | 0)) {
      const turns = (out[out.length - 1] % 3) + 1 + (m % 3) + 1;
      out.pop();
      if (turns % 4 !== 0) out.push(((m / 3) | 0) * 3 + (turns % 4) - 1);
    } else out.push(m);
  }
  return out;
}
function invertMoves(moves) {
  return moves.slice().reverse().map((m) => ((m / 3) | 0) * 3 + (2 - (m % 3)));
}

// ------------------------------------------------------------------ symmetry views
// A view conjugates the cube by a whole-cube rotation (and optionally inverts it). Rotations
// about the three axes give three genuinely different G1 subgroups (UD, FB and RL slice), each
// with its own two-phase optimum; with inverses that makes six views. A rotation is a sticker
// permutation plus a colour rename (so centres stay standard); solutions map back by the
// inverse face mapping (and move inversion for inverse views).

function faceletGeom(face, r, c) {
  // Returns [x,y,z, nx,ny,nz] for facelet (face 0..5 = U R F D L B, row r, col c in 1..3).
  switch (face) {
    case 0: return [c - 2, 1, r - 2, 0, 1, 0]; // U: F at the bottom of the picture
    case 1: return [1, 2 - r, 2 - c, 1, 0, 0]; // R: F at the left
    case 2: return [c - 2, 2 - r, 1, 0, 0, 1]; // F
    case 3: return [c - 2, -1, 2 - r, 0, -1, 0]; // D: F at the top
    case 4: return [-1, 2 - r, c - 2, -1, 0, 0]; // L: B at the left
    default: return [2 - c, 2 - r, -1, 0, 0, -1]; // B: R at the left
  }
}
const FACE_NORMAL = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
function buildRotation(M) {
  const apply = (v) => [
    M[0][0] * v[0] + M[0][1] * v[1] + M[0][2] * v[2],
    M[1][0] * v[0] + M[1][1] * v[1] + M[1][2] * v[2],
    M[2][0] * v[0] + M[2][1] * v[1] + M[2][2] * v[2],
  ];
  const keyOf = (g) => g.join(',');
  const index = new Map();
  for (let face = 0; face < 6; face++) for (let r = 1; r <= 3; r++) for (let c = 1; c <= 3; c++) {
    index.set(keyOf(faceletGeom(face, r, c)), face * 9 + (r - 1) * 3 + (c - 1));
  }
  const perm = new Array(54); // perm[target] = source
  for (let face = 0; face < 6; face++) for (let r = 1; r <= 3; r++) for (let c = 1; c <= 3; c++) {
    const g = faceletGeom(face, r, c);
    perm[index.get(keyOf(apply(g.slice(0, 3)).concat(apply(g.slice(3, 6)))))] = face * 9 + (r - 1) * 3 + (c - 1);
  }
  const faceOfNormal = new Map(FACE_NORMAL.map((n, i) => [n.join(','), i]));
  const rename = FACE_NORMAL.map((n) => faceOfNormal.get(apply(n).join(',')));
  const faceBack = new Array(6);
  rename.forEach((f, g) => { faceBack[f] = g; });
  return { perm, rename, faceBack };
}
const ROTATIONS = [
  buildRotation([[1, 0, 0], [0, 1, 0], [0, 0, 1]]), // UD axis
  buildRotation([[1, 0, 0], [0, 0, -1], [0, 1, 0]]), // (x,y,z)->(x,-z,y): UD axis becomes FB axis
  buildRotation([[0, -1, 0], [1, 0, 0], [0, 0, 1]]), // (x,y,z)->(-y,x,z): UD axis becomes RL axis
];
function rotateCubie(cubie, rot) {
  const s = cubieToFacelets(cubie);
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[i] = FACES[rot.rename[FACES.indexOf(s[rot.perm[i]])]];
  return cubieFromFacelets(out.join(''));
}
function unrotateMoves(moves, rot) {
  return moves.map((m) => rot.faceBack[(m / 3) | 0] * 3 + (m % 3));
}

// ------------------------------------------------------------------ driver

const QUICK_CAP = 3000000;
const TOTAL_BUDGET = 60000000;
const LADDER = [200000, 600000, 1800000, 5000000, 14000000, 40000000];

function solveSet(cubes) {
  const states = cubes.map((cubie) => {
    const views = [];
    for (const rot of ROTATIONS) {
      const rc = rotateCubie(cubie, rot);
      views.push({ cubie: rc, rot, inv: false, done: false });
      views.push({ cubie: inverseCubie(rc), rot, inv: true, done: false });
    }
    const lb = Math.max(cornerDist[getCornerPerm(cubie) * 2 + cornerParity(cubie)], edge6Dist[getEdge6(cubie)]);
    return { cubie, views, best: 25, moves: null, spent: 0, lb };
  });
  const accept = (st, view, moves) => {
    let mapped = view.inv ? invertMoves(moves) : moves;
    mapped = unrotateMoves(mapped, view.rot);
    st.moves = mapped;
    st.best = mapped.length;
  };

  // Quick pass: a first solution for every cube (forward view) before any optimisation.
  let pool = TOTAL_BUDGET;
  for (const st of states) {
    let r = searchView(st.views[0].cubie, QUICK_CAP, 23, true);
    st.spent += r.spent; pool -= r.spent;
    if (!r.moves) { r = searchView(st.views[0].cubie, QUICK_CAP, 25, true); st.spent += r.spent; pool -= r.spent; }
    if (r.moves) accept(st, st.views[0], r.moves);
  }
  // Optimisation ladder: rounds of growing per-view caps over a shared node pool. Each round
  // serves (cube, view) pairs in descending gap order (best - lower bound), so nodes flow to
  // where improvement is still possible; completed views and proven-optimal cubes drop out.
  // Re-running a view with a larger cap redoes shallow work, but the tighter incumbent prunes
  // harder, and geometric caps bound the waste.
  for (const cap of LADDER) {
    if (pool <= 0) break;
    const pairs = [];
    states.forEach((st, ci) => {
      if (st.best <= st.lb) return;
      st.views.forEach((view, vi) => { if (!view.done) pairs.push({ st, view, gap: st.best - st.lb, ci, vi }); });
    });
    if (pairs.length === 0) break;
    pairs.sort((a, b) => b.gap - a.gap || a.ci - b.ci || a.vi - b.vi);
    for (const { st, view } of pairs) {
      if (pool <= 0) break;
      if (st.best <= st.lb || view.done) continue;
      const r = searchView(view.cubie, Math.min(cap, pool), st.best, false);
      pool -= r.spent; st.spent += r.spent;
      if (r.moves) accept(st, view, r.moves);
      view.done = r.completed;
    }
  }
  for (const st of states) {
    if (!st.moves) {
      const r = searchView(st.views[0].cubie, 20000000, 25, true);
      st.spent += r.spent; pool -= r.spent;
      if (r.moves) accept(st, st.views[0], r.moves);
    }
  }
  return states.map((st) => (st.moves ? simplify(st.moves) : []));
}

function main() {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  initTables();
  const ids = readdirSync(I).sort();
  const cubes = ids.map((id) => {
    const c = cubieFromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
    // A malformed cube gets an empty (valid-format) solution instead of failing the whole set.
    return c === null ? solvedCubie() : c;
  });
  const solutions = solveSet(cubes);
  ids.forEach((id, k) => {
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), solutions[k].map(moveName).join(' ') + '\n');
  });
}

main();
