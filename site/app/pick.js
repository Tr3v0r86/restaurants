// Copy of site/js/pick.js, with a direction for spins pushed anticlockwise.
// Angle convention: the pointer is at the top, slice 0 starts at the top,
// and both slice order and positive rotation run clockwise.

const mod = (x) => ((x % 360) + 360) % 360;

export function pickIndex(n, fill = (a) => crypto.getRandomValues(a)) {
  if (!Number.isInteger(n) || n < 1) throw new RangeError('n must be a positive integer');
  const limit = 2 ** 32 - (2 ** 32 % n);
  const draw = new Uint32Array(1);
  do fill(draw);
  while (draw[0] >= limit);
  return draw[0] % n;
}

/** Unwrapped rotation, at least `turns` full turns past `current` in direction `dir`, resting on slice `i`. */
export function targetRotation(current, i, n, turns = 5, jitter = 0, dir = 1) {
  const a = 360 / n;
  const rest = -(i + 0.5) * a + jitter;
  return current + dir * (360 * turns + mod(dir * (rest - current)));
}

export function sliceAtPointer(rotation, n) {
  return Math.floor(mod(-rotation) / (360 / n)) % n;
}
