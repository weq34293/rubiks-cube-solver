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
// Edge-7 coordinate: positions (colex rank) and order (Lehmer rank) of edges 0..6.
const edge7Seq = new Int8Array(7);
function getEdge7(c) {
  let comb = 0, k = 0;
  for (let i = 0; i < 12; i++) if (c.ep[i] < 7) { comb += CNK[i][k + 1]; edge7Seq[k] = c.ep[i]; k++; }
  return comb * 5040 + permRank(edge7Seq);
}
// Slice-sorted coordinate: slice-edge positions (colex rank) times 24 plus the rank of the
// slice edges in position order. At a G1 state the positions rank is 494, so coord % 24 is
// exactly the phase-2 slice permutation; tracking it along phase 1 gives leaf phase-2
// coordinates without replaying the path.
const sliceSeq = new Int8Array(4);
function getSliceSorted(c) {
  let comb = 0, k = 0;
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) { comb += CNK[i][k + 1]; sliceSeq[k] = c.ep[i] - 8; k++; }
  return comb * 24 + permRank(sliceSeq);
}
function setSliceSorted(c, v) {
  let comb = (v / 24) | 0;
  const seq = permUnrank(v % 24, 4, 0);
  const pos = [0, 0, 0, 0];
  for (let k = 3; k >= 0; k--) {
    let p = k;
    while (CNK[p + 1][k + 1] <= comb) p++;
    pos[k] = p; comb -= CNK[p][k + 1];
  }
  let u = 0;
  for (let i = 0; i < 12; i++) c.ep[i] = -1;
  for (let k = 0; k < 4; k++) c.ep[pos[k]] = seq[k] + 8;
  for (let i = 0; i < 12; i++) if (c.ep[i] < 0) c.ep[i] = u++;
}
const POPCNT = new Uint8Array(256);
for (let i = 1; i < 256; i++) POPCNT[i] = POPCNT[i >> 1] + (i & 1);

// ------------------------------------------------------------------ tables

const N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 495, N_PERM = 40320, N_SPERM = 24, N_EDGE7 = 3991680;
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
// Edge-7 transition tables: a move permutes positions deterministically, so the new position
// set depends only on the old one, and the new order is a fixed slot permutation of the old
// order. Precompute both transitions once (792 position sets x 18 moves, 5040 orders x
// distinct slot perms); search tracks (comb, rank) and transitions by lookup, which avoids
// materialising a 72M-entry move table.
let e7PosTrans, e7PermPacked, order7Packed, e7PermId7, orderTrans7, e7NPerms7;
function buildEdge7Tables() {
  const NCOMB = 792, NORD = 5040;
  const posList = new Int8Array(NCOMB * 7);
  for (let comb0 = 0; comb0 < NCOMB; comb0++) {
    let comb = comb0;
    for (let k = 6; k >= 0; k--) {
      let p = k;
      while (CNK[p + 1][k + 1] <= comb) p++;
      posList[comb0 * 7 + k] = p;
      comb -= CNK[p][k + 1];
    }
  }
  const invMoveEp = MOVE_CUBIE.map((mv) => {
    const inv = new Int8Array(12);
    for (let to = 0; to < 12; to++) inv[mv.ep[to]] = to;
    return inv;
  });
  e7PosTrans = new Int32Array(NCOMB * 18);
  e7PermPacked = new Uint32Array(NCOMB * 18);
  const newPos = new Int8Array(7), slotOf = new Int8Array(12);
  for (let comb = 0; comb < NCOMB; comb++) {
    for (let i = 0; i < 12; i++) slotOf[i] = -1;
    for (let k = 0; k < 7; k++) slotOf[posList[comb * 7 + k]] = k;
    for (let m = 0; m < 18; m++) {
      const inv = invMoveEp[m], mvEp = MOVE_CUBIE[m].ep;
      for (let k = 0; k < 7; k++) newPos[k] = inv[posList[comb * 7 + k]];
      newPos.sort();
      let nc = 0;
      for (let k = 0; k < 7; k++) nc += CNK[newPos[k]][k + 1];
      e7PosTrans[comb * 18 + m] = nc;
      let packed = 0;
      for (let k = 0; k < 7; k++) packed |= slotOf[mvEp[newPos[k]]] << (4 * k);
      e7PermPacked[comb * 18 + m] = packed;
    }
  }
  order7Packed = new Uint32Array(NORD);
  for (let r = 0; r < NORD; r++) {
    const seq = permUnrank(r, 7, 0);
    let packed = 0;
    for (let k = 0; k < 7; k++) packed |= seq[k] << (4 * k);
    order7Packed[r] = packed;
  }
  const permIds = new Map();
  const perms = [];
  e7PermId7 = new Int32Array(NCOMB * 18);
  for (let i = 0; i < NCOMB * 18; i++) {
    const packed = e7PermPacked[i];
    let pid = permIds.get(packed);
    if (pid === undefined) { pid = perms.length; permIds.set(packed, pid); perms.push(packed); }
    e7PermId7[i] = pid;
  }
  e7NPerms7 = perms.length;
  orderTrans7 = new Uint16Array(NORD * e7NPerms7);
  for (let r = 0; r < NORD; r++) {
    for (let pid = 0; pid < e7NPerms7; pid++) {
      orderTrans7[r * e7NPerms7 + pid] = composeOrder7(r, perms[pid]);
    }
  }
}
const FACT7 = [720, 120, 24, 6, 2, 1, 1];
function composeOrder7(rank, permPacked) {
  const packed = order7Packed[rank];
  let out = 0;
  let seen = 0;
  for (let j = 0; j < 7; j++) {
    const idx = (permPacked >>> (4 * j)) & 15;
    const nib = (packed >>> (4 * idx)) & 15;
    out += (nib - POPCNT[seen & ((1 << nib) - 1)]) * FACT7[j];
    seen |= 1 << nib;
  }
  return out;
}
function bfsEdge7() {
  const dist = new Uint8Array(N_EDGE7).fill(255);
  const words = (N_EDGE7 + 31) >> 5;
  const visited = new Uint32Array(words);
  let cur = new Uint32Array(words), next = new Uint32Array(words);
  dist[0] = 0; visited[0] = 1; cur[0] = 1;
  for (let d = 0; ; d++) {
    let any = false;
    let comb = 0;
    for (let w = 0; w < words; w++) {
      let word = cur[w];
      while (word !== 0) {
        const bit = word & -word;
        const s = (w << 5) + (31 - Math.clz32(bit));
        word ^= bit;
        while (s >= (comb + 1) * 5040) comb++;
        const rank = s - comb * 5040;
        const cBase = comb * 18;
        for (let m = 0; m < 18; m++) {
          const ns = e7PosTrans[cBase + m] * 5040 + orderTrans7[rank * e7NPerms7 + e7PermId7[cBase + m]];
          const nw = ns >> 5, nb = 1 << (ns & 31);
          if (!(visited[nw] & nb)) { visited[nw] |= nb; dist[ns] = d + 1; next[nw] |= nb; any = true; }
        }
      }
    }
    if (!any) break;
    const tmp = cur; cur = next; next = tmp;
    next.fill(0);
  }
  return dist;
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
// Inlined BFS variants for the large tables (no per-neighbour callback, no division:
// the frontier carries both coordinates in parallel queues).
// Level-synchronous BFS over a product coordinate space with bitset frontiers. The visited
// bitset stays cache-resident, so neighbour expansion costs a few cached lookups plus a bit
// test; the distance array is written once per state. Several times faster than a queue BFS
// whose distance probes miss the cache on multi-megabyte tables.
function bfsPair(sizeA, sizeB, moveA, moveB, moves) {
  const size = sizeA * sizeB;
  const dist = new Uint8Array(size).fill(255);
  const words = (size + 31) >> 5;
  const visited = new Uint32Array(words);
  let cur = new Uint32Array(words), next = new Uint32Array(words);
  dist[0] = 0; visited[0] = 1; cur[0] = 1;
  const nm = moves.length;
  for (let d = 0; ; d++) {
    let any = false;
    let a = 0;
    for (let w = 0; w < words; w++) {
      let word = cur[w];
      while (word !== 0) {
        const bit = word & -word;
        const s = (w << 5) + (31 - Math.clz32(bit));
        word ^= bit;
        while (s >= (a + 1) * sizeB) a++;
        const b = s - a * sizeB;
        const aBase = a * nm, bBase = b * nm;
        for (let k = 0; k < nm; k++) {
          const ns = moveA[aBase + k] * sizeB + moveB[bBase + k];
          const nw = ns >> 5, nb = 1 << (ns & 31);
          if (!(visited[nw] & nb)) { visited[nw] |= nb; dist[ns] = d + 1; next[nw] |= nb; any = true; }
        }
      }
    }
    if (!any) break;
    const tmp = cur; cur = next; next = tmp;
    next.fill(0);
  }
  return dist;
}
function bfsPairParity(sizeA, sizeB, moveA, moveB) {
  const size = sizeA * sizeB * 2;
  const dist = new Uint8Array(size).fill(255);
  const words = (size + 31) >> 5;
  const visited = new Uint32Array(words);
  let cur = new Uint32Array(words), next = new Uint32Array(words);
  dist[0] = 0; visited[0] = 1; cur[0] = 1;
  const rowB = sizeB * 2;
  for (let d = 0; ; d++) {
    let any = false;
    let a = 0;
    for (let w = 0; w < words; w++) {
      let word = cur[w];
      while (word !== 0) {
        const bit = word & -word;
        const s = (w << 5) + (31 - Math.clz32(bit));
        word ^= bit;
        while (s >= (a + 1) * rowB) a++;
        const rem = s - a * rowB;
        const b = (rem / 2) | 0, parity = rem & 1;
        const aBase = a * 10, bBase = b * 10;
        for (let k = 0; k < 10; k++) {
          const ns = (moveA[aBase + k] * sizeB + moveB[bBase + k]) * 2 + (parity ^ PARITY_FLIP2[k]);
          const nw = ns >> 5, nb = 1 << (ns & 31);
          if (!(visited[nw] & nb)) { visited[nw] |= nb; dist[ns] = d + 1; next[nw] |= nb; any = true; }
        }
      }
    }
    if (!any) break;
    const tmp = cur; cur = next; next = tmp;
    next.fill(0);
  }
  return dist;
}

// Phase-2 corner distance: shortest phase-2 word solving the corner permutation (parity
// carried along). Source costs for the corner x twist projection below.
function buildCornerDist2() {
  const dist = new Uint8Array(N_PERM * 2).fill(255);
  const q = new Int32Array(N_PERM * 2);
  let head = 0, tail = 0;
  dist[0] = 0; q[tail++] = 0;
  while (head < tail) {
    const s = q[head++];
    const c = (s / 2) | 0, p = s & 1, d = dist[s] + 1;
    for (const m of MOVES2) {
      const ns = cornerMove18[c * 18 + m] * 2 + (p ^ (m % 3 === 1 ? 0 : 1));
      if (dist[ns] === 255) { dist[ns] = d; q[tail++] = ns; }
    }
  }
  return dist;
}
// Corner x twist pattern database with phase-2 source costs: dist[c * 2187 + t] is the
// minimum, over G1 states g, of (moves from (c, t) to (corner(g), 0) in this projection) +
// (phase-2 corner distance of g). Any full solution's remaining moves are at least this:
// phase 1 must reach some G1 state and phase 2 must then solve its corners. The twist
// coordinate makes the bound much stronger than corner or slice projections alone, because
// moves that permute corners efficiently tend to disturb corner orientation.
// Dial's algorithm with bitset frontiers: sources (c, 0) enter at their phase-2 corner cost.
// The corner x twist projection is invariant under the eight rotations preserving the UD
// axis (they conjugate phase-2 moves to phase-2 moves, so source costs are preserved).
// The table is built over symmetry classes: a state is stored at its canonical
// representative, the minimum (corner * 2187 + twist) over its eight images.
let cornerSym, twistSym, symMats;
let canonTwTab, twTabOffC, canonSsTab, ssTabOffC;
function buildSymTables() {
  const mul = (A, B) => A.map((row) => [0, 1, 2].map((j) => row[0] * B[0][j] + row[1] * B[1][j] + row[2] * B[2][j]));
  const gens = [
    [[0, 0, 1], [0, 1, 0], [-1, 0, 0]], // 90 degrees about the UD axis
    [[-1, 0, 0], [0, -1, 0], [0, 0, 1]], // 180 degrees about the FB axis (flips UD)
  ];
  const mats = [[[1, 0, 0], [0, 1, 0], [0, 0, 1]]];
  const seen = new Set([mats[0].flat().join(',')]);
  for (let i = 0; i < mats.length; i++) {
    for (const g of gens) {
      const m = mul(g, mats[i]);
      const key = m.flat().join(',');
      if (!seen.has(key)) { seen.add(key); mats.push(m); }
    }
  }
  cornerSym = new Int32Array(8 * N_PERM);
  twistSym = new Int32Array(8 * N_TWIST);
  symMats = mats;
  const solved = cubieToFacelets(solvedCubie());
  const cpAll = new Int8Array(N_PERM * 8);
  for (let c = 0; c < N_PERM; c++) {
    const p = permUnrank(c, 8, 0);
    for (let i = 0; i < 8; i++) cpAll[c * 8 + i] = p[i];
  }
  const cp2 = new Int8Array(8);
  mats.forEach((M, si) => {
    const rot = buildRotation(M);
    // The rotation as a cubie: rotate the solved cube physically (no colour rename), then
    // read off which corner sits at each position and where its UD sticker points.
    const scp = new Int8Array(8), invScp = new Int8Array(8);
    for (let j = 0; j < 8; j++) {
      let ori = 0;
      while (ori < 3 && solved[rot.perm[CORNER_FACELET[j][ori]]] !== 'U' && solved[rot.perm[CORNER_FACELET[j][ori]]] !== 'D') ori++;
      const col0 = solved[rot.perm[CORNER_FACELET[j][ori]]];
      const col1 = solved[rot.perm[CORNER_FACELET[j][(ori + 1) % 3]]];
      const col2 = solved[rot.perm[CORNER_FACELET[j][(ori + 2) % 3]]];
      scp[j] = CORNER_COLOR.findIndex((cc) => cc[0] === col0 && cc[1] === col1 && cc[2] === col2);
      invScp[scp[j]] = j;
    }
    // Conjugation by the rotation (as rotateCubie applies it) permutes corner positions
    // by scp and, for these UD-axis rotations, carries corner orientations along unchanged
    // (the UD sticker of a corner stays on a UD face, so its orientation slot is preserved).
    for (let c = 0; c < N_PERM; c++) {
      for (let to = 0; to < 8; to++) cp2[to] = invScp[cpAll[c * 8 + scp[to]]];
      cornerSym[si * N_PERM + c] = permRank(cp2);
    }
    const co = new Int8Array(8);
    for (let t = 0; t < N_TWIST; t++) {
      let v = t, sum = 0;
      for (let i = 6; i >= 0; i--) { co[i] = v % 3; sum += co[i]; v = (v / 3) | 0; }
      co[7] = (3 - (sum % 3)) % 3;
      let tw = 0;
      for (let i = 0; i < 7; i++) tw = tw * 3 + co[scp[i]];
      twistSym[si * N_TWIST + t] = tw;
    }
  });
}
// Canonical representative: lexicographic minimum of (corner, twist) over the orbit. The
// corner minimum dominates, so per corner only the symmetries attaining it (usually one)
// need their twist image compared.
let canonC, canonSigMask, canonBlk, canonNBlk, canonSi;
function buildCanonTables() {
  canonC = new Int32Array(N_PERM);
  canonSigMask = new Uint8Array(N_PERM);
  for (let c = 0; c < N_PERM; c++) {
    let best = c;
    for (let si = 1; si < 8; si++) {
      const v = cornerSym[si * N_PERM + c];
      if (v < best) best = v;
    }
    let mask = 0;
    for (let si = 0; si < 8; si++) if (cornerSym[si * N_PERM + c] === best) mask |= 1 << si;
    canonC[c] = best;
    canonSigMask[c] = mask;
  }
  // Distance storage is blocked by canonical corner: only canonical corners (about one in
  // eight) own a 2187-byte block, so the table stays cache-resident instead of spanning
  // the full 88 MB (corner, twist) space.
  canonSi = new Int8Array(N_PERM);
  for (let c = 0; c < N_PERM; c++) {
    const mask = canonSigMask[c];
    canonSi[c] = (mask & (mask - 1)) === 0 ? 31 - Math.clz32(mask) : -1;
  }
  canonBlk = new Int32Array(N_PERM);
  const blkOf = new Int32Array(N_PERM).fill(-1);
  let nBlk = 0;
  for (let c = 0; c < N_PERM; c++) {
    const cc = canonC[c];
    if (blkOf[cc] < 0) blkOf[cc] = nBlk++;
    canonBlk[c] = blkOf[cc] * N_TWIST;
  }
  canonNBlk = nBlk;
}
function canonCT(c, t) {
  let mask = canonSigMask[c];
  let tv = 2187;
  while (mask !== 0) {
    const si = 31 - Math.clz32(mask & -mask);
    const v = twistSym[si * N_TWIST + t];
    if (v < tv) tv = v;
    mask &= mask - 1;
  }
  return canonBlk[c] + tv;
}
function buildCtD(cornerDist2) {
  buildSymTables();
  buildCanonTables();
  const dist = (WASM_VIEWS ? WASM_VIEWS.ctD : new Uint8Array((canonNBlk * N_TWIST + 1) >> 1)).fill(255);
  const WORDS_PER_C = 69;
  const words = N_PERM * WORDS_PER_C;
  let cur = new Uint32Array(words), next = new Uint32Array(words);
  const srcByCost = [];
  for (let c = 0; c < N_PERM; c++) {
    const p = cornerDist2[c * 2] !== 255 ? 0 : 1;
    const cost = cornerDist2[c * 2 + p];
    const s0 = canonCT(c, 0);
    (srcByCost[cost] ??= []).push({ cc: canonC[c], tv: s0 - canonBlk[c], s: s0 });
  }
  const tlist = new Int32Array(N_TWIST);
  const tmT = new Int32Array(18 * N_TWIST);
  for (let t = 0; t < N_TWIST; t++) for (let m = 0; m < 18; m++) tmT[m * N_TWIST + t] = twistMove[t * 18 + m];
  // Per-mask canonical twist tables (same trick as cssD): one lookup per child
  // instead of scanning the stabilizer mask.
  const twMaskOff = new Int32Array(256).fill(-1);
  const twTabs = [];
  for (let c = 0; c < N_PERM; c++) {
    const mk = canonSigMask[c];
    if (canonSi[c] < 0 && twMaskOff[mk] < 0) {
      twMaskOff[mk] = twTabs.length * N_TWIST;
      const tab = new Uint16Array(N_TWIST).fill(N_TWIST);
      let mm = mk;
      while (mm !== 0) {
        const si = 31 - Math.clz32(mm & -mm);
        const sb = si * N_TWIST;
        for (let t = 0; t < N_TWIST; t++) { const v = twistSym[sb + t]; if (v < tab[t]) tab[t] = v; }
        mm &= mm - 1;
      }
      twTabs.push(tab);
    }
  }
  canonTwTab = new Uint16Array(256 * N_TWIST);
  twTabs.forEach((t, i) => canonTwTab.set(t, i * N_TWIST));
  twTabOffC = new Int32Array(N_PERM);
  for (let c = 0; c < N_PERM; c++) twTabOffC[c] = canonSi[c] >= 0 ? -1 : twMaskOff[canonSigMask[c]];
  const cm = cornerMove18, dst = dist, tsym = twistSym;
  const cC = canonC, cBlk = canonBlk, cSi = canonSi, cMask = canonSigMask;
  let curList = new Int32Array(N_PERM), nextList = new Int32Array(N_PERM);
  let curN = 0;
  let actC = new Uint8Array(N_PERM), actN = new Uint8Array(N_PERM);
  for (let d = 0; d < 64; d++) {
    const d1 = d + 1;
    const srcs = srcByCost[d];
    if (srcs) for (const s of srcs) {
      const c = s.cc, t = s.tv;
      const w = c * WORDS_PER_C + (t >> 5), b = 1 << (t & 31);
      const bi = s.s >> 1;
      const byte = dst[bi];
      if (((s.s & 1) ? byte >> 4 : byte & 15) === 15) {
        dst[bi] = (s.s & 1) ? (byte & 15) | (d << 4) : (byte & 240) | d;
        cur[w] |= b;
        if (!actC[c]) { actC[c] = 1; curList[curN++] = c; }
      }
    }
    let any = false;
    let nextN = 0;
    const nxt = next, curL = cur;
    for (let li = 0; li < curN; li++) {
      const c = curList[li];
      const base = c * WORDS_PER_C;
      let tn = 0;
      for (let w = 0; w < WORDS_PER_C; w++) {
        let word = curL[base + w];
        while (word !== 0) {
          const bit = word & -word;
          tlist[tn++] = (w << 5) + (31 - Math.clz32(bit));
          word ^= bit;
        }
      }
      const cBase = c * 18;
      for (let m = 0; m < 18; m++) {
        const nc = cm[cBase + m];
        const cc = cC[nc];
        const nwBase = cc * WORDS_PER_C;
        const sBase = cBlk[nc];
        const tmBase = m * N_TWIST;
        const si0 = cSi[nc];
        if (si0 >= 0) {
          const tsBase = si0 * N_TWIST;
          for (let i = 0; i < tn; i++) {
            const tv = tsym[tsBase + tmT[tmBase + tlist[i]]];
            const nw = nwBase + (tv >> 5), nb = 1 << (tv & 31);
            const idx = sBase + tv;
            const bi = idx >> 1;
            const byte = dst[bi];
            if (((idx & 1) ? byte >> 4 : byte & 15) === 15) {
              dst[bi] = (idx & 1) ? (byte & 15) | (d1 << 4) : (byte & 240) | d1;
              nxt[nw] |= nb; any = true;
              if (!actN[cc]) { actN[cc] = 1; nextList[nextN++] = cc; }
            }
          }
        } else {
          const tabOff = twMaskOff[cMask[nc]];
          for (let i = 0; i < tn; i++) {
            const tv = canonTwTab[tabOff + tmT[tmBase + tlist[i]]];
            const nw = nwBase + (tv >> 5), nb = 1 << (tv & 31);
            const idx = sBase + tv;
            const bi = idx >> 1;
            const byte = dst[bi];
            if (((idx & 1) ? byte >> 4 : byte & 15) === 15) {
              dst[bi] = (idx & 1) ? (byte & 15) | (d1 << 4) : (byte & 240) | d1;
              nxt[nw] |= nb; any = true;
              if (!actN[cc]) { actN[cc] = 1; nextList[nextN++] = cc; }
            }
          }
        }
      }
    }
    const tmp = cur; cur = next; next = tmp;
    next.fill(0);
    const tl = curList; curList = nextList; nextList = tl;
    curN = nextN;
    const ta = actC; actC = actN; actN = ta;
    actN.fill(0);
    if (d === 9) break;
    if (!any && d >= srcByCost.length) break;
  }
  // Expansions stop at level 9: every state still unreached is at distance at least 11
  // (the projection diameter is 11), so filling 11 is exact there and admissible in
  // general. Sources whose cost exceeds 9 are injected directly at their exact cost.
  for (let d = 10; d < srcByCost.length; d++) {
    const srcs = srcByCost[d];
    if (srcs) for (const s of srcs) {
      const bi = s.s >> 1;
      const byte = dst[bi];
      if (((s.s & 1) ? byte >> 4 : byte & 15) === 15) dst[bi] = (s.s & 1) ? (byte & 15) | (d << 4) : (byte & 240) | d;
    }
  }
  for (let i = 0; i < dst.length; i++) {
    const b = dst[i];
    if (b === 255) dst[i] = 0xbb;
    else if ((b & 15) === 15) dst[i] = (b & 240) | 11;
    else if ((b >> 4) === 15) dst[i] = (b & 15) | (11 << 4);
  }
  return dist;
}
// (corner, sliceSorted) D-projection: dist[(c, ss)] is the minimum, over G1 states g, of
// (moves from (c, ss) to (corner(g), sliceSorted(g)) in this projection) + (phase-2
// corner x slicePerm distance of g). SliceSorted carries both the slice-edge positions
// (phase 1) and their order (phase 2), so this bound captures the corner/slice interplay
// that ctD (corner x twist) misses; measured on the search frontier it raises the bound
// on about 13% of children, concentrated at batch depths 10+. Same UD-axis symmetry
// quotient and canonical-corner blocking as ctD. Expansion stops after level 7 (states
// of distance at most 8 are set exactly); remaining sources are injected at their exact
// cost and every still-unreached state has distance at least 9, so filling 9 is
// admissible (only 551 states have true distance 10).
let cssD, cssBlk, ssSym;
function buildCssD() {
  const Nx = 11880, WORDS = 372;
  const solved = cubieToFacelets(solvedCubie());
  ssSym = new Int32Array(8 * Nx);
  const base = solvedCubie();
  symMats.forEach((M, si) => {
    const rot = buildRotation(M);
    const sig = solvedCubie();
    for (let j = 0; j < 8; j++) {
      let ori = 0;
      while (ori < 3 && solved[rot.perm[CORNER_FACELET[j][ori]]] !== 'U' && solved[rot.perm[CORNER_FACELET[j][ori]]] !== 'D') ori++;
      const col0 = solved[rot.perm[CORNER_FACELET[j][ori]]];
      const col1 = solved[rot.perm[CORNER_FACELET[j][(ori + 1) % 3]]];
      const col2 = solved[rot.perm[CORNER_FACELET[j][(ori + 2) % 3]]];
      sig.cp[j] = CORNER_COLOR.findIndex((cc) => cc[0] === col0 && cc[1] === col1 && cc[2] === col2);
      sig.co[j] = ori;
    }
    for (let j = 0; j < 12; j++) {
      const a = solved[rot.perm[EDGE_FACELET[j][0]]];
      const b = solved[rot.perm[EDGE_FACELET[j][1]]];
      let e = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
      let o = 0;
      if (e < 0) { e = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
      sig.ep[j] = e;
      sig.eo[j] = o;
    }
    const sigInv = inverseCubie(sig);
    for (let x = 0; x < Nx; x++) {
      const c = cloneCubie(base);
      setSliceSorted(c, x);
      const t = cloneCubie(sigInv);
      multiplyInto(t, c);
      multiplyInto(t, sig);
      ssSym[si * Nx + x] = getSliceSorted(t);
    }
  });
  const blkOf = new Int32Array(N_PERM).fill(-1);
  cssBlk = new Int32Array(N_PERM);
  const blkCorner = [];
  let nBlk = 0;
  for (let c = 0; c < N_PERM; c++) {
    const cc = canonC[c];
    if (blkOf[cc] < 0) { blkOf[cc] = nBlk++; blkCorner.push(cc); }
    cssBlk[c] = blkOf[cc] * Nx;
  }
  const canonXv = (c, x) => {
    let mask = canonSigMask[c];
    let xv = Nx;
    while (mask !== 0) {
      const si = 31 - Math.clz32(mask & -mask);
      const v = ssSym[si * Nx + x];
      if (v < xv) xv = v;
      mask &= mask - 1;
    }
    return xv;
  };
  // Per-mask canonicalization tables: for each distinct stabilizer mask, the
  // canonical sliceSorted value of every x under that mask, precomputed once so
  // the expansion inner loop is a single lookup instead of a mask scan.
  const maskTabOff = new Int32Array(256).fill(-1);
  const maskTabs = [];
  for (let c = 0; c < N_PERM; c++) {
    const mk = canonSigMask[c];
    if (canonSi[c] < 0 && maskTabOff[mk] < 0) {
      maskTabOff[mk] = maskTabs.length * Nx;
      const tab = new Uint16Array(Nx).fill(Nx);
      let mm = mk;
      while (mm !== 0) {
        const si = 31 - Math.clz32(mm & -mm);
        const sb = si * Nx;
        for (let x = 0; x < Nx; x++) { const v = ssSym[sb + x]; if (v < tab[x]) tab[x] = v; }
        mm &= mm - 1;
      }
      maskTabs.push(tab);
    }
  }
  canonSsTab = new Uint16Array(256 * Nx);
  maskTabs.forEach((t, i) => canonSsTab.set(t, i * Nx));
  ssTabOffC = new Int32Array(N_PERM);
  for (let c = 0; c < N_PERM; c++) ssTabOffC[c] = canonSi[c] >= 0 ? -1 : maskTabOff[canonSigMask[c]];
  // Transposed sliceSorted move table for sequential access in the expansion.
  const smT = new Int32Array(18 * Nx);
  for (let x = 0; x < Nx; x++) for (let m = 0; m < 18; m++) smT[m * Nx + x] = sliceSortedMove[x * 18 + m];
  // dist is nibble-packed (15 = unset; every written value is at most 13), halving
  // the builder's transient footprint; the packed form is the final table.
  const dist = (WASM_VIEWS ? WASM_VIEWS.cssD : new Uint8Array((nBlk * Nx + 1) >> 1)).fill(255);
  const dGet = (idx) => { const b = dist[idx >> 1]; return (idx & 1) ? b >> 4 : b & 15; };
  const dSet = (idx, v) => { const bi = idx >> 1; dist[bi] = (idx & 1) ? (dist[bi] & 15) | (v << 4) : (dist[bi] & 240) | v; };
  const srcByCost = [];
  for (let c = 0; c < N_PERM; c++) {
    for (let x = Nx - 24; x < Nx; x++) {
      const cost = Math.min(pruneCS[(c * 24 + (x % 24)) * 2], pruneCS[(c * 24 + (x % 24)) * 2 + 1]);
      (srcByCost[cost] ??= []).push(cssBlk[c] + canonXv(c, x));
    }
  }
  let cur = new Uint32Array(nBlk * WORDS), next = new Uint32Array(nBlk * WORDS);
  let curList = new Int32Array(nBlk), nextList = new Int32Array(nBlk);
  let actC = new Uint8Array(nBlk), actN = new Uint8Array(nBlk);
  const xlist = new Int32Array(Nx);
  let curN = 0;
  for (let d = 0; d <= 7; d++) {
    const srcs = srcByCost[d];
    if (srcs) for (const idx of srcs) {
      if (dGet(idx) === 15) {
        dSet(idx, d);
        const b = (idx / Nx) | 0, xv = idx - b * Nx;
        cur[b * WORDS + (xv >> 5)] |= 1 << (xv & 31);
        if (!actC[b]) { actC[b] = 1; curList[curN++] = b; }
      }
    }
    let nextN = 0;
    const d1 = d + 1;
    for (let li = 0; li < curN; li++) {
      const b = curList[li];
      const cc = blkCorner[b];
      const wBase = b * WORDS;
      let tn = 0;
      for (let w = 0; w < WORDS; w++) {
        let word = cur[wBase + w];
        while (word !== 0) {
          const bit = word & -word;
          xlist[tn++] = (w << 5) + (31 - Math.clz32(bit));
          word ^= bit;
        }
      }
      const cBase = cc * 18;
      for (let m = 0; m < 18; m++) {
        const nc = cornerMove18[cBase + m];
        const nb = cssBlk[nc] / Nx;
        const nwBase = nb * WORDS;
        const sBase = cssBlk[nc];
        const si0 = canonSi[nc];
        const smBase = m * Nx;
        if (si0 >= 0) {
          const tsBase = si0 * Nx;
          for (let i = 0; i < tn; i++) {
            const xv = ssSym[tsBase + smT[smBase + xlist[i]]];
            const idx = sBase + xv;
            const bi = idx >> 1;
            const byte = dist[bi];
            if (((idx & 1) ? byte >> 4 : byte & 15) === 15) {
              dist[bi] = (idx & 1) ? (byte & 15) | (d1 << 4) : (byte & 240) | d1;
              next[nwBase + (xv >> 5)] |= 1 << (xv & 31);
              if (!actN[nb]) { actN[nb] = 1; nextList[nextN++] = nb; }
            }
          }
        } else {
          const tabOff = maskTabOff[canonSigMask[nc]];
          for (let i = 0; i < tn; i++) {
            const xv = canonSsTab[tabOff + smT[smBase + xlist[i]]];
            const idx = sBase + xv;
            const bi = idx >> 1;
            const byte = dist[bi];
            if (((idx & 1) ? byte >> 4 : byte & 15) === 15) {
              dist[bi] = (idx & 1) ? (byte & 15) | (d1 << 4) : (byte & 240) | d1;
              next[nwBase + (xv >> 5)] |= 1 << (xv & 31);
              if (!actN[nb]) { actN[nb] = 1; nextList[nextN++] = nb; }
            }
          }
        }
      }
    }
    const tmp = cur; cur = next; next = tmp;
    next.fill(0);
    const tl = curList; curList = nextList; nextList = tl;
    curN = nextN;
    const ta = actC; actC = actN; actN = ta;
    actN.fill(0);
  }
  for (let d = 8; d < srcByCost.length; d++) {
    const srcs = srcByCost[d];
    if (srcs) for (const idx of srcs) if (dGet(idx) === 15) dSet(idx, d);
  }
  // Unreached states have distance at least 9; fill that (admissible).
  const FILL = 9;
  for (let i = 0; i < dist.length; i++) {
    const b = dist[i];
    if (b === 255) dist[i] = FILL | (FILL << 4);
    else if ((b & 15) === 15) dist[i] = (b & 240) | FILL;
    else if ((b >> 4) === 15) dist[i] = (b & 15) | (FILL << 4);
  }
  return dist;
}
function cssDAt(c, x) {
  let mask = canonSigMask[c];
  let xv = 11880;
  while (mask !== 0) {
    const si = 31 - Math.clz32(mask & -mask);
    const v = ssSym[si * 11880 + x];
    if (v < xv) xv = v;
    mask &= mask - 1;
  }
  const idx = cssBlk[c] + xv;
  const b = cssD[idx >> 1];
  return (idx & 1) ? b >> 4 : b & 15;
}
// Exact phase-1 distances up to 7 in (twist, flip, slice) space, built by sort-based BFS
// levels and stored two-level: pairStart[twist * 2048 + flip] indexes (slice, dist) lists.
// A state absent from the table has exact distance at least 8, which sharpens the pairwise
// bound wherever it underestimates.
let t7PairStart, t7Packed;
// Set by the WASM glue (when present) before initTables runs: builders write the large
// bound tables directly into WASM memory views instead of JS arrays, and WASM_PATH
// skips the JS-only memo/MITM allocations. Both stay inert on the pure-JS path.
let WASM_VIEWS = null;
let WASM_PATH = false;
function radixSort32(a, tmpBuf) {
  const n = a.length;
  const tmp = tmpBuf.subarray(0, n);
  const cnt = new Uint32Array(65536);
  for (let i = 0; i < n; i++) cnt[a[i] & 65535]++;
  let sum = 0;
  for (let i = 0; i < 65536; i++) { const c = cnt[i]; cnt[i] = sum; sum += c; }
  for (let i = 0; i < n; i++) tmp[cnt[a[i] & 65535]++] = a[i];
  cnt.fill(0);
  for (let i = 0; i < n; i++) cnt[tmp[i] >>> 16]++;
  sum = 0;
  for (let i = 0; i < 65536; i++) { const c = cnt[i]; cnt[i] = sum; sum += c; }
  for (let i = 0; i < n; i++) a[cnt[tmp[i] >>> 16]++] = tmp[i];
}
function buildT7() {
  // visited lives in one capacity-managed buffer; each level merges its fresh keys
  // into the buffer in place from the back, so the builder never holds two copies
  // of the visited set (keeps peak RSS down).
  let visBuf = new Uint32Array(1024);
  let visDistBuf = new Uint8Array(1024);
  visBuf[0] = 0;
  visDistBuf[0] = 0;
  let visLen = 1;
  let frontier = visBuf.subarray(0, 1);
  // Neighbours are generated in frontier chunks so the sort buffers stay small
  // (the unchunked version transiently allocated several hundred MB at level 7).
  const CHUNK = 1 << 17;
  const nbBuf = new Uint32Array(CHUNK * 18), sortTmp = new Uint32Array(CHUNK * 18);
  let freshBuf = new Uint32Array(1024);
  let frontierBuf = new Uint32Array(1024);
  for (let d = 1; d <= 7; d++) {
    let freshLen = 0;
    for (let cs = 0; cs < frontier.length; cs += CHUNK) {
      const cn = Math.min(CHUNK, frontier.length - cs);
      const nb = nbBuf.subarray(0, cn * 18);
      let idx = 0;
      for (let i = 0; i < cn; i++) {
        const key = frontier[cs + i];
        const twist = key >>> 20, flip = (key >>> 9) & 2047, slice = key & 511;
        const tB = twist * 18, fB = flip * 18, sB = slice * 18;
        for (let m = 0; m < 18; m++) nb[idx++] = (twistMove[tB + m] << 20) | (flipMove[fB + m] << 9) | sliceMove[sB + m];
      }
      radixSort32(nb, sortTmp);
      let vi = 0;
      let prev = -1;
      for (let i = 0; i < nb.length; i++) {
        const key = nb[i];
        if (key === prev) continue;
        prev = key;
        while (vi < visLen && visBuf[vi] < key) vi++;
        if (vi < visLen && visBuf[vi] === key) continue;
        if (freshLen === freshBuf.length) { const nf = new Uint32Array(freshBuf.length + CHUNK * 4); nf.set(freshBuf); freshBuf = nf; }
        freshBuf[freshLen++] = key;
      }
    }
    const fresh = freshBuf.subarray(0, freshLen);
    radixSort32(fresh, freshLen <= sortTmp.length ? sortTmp : new Uint32Array(freshLen));
    let fn = 0;
    for (let i = 0; i < freshLen; i++) if (i === 0 || fresh[i] !== fresh[i - 1]) fresh[fn++] = fresh[i];
    if (frontierBuf.length < fn) frontierBuf = new Uint32Array(fn);
    frontierBuf.set(fresh.subarray(0, fn));
    frontier = frontierBuf.subarray(0, fn);
    // In-place merge of frontier into visBuf[0..visLen), from the back.
    const needLen = visLen + fn;
    if (visBuf.length < needLen) {
      const nb2 = new Uint32Array(needLen);
      nb2.set(visBuf.subarray(0, visLen));
      visBuf = nb2;
      const nd2 = new Uint8Array(needLen);
      nd2.set(visDistBuf.subarray(0, visLen));
      visDistBuf = nd2;
    }
    let i = visLen - 1, j = fn - 1, k = needLen - 1;
    while (j >= 0) {
      if (i >= 0 && visBuf[i] > frontier[j]) { visBuf[k] = visBuf[i]; visDistBuf[k] = visDistBuf[i]; i--; }
      else { visBuf[k] = frontier[j]; visDistBuf[k] = d; j--; }
      k--;
    }
    visLen = needLen;
  }
  const visited = visBuf.subarray(0, visLen);
  const visitedDist = visDistBuf.subarray(0, visLen);
  const total = visLen;
  t7PairStart = WASM_VIEWS ? WASM_VIEWS.t7PairStart : new Int32Array(N_TWIST * N_FLIP + 1);
  for (let i = 0; i < total; i++) t7PairStart[(visited[i] >>> 9) + 1]++;
  for (let i = 0; i < N_TWIST * N_FLIP; i++) t7PairStart[i + 1] += t7PairStart[i];
  t7Packed = WASM_VIEWS ? WASM_VIEWS.t7Packed : new Uint16Array(total);
  for (let i = 0; i < total; i++) t7Packed[i] = ((visited[i] & 511) << 3) | visitedDist[i];
}
function t7Lookup(twist, flip, slice) {
  const p = twist * N_FLIP + flip;
  let lo = t7PairStart[p], hi = t7PairStart[p + 1] - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const v = t7Packed[mid] >> 3;
    if (v === slice) return t7Packed[mid] & 7;
    if (v < slice) lo = mid + 1; else hi = mid - 1;
  }
  return -1;
}

let twistMove, flipMove, sliceMove, cornerMove2, edgeMove2, slicePermMove, cornerMove18;
let sliceSortedMove;
let pruneTS, pruneFS, pruneCS, pruneES, cornerDist, edge7Dist, edge7OfEdge, ctD;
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
  // T7 runs first among the large builders: it needs only the three move tables
  // above, and running it before the other large tables exist keeps the builder
  // transients from overlapping retained tables (peak-RSS control).
  buildT7();
  cornerMove2 = buildCornerMove(MOVES2);
  cornerMove18 = buildCornerMove(all18);
  edgeMove2 = buildUdEdgeMove();
  slicePermMove = buildSlicePermMove();
  pruneTS = bfsPair(N_TWIST, N_SLICE, twistMove, sliceMove, all18);
  pruneFS = bfsPair(N_FLIP, N_SLICE, flipMove, sliceMove, all18);
  pruneCS = bfsPairParity(N_PERM, N_SPERM, cornerMove2, slicePermMove);
  pruneES = bfsPairParity(N_PERM, N_SPERM, edgeMove2, slicePermMove);
  // Corner-permutation pattern database over all 18 moves: an admissible bound on the moves
  // any solution still needs, used to prune phase-1 branches that cannot beat the incumbent.
  cornerDist = buildPruning(N_PERM * 2, (i, emit) => {
    const parity = i & 1, c = (i / 2) | 0;
    for (let m = 0; m < 18; m++) emit(cornerMove18[c * 18 + m] * 2 + (parity ^ (m % 3 === 1 ? 0 : 1)));
  });
  // Edge pattern database: positions and order of the seven UD edges 0..6 under all 18 moves.
  buildEdge7Tables();
  edge7Dist = bfsEdge7();
  { // Pack the 7-edge table two values per byte (clamped at 15, still admissible) so it
    // stays cache-resident during search.
    const pk = WASM_VIEWS ? WASM_VIEWS.edge7Dist : new Uint8Array((N_EDGE7 + 1) >> 1);
    for (let i = 0; i < N_EDGE7; i++) {
      const v = edge7Dist[i] > 15 ? 15 : edge7Dist[i];
      if (i & 1) pk[i >> 1] |= v << 4; else pk[i >> 1] = v;
    }
    edge7Dist = pk;
  }
  edge7OfEdge = new Int32Array(N_PERM);
  {
    const ep = new Int8Array(12);
    const base = solvedCubie();
    for (let e = 0; e < N_PERM; e++) {
      const p = permUnrank(e, 8, 0);
      for (let i = 0; i < 8; i++) ep[i] = p[i];
      for (let i = 8; i < 12; i++) ep[i] = i;
      edge7OfEdge[e] = getEdge7({ cp: base.cp, co: base.co, ep, eo: base.eo });
    }
  }
  sliceSortedMove = buildMoveTable(11880, setSliceSorted, getSliceSorted, all18);
  ctD = buildCtD(buildCornerDist2());
  cssD = buildCssD();
  // The JS phase-2 memo and MITM tables (about 220MB of typed arrays) are only built
  // on the pure-JS path; the WASM path builds the MITM table directly in WASM memory
  // and starts with a zeroed memo there, keeping peak RSS well under the sandbox cap.
  if (!WASM_PATH) {
    memoKeys = new Float64Array(MEMO_CAP);
    memoVals = new Int8Array(MEMO_CAP);
    buildPhase2Table();
  }
}

// Meet-in-the-middle table for phase 2: every phase-2 state within MITM_R moves of solved,
// keyed by (corner, edge, slicePerm, parity), storing its exact distance and the next move
// toward solved. A state absent from the table is more than MITM_R moves away, which also
// strengthens the heuristic everywhere else.
const MITM_R = 6;
// JS-path table size (the WASM core has its own). 2^21 slots hold the 883,485
// MITM states at 42% load; the smaller table keeps the JS fallback's peak RSS
// inside the sandbox cap. Membership semantics are unchanged.
const MITM_CAP = 1 << 21;
let mitmKeys, mitmVals;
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
  mitmKeys = new Float64Array(MITM_CAP);
  mitmVals = new Uint8Array(MITM_CAP);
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
function e7At(i) {
  const b = edge7Dist[i >> 1];
  return (i & 1) ? b >> 4 : b & 15;
}
function ctDAt(idx) {
  const b = ctD[idx >> 1];
  return (idx & 1) ? b >> 4 : b & 15;
}
function dist2x(corner, edge, sp, parity) {
  const v = mitmLookup(phase2Key(corner, edge, sp, parity));
  if (v === 1) return 0;
  if (v > 0) return (v / 16) | 0;
  return Math.max(dist2(corner, edge, sp, parity), e7At(edge7OfEdge[edge]), MITM_R + 1);
}

// ------------------------------------------------------------------ search

const dist1 = (twist, flip, slice) => Math.max(pruneTS[twist * N_SLICE + slice], pruneFS[flip * N_SLICE + slice]);
const dist2 = (corner, edge, sp, parity) => Math.max(pruneCS[(corner * N_SPERM + sp) * 2 + parity], pruneES[(edge * N_SPERM + sp) * 2 + parity]);
// Exact phase-1 distance from the T7 table, else the pairwise bound raised to 8 (absence
// from the table proves distance at least 8).
function h1eff(twist, flip, slice) {
  const ex = t7Lookup(twist, flip, slice);
  if (ex >= 0) return ex;
  const pw = dist1(twist, flip, slice);
  return pw > 8 ? pw : 8;
}
// Admissible bound on the moves still needed from a phase-1 node: the strongest of the
// exact phase-1 distance, the corner x twist projection with phase-2 source costs, the
// corner x slice projection, and the 7-edge projection.
function nodeBound(twist, flip, slice, corner, parity, e7c, e7r, ss) {
  return Math.max(
    h1eff(twist, flip, slice),
    ctDAt(canonCT(corner, twist)),
    e7At(e7c * 5040 + e7r),
  );
}

// Phase-2 search, shared by every view: branch and bound over phase-2 moves with the
// meet-in-the-middle table as an exact oracle near solved. Proven failures are memoised by
// (state, lastFace) in a global table -- phase-2 facts do not depend on the view, so proofs
// transfer across views and cubes.
// JS-path memo size (the WASM core has its own). A smaller memo only loses some
// cached proofs; the node budget still caps total work, and probing is
// deterministic, so reruns stay byte-identical.
const MEMO_CAP = 1 << 21;
let memoKeys, memoVals;
function memoSlot(key) {
  let h = (Math.imul(key % 4294967296, 2654435761) ^ Math.imul(Math.floor(key / 4294967296), 40503)) & (MEMO_CAP - 1);
  while (memoVals[h] !== 0 && memoKeys[h] !== key) h = (h + 1) & (MEMO_CAP - 1);
  return h;
}
const path2 = new Int8Array(32);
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
    sDist[base + n] = Math.max(dist2(nc, ne, ns, np), e7At(edge7OfEdge[ne]));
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
// First phase-2 solution of length at most `remaining` (written into path2), or -1.
// Returns the total phase-2 length (depth + table tail) on success.
function dfs2bb(st, depth, remaining, corner, edge, sp, parity, lastFace) {
  if (++st.spent > st.spentLimit) { st.aborted = true; return -1; }
  const v = mitmLookup(phase2Key(corner, edge, sp, parity));
  if (v === 1) return depth;
  if (v > 0) {
    const d = (v / 16) | 0;
    if (d > remaining) return -1;
    let dd = depth, c = corner, e = edge, s = sp, p = parity, vv = v;
    while (vv !== 1) {
      const k = (vv % 16) - 1;
      path2[dd++] = MOVES2[k];
      c = cornerMove2[c * 10 + k]; e = edgeMove2[e * 10 + k]; s = slicePermMove[s * 10 + k]; p ^= PARITY_FLIP2[k];
      vv = mitmLookup(phase2Key(c, e, s, p));
    }
    return dd;
  }
  if (Math.max(dist2(corner, edge, sp, parity), e7At(edge7OfEdge[edge]), MITM_R + 1) > remaining) return -1;
  const mkey = phase2Key(corner, edge, sp, parity) * 7 + lastFace;
  const mslot = memoSlot(mkey);
  if (memoVals[mslot] > remaining) return -1; // proven: no solution within remaining (stored = proven bound + 1)
  const base = depth * 10;
  const n = orderMoves(depth, corner, edge, sp, parity, lastFace);
  for (let k = 0; k < n; k++) {
    if (sDist[base + k] > remaining - 1) continue;
    path2[depth] = sMove[base + k];
    const found = dfs2bb(st, depth + 1, remaining - 1, sC[base + k], sE[base + k], sS[base + k], sP[base + k], (sMove[base + k] / 3) | 0);
    if (found >= 0) return found;
    if (st.aborted) return -1;
  }
  if (!st.aborted) { memoKeys[mslot] = mkey; if (remaining + 1 > memoVals[mslot]) memoVals[mslot] = remaining + 1; }
  return -1;
}
// Try one phase-1 candidate: phase-2 bounds from d2min upward, first hit is candidate-optimal.
// Returns false when the slice budget aborted the trial (candidate stays unproven).
function tryCandidate(st, cand) {
  const { d1, moves1, corner, edge, sp, parity, d2min } = cand;
  const lastFace = d1 === 0 ? 6 : (moves1[d1 - 1] / 3) | 0;
  const limit = st.cap - 1 - d1;
  for (let bound = d2min; bound <= limit; bound++) {
    const found = dfs2bb(st, 0, bound, corner, edge, sp, parity, lastFace);
    if (found >= 0) {
      st.best = d1 + found;
      // Tighten the slice cap immediately: children that can only tie the new
      // incumbent are useless, and pruning against the stale slice-start cap wastes
      // the rest of the slice exploring them.
      if (st.best < st.cap) st.cap = st.best;
      st.bestMoves = moves1.concat(Array.from(path2.subarray(0, found)));
      return true;
    }
    if (st.aborted) return false;
  }
  return true;
}
function considerCand(st, cand) {
  const key = phase2Key(cand.corner, cand.edge, cand.sp, cand.parity) * 7 + (cand.d1 === 0 ? 6 : (cand.moves1[cand.d1 - 1] / 3) | 0);
  if (st.seenStates.has(key)) return true;
  if (!tryCandidate(st, cand)) return false;
  st.seenStates.add(key);
  return true;
}
function drainPending(st) {
  if (st.pending.length === 0) return true;
  st.pending.sort((a, b) => (a.d1 + a.d2min) - (b.d1 + b.d2min) || a.d1 - b.d1 || a.corner - b.corner || a.edge - b.edge || a.sp - b.sp);
  for (let i = 0; i < st.pending.length; i++) {
    const cand = st.pending[i];
    if (cand.d1 + cand.d2min >= st.cap) continue;
    if (!considerCand(st, cand)) {
      st.pending = st.pending.slice(i);
      return false;
    }
    if (st.best <= st.targetF) { st.done = true; return true; }
  }
  st.pending = [];
  return true;
}

// Resumable phase-1 batch search for one view. Batches enumerate G1 leaves at increasing
// phase-1 depth; children are ordered by (exact phase-1 distance, total bound) so promising
// leaves surface early and the incumbent prunes the rest of the batch. All state lives in
// typed arrays indexed by depth, so a run can stop at any slice boundary and resume exactly
// where it left off -- the budget ladder never redoes shallow work.
const MAXD = 28;
function makeViewStateJS(cubie) {
  const twist0 = getTwist(cubie), flip0 = getFlip(cubie), slice0 = getSlice(cubie);
  const corner0 = getCornerPerm(cubie), parity0 = cornerParity(cubie);
  const e70 = getEdge7(cubie);
  const st = {
    twist0, flip0, slice0, corner0, parity0,
    e7c0: (e70 / 5040) | 0, e7r0: e70 % 5040,
    ss0: getSliceSorted(cubie), ep0: Int8Array.from(cubie.ep),
    d1min: dist1(twist0, flip0, slice0),
    lb: 0,
    best: 25, bestMoves: null, targetF: 0, cap: 25, spent: 0, spentLimit: 0, aborted: false,
    d1: 0, depth: -1, done: false, visits: 0,
    pending: [], seenStates: new Set(), nextDrain: 8000,
    path: new Int8Array(32), epA: new Int8Array(12), epB: new Int8Array(12),
    fTwist: new Int32Array(MAXD), fSlice: new Int32Array(MAXD), fFlip: new Int32Array(MAXD),
    fCorner: new Int32Array(MAXD), fParity: new Int8Array(MAXD),
    fE7c: new Int32Array(MAXD), fE7r: new Int32Array(MAXD),
    fSs: new Int32Array(MAXD),
    fLastFace: new Int8Array(MAXD), fRem: new Int8Array(MAXD),
    fChildIdx: new Int8Array(MAXD), fChildCount: new Int8Array(MAXD),
    cMove: new Int8Array(MAXD * 18), cTwist: new Int32Array(MAXD * 18), cSlice: new Int32Array(MAXD * 18),
    cFlip: new Int32Array(MAXD * 18), cCorner: new Int32Array(MAXD * 18), cParity: new Int8Array(MAXD * 18),
    cE7c: new Int32Array(MAXD * 18), cE7r: new Int32Array(MAXD * 18),
    cSs: new Int32Array(MAXD * 18), cIdx: new Int8Array(MAXD * 18),
    cH1: new Int8Array(MAXD * 18), cBnd: new Int8Array(MAXD * 18),
  };
  st.lb = nodeBound(twist0, flip0, slice0, corner0, parity0, st.e7c0, st.e7r0, st.ss0);
  st.targetF = st.lb;
  st.cap = st.lb + 1;
  st.d1 = st.d1min;
  return st;
}
function genChildren(st, depth) {
  const twist = st.fTwist[depth], slice = st.fSlice[depth], flip = st.fFlip[depth];
  const corner = st.fCorner[depth], parity = st.fParity[depth];
  const e7c = st.fE7c[depth], e7r = st.fE7r[depth];
  const ss = st.fSs[depth];
  const allowed = NEXT1[st.fLastFace[depth]];
  st.spent += allowed.length;
  if (st.spent > st.spentLimit) { st.aborted = true; return; }
  const nd = depth + 1, nr = st.fRem[depth] - 1;
  const best = st.cap;
  const base = depth * 18;
  const tM = twistMove, sM = sliceMove, fM = flipMove, cM = cornerMove18;
  const pTS = pruneTS, pFS = pruneFS;
  const tPS = t7PairStart, tPk = t7Packed;
  const cMask = canonSigMask, cBlk = canonBlk, cSi = canonSi, tSym = twistSym, ct = ctD;
  const ePT = e7PosTrans, oT7 = orderTrans7, ePI = e7PermId7, e7D = edge7Dist, sSM = sliceSortedMove;
  const ssS = ssSym, cssT = cssD, cssB = cssBlk;
  const nPerms7 = e7NPerms7;
  const cMove = st.cMove, cTwist = st.cTwist, cSlice = st.cSlice, cFlip = st.cFlip;
  const cCorner = st.cCorner, cParity = st.cParity, cE7c = st.cE7c, cE7r = st.cE7r;
  const cSs = st.cSs, cH1 = st.cH1, cBnd = st.cBnd, cIdx = st.cIdx;
  const tw18 = twist * 18, sl18 = slice * 18, fl18 = flip * 18, co18 = corner * 18;
  const e7c18 = e7c * 18, ss18 = ss * 18, e7rBase = e7r * nPerms7;
  let n = 0;
  for (let k = 0; k < allowed.length; k++) {
    const m = allowed[k];
    const nt = tM[tw18 + m];
    const ns = sM[sl18 + m];
    const nf = fM[fl18 + m];
    if (nr === 0 && (nt !== 0 || nf !== 0 || ns !== 0)) continue;
    // Cheap 2D bounds first: they prune many late-batch children for two cache-resident
    // lookups, sparing the T7 binary search. Survivors still get the exact T7 value.
    let h1cheap = pTS[nt * N_SLICE + ns];
    const b2c = pFS[nf * N_SLICE + ns]; if (b2c > h1cheap) h1cheap = b2c;
    if (h1cheap > nr) continue;
    const p = nt * N_FLIP + nf;
    let lo = tPS[p], hi = tPS[p + 1] - 1, ex = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const v = tPk[mid] >> 3;
      if (v === ns) { ex = tPk[mid] & 7; break; }
      if (v < ns) lo = mid + 1; else hi = mid - 1;
    }
    let h1e;
    if (nr === 0) {
      h1e = 0;
    } else if (ex >= 0) h1e = ex;
    else {
      if (nr < 8) continue; // absence from T7 proves phase-1 distance at least 8
      h1e = h1cheap < 8 ? 8 : h1cheap;
    }
    if (h1e > nr) continue;
    const nc = cM[co18 + m];
    const si0 = cSi[nc];
    let tv;
    if (si0 >= 0) tv = tSym[si0 * N_TWIST + nt];
    else {
      let mask = cMask[nc];
      tv = 2187;
      while (mask !== 0) {
        const si = 31 - Math.clz32(mask & -mask);
        const v = tSym[si * N_TWIST + nt];
        if (v < tv) tv = v;
        mask &= mask - 1;
      }
    }
    const ci2 = cBlk[nc] + tv; const cb = ct[ci2 >> 1]; let bnd = (ci2 & 1) ? cb >> 4 : cb & 15;
    if (h1e > bnd) bnd = h1e;
    if (nd + bnd >= best) continue;
    const nc7 = ePT[e7c18 + m];
    const nr7 = oT7[e7rBase + ePI[e7c18 + m]];
    const ei = nc7 * 5040 + nr7; const eb = e7D[ei >> 1]; const e7b = (ei & 1) ? eb >> 4 : eb & 15; if (e7b > bnd) bnd = e7b;
    const nss = sSM[ss18 + m];
    if (nd + bnd >= best) continue;
    // cssD prunes only; it stays out of the ordering key so the exploration order (and
    // therefore the incumbent trajectory) matches the ctD/e7-only search, while children
    // whose corner x sliceSorted cost already reaches the incumbent are cut. Lookups are
    // skipped where they cannot prune: shallow nodes (no prunes observed at depth <= 6)
    // and bnd >= 13 (cssD never exceeds the largest source cost).
    if (nd > 6 && bnd < 13) {
      let xv;
      if (si0 >= 0) xv = ssS[si0 * 11880 + nss];
      else {
        let mask = cMask[nc];
        xv = 11880;
        while (mask !== 0) {
          const si = 31 - Math.clz32(mask & -mask);
          const v = ssS[si * 11880 + nss];
          if (v < xv) xv = v;
          mask &= mask - 1;
        }
      }
      const cidx = cssB[nc] + xv; const cbyte = cssT[cidx >> 1]; const cssb = (cidx & 1) ? cbyte >> 4 : cbyte & 15;
      if (nd + cssb >= best) continue;
    }
    const i = base + n;
    cMove[i] = m; cTwist[i] = nt; cSlice[i] = ns; cFlip[i] = nf;
    cCorner[i] = nc; cParity[i] = parity ^ (m % 3 === 1 ? 0 : 1); cE7c[i] = nc7; cE7r[i] = nr7;
    cSs[i] = nss;
    cH1[i] = h1e; cBnd[i] = bnd;
    cIdx[i] = n;
    n++;
  }
  for (let i = 1; i < n; i++) {
    const v = cIdx[base + i];
    const vh = cH1[base + v], vb = cBnd[base + v], vm = cMove[base + v];
    let j = i - 1;
    while (j >= 0) {
      const u = cIdx[base + j];
      const uh = cH1[base + u];
      if (uh < vh || (uh === vh && (cBnd[base + u] < vb || (cBnd[base + u] === vb && cMove[base + u] < vm)))) break;
      cIdx[base + j + 1] = u;
      j--;
    }
    cIdx[base + j + 1] = v;
  }
  st.fChildCount[depth] = n;
  st.fChildIdx[depth] = 0;
}
// Edge permutation of a G1 leaf, replayed from the view's edge permutation along the
// phase-1 path. Tracking it incrementally would cost a packed-permutation composition
// per generated child; leaves are rare, so replaying there is far cheaper. At a G1 leaf
// the UD edges occupy positions 0..7, so the replayed rank is the phase-2 edge coordinate.
function replayEdge(st, depth) {
  let src = st.epA, dst = st.epB;
  src.set(st.ep0);
  for (let i = 0; i < depth; i++) {
    const mep = MOVE_CUBIE[st.path[i]].ep;
    for (let to = 0; to < 12; to++) dst[to] = src[mep[to]];
    const t = src; src = dst; dst = t;
  }
  return permRank(src.subarray(0, 8));
}
function runViewJS(st, sliceCap, firstOnly) {
  st.spentLimit = st.spent + sliceCap;
  st.aborted = false;
  if (!firstOnly && st.best <= st.targetF) { st.done = true; return; }
  st.cap = firstOnly ? 25 : st.best;
  while (!st.done) {
    if (st.depth < 0) {
      if (st.d1 > Math.min(st.d1min + 14, st.cap - 1)) { st.done = true; break; }
      st.fTwist[0] = st.twist0; st.fSlice[0] = st.slice0; st.fFlip[0] = st.flip0;
      st.fCorner[0] = st.corner0; st.fParity[0] = st.parity0;
      st.fE7c[0] = st.e7c0; st.fE7r[0] = st.e7r0;
      st.fSs[0] = st.ss0;
      st.fLastFace[0] = 6; st.fRem[0] = st.d1;
      st.depth = 0;
      st.d1++;
      if (st.fRem[0] > 0) {
        genChildren(st, 0);
        if (st.aborted) { st.depth = -1; st.d1--; return; }
      }
      continue;
    }
    const depth = st.depth;
    if (st.fRem[depth] === 0) {
      let cand = null;
      if (st.fTwist[depth] === 0 && st.fFlip[depth] === 0 && st.fSlice[depth] === 0 && (depth === 0 || !IN_MOVES2[st.path[depth - 1]])) {
        st.spent += 20;
        cand = {
          d1: depth,
          moves1: Array.from(st.path.subarray(0, depth)),
          corner: st.fCorner[depth], edge: replayEdge(st, depth), sp: st.fSs[depth] % 24, parity: st.fParity[depth],
          d2min: 0,
        };
        cand.d2min = dist2x(cand.corner, cand.edge, cand.sp, cand.parity);
      }
      st.depth--;
      if (cand && cand.d1 + cand.d2min < st.cap) {
        if (firstOnly || cand.d2min <= 10) {
          if (!considerCand(st, cand)) { st.pending.push(cand); return; }
          if (firstOnly && st.bestMoves) return;
          if (!firstOnly && st.best <= st.targetF) { st.done = true; return; }
        } else st.pending.push(cand);
      }
      if (st.spent > st.spentLimit) return;
      continue;
    }
    if (st.fChildIdx[depth] < st.fChildCount[depth]) {
      const i = depth * 18 + st.cIdx[depth * 18 + st.fChildIdx[depth]++];
      const nd = depth + 1;
      if (nd + st.cBnd[i] >= st.cap) continue;
      st.path[depth] = st.cMove[i];
      st.fTwist[nd] = st.cTwist[i]; st.fSlice[nd] = st.cSlice[i]; st.fFlip[nd] = st.cFlip[i];
      st.fCorner[nd] = st.cCorner[i]; st.fParity[nd] = st.cParity[i];
      st.fE7c[nd] = st.cE7c[i]; st.fE7r[nd] = st.cE7r[i];
      st.fSs[nd] = st.cSs[i];
      st.fLastFace[nd] = (st.cMove[i] / 3) | 0;
      st.fRem[nd] = st.fRem[depth] - 1;
      st.depth = nd;
      if (st.fRem[nd] > 0) {
        genChildren(st, nd);
        if (st.aborted) {
          st.depth = depth;
          st.fChildIdx[depth]--;
          return;
        }
      }
      continue;
    }
    st.depth--;
    if (st.spent >= st.nextDrain && !firstOnly) {
      st.nextDrain = st.spent + 8000;
      if (!drainPending(st)) return;
    }
    if (st.spent > st.spentLimit) return;
  }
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
  // The same three axes with the cube first turned 180 degrees about the UD axis: same
  // G1 subgroups, different coordinate labelling, so the batch trees (and incumbents)
  // differ -- extra lottery tickets for a small tree.
  buildRotation([[-1, 0, 0], [0, 1, 0], [0, 0, -1]]),
  buildRotation([[-1, 0, 0], [0, 0, 1], [0, 1, 0]]),
  buildRotation([[0, -1, 0], [-1, 0, 0], [0, 0, -1]]),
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


// ------------------------------------------------------------------ WASM search core
// The phase-1/phase-2 search (runView, genChildren, dfs2bb) also exists as a WebAssembly
// module compiled from AssemblyScript; it is a faithful port of the JS implementation
// above, including exact node counting, so both paths produce identical solutions.
// Tables built by initTables are copied into WASM linear memory and the JS copies are
// dropped. The MITM table is built directly in WASM memory and the JS memo/MITM arrays
// are never allocated on this path, keeping peak RSS well under the 512MB sandbox cap.
// If WASM is unavailable the JS path runs unchanged.
const WASM_LAYOUT = {"twistMove":{"off":4194304,"eb":4,"len":39366},"flipMove":{"off":4351768,"eb":4,"len":36864},"sliceMove":{"off":4499224,"eb":4,"len":8910},"cornerMove18":{"off":4534864,"eb":4,"len":725760},"cornerMove2":{"off":7437904,"eb":4,"len":403200},"edgeMove2":{"off":9050704,"eb":4,"len":403200},"slicePermMove":{"off":10663504,"eb":4,"len":240},"pruneTS":{"off":10664464,"eb":1,"len":1082565},"pruneFS":{"off":11747032,"eb":1,"len":1013760},"pruneCS":{"off":12760792,"eb":1,"len":1935360},"pruneES":{"off":14696152,"eb":1,"len":1935360},"t7PairStart":{"off":16631512,"eb":4,"len":4478977},"t7Packed":{"off":34547424,"eb":2,"len":13209134},"ctD":{"off":60965696,"eb":1,"len":5782428},"canonBlk":{"off":66748128,"eb":4,"len":40320},"canonSi":{"off":66909408,"eb":1,"len":40320},"canonSigMask":{"off":66949728,"eb":1,"len":40320},"twistSym":{"off":66990048,"eb":4,"len":17496},"cssD":{"off":67060032,"eb":1,"len":31410720},"cssBlk":{"off":98470752,"eb":4,"len":40320},"ssSym":{"off":98632032,"eb":4,"len":95040},"edge7Dist":{"off":99012192,"eb":1,"len":1995840},"e7PosTrans":{"off":101008032,"eb":4,"len":14256},"orderTrans7":{"off":101065056,"eb":2,"len":2061360},"e7PermId7":{"off":105187776,"eb":4,"len":14256},"edge7OfEdge":{"off":105244800,"eb":4,"len":40320},"sliceSortedMove":{"off":105406080,"eb":4,"len":213840},"mitmKeys":{"off":106261440,"eb":8,"len":2097152},"mitmVals":{"off":123038656,"eb":1,"len":2097152},"memoKeys":{"off":125135808,"eb":8,"len":2097152},"memoVals":{"off":141913024,"eb":1,"len":2097152},"moveEp":{"off":144010176,"eb":1,"len":216},"next1Cnt":{"off":144010392,"eb":1,"len":8},"next1":{"off":144010400,"eb":1,"len":126},"next2kCnt":{"off":144010528,"eb":1,"len":8},"next2k":{"off":144010536,"eb":1,"len":126},"moves2":{"off":144010664,"eb":1,"len":10},"parityFlip2":{"off":144010680,"eb":1,"len":10},"inMoves2":{"off":144010696,"eb":1,"len":18},"seenKeys":{"off":144010720,"eb":8,"len":1048576},"seenTags":{"off":152399328,"eb":4,"len":1048576},"pendScratch":{"off":156593632,"eb":1,"len":458752},"scratch2":{"off":157052384,"eb":1,"len":4096},"states":{"off":157056480,"stride":147456,"count":128},"total":183455712,"pages":2800,"canonTwTab":{"off":175930848,"eb":2,"len":559872},"twTabOffC":{"off":177050592,"eb":4,"len":40320},"canonSsTab":{"off":177211872,"eb":2,"len":3041280},"ssTabOffC":{"off":183294432,"eb":4,"len":40320}};
const WASM_B64 = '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';
let wasmCore = null;
let wasmStateCount = 0;
function initWasmFirst() {
  try {
    const bytes = Buffer.from(WASM_B64, 'base64');
    const mod = new WebAssembly.Module(bytes);
    const inst = new WebAssembly.Instance(mod, { env: { abort: () => { throw new Error('wasm abort'); } } });
    const mem = inst.exports.memory;
    if (!mem || !inst.exports.runView || !inst.exports.initState) return;
    if (mem.buffer.byteLength < WASM_LAYOUT.total) throw new Error('wasm memory too small');
    wasmCore = { exports: inst.exports, mem };
    WASM_PATH = true;
    const buf = mem.buffer;
    WASM_VIEWS = {
      ctD: new Uint8Array(buf, WASM_LAYOUT.ctD.off, WASM_LAYOUT.ctD.len),
      cssD: new Uint8Array(buf, WASM_LAYOUT.cssD.off, WASM_LAYOUT.cssD.len),
      t7PairStart: new Int32Array(buf, WASM_LAYOUT.t7PairStart.off, WASM_LAYOUT.t7PairStart.len),
      t7Packed: new Uint16Array(buf, WASM_LAYOUT.t7Packed.off, WASM_LAYOUT.t7Packed.len),
      edge7Dist: new Uint8Array(buf, WASM_LAYOUT.edge7Dist.off, WASM_LAYOUT.edge7Dist.len),
    };
  } catch (e) {
    wasmCore = null;
    WASM_PATH = false;
    WASM_VIEWS = null;
  }
}
function initWasmCopy() {
  if (!wasmCore) return;
  try {
    const buf = wasmCore.mem.buffer;
    const u8 = new Uint8Array(buf);
    const copy = (arr, name) => {
      const L = WASM_LAYOUT[name];
      if (arr.length !== L.len) throw new Error('layout mismatch: ' + name);
      u8.set(new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength), L.off);
    };
    // Copy each table and drop its JS reference immediately, so JS and WASM copies
    // of the large tables never coexist for long (peak-RSS control). Tables built
    // directly into WASM views (ctD, cssD, t7*, edge7Dist) copy onto themselves.
    copy(twistMove, 'twistMove'); twistMove = null;
    copy(flipMove, 'flipMove'); flipMove = null;
    copy(sliceMove, 'sliceMove'); sliceMove = null;
    copy(cornerMove18, 'cornerMove18'); cornerMove18 = null;
    copy(cornerMove2, 'cornerMove2');
    copy(edgeMove2, 'edgeMove2');
    copy(slicePermMove, 'slicePermMove');
    copy(pruneTS, 'pruneTS'); pruneTS = null;
    copy(pruneFS, 'pruneFS'); pruneFS = null;
    copy(pruneCS, 'pruneCS'); pruneCS = null;
    copy(pruneES, 'pruneES'); pruneES = null;
    copy(t7PairStart, 't7PairStart'); t7PairStart = null;
    copy(t7Packed, 't7Packed'); t7Packed = null;
    copy(ctD, 'ctD'); ctD = null;
    copy(canonBlk, 'canonBlk'); canonBlk = null;
    copy(canonSi, 'canonSi'); canonSi = null;
    copy(canonSigMask, 'canonSigMask'); canonSigMask = null;
    copy(twistSym, 'twistSym'); twistSym = null;
    copy(cssD, 'cssD'); cssD = null;
    copy(cssBlk, 'cssBlk'); cssBlk = null;
    copy(ssSym, 'ssSym'); ssSym = null;
    copy(edge7Dist, 'edge7Dist'); edge7Dist = null;
    copy(e7PosTrans, 'e7PosTrans'); e7PosTrans = null;
    copy(orderTrans7, 'orderTrans7'); orderTrans7 = null;
    copy(e7PermId7, 'e7PermId7'); e7PermId7 = null;
    copy(edge7OfEdge, 'edge7OfEdge'); edge7OfEdge = null;
    copy(sliceSortedMove, 'sliceSortedMove'); sliceSortedMove = null;
    copy(canonTwTab, 'canonTwTab');
    copy(twTabOffC, 'twTabOffC');
    copy(canonSsTab, 'canonSsTab');
    copy(ssTabOffC, 'ssTabOffC');
    // MITM table built directly in WASM memory (same BFS as buildPhase2Table).
    const mk = new BigInt64Array(buf, WASM_LAYOUT.mitmKeys.off, WASM_LAYOUT.mitmKeys.len);
    const mv = new Uint8Array(buf, WASM_LAYOUT.mitmVals.off, WASM_LAYOUT.mitmVals.len);
    const MMASK = WASM_LAYOUT.mitmKeys.len - 1;
    const mslot = (key) => {
      let h = (Math.imul(key % 4294967296, 2654435761) ^ Math.imul(Math.floor(key / 4294967296), 40503)) & MMASK;
      while (mv[h] !== 0 && mk[h] !== BigInt(key)) h = (h + 1) & MMASK;
      return h;
    };
    mk[mslot(0)] = 0n;
    mv[mslot(0)] = 1; // solved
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
          const h = mslot(nkey);
          if (mv[h] === 0) {
            mk[h] = BigInt(nkey);
            mv[h] = (d + 1) * 16 + INV2[k] + 1;
            next.push(nkey);
          }
        }
      }
      frontier = next;
    }
    const mep = new Uint8Array(buf, WASM_LAYOUT.moveEp.off, 216);
    for (let m = 0; m < 18; m++) for (let i = 0; i < 12; i++) mep[m * 12 + i] = MOVE_CUBIE[m].ep[i];
    const fillNext = (lists, cntName, listName) => {
      const cnt = new Uint8Array(buf, WASM_LAYOUT[cntName].off, 8);
      const lst = new Uint8Array(buf, WASM_LAYOUT[listName].off, 126);
      lists.forEach((l, f) => { cnt[f] = l.length; l.forEach((m, k) => { lst[f * 18 + k] = m; }); });
    };
    fillNext(NEXT1, 'next1Cnt', 'next1');
    fillNext(NEXT2K, 'next2kCnt', 'next2k');
    u8.set(MOVES2, WASM_LAYOUT.moves2.off);
    u8.set(PARITY_FLIP2, WASM_LAYOUT.parityFlip2.off);
    u8.set(IN_MOVES2, WASM_LAYOUT.inMoves2.off);
    // Free the JS table copies; the search now runs entirely in WASM memory.
    twistMove = flipMove = sliceMove = cornerMove18 = cornerMove2 = edgeMove2 = slicePermMove = null;
    pruneTS = pruneFS = pruneCS = pruneES = null;
    t7PairStart = t7Packed = null;
    ctD = canonBlk = canonSi = canonSigMask = twistSym = null;
    cssD = cssBlk = ssSym = null;
    edge7Dist = e7PosTrans = orderTrans7 = e7PermId7 = edge7OfEdge = sliceSortedMove = null;
  } catch (e) {
    // Fall back to the JS path: rebuild every table the JS search needs.
    wasmCore = null;
    WASM_PATH = false;
    WASM_VIEWS = null;
    initTables();
  }
}
function syncSt(st) {
  const sb = WASM_LAYOUT.states.off + st.idx * WASM_LAYOUT.states.stride;
  const i32 = new Int32Array(wasmCore.mem.buffer);
  const b = sb / 4;
  st.lb = i32[b + 9];
  st.best = i32[b + 10];
  st.targetF = i32[b + 11];
  st.spent = i32[b + 13];
  st.d1 = i32[b + 16];
  st.done = i32[b + 18] !== 0;
  if (i32[b + 22] !== 0) {
    const u8 = new Uint8Array(wasmCore.mem.buffer);
    st.bestMoves = Array.from(u8.subarray(sb + 160, sb + 160 + i32[b + 21]));
  }
}
function makeViewStateAny(cubie) {
  if (!wasmCore) return makeViewStateJS(cubie);
  const idx = wasmStateCount++;
  const twist0 = getTwist(cubie), flip0 = getFlip(cubie), slice0 = getSlice(cubie);
  const corner0 = getCornerPerm(cubie), parity0 = cornerParity(cubie);
  const e70 = getEdge7(cubie);
  const sb = WASM_LAYOUT.states.off + idx * WASM_LAYOUT.states.stride;
  const u8 = new Uint8Array(wasmCore.mem.buffer);
  for (let i = 0; i < 12; i++) u8[sb + 96 + i] = cubie.ep[i];
  wasmCore.exports.initState(idx, twist0, flip0, slice0, corner0, parity0, (e70 / 5040) | 0, e70 % 5040, getSliceSorted(cubie));
  const st = { idx, best: 25, bestMoves: null, spent: 0, done: false, d1: 0, lb: 0, targetF: 0, visits: 0 };
  syncSt(st);
  return st;
}
function runViewAny(st, sliceCap, firstOnly) {
  if (!wasmCore) return runViewJS(st, sliceCap, firstOnly);
  const sb = WASM_LAYOUT.states.off + st.idx * WASM_LAYOUT.states.stride;
  const i32 = new Int32Array(wasmCore.mem.buffer);
  i32[sb / 4 + 10] = st.best;
  wasmCore.exports.runView(st.idx, sliceCap, firstOnly ? 1 : 0);
  syncSt(st);
}

const QUICK_CAP = 300000;
const TOTAL_BUDGET = 360000000;

function solveSet(cubes) {
  const states = cubes.map((cubie) => {
    const views = [];
    for (const rot of ROTATIONS) {
      const rc = rotateCubie(cubie, rot);
      views.push({ st: makeViewStateAny(rc), rot, inv: false });
      views.push({ st: makeViewStateAny(inverseCubie(rc)), rot, inv: true });
    }
    const lb = Math.min(...views.map((v) => v.st.lb));
    return { cubie, views, best: 25, moves: null, spent: 0, lb };
  });
  const accept = (cst, view) => {
    let mapped = view.inv ? invertMoves(view.st.bestMoves) : view.st.bestMoves.slice();
    mapped = unrotateMoves(mapped, view.rot);
    cst.moves = mapped;
    cst.best = mapped.length;
  };
  // The WASM core runs the full node budget; the pure-JS fallback is slower per
  // node, so it keeps the smaller budget that fits the 60s wall in JS.
  let pool = WASM_PATH ? TOTAL_BUDGET : 80000000;
  const runPair = (cst, view, slice, firstOnly) => {
    if (cst.best < view.st.best) view.st.best = cst.best;
    const before = view.st.spent;
    runViewAny(view.st, slice, firstOnly);
    const used = view.st.spent - before;
    pool -= used;
    cst.spent += used;
    if (view.st.bestMoves && view.st.best < cst.best) accept(cst, view);
  };
  // Stage A: a first solution for every cube before any optimisation.
  for (const cst of states) {
    if (pool <= 0) break;
    runPair(cst, cst.views[0], Math.min(QUICK_CAP, pool), true);
  }
  // Stage B: a short probe of every view. The probe finds incumbents and, just as
  // importantly, reveals which views make deep batch progress -- the views worth funding.
  for (const cst of states) {
    for (const view of cst.views) {
      if (pool <= 0) break;
      if (!view.st.done) runPair(cst, view, Math.min(500000, pool), false);
    }
  }
  // Stage C: fund the two most promising views per cube. A view ranks by the best
  // solution it found, then by batch depth reached (a view whose batches advance quickly
  // has a small tree), then by lower bound. Serving picks the largest *dynamic* gap:
  // the incumbent minus max(lower bound, batch frontier). Every solution a view can
  // still find comes from its current or a later batch, so as batches complete without
  // improving, the dynamic gap shrinks and funding rotates to views whose unexplored
  // batches still hold promise -- a static lb-gap leader would otherwise monopolise
  // the pool. Slices grow geometrically and per-view visit tiers widen (2, 4, 8, then
  // uncapped) so every focus view is funded before any view is funded deeply. Stage D
  // repeats the same serving over the remaining views once focus views are exhausted.
  for (const cst of states) {
    const ranked = cst.views.slice().sort((a, b) => {
      const ka = a.st.bestMoves ? a.st.best : 25;
      const kb = b.st.bestMoves ? b.st.best : 25;
      return ka - kb || b.st.d1 - a.st.d1 || a.st.lb - b.st.lb;
    });
    const FN = 2;
    cst.focus = ranked.slice(0, FN);
    cst.rest = ranked.slice(FN);
  }
  const serve = (viewSetOf) => {
    while (pool > 0) {
      let tier = Infinity;
      states.forEach((cst) => {
        if (cst.best <= cst.lb) return;
        viewSetOf(cst).forEach((view) => {
          if (view.st.done) return;
          const vlb = Math.max(view.st.lb, view.st.d1 - 1);
          if (cst.best <= vlb) return;
          const t = view.st.visits < 2 ? 2 : view.st.visits < 4 ? 4 : view.st.visits < 8 ? 8 : Infinity;
          if (t < tier) tier = t;
        });
      });
      let pick = null;
      let pickGap = -1;
      states.forEach((cst, ci) => {
        if (cst.best <= cst.lb) return;
        viewSetOf(cst).forEach((view) => {
          if (view.st.done || view.st.visits >= tier) return;
          const vlb = Math.max(view.st.lb, view.st.d1 - 1);
          if (cst.best <= vlb) return;
          const gap = cst.best - vlb;
          const vi = cst.views.indexOf(view);
          if (gap > pickGap || (gap === pickGap && pick && (ci < pick.ci || (ci === pick.ci && vi < pick.vi)))) {
            pickGap = gap;
            pick = { cst, view, ci, vi };
          }
        });
      });
      if (!pick) break;
      const slice = Math.min(pool, Math.round(1500000 * Math.pow(1.7, pick.view.st.visits)));
      pick.view.st.visits++;
      runPair(pick.cst, pick.view, slice, false);
    }
  };
  serve((cst) => cst.focus);
  serve((cst) => cst.rest);
  // Fallback: a cube still without a solution gets one long first-solution run.
  for (const cst of states) {
    if (!cst.moves) {
      runViewAny(cst.views[0].st, 3000000, true);
      if (cst.views[0].st.bestMoves) accept(cst, cst.views[0]);
    }
  }
  return states.map((cst) => (cst.moves ? simplify(cst.moves) : []));
}

function main() {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  initWasmFirst();
  initTables();
  initWasmCopy();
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
