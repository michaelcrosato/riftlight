/**
 * What `Math` gives for the same few thousand numbers, as a checksum for each function that a
 * runtime approximates its own way: `MATH_SUMS` in Node and in every page the engine runs on
 * (src/engine/math.ts puts the same functions there; checked by src/engine/math.test.ts and, in
 * Chromium, by the e2e suite `riftlight-replay`). Self-contained, so a page can run its source.
 */
export function mathSums(math) {
  let seed = 20261231;
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const view = new DataView(new ArrayBuffer(8));
  const within = (span) => (random() - 0.5) * span;
  // any double at all: every exponent, huge angles, infinities and what is no number among them
  const any = () => {
    view.setUint32(0, (random() * 4294967296) >>> 0);
    view.setUint32(4, (random() * 4294967296) >>> 0);
    return view.getFloat64(0);
  };
  const edges = [0, -0, 1, -1, 0.5, -0.5, 2, -2, 3, -3, Infinity, -Infinity, NaN, 1e-300, 5e-324, 1e300, 1.7976931348623157e308, math.PI / 4, math.PI / 2, math.PI, 1e-10, 22, -22, 709.7827, 711, -745, -746, 2147483648, 9007199254740992];
  const sums = {};
  for (const name of ['acos', 'acosh', 'asin', 'asinh', 'atan', 'atan2', 'atanh', 'cbrt', 'cos', 'cosh', 'exp', 'expm1', 'hypot', 'log', 'log10', 'log1p', 'log2', 'pow', 'sin', 'sinh', 'tan', 'tanh']) {
    const f = math[name];
    const two = name === 'atan2' || name === 'hypot' || name === 'pow';
    let h = 0x811c9dc5;
    const add = (y) => {
      view.setFloat64(0, y !== y ? NaN : y);
      for (const word of y !== y ? [1] : [view.getUint32(0), view.getUint32(4)]) h = math.imul(h ^ word, 0x01000193) ^ (word >>> 13);
    };
    for (const x of edges) for (const y of two ? edges : [0]) add(two ? f(x, y) : f(x));
    for (let i = 0; i < 1000; i++)
      for (const span of [2, 40, 1500, 4e6]) {
        const x = within(span);
        add(two ? f(x, within(span)) : f(x));
        add(two ? f(math.abs(x), within(12)) : f(math.abs(x)));
      }
    for (let i = 0; i < 2000; i++) add(two ? f(any(), any()) : f(any()));
    sums[name] = (h >>> 0).toString(16).padStart(8, '0');
  }
  return sums;
}

/** (All but `pow` are what Node 22 and 24 gave themselves: fdlibm's.) */
export const MATH_SUMS = {
  acos: '36f0b1d6', acosh: '2256cf65', asin: '1961f728', asinh: '02e54295', atan: 'b7b8fc38', atan2: 'c24a1083', atanh: '7db5931c', cbrt: '457edf7a', cos: '4e0018b0', cosh: '57106035', exp: 'd3348887', expm1: 'b4475f8c', hypot: 'd164c7f6', log: '7600b135', log10: '72749fcd', log1p: '1eae58dd', log2: '74aa4edd', pow: '1a99e105', sin: '63d794b5', sinh: 'b4366967', tan: 'de2c0768', tanh: 'f8611101',
};
