type Vec3 = [number, number, number];

const PANEL = 0;
const FOIL = 1;
const PAINT = 2;
const METAL = 3;
const BEACON = 4;

/** position (3), normal (3), uv + material (3) */
export const SATELLITE_STRIDE = 9;

/** Half the side of the square the model fits in. */
export const SATELLITE_REACH = 1.32;

export function buildSatelliteMesh(): Float32Array {
  const out: number[] = [];

  const vertex = (point: Vec3, normal: Vec3, u: number, v: number, material: number) =>
    out.push(...point, ...normal, u, v, material);

  const quad = (corners: [Vec3, Vec3, Vec3, Vec3], normal: Vec3, material: number, cells: [number, number]) => {
    const uv = [
      [0, 0],
      [cells[0], 0],
      [cells[0], cells[1]],
      [0, cells[1]],
    ] as const;
    for (const i of [0, 1, 2, 0, 2, 3] as const) vertex(corners[i], normal, uv[i][0], uv[i][1], material);
  };

  const box = ([x, y, z]: Vec3, [w, h, d]: Vec3, material: number, cells: [number, number] = [1, 1]) => {
    const side = material === PANEL ? METAL : material;
    const [l, r, b, t, k, f] = [x - w, x + w, y - h, y + h, z - d, z + d];
    quad([[l, b, f], [r, b, f], [r, t, f], [l, t, f]], [0, 0, 1], material, cells);
    quad([[r, b, k], [l, b, k], [l, t, k], [r, t, k]], [0, 0, -1], material, cells);
    quad([[r, b, f], [r, b, k], [r, t, k], [r, t, f]], [1, 0, 0], side, [1, 1]);
    quad([[l, b, k], [l, b, f], [l, t, f], [l, t, k]], [-1, 0, 0], side, [1, 1]);
    quad([[l, t, f], [r, t, f], [r, t, k], [l, t, k]], [0, 1, 0], side, [1, 1]);
    quad([[l, b, k], [r, b, k], [r, b, f], [l, b, f]], [0, -1, 0], side, [1, 1]);
  };

  /** Revolves a [radius, y] profile around the y axis. */
  const lathe = (profile: [number, number][], sides: number, material: number, flat = false) => {
    for (let i = 0; i + 1 < profile.length; i++) {
      const [[r0, y0], [r1, y1]] = [profile[i]!, profile[i + 1]!];
      const slope = Math.hypot(r1 - r0, y1 - y0) || 1;
      const [nr, ny] = [(y1 - y0) / slope, (r0 - r1) / slope];
      for (let s = 0; s < sides; s++) {
        const [a, b] = [s, s + 1].map((n) => ((n + 0.5) / sides) * Math.PI * 2) as [number, number];
        const at = (r: number, y: number, angle: number): Vec3 => [Math.cos(angle) * r, y, Math.sin(angle) * r];
        const normal = (angle: number) => at(nr, ny, flat ? (a + b) / 2 : angle);
        for (const [r, y, angle] of [
          [r0, y0, a],
          [r0, y0, b],
          [r1, y1, b],
          [r0, y0, a],
          [r1, y1, b],
          [r1, y1, a],
        ] as const) {
          vertex(at(r, y, angle), normal(angle), 0, 0, material);
        }
      }
    }
  };

  // Wings, three panels each
  for (const side of [-1, 1]) {
    box([side * 0.24, 0, 0], [0.09, 0.02, 0.02], METAL);
    for (const x of [0.46, 0.76, 1.06]) box([side * x, 0, 0], [0.14, 0.24, 0.012], PANEL, [2, 4]);
    for (const x of [0.61, 0.91]) box([side * x, 0, 0], [0.012, 0.04, 0.018], METAL);
  }

  // Body
  lathe([[0, -0.2], [0.17, -0.2], [0.19, -0.17], [0.19, 0.15], [0.17, 0.18]], 8, FOIL, true);
  lathe([[0.17, 0.18], [0.17, 0.22], [0.12, 0.25], [0, 0.25]], 8, PAINT, true);

  // Mast
  lathe([[0.014, 0.25], [0.01, 0.46]], 6, METAL);
  lathe([[0, 0.45], [0.028, 0.462], [0.035, 0.485], [0.028, 0.508], [0, 0.52]], 10, BEACON);

  // Dish and its feed
  lathe([[0.05, -0.27], [0.05, -0.2]], 10, METAL);
  const dish: [number, number][] = [];
  for (let i = 0; i <= 6; i++) dish.push([(i / 6) * 0.25, -0.27 - (i / 6) ** 2 * 0.1]);
  lathe(dish, 28, PAINT);
  lathe([[0.012, -0.44], [0.012, -0.27]], 6, METAL);
  lathe([[0, -0.47], [0.03, -0.46], [0.03, -0.43], [0, -0.42]], 8, METAL);

  return new Float32Array(out);
}
