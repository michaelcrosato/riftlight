/**
 * Math that is the same everywhere. The language lets each runtime approximate `Math.sin`, `exp`,
 * `atan2`, `pow` and their kin as it likes, and they do: Node, each Chrome, Firefox and Safari differ
 * in the last bit. A game that feeds such a result into a decision parts ways after enough frames,
 * so a session recorded in one would not replay in another. These are one set of functions, plain
 * arithmetic (which every runtime does alike), and importing the engine puts them on `Math`
 * (`installPortableMath`): the game, three and every tool use them without knowing.
 *
 * `**` can't be replaced that way: game code raises to a power with `pow`, `sq` and `cube` from here
 * (`npm run lint` says so), and the builds keep the minifier from writing `Math.pow` as `**`
 * (vite.config.ts `minify`).
 *
 * The functions are fdlibm's, as V8's `src/base/ieee754.cc` has them: what Node 22 and 24 give
 * themselves, bit for bit, but for `pow` (theirs is the C library's; this one is within a last bit
 * of it, but for exponents past 2^31). `hypot` is V8's. Checksums hold them (`math.test.ts`).
 *
 *   Copyright (C) 1993-2004 by Sun Microsystems, Inc. All rights reserved.
 *   Developed at SunSoft / SunPro, a Sun Microsystems, Inc. business. Permission to use, copy,
 *   modify, and distribute this software is freely granted, provided that this notice is preserved.
 */

// A double and its two 32-bit words (every platform we run on is little-endian).
const D = new Float64Array(1);
const W = new Int32Array(D.buffer);

/** The high word of `x`: sign, exponent, the top of the mantissa. */
function high(x: number): number {
  D[0] = x;
  return W[1]!;
}

/** `x` with its low word cleared. */
function head(x: number): number {
  D[0] = x;
  W[0] = 0;
  return D[0]!;
}

function fromWords(hi: number, lo: number): number {
  W[1] = hi;
  W[0] = lo;
  return D[0]!;
}

/** `x` with `hi` for its high word. */
function withHigh(x: number, hi: number): number {
  D[0] = x;
  W[1] = hi;
  return D[0]!;
}

const TWO24 = 16777216;
const TWON24 = 5.960464477539063e-8;
const TWO54 = 18014398509481984;

/** 2 to the k for every double's exponent (-1074 to 1023), at k + 1074. */
const TWOS = new Float64Array(2098);
for (let k = -1074, v = 5e-324; k < 1024; k++, v *= 2) TWOS[k + 1074] = v;

/** x times 2 to the n, rounded once. */
function scale(x: number, n: number): number {
  for (; n > 1023; n -= 1023) x *= TWOS[2097]!;
  // down in steps that stay normal, so only the last one rounds
  for (; n < -968; n += 900) x *= TWOS[174]!;
  return x * TWOS[n + 1074]!;
}

// ------------------------------------------------------------------ sine, cosine, tangent

const PIO2_HI = 1.5707963267948966;
const PIO2_1 = 1.5707963267341256;
const PIO2_1T = 6.077100506506192e-11;
const PIO2_2 = 6.077100506303966e-11;
const PIO2_2T = 2.0222662487959506e-21;
const PIO2_3 = 2.0222662487111665e-21;
const PIO2_3T = 8.4784276603689e-32;

/** What is left of an angle after its quarter turns, in two parts (`reduce`). */
const Y = new Float64Array(2);

/** Where a quarter of a half turn ends, and three (as fdlibm draws the lines). */
const EIGHTH = fromWords(0x3fe921fc, 0);
const THREE_EIGHTHS = fromWords(0x4002d97c, 0);
/** 2^19 quarter turns: past it, reducing needs many more bits of π. */
const FAR = fromWords(0x413921fc, 0);

/** `x` less the nearest quarter turns: the rest in `Y`, the count returned (its last three bits hold). */
function reduce(x: number): number {
  const ax = Math.abs(x);
  if (ax < THREE_EIGHTHS) {
    // one quarter turn
    const s = x > 0 ? 1 : -1;
    let z = x - s * PIO2_1;
    let t = PIO2_1T;
    if ((high(ax) | 0) === 0x3ff921fb) {
      z -= s * PIO2_2;
      t = PIO2_2T;
    }
    const y = z - s * t;
    Y[0] = y;
    Y[1] = z - y - s * t;
    return s;
  }
  if (ax < FAR) {
    const n = (ax * 0.6366197723675814 + 0.5) | 0;
    let r = ax - n * PIO2_1;
    let w = n * PIO2_1T;
    let y = r - w;
    // near a whole number of quarter turns what is left has lost its bits: take more of π
    if (Math.abs(y) < ax * 6.103515625e-5) {
      const j = high(ax) >> 20;
      if ((n >= 32 || high(ax) === high(n * PIO2_HI)) && j - ((high(y) >> 20) & 0x7ff) > 16) {
        let t = r;
        w = n * PIO2_2;
        r = t - w;
        w = n * PIO2_2T - (t - r - w);
        y = r - w;
        if (j - ((high(y) >> 20) & 0x7ff) > 49) {
          t = r;
          w = n * PIO2_3;
          r = t - w;
          w = n * PIO2_3T - (t - r - w);
          y = r - w;
        }
      }
    }
    const rest = r - y - w;
    Y[0] = x < 0 ? -y : y;
    Y[1] = x < 0 ? -rest : rest;
    return x < 0 ? -n : n;
  }
  const n = reduceHuge(ax);
  if (x > 0) return n;
  Y[0] = -Y[0]!;
  Y[1] = -Y[1]!;
  return -n;
}

/** 2/π in base 2^24, enough of it for the largest double. */
const TWO_OVER_PI = [
  0xa2f983, 0x6e4e44, 0x1529fc, 0x2757d1, 0xf534dd, 0xc0db62, 0x95993c, 0x439041, 0xfe5163, 0xabdebb, 0xc561b7, 0x246e3a, 0x424dd2, 0xe00649, 0x2eea09, 0xd1921c,
  0xfe1deb, 0x1cb129, 0xa73ee8, 0x8235f5, 0x2ebb44, 0x84e99c, 0x7026b4, 0x5f7e41, 0x3991d6, 0x398353, 0x39f49c, 0x845f8b, 0xbdf928, 0x3b1ff8, 0x97ffde, 0x05980f,
  0xef2f11, 0x8b5a0a, 0x6d1f6d, 0x367ecf, 0x27cb09, 0xb74f46, 0x3f669e, 0x5fea2d, 0x7527ba, 0xc7ebe5, 0xf17b3d, 0x0739f7, 0x8a5292, 0xea6bfb, 0x5fb11f, 0x8d5d08,
  0x560330, 0x46fc7b, 0x6babf0, 0xcfbc20, 0x9af436, 0x1da9e3, 0x91615e, 0xe61b08, 0x659985, 0x5f14a0, 0x68408d, 0xffd880, 0x4d7327, 0x310606, 0x1556ca, 0x73a8c9,
  0x60e27b, 0xc08c6b,
];
const PIO2 = [1.570796251296997, 7.549789415861596e-8, 5.390302529957765e-15, 3.282003415807913e-22, 1.270655753080676e-29, 1.2293330898111133e-36, 2.7337005381646456e-44, 2.1674168387780482e-51];

/** `reduce` past 2^19 quarter turns (Payne and Hanek). */
function reduceHuge(ax: number): number {
  const ix = high(ax);
  const low = W[0]!;
  const e0 = (ix >> 20) - 1046;
  let z = fromWords(ix - (e0 << 20), low);
  const x: number[] = [];
  for (let i = 0; i < 2; i++) {
    x.push(z | 0);
    z = (z - x[i]!) * TWO24;
  }
  x.push(z);
  while (x.length > 1 && x[x.length - 1] === 0) x.pop();

  const jk = 4;
  const jx = x.length - 1;
  const jv = Math.max(0, Math.trunc((e0 - 3) / 24));
  let q0 = e0 - 24 * (jv + 1);
  const f: number[] = [];
  for (let i = 0, j = jv - jx; i <= jx + jk; i++, j++) f.push(j < 0 ? 0 : TWO_OVER_PI[j]!);
  const q: number[] = [];
  const term = (i: number) => {
    let fw = 0;
    for (let j = 0; j <= jx; j++) fw += x[j]! * f[jx + i - j]!;
    return fw;
  };
  for (let i = 0; i <= jk; i++) q[i] = term(i);
  let jz = jk;
  const iq: number[] = [];
  let n: number;
  let ih: number;
  for (;;) {
    z = q[jz]!;
    for (let i = 0, j = jz; j > 0; i++, j--) {
      const fw = (TWON24 * z) | 0;
      iq[i] = (z - TWO24 * fw) | 0;
      z = q[j - 1]! + fw;
    }
    z = scale(z, q0);
    z -= 8 * Math.floor(z * 0.125);
    n = z | 0;
    z -= n;
    ih = 0;
    if (q0 > 0) {
      const i = iq[jz - 1]! >> (24 - q0);
      n += i;
      iq[jz - 1] = iq[jz - 1]! - (i << (24 - q0));
      ih = iq[jz - 1]! >> (23 - q0);
    } else if (q0 === 0) ih = iq[jz - 1]! >> 23;
    else if (z >= 0.5) ih = 2;
    if (ih > 0) {
      n += 1;
      let carry = 0;
      for (let i = 0; i < jz; i++) {
        const j = iq[i]!;
        if (carry) iq[i] = 0xffffff - j;
        else if (j !== 0) {
          carry = 1;
          iq[i] = 0x1000000 - j;
        }
      }
      if (q0 === 1) iq[jz - 1] = iq[jz - 1]! & 0x7fffff;
      else if (q0 === 2) iq[jz - 1] = iq[jz - 1]! & 0x3fffff;
      if (ih === 2) {
        z = 1 - z;
        if (carry) z -= scale(1, q0);
      }
    }
    if (z !== 0) break;
    let j = 0;
    for (let i = jz - 1; i >= jk; i--) j |= iq[i]!;
    if (j !== 0) break;
    let k = 1;
    while (iq[jk - k] === 0) k++;
    for (let i = jz + 1; i <= jz + k; i++) {
      f[jx + i] = TWO_OVER_PI[jv + i] ?? 0;
      q[i] = term(i);
    }
    jz += k;
  }
  if (z === 0) {
    jz -= 1;
    q0 -= 24;
    while (iq[jz] === 0) {
      jz--;
      q0 -= 24;
    }
  } else {
    z = scale(z, -q0);
    if (z >= TWO24) {
      const fw = (TWON24 * z) | 0;
      iq[jz] = (z - TWO24 * fw) | 0;
      jz += 1;
      q0 += 24;
      iq[jz] = fw;
    } else iq[jz] = z | 0;
  }
  let fw = scale(1, q0);
  for (let i = jz; i >= 0; i--) {
    q[i] = fw * iq[i]!;
    fw *= TWON24;
  }
  const fq: number[] = [];
  for (let i = jz; i >= 0; i--) {
    fw = 0;
    for (let k = 0; k <= jk && k <= jz - i; k++) fw += PIO2[k]! * q[i + k]!;
    fq[jz - i] = fw;
  }
  fw = 0;
  for (let i = jz; i >= 0; i--) fw += fq[i]!;
  Y[0] = ih === 0 ? fw : -fw;
  fw = fq[0]! - fw;
  for (let i = 1; i <= jz; i++) fw += fq[i]!;
  Y[1] = ih === 0 ? fw : -fw;
  return n & 7;
}

/** sin(x + y) for |x| up to π/4, `y` the tail of x. */
function sinKernel(x: number, y: number): number {
  if (Math.abs(x) < TINY) return x;
  const z = x * x;
  const v = z * x;
  const r = 0.00833333333332249 + z * (-0.0001984126982985795 + z * (0.0000027557313707070068 + z * (-2.5050760253406863e-8 + z * 1.58969099521155e-10)));
  return x - (z * (0.5 * y - v * r) - y - v * -0.16666666666666632);
}

/** cos(x + y) for |x| up to π/4. */
function cosKernel(x: number, y: number): number {
  const ax = Math.abs(x);
  if (ax < TINY) return 1;
  const z = x * x;
  const r = z * (0.0416666666666666 + z * (-0.001388888888887411 + z * (0.00002480158728947673 + z * (-2.7557314351390663e-7 + z * (2.087572321298175e-9 + z * -1.1359647557788195e-11)))));
  if (ax < COS_A) return 1 - (0.5 * z - (z * r - x * y));
  const qx = ax >= COS_B ? 0.28125 : head(ax) * 0.25;
  return 1 - qx - (0.5 * z - qx - (z * r - x * y));
}
const TINY = 7.450580596923828e-9;
const COS_A = fromWords(0x3fd33333, 0);
const COS_B = fromWords(0x3fe90001, 0);

export function sin(x: number): number {
  x = +x;
  const ax = Math.abs(x);
  if (ax < EIGHTH) {
    if (ax < TINY) return x;
    const z = x * x;
    const r = 0.00833333333332249 + z * (-0.0001984126982985795 + z * (0.0000027557313707070068 + z * (-2.5050760253406863e-8 + z * 1.58969099521155e-10)));
    return x + z * x * (-0.16666666666666632 + z * r);
  }
  if (!(ax < Infinity)) return NaN;
  const n = reduce(x) & 3;
  const a = n & 1 ? cosKernel(Y[0]!, Y[1]!) : sinKernel(Y[0]!, Y[1]!);
  return n & 2 ? -a : a;
}

export function cos(x: number): number {
  x = +x;
  const ax = Math.abs(x);
  if (ax < EIGHTH) return cosKernel(x, 0);
  if (!(ax < Infinity)) return NaN;
  const n = reduce(x) & 3;
  const a = n & 1 ? sinKernel(Y[0]!, Y[1]!) : cosKernel(Y[0]!, Y[1]!);
  return n === 1 || n === 2 ? -a : a;
}

const PIO4 = 0.7853981633974483;
const PIO4_LO = 3.061616997868383e-17;

/** tan(x + y) for |x| up to π/4 (`odd`: -1 / it). */
function tanKernel(x: number, y: number, odd: boolean): number {
  const hx = high(x);
  const ix = hx & 0x7fffffff;
  if (ix < 0x3e300000) {
    if (!odd) return x;
    const w = x + y;
    const wh = head(w);
    const a = -1 / w;
    const t = head(a);
    return t + a * (1 + t * wh + t * (y - (wh - x)));
  }
  const big = ix >= 0x3fe59428;
  if (big) {
    if (hx < 0) {
      x = -x;
      y = -y;
    }
    x = PIO4 - x + (PIO4_LO - y);
    y = 0;
  }
  const z = x * x;
  let w = z * z;
  let r = 0.13333333333320124 + w * (0.021869488294859542 + w * (0.0035920791075913124 + w * (0.0005880412408202641 + w * (0.00007817944429395571 + w * -0.000018558637485527546))));
  const v = z * (0.05396825397622605 + w * (0.0088632398235993 + w * (0.0014562094543252903 + w * (0.0002464631348184699 + w * (0.00007140724913826082 + w * 0.00002590730518636337)))));
  const s = z * x;
  r = y + z * (s * (r + v) + y);
  r += 0.3333333333333341 * s;
  w = x + r;
  if (big) {
    const k = odd ? -1 : 1;
    return (1 - ((hx >> 30) & 2)) * (k - 2 * (x - ((w * w) / (w + k) - r)));
  }
  if (!odd) return w;
  const wh = head(w);
  const a = -1 / w;
  const t = head(a);
  return t + a * (1 + t * wh + t * (r - (wh - x)));
}

export function tan(x: number): number {
  x = +x;
  const ax = Math.abs(x);
  if (ax < EIGHTH) return tanKernel(x, 0, false);
  if (!(ax < Infinity)) return NaN;
  const n = reduce(x);
  return tanKernel(Y[0]!, Y[1]!, (n & 1) === 1);
}

// ------------------------------------------------------------------ arcs

const PI = 3.141592653589793;
const PI_LO = 1.2246467991473532e-16;
const PIO2_LO = 6.123233995736766e-17;

export function atan(x: number): number {
  x = +x;
  let a = Math.abs(x);
  if (a < 0.4375) {
    if (a < TINY) return x;
    const z = x * x;
    const w = z * z;
    return x - x * (z * atanOdd(w) + w * atanEven(w));
  }
  let hi = PIO2_HI;
  let lo = PIO2_LO;
  if (a < 0.6875) {
    hi = 0.4636476090008061;
    lo = 2.2698777452961687e-17;
    a = (2 * a - 1) / (2 + a);
  } else if (a < 1.1875) {
    hi = PIO4;
    lo = PIO4_LO;
    a = (a - 1) / (a + 1);
  } else if (a < 2.4375) {
    hi = 0.982793723247329;
    lo = 1.3903311031230998e-17;
    a = (a - 1.5) / (1 + 1.5 * a);
  } else if (a < 73786976294838210000) a = -1 / a;
  else return x !== x ? x : x < 0 ? -PIO2_HI : PIO2_HI;
  const z = a * a;
  const w = z * z;
  const r = hi - (a * (z * atanOdd(w) + w * atanEven(w)) - lo - a);
  return x < 0 ? -r : r;
}
const atanOdd = (w: number): number => 0.3333333333333293 + w * (0.14285714272503466 + w * (0.09090887133436507 + w * (0.06661073137387531 + w * (0.049768779946159324 + w * 0.016285820115365782))));
const atanEven = (w: number): number => -0.19999999999876483 + w * (-0.11111110405462356 + w * (-0.0769187620504483 + w * (-0.058335701337905735 + w * -0.036531572744216916)));

export function atan2(y: number, x: number): number {
  y = +y;
  x = +x;
  if (y === 0 || x === 0 || !(Math.abs(y) < Infinity)) return atan2Edge(y, x);
  const q = Math.abs(y / x);
  if (x > 0) return y < 0 ? -atan(q) : atan(q);
  if (!(x < 0)) return NaN;
  // straight up or down, as near as makes no difference
  if (q > 1e18 && ((high(y) & 0x7fffffff) - (high(x) & 0x7fffffff)) >> 20 > 60) return y < 0 ? -PIO2_HI : PIO2_HI;
  const z = atan(q);
  return y < 0 ? z - PI_LO - PI : PI - (z - PI_LO);
}

/** `atan2` with a zero, an infinity or no number for y, or a zero for x. */
function atan2Edge(y: number, x: number): number {
  if (x !== x || y !== y) return NaN;
  const left = x < 0 || Object.is(x, -0);
  const down = y < 0 || Object.is(y, -0);
  if (y === 0) return left ? (down ? -PI : PI) : y;
  const z = x === 0 || Math.abs(x) < Infinity ? PIO2_HI : left ? 3 * PIO4 : PIO4;
  return down ? -z : z;
}

/** The rational part asin and acos share: asin(x) = x + x·R(x²). */
function arcR(t: number): number {
  const p = t * (0.16666666666666666 + t * (-0.3255658186224009 + t * (0.20121253213486293 + t * (-0.04005553450067941 + t * (0.0007915349942898145 + t * 0.00003479331075960212)))));
  const q = 1 + t * (-2.403394911734414 + t * (2.0209457602335057 + t * (-0.6882839716054533 + t * 0.07703815055590194)));
  return p / q;
}

export function asin(x: number): number {
  x = +x;
  const ax = Math.abs(x);
  if (ax < 0.5) return ax < TINY ? x : x + x * arcR(x * x);
  if (!(ax < 1)) return ax === 1 ? x * PIO2_HI + x * PIO2_LO : NaN;
  const t = (1 - ax) * 0.5;
  const s = Math.sqrt(t);
  const r = arcR(t);
  let a: number;
  if (ax >= ASIN_A) a = PIO2_HI - (2 * (s + s * r) - PIO2_LO);
  else {
    const w = head(s);
    const c = (t - w * w) / (s + w);
    a = PIO4 - (2 * s * r - (PIO2_LO - 2 * c) - (PIO4 - 2 * w));
  }
  return x > 0 ? a : -a;
}
const ASIN_A = fromWords(0x3fef3333, 0);

export function acos(x: number): number {
  x = +x;
  const ax = Math.abs(x);
  if (ax < 0.5) return PIO2_HI - (x - (PIO2_LO - x * arcR(x * x)));
  if (!(ax < 1)) return x === 1 ? 0 : x === -1 ? PI + 2 * PIO2_LO : NaN;
  if (x < 0) {
    const z = (1 + x) * 0.5;
    const s = Math.sqrt(z);
    return PI - 2 * (s + (arcR(z) * s - PIO2_LO));
  }
  const z = (1 - x) * 0.5;
  const s = Math.sqrt(z);
  const df = head(s);
  return 2 * (df + (arcR(z) * s + (z - df * df) / (s + df)));
}

// ------------------------------------------------------------------ exponentials and logarithms

const LN2_HI = 0.6931471803691238;
const LN2_LO = 1.9082149292705877e-10;
const INV_LN2 = 1.4426950408889634;
const EXP_MOST = 709.782712893384;

/** x - x²·P(x²), the exponential's rational part (shared with `pow`). */
function expR(x: number): number {
  const t = x * x;
  return x - t * (0.16666666666666602 + t * (-0.0027777777777015593 + t * (0.00006613756321437934 + t * (-0.0000016533902205465252 + t * 4.1381367970572385e-8))));
}

export function exp(x: number): number {
  x = +x;
  const ax = Math.abs(x);
  let hi = x;
  let lo = 0;
  let k = 0;
  if (ax >= HALF_LN2) {
    if (ax < THREE_HALF_LN2) {
      if (x === 1) return Math.E;
      k = x < 0 ? -1 : 1;
    } else if (x > EXP_MOST) return Infinity;
    else if (x < -745.1332191019411) return 0;
    else k = (INV_LN2 * x + (x < 0 ? -0.5 : 0.5)) | 0;
    hi = x - k * LN2_HI;
    lo = k * LN2_LO;
    x = hi - lo;
  } else if (ax < 3.725290298461914e-9) return 1 + x;
  else if (x !== x) return x;
  const c = expR(x);
  if (k === 0) return 1 - ((x * c) / (c - 2) - x);
  const y = 1 - (lo - (x * c) / (2 - c) - hi);
  if (k >= -1021) return k === 1024 ? y * 2 * TWOS[2097]! : y * TWOS[k + 1074]!;
  return y * TWOS[k + 1000 + 1074]! * TWOS[74]!;
}
const HALF_LN2 = fromWords(0x3fd62e43, 0);
const THREE_HALF_LN2 = fromWords(0x3ff0a2b2, 0);

export function expm1(x: number): number {
  x = +x;
  const hx = high(x);
  const ix = hx & 0x7fffffff;
  if (ix >= 0x4043687a) {
    if (x !== x) return x;
    if (x > EXP_MOST) return Infinity;
    if (hx < 0) return -1;
  }
  let k = 0;
  let c = 0;
  if (ix > 0x3fd62e42) {
    let hi: number;
    let lo: number;
    if (ix < 0x3ff0a2b2) {
      k = hx < 0 ? -1 : 1;
      hi = x - k * LN2_HI;
      lo = k * LN2_LO;
    } else {
      k = (INV_LN2 * x + (hx < 0 ? -0.5 : 0.5)) | 0;
      hi = x - k * LN2_HI;
      lo = k * LN2_LO;
    }
    x = hi - lo;
    c = hi - x - lo;
  } else if (ix < 0x3c900000) return x;
  const hfx = 0.5 * x;
  const hxs = x * hfx;
  const r1 = 1 + hxs * (-0.03333333333333313 + hxs * (0.0015873015872548146 + hxs * (-0.0000793650757867488 + hxs * (0.000004008217827329362 + hxs * -2.0109921818362437e-7))));
  const t = 3 - r1 * hfx;
  let e = hxs * ((r1 - t) / (6 - x * t));
  if (k === 0) return x - (x * e - hxs);
  e = x * (e - c) - c - hxs;
  if (k === -1) return 0.5 * (x - e) - 0.5;
  if (k === 1) return x < -0.25 ? -2 * (e - (x + 0.5)) : 1 + 2 * (x - e);
  if (k <= -2 || k > 56) {
    const y = 1 - (e - x);
    return (k === 1024 ? y * 2 * TWOS[2097]! : y * TWOS[k + 1074]!) - 1;
  }
  const two = TWOS[k + 1074]!;
  if (k < 20) return (1 - TWOS[1074 - k]! - (e - x)) * two;
  return (x - (e + TWOS[1074 - k]!) + 1) * two;
}

/** log(1 + f) less f and plus f²/2: s·(f²/2 + R), the logarithms' shared part. */
function logR(s: number): number {
  const z = s * s;
  const w = z * z;
  return z * (0.6666666666666735 + w * (0.2857142874366239 + w * (0.1818357216161805 + w * 0.14798198605116586))) + w * (0.3999999999940942 + w * (0.22222198432149784 + w * 0.15313837699209373));
}

export function log(x: number): number {
  x = +x;
  let hx = high(x);
  let k = 0;
  if (hx < 0x00100000) {
    if (x === 0) return -Infinity;
    if (hx < 0) return NaN;
    k = -54;
    x *= TWO54;
    hx = high(x);
  }
  if (hx >= 0x7ff00000) return x;
  k += (hx >> 20) - 1023;
  hx &= 0x000fffff;
  const i = (hx + 0x95f64) & 0x100000;
  x = withHigh(x, hx | (i ^ 0x3ff00000));
  k += i >> 20;
  const f = x - 1;
  if ((0x000fffff & (2 + hx)) < 3) {
    if (f === 0) return k === 0 ? 0 : k * LN2_HI + k * LN2_LO;
    const R = f * f * (0.5 - 0.3333333333333333 * f);
    return k === 0 ? f - R : k * LN2_HI - (R - k * LN2_LO - f);
  }
  const s = f / (2 + f);
  const R = logR(s);
  if (((hx - 0x6147a) | (0x6b851 - hx)) > 0) {
    const hfsq = 0.5 * f * f;
    return k === 0 ? f - (hfsq - s * (hfsq + R)) : k * LN2_HI - (hfsq - (s * (hfsq + R) + k * LN2_LO) - f);
  }
  return k === 0 ? f - s * (f - R) : k * LN2_HI - (s * (f - R) - k * LN2_LO - f);
}

export function log2(x: number): number {
  x = +x;
  let hx = high(x);
  let k = 0;
  if (hx < 0x00100000) {
    if (x === 0) return -Infinity;
    if (hx < 0) return NaN;
    k = -54;
    x *= TWO54;
    hx = high(x);
  }
  if (hx >= 0x7ff00000) return x;
  if (x === 1) return 0;
  k += (hx >> 20) - 1023;
  hx &= 0x000fffff;
  const i = (hx + 0x95f64) & 0x100000;
  x = withHigh(x, hx | (i ^ 0x3ff00000));
  k += i >> 20;
  const f = x - 1;
  const hfsq = 0.5 * f * f;
  const s = f / (2 + f);
  const r = s * (hfsq + logR(s));
  const hi = head(f - hfsq);
  const lo = f - hi - hfsq + r;
  const vh = hi * 1.4426950407214463;
  const vl = (lo + hi) * 1.6751713164886512e-10 + lo * 1.4426950407214463;
  const w = k + vh;
  return vl + (k - w + vh) + w;
}

export function log10(x: number): number {
  x = +x;
  let hx = high(x);
  let k = 0;
  if (hx < 0x00100000) {
    if (x === 0) return -Infinity;
    if (hx < 0) return NaN;
    k = -54;
    x *= TWO54;
    hx = high(x);
  }
  if (hx >= 0x7ff00000) return x;
  if (x === 1) return 0;
  k += (hx >> 20) - 1023;
  const i = k < 0 ? 1 : 0;
  const y = k + i;
  const z = y * 3.694239077158931e-13 + 0.4342944819032518 * log(withHigh(x, (hx & 0x000fffff) | ((0x3ff - i) << 20)));
  return z + y * 0.30102999566361177;
}

export function log1p(x: number): number {
  x = +x;
  const hx = high(x);
  const ax = hx & 0x7fffffff;
  let k = 1;
  let f = 0;
  let c = 0;
  let hu = 1;
  if (hx < 0x3fda827a) {
    if (ax >= 0x3ff00000) return x === -1 ? -Infinity : NaN;
    if (ax < 0x3e200000) return ax < 0x3c900000 ? x : x - x * x * 0.5;
    if (hx > 0 || hx <= (0xbfd2bec4 | 0)) {
      k = 0;
      f = x;
    }
  }
  if (hx >= 0x7ff00000) return x;
  if (k !== 0) {
    let u: number;
    if (hx < 0x43400000) {
      u = 1 + x;
      hu = high(u);
      k = (hu >> 20) - 1023;
      c = (k > 0 ? 1 - (u - x) : x - (u - 1)) / u;
    } else {
      u = x;
      hu = high(u);
      k = (hu >> 20) - 1023;
    }
    hu &= 0x000fffff;
    if (hu < 0x6a09e) u = withHigh(u, hu | 0x3ff00000);
    else {
      k += 1;
      u = withHigh(u, hu | 0x3fe00000);
      hu = (0x00100000 - hu) >> 2;
    }
    f = u - 1;
  }
  const hfsq = 0.5 * f * f;
  if (hu === 0) {
    if (f === 0) return k === 0 ? 0 : k * LN2_HI + (c + k * LN2_LO);
    const R = hfsq * (1 - 0.6666666666666666 * f);
    return k === 0 ? f - R : k * LN2_HI - (R - (k * LN2_LO + c) - f);
  }
  const s = f / (2 + f);
  const z = s * s;
  const R = z * (0.6666666666666735 + z * (0.3999999999940942 + z * (0.2857142874366239 + z * (0.22222198432149784 + z * (0.1818357216161805 + z * (0.15313837699209373 + z * 0.14798198605116586))))));
  return k === 0 ? f - (hfsq - s * (hfsq + R)) : k * LN2_HI - (hfsq - (s * (hfsq + R) + (k * LN2_LO + c)) - f);
}

// ------------------------------------------------------------------ hyperbolics

export function sinh(x: number): number {
  x = +x;
  const ax = Math.abs(x);
  const h = x < 0 ? -0.5 : 0.5;
  if (ax < 22) {
    if (ax < 3.725290298461914e-9) return x;
    const t = expm1(ax);
    return ax < 1 ? h * (2 * t - (t * t) / (t + 1)) : h * (t + t / (t + 1));
  }
  if (ax < 709.7822265625) return h * exp(ax);
  if (ax <= 710.4758600739439) {
    const w = exp(0.5 * ax);
    return h * w * w;
  }
  return x * Infinity;
}

export function cosh(x: number): number {
  x = +x;
  const ix = high(x) & 0x7fffffff;
  const ax = Math.abs(x);
  if (ix < 0x3fd62e43) {
    const t = expm1(ax);
    const w = 1 + t;
    return ix < 0x3c800000 ? w : 1 + (t * t) / (w + w);
  }
  if (ix < 0x40360000) {
    const t = exp(ax);
    return 0.5 * t + 0.5 / t;
  }
  if (ix < 0x40862e42) return 0.5 * exp(ax);
  if (ax <= 710.4758600739439) {
    const w = exp(0.5 * ax);
    return 0.5 * w * w;
  }
  return x === x ? Infinity : x;
}

export function tanh(x: number): number {
  x = +x;
  if (x !== x) return x;
  const ix = high(x) & 0x7fffffff;
  const ax = Math.abs(x);
  let z = 1;
  if (ix < 0x40360000) {
    if (ix < 0x3e300000) return x;
    if (ix >= 0x3ff00000) z = 1 - 2 / (expm1(2 * ax) + 2);
    else {
      const t = expm1(-2 * ax);
      z = -t / (t + 2);
    }
  }
  return x < 0 ? -z : z;
}

export function asinh(x: number): number {
  x = +x;
  const ix = high(x) & 0x7fffffff;
  if (ix >= 0x7ff00000 || ix < 0x3e300000) return x;
  const ax = Math.abs(x);
  let w: number;
  if (ix > 0x41b00000) w = log(ax) + 0.6931471805599453;
  else if (ix > 0x40000000) w = log(2 * ax + 1 / (Math.sqrt(x * x + 1) + ax));
  else {
    const t = x * x;
    w = log1p(ax + t / (1 + Math.sqrt(1 + t)));
  }
  return x > 0 ? w : -w;
}

export function acosh(x: number): number {
  x = +x;
  const hx = high(x);
  if (hx < 0x3ff00000) return NaN;
  if (hx >= 0x41b00000) return hx >= 0x7ff00000 ? x : log(x) + 0.6931471805599453;
  if (x === 1) return 0;
  if (hx > 0x40000000) return log(2 * x - 1 / (x + Math.sqrt(x * x - 1)));
  const t = x - 1;
  return log1p(t + Math.sqrt(2 * t + t * t));
}

export function atanh(x: number): number {
  x = +x;
  const ax = Math.abs(x);
  if (!(ax < 1)) return ax === 1 ? x * Infinity : NaN;
  if ((high(x) & 0x7fffffff) < 0x3e300000) return x;
  const t = ax + ax;
  const r = ax < 0.5 ? 0.5 * log1p(t + (t * ax) / (1 - ax)) : 0.5 * log1p(t / (1 - ax));
  return x < 0 ? -r : r;
}

// ------------------------------------------------------------------ powers and roots

export function cbrt(x: number): number {
  x = +x;
  const hx = high(x);
  const ix = hx & 0x7fffffff;
  if (ix >= 0x7ff00000 || x === 0) return x;
  const sign = hx & 0x80000000;
  let t = ix < 0x00100000 ? fromWords(sign | ((((high(x * TWO54) & 0x7fffffff) / 3) | 0) + 696219795), 0) : fromWords(sign | (((ix / 3) | 0) + 715094163), 0);
  let r = t * t * (t / x);
  t = t * (1.87595182427177 + r * (-1.8849797954337717 + r * 1.6214297201053545) + r * r * r * (-0.758397934778766 + r * 0.14599619288661245));
  // t away from zero to 23 bits
  D[0] = t;
  const low = (W[0]! >>> 0) + 0x80000000;
  if (low >= 0x100000000) W[1] = W[1]! + 1;
  W[0] = low & 0xc0000000;
  t = D[0]!;
  const s = t * t;
  r = x / s;
  r = (r - t) / (t + t + r);
  return t + t * r;
}

/** x squared, and cubed (`**` is each runtime's own `pow`). */
export function sq(x: number): number {
  return x * x;
}
export function cube(x: number): number {
  return x * x * x;
}

/** The square root of the sum of squares (V8's: scaled by the largest, summed with its rounding kept). */
export function hypot(...xs: number[]): number {
  const n = xs.length;
  if (n < 2 || n > 3) return hypotOf(xs.map(Number));
  const x = Math.abs(xs[0]!);
  const y = Math.abs(xs[1]!);
  const z = n === 2 ? 0 : Math.abs(xs[2]!);
  const max = x > y ? (x > z ? x : z) : y > z ? y : z;
  if (!(max > 0 && max < Infinity && x === x && y === y && z === z)) return hypotOf([x, y, z]);
  const s1 = sq(x / max);
  const s2 = sq(y / max);
  const s = s1 + s2;
  return Math.sqrt(n === 2 ? s : s + (sq(z / max) - (s - s1 - s2))) * max;
}

function hypotOf(xs: readonly number[]): number {
  let max = 0;
  let nan = false;
  for (const x of xs) {
    if (x !== x) nan = true;
    else if (Math.abs(x) > max) max = Math.abs(x);
  }
  if (max === Infinity) return Infinity;
  if (nan) return NaN;
  if (max === 0) return 0;
  let sum = 0;
  let over = 0;
  for (const x of xs) {
    const n = Math.abs(x) / max;
    const add = n * n - over;
    const next = sum + add;
    over = next - sum - add;
    sum = next;
  }
  return Math.sqrt(sum) * max;
}

const LG2 = 0.6931471805599453;
const LG2_H = 0.6931471824645996;
const LG2_L = -1.904654299957768e-9;
const CP = 0.9617966939259756;
const CP_H = 0.9617967009544373;
const CP_L = -7.028461650952758e-9;
const IVLN2_H = 1.4426950216293335;
const IVLN2_L = 1.9259629911266175e-8;

/** x to the y. */
export function pow(x: number, y: number): number {
  x = +x;
  y = +y;
  if (y === 0) return 1;
  if (x !== x || y !== y) return NaN;
  const hy = high(y);
  const ly = W[0]!;
  const iy = hy & 0x7fffffff;
  let hx = high(x);
  const lx = W[0]!;
  let ix = hx & 0x7fffffff;
  // whether y is a whole number, when x is below zero: 0 not, 1 odd, 2 even
  let whole = 0;
  if (hx < 0) {
    if (iy >= 0x43400000) whole = 2;
    else if (iy >= 0x3ff00000 && Math.trunc(y) === y) whole = Math.abs(y) % 2 === 1 ? 1 : 2;
  }
  if (ly === 0) {
    if (iy === 0x7ff00000) {
      if (x === 1 || x === -1) return NaN;
      return ix >= 0x3ff00000 === hy >= 0 ? Infinity : 0;
    }
    if (iy === 0x3ff00000) return hy < 0 ? 1 / x : x;
    if (hy === 0x40000000) return x * x;
    if (hy === 0x3fe00000 && hx >= 0) return Math.sqrt(x);
  }
  let ax = Math.abs(x);
  if (lx === 0 && (ix === 0x7ff00000 || ix === 0 || ix === 0x3ff00000)) {
    const z = hy < 0 ? 1 / ax : ax;
    if (hx >= 0) return z;
    if (ix === 0x3ff00000 && whole === 0) return NaN;
    return whole === 1 ? -z : z;
  }
  if (hx < 0 && whole === 0) return NaN;
  const s = hx < 0 && whole === 1 ? -1 : 1;
  hx = hy; // (only y's sign matters from here)
  let t1: number;
  let t2: number;
  if (iy > 0x41e00000) {
    // |y| past 2^31
    if (iy > 0x43f00000) return ix <= 0x3fefffff === hx < 0 ? Infinity : 0;
    if (ix < 0x3fefffff) return hx < 0 ? s * Infinity : s * 0;
    if (ix > 0x3ff00000) return hx > 0 ? s * Infinity : s * 0;
    const t = ax - 1;
    const w = t * t * (0.5 - t * (0.3333333333333333 - t * 0.25));
    const u = IVLN2_H * t;
    const v = t * IVLN2_L - w * INV_LN2;
    t1 = head(u + v);
    t2 = v - (t1 - u);
  } else {
    let n = 0;
    if (ix < 0x00100000) {
      ax *= 9007199254740992;
      n = -53;
      ix = high(ax);
    }
    n += (ix >> 20) - 0x3ff;
    const j = ix & 0x000fffff;
    ix = j | 0x3ff00000;
    let k = 0;
    if (j > 0x3988e) {
      if (j < 0xbb67a) k = 1;
      else {
        n += 1;
        ix -= 0x00100000;
      }
    }
    ax = withHigh(ax, ix);
    const bp = k ? 1.5 : 1;
    let u = ax - bp;
    let v = 1 / (ax + bp);
    const ss = u * v;
    const sh = head(ss);
    let th = fromWords(((ix >> 1) | 0x20000000) + 0x00080000 + (k << 18), 0);
    let tl = ax - (th - bp);
    const sl = v * (u - sh * th - sh * tl);
    let s2 = ss * ss;
    let r = s2 * s2 * (0.5999999999999946 + s2 * (0.4285714285785502 + s2 * (0.33333332981837743 + s2 * (0.272728123808534 + s2 * (0.23066074577556175 + s2 * 0.20697501780033842)))));
    r += sl * (sh + ss);
    s2 = sh * sh;
    th = head(3 + s2 + r);
    tl = r - (th - 3 - s2);
    u = sh * th;
    v = sl * th + tl * ss;
    const ph = head(u + v);
    const pl = v - (ph - u);
    const zh = CP_H * ph;
    const zl = CP_L * ph + pl * CP + (k ? 1.350039202129749e-8 : 0);
    const dh = k ? 0.5849624872207642 : 0;
    t1 = head(zh + zl + dh + n);
    t2 = zl - (t1 - n - dh - zh);
  }
  const y1 = head(y);
  const pl = (y - y1) * t1 + y * t2;
  let ph = y1 * t1;
  let z = pl + ph;
  const j = high(z);
  const low = W[0]!;
  if (j >= 0x40900000) {
    if ((j - 0x40900000) | low || pl + 8.008566259537294e-17 > z - ph) return s * Infinity;
  } else if ((j & 0x7fffffff) >= 0x4090cc00) {
    if ((j - (0xc090cc00 | 0)) | low || pl <= z - ph) return s * 0;
  }
  const i = j & 0x7fffffff;
  let n = 0;
  if (i > 0x3fe00000) {
    n = j + (0x00100000 >> ((i >> 20) - 0x3ff + 1));
    const k = ((n & 0x7fffffff) >> 20) - 0x3ff;
    ph -= fromWords(n & ~(0x000fffff >> k), 0);
    n = ((n & 0x000fffff) | 0x00100000) >> (20 - k);
    if (j < 0) n = -n;
  }
  const t = head(pl + ph);
  const u = t * LG2_H;
  const v = (pl - (t - ph)) * LG2 + t * LG2_L;
  z = u + v;
  const w = v - (z - u);
  const c = expR(z);
  z = 1 - ((z * c) / (c - 2) - (w + z * w) - z);
  const top = high(z) + (n << 20);
  return s * (top >> 20 <= 0 ? scale(z, n) : withHigh(z, top));
}

// ------------------------------------------------------------------ on Math

/** Every function of `Math` a runtime may approximate its own way, made the same everywhere. */
export const PORTABLE_MATH = { acos, acosh, asin, asinh, atan, atan2, atanh, cbrt, cos, cosh, exp, expm1, hypot, log, log10, log1p, log2, pow, sin, sinh, tan, tanh } as const;

/** Put them on `Math`, for the whole page or process. Importing the engine does it. */
export function installPortableMath(on: Math = Math): void {
  Object.assign(on, PORTABLE_MATH);
}

installPortableMath();
