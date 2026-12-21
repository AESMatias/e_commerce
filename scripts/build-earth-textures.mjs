/**
 * Generates the cloud and city light maps for the hero's globe:
 * public/earth-clouds.webp and public/earth-lights.webp
 *
 * Usage: node scripts/build-earth-textures.mjs
 */
import sharp from "sharp";

const W = 2048;
const H = 1024;
const RAD = Math.PI / 180;

let seed = 20261221;
const random = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const gaussian = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
const smooth = (a, b, x) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

// 3D noise sampled on the sphere, so the map has no seam
const table = new Float32Array(65536).map(() => random());
const lattice = (x, y, z) => table[(Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & 65535];
function noise(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  let u = x - xi, v = y - yi, w = z - zi;
  u = u * u * (3 - 2 * u);
  v = v * v * (3 - 2 * v);
  w = w * w * (3 - 2 * w);
  const plane = (k) => {
    const a = lattice(xi, yi, k), b = lattice(xi + 1, yi, k);
    const c = lattice(xi, yi + 1, k), d = lattice(xi + 1, yi + 1, k);
    return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
  };
  return plane(zi) * (1 - w) + plane(zi + 1) * w;
}
function fbm(x, y, z, octaves) {
  let sum = 0, amplitude = 0.5, total = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amplitude * noise(x, y, z);
    total += amplitude;
    amplitude *= 0.55;
    x = x * 2.03 + 17.1;
    y = y * 2.03 + 9.2;
    z = z * 2.03 + 5.7;
  }
  return sum / total;
}
const toVector = (lon, lat) => [Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon)];

function buildClouds() {
  // Storms that overlap look broken, keep them apart
  const storms = [];
  while (storms.length < 11) {
    const south = random() < 0.5;
    const lat = (south ? -1 : 1) * (22 + random() * 34) * RAD;
    const axis = toVector((random() * 360 - 180) * RAD, lat);
    if (storms.some((s) => s.axis[0] * axis[0] + s.axis[1] * axis[1] + s.axis[2] * axis[2] > 0.8)) continue;
    storms.push({ axis, radius: 0.07 + random() * 0.07, turn: (south ? -1 : 1) * (2 + random() * 1.4) });
  }
  const out = Buffer.alloc(W * H);

  for (let j = 0; j < H; j++) {
    const lat = (0.5 - (j + 0.5) / H) * Math.PI;
    const degrees = lat / RAD;
    const cover =
      0.12 * Math.exp(-(((degrees - 6) / 9) ** 2)) +
      0.12 * Math.exp(-(((Math.abs(degrees) - 54) / 16) ** 2)) -
      0.09 * Math.exp(-(((Math.abs(degrees) - 24) / 11) ** 2));

    for (let i = 0; i < W; i++) {
      let [x, y, z] = toVector(((i + 0.5) / W - 0.5) * 2 * Math.PI, lat);
      let swirl = 0;
      for (const { axis: [ax, ay, az], radius, turn } of storms) {
        const dot = x * ax + y * ay + z * az;
        if (dot < 0.8) continue;
        const reach = Math.acos(Math.min(dot, 1)) / radius;
        const strength = Math.exp(-reach * reach) - 0.002;
        if (strength <= 0) continue;
        const c = Math.cos(turn * strength), s = Math.sin(turn * strength), k = dot * (1 - c);
        [x, y, z] = [
          x * c + (ay * z - az * y) * s + ax * k,
          y * c + (az * x - ax * z) * s + ay * k,
          z * c + (ax * y - ay * x) * s + az * k,
        ];
        swirl = Math.max(swirl, strength * smooth(0.02, 0.2, reach));
      }
      const wx = fbm(x * 2.2 + 4, y * 2.2, z * 2.2, 3) - 0.5;
      const wy = fbm(x * 2.2, y * 2.2 + 8, z * 2.2, 3) - 0.5;
      const base = fbm(x * 2.6 + wx * 2.4, y * 4.4 + wy * 1.6, z * 2.6 + wx * 2.4, 7);
      const wisps = fbm(x * 15 + wy * 5, y * 22, z * 15 + wx * 5, 5);
      const density = base * 0.7 + wisps * 0.3 + cover + swirl * 0.06;
      out[j * W + i] = Math.round(255 * smooth(0.475, 0.74, density) ** 0.9);
    }
  }
  return out;
}

// lon, lat, weight (1 to 10)
const CITIES = [
  [-74, 40.7, 10], [-71.1, 42.4, 6], [-75.2, 40, 6], [-77, 38.9, 7], [-79.4, 43.7, 6], [-73.6, 45.5, 5], [-83, 42.3, 6], [-87.6, 41.9, 8], [-81.7, 41.5, 4], [-80, 40.4, 4], [-84.4, 33.7, 7], [-80.8, 35.2, 4], [-80.2, 25.8, 7], [-82.5, 28, 5], [-81.4, 28.5, 5], [-90.1, 30, 4], [-95.4, 29.8, 8], [-96.8, 32.8, 8], [-98.5, 29.4, 5], [-97.5, 35.5, 3], [-94.6, 39.1, 4], [-90.2, 38.6, 4], [-93.3, 45, 5], [-105, 39.7, 5], [-111.9, 40.8, 4], [-112.1, 33.4, 6], [-115.1, 36.2, 5], [-118.2, 34, 9], [-117.2, 32.7, 5], [-122.3, 37.8, 7], [-121.5, 38.6, 3], [-122.7, 45.5, 4], [-122.3, 47.6, 5], [-123.1, 49.3, 4], [-114.1, 51, 3], [-113.5, 53.5, 3], [-97.1, 49.9, 2], [-86.2, 39.8, 4], [-86.8, 36.2, 4], [-90, 35.1, 3], [-83, 40, 4], [-84.5, 39.1, 4],
  [-99.1, 19.4, 10], [-103.3, 20.7, 6], [-100.3, 25.7, 6], [-98.2, 19, 4], [-101.7, 21.1, 4], [-116.9, 32.4, 4], [-106.5, 31.7, 4], [-89.6, 21, 3], [-86.8, 21.2, 3], [-90.5, 14.6, 4], [-89.2, 13.7, 3], [-84.1, 9.9, 3], [-79.5, 9, 3], [-82.4, 23.1, 4], [-69.9, 18.5, 4], [-66.1, 18.4, 4], [-76.8, 18, 2],
  [-74.1, 4.7, 7], [-75.6, 6.2, 5], [-76.5, 3.4, 4], [-74.8, 11, 3], [-66.9, 10.5, 6], [-71.6, 10.6, 4], [-68, 10.2, 4], [-78.5, -0.2, 4], [-79.9, -2.2, 4], [-77, -12, 7], [-71.5, -16.4, 3], [-79, -8.1, 3], [-68.1, -16.5, 4], [-63.2, -17.8, 4], [-70.7, -33.4, 7], [-71.5, -33, 4], [-73, -36.8, 4], [-70.4, -23.6, 3], [-71.3, -29.9, 2], [-72.6, -38.7, 2], [-72.9, -41.5, 2], [-70.9, -53.1, 1], [-58.4, -34.6, 9], [-64.2, -31.4, 5], [-60.7, -32.9, 5], [-68.8, -32.9, 4], [-65.2, -26.8, 3], [-68, -38.9, 2], [-56.2, -34.9, 4], [-57.6, -25.3, 4], [-46.6, -23.5, 10], [-43.2, -22.9, 8], [-43.9, -19.9, 6], [-47.9, -15.8, 5], [-49.3, -16.7, 4], [-49.3, -25.4, 5], [-51.2, -30, 5], [-38.5, -13, 5], [-34.9, -8, 5], [-38.5, -3.7, 5], [-48.5, -1.4, 3], [-60, -3.1, 3], [-54.6, -20.4, 2], [-47, -22.9, 5],
  [-0.1, 51.5, 9], [-2.2, 53.5, 6], [-1.9, 52.5, 6], [-4.3, 55.9, 4], [-6.3, 53.3, 4], [2.35, 48.85, 9], [4.8, 45.7, 5], [5.4, 43.3, 5], [-0.6, 44.8, 3], [1.4, 43.6, 3], [3.1, 50.6, 5], [4.4, 50.8, 6], [4.9, 52.4, 6], [4.5, 51.9, 6], [7, 51.4, 8], [8.7, 50.1, 6], [9.2, 48.8, 5], [11.6, 48.1, 6], [10, 53.5, 5], [13.4, 52.5, 6], [12.4, 51.3, 3], [8.5, 47.4, 4], [9.2, 45.5, 8], [7.7, 45, 5], [11.3, 44.5, 4], [12.5, 41.9, 6], [14.3, 40.8, 6], [13.4, 38.1, 3], [-3.7, 40.4, 7], [2.2, 41.4, 7], [-0.4, 39.5, 5], [-6, 37.4, 4], [-4.4, 36.7, 4], [-9.1, 38.7, 5], [-8.6, 41.1, 4], [16.4, 48.2, 5], [14.4, 50.1, 5], [19, 47.5, 5], [21, 52.2, 5], [19, 50.2, 5], [16.9, 51.1, 3], [12.6, 55.7, 5], [18.1, 59.3, 5], [10.7, 59.9, 4], [12, 57.7, 3], [25, 60.2, 4], [24.1, 56.9, 3], [26.1, 44.4, 5], [23.3, 42.7, 4], [20.5, 44.8, 4], [15.9, 45.8, 3], [23.7, 38, 6], [23, 40.6, 3], [30.5, 50.4, 5], [30.7, 46.5, 3], [36.2, 50, 3], [27.6, 53.9, 4], [37.6, 55.8, 10], [30.3, 59.9, 7], [44, 56.3, 4], [49.1, 55.8, 4], [50.2, 53.2, 4], [39.7, 47.2, 4], [60.6, 56.8, 4], [73.4, 55, 3], [82.9, 55, 4], [92.9, 56, 2], [104.3, 52.3, 2], [131.9, 43.1, 2],
  [29, 41, 9], [32.9, 39.9, 5], [27.1, 38.4, 5], [35.3, 37, 4], [34.8, 32.1, 6], [35.5, 33.9, 4], [35.9, 31.9, 4], [36.3, 33.5, 4], [44.4, 33.3, 6], [47.8, 30.5, 4], [48, 29.4, 5], [50.6, 26.2, 4], [50.1, 26.4, 5], [51.5, 25.3, 5], [54.4, 24.5, 5], [55.3, 25.2, 7], [58.4, 23.6, 3], [46.7, 24.7, 7], [39.2, 21.5, 5], [44.2, 15.4, 2], [51.4, 35.7, 8], [59.6, 36.3, 4], [51.7, 32.7, 4], [49.9, 40.4, 4], [44.8, 41.7, 3], [69.2, 41.3, 4], [76.9, 43.2, 4], [69.2, 34.5, 2],
  [31.2, 30, 9], [29.9, 31.2, 6], [3.1, 36.8, 5], [10.2, 36.8, 4], [13.2, 32.9, 4], [-7.6, 33.6, 5], [-5, 34, 3], [-8, 31.6, 3], [3.4, 6.5, 7], [7.4, 9.1, 4], [8.5, 12, 3], [7, 4.8, 4], [-0.2, 5.6, 4], [-4, 5.3, 4], [-17.4, 14.7, 3], [32.5, 15.6, 3], [38.7, 9, 3], [36.8, -1.3, 4], [39.3, -6.8, 3], [32.6, 0.3, 3], [15.3, -4.3, 4], [13.2, -8.8, 4], [28.3, -15.4, 3], [31, -17.8, 3], [28, -26.2, 8], [28.2, -25.7, 5], [31, -29.9, 5], [18.4, -33.9, 5], [25.6, -33.9, 3], [47.5, -18.9, 2],
  [67, 24.9, 7], [74.3, 31.5, 7], [73, 33.6, 5], [77.2, 28.6, 10], [72.9, 19.1, 9], [73.9, 18.5, 5], [72.6, 23, 6], [72.8, 21.2, 5], [75.8, 26.9, 5], [80.9, 26.8, 5], [80.3, 26.4, 4], [79.1, 21.1, 4], [75.9, 22.7, 4], [78.5, 17.4, 7], [77.6, 13, 7], [80.3, 13.1, 7], [77, 11, 4], [76.3, 10, 4], [83.3, 17.7, 4], [88.4, 22.6, 8], [85.1, 25.6, 4], [90.4, 23.8, 8], [91.8, 22.4, 4], [79.9, 6.9, 4], [85.3, 27.7, 3], [96.2, 16.8, 4],
  [100.5, 13.8, 8], [106.7, 10.8, 7], [105.8, 21, 6], [101.7, 3.1, 6], [103.8, 1.4, 6], [106.8, -6.2, 10], [107.6, -6.9, 5], [110.4, -7, 5], [112.7, -7.3, 6], [98.7, 3.6, 4], [115.2, -8.7, 3], [119.4, -5.1, 3], [121, 14.6, 8], [123.9, 10.3, 4], [116.4, 39.9, 9], [117.2, 39.1, 7], [121.5, 31.2, 10], [120.2, 30.3, 7], [118.8, 32.1, 6], [120.6, 31.3, 6], [113.3, 23.1, 9], [114.1, 22.5, 9], [114.2, 22.3, 7], [118.1, 24.5, 5], [119.3, 26.1, 4], [114.3, 30.6, 6], [113, 28.2, 5], [104.1, 30.7, 7], [106.5, 29.6, 6], [108.9, 34.3, 5], [113.6, 34.7, 5], [117, 36.7, 5], [120.4, 36.1, 5], [112.5, 37.9, 4], [114.5, 38, 4], [123.4, 41.8, 5], [121.6, 38.9, 4], [125.3, 43.9, 4], [126.6, 45.8, 4], [102.7, 25, 4], [108.3, 22.8, 4], [87.6, 43.8, 3], [103.8, 36.1, 3], [121.5, 25, 7], [120.3, 22.6, 5], [120.7, 24.1, 5], [127, 37.6, 9], [129, 35.2, 6], [128.6, 35.9, 5], [126.9, 35.2, 3], [139.7, 35.7, 10], [136.9, 35.2, 7], [135.5, 34.7, 8], [132.5, 34.4, 4], [130.4, 33.6, 6], [140.9, 38.3, 4], [141.4, 43.1, 4], [138.4, 35, 4],
  [151.2, -33.9, 6], [145, -37.8, 6], [153, -27.5, 5], [115.9, -32, 4], [138.6, -34.9, 4], [149.1, -35.3, 2], [153.4, -28, 4], [174.8, -36.9, 4], [174.8, -41.3, 2], [172.6, -43.5, 2], [-157.9, 21.3, 3],
];

// lon, lat, half width, half height, dots
const REGIONS = [
  [-80, 39, 9, 5, 1700], [-91, 38, 8, 7, 900], [-98, 34, 5, 6, 450], [-101, 21, 5, 3, 400], [8, 49, 9, 5, 2200], [-1.5, 52.5, 2.5, 2.5, 420], [11.5, 44, 3, 3, 420], [22, 49, 8, 5, 750], [36, 53, 10, 5, 520],
  [79, 25, 9, 5, 2300], [77.5, 13, 3, 5, 700], [116, 33, 6, 6, 1900], [113, 25, 6, 3, 650], [106, 30, 3, 2, 260], [137, 35.5, 4, 2, 600], [127.7, 36.4, 1.4, 1.6, 260], [110, -7.2, 5, 0.9, 480], [101, 14.5, 3, 4, 300], [106, 14, 2.5, 6, 260],
  [31, 30.7, 1.1, 0.7, 420], [50, 27, 4, 4, 180], [6, 8, 4, 3, 260], [28, -26.5, 3, 2, 260], [-47.5, -22, 4, 3, 700], [-39, -9, 4, 5, 360], [-60, -33, 5, 4, 330], [-71.2, -35, 0.7, 4, 200], [-75, 5, 2, 4, 260], [148, -35, 4, 3, 170],
];

// The Nile and the Trans-Siberian
const RIVERS = [
  [[31.2, 30], [30.8, 28.1], [31.2, 27.2], [32.6, 25.7], [32.9, 24.1]],
  [[100, 58], [82.9, 55], [73.4, 55], [60.6, 56.8], [49.1, 55.8], [37.6, 55.8]],
];

async function buildLights() {
  const day = await sharp("public/earth-light_original.jpg").resize(W, H, { fit: "fill" }).removeAlpha().raw().toBuffer();
  const pixel = (lon, lat) => {
    const x = ((Math.round((lon / 360 + 0.5) * W) % W) + W) % W;
    const y = Math.min(Math.max(Math.round((0.5 - lat / 180) * H), 0), H - 1);
    return (y * W + x) * 3;
  };
  const isLand = (lon, lat) => {
    const k = pixel(lon, lat);
    return day[k + 2] < day[k] * 1.25 + 12;
  };

  const light = new Float32Array(W * H);
  const splat = (lon, lat, sigma, strength) => {
    const cx = (lon / 360 + 0.5) * W, cy = (0.5 - lat / 180) * H;
    const reach = Math.ceil(sigma * 3), squeeze = Math.cos(lat * RAD);
    for (let y = Math.floor(cy) - reach; y <= cy + reach; y++) {
      for (let x = Math.floor(cx) - reach * 2; x <= cx + reach * 2; x++) {
        if (y < 0 || y >= H) continue;
        const dx = (x - cx) * squeeze, dy = y - cy;
        light[y * W + (((x % W) + W) % W)] += strength * Math.exp(-(dx * dx + dy * dy) / (2 * sigma * sigma));
      }
    }
  };
  const dot = (lon, lat, strength) => {
    if (isLand(lon, lat)) splat(lon, lat, 0.5, strength);
  };

  for (const [lon, lat, weight] of CITIES) {
    splat(lon, lat, 0.55 + weight * 0.09, 0.4 + weight * 0.07);
    splat(lon, lat, 1.2 + weight * 0.2, 0.05 + weight * 0.012);
    for (let i = 0; i < weight * 9; i++) {
      const spread = 0.35 + weight * 0.13;
      dot(lon + (gaussian() * spread) / Math.cos(lat * RAD), lat + gaussian() * spread, 0.12 + random() * 0.42);
    }
  }

  // Roads to the nearest cities
  for (const a of CITIES) {
    const near = CITIES.filter((b) => b !== a)
      .map((b) => [Math.hypot((a[0] - b[0]) * Math.cos(a[1] * RAD), a[1] - b[1]), b])
      .sort((p, q) => p[0] - q[0])
      .slice(0, 3);
    for (const [distance, b] of near) {
      if (distance > 9) continue;
      const bend = gaussian() * 0.06;
      for (let t = 0; t < 1; t += 0.14 / distance) {
        if (random() < 0.4) continue;
        const arc = Math.sin(t * Math.PI) * bend;
        dot(a[0] + (b[0] - a[0]) * t + (b[1] - a[1]) * arc, a[1] + (b[1] - a[1]) * t - (b[0] - a[0]) * arc, 0.06 + random() * 0.17);
      }
    }
  }

  for (const [lon, lat, w, h, dots] of REGIONS) {
    for (let i = 0; i < dots; i++) {
      dot(lon + gaussian() * w * 0.6, lat + gaussian() * h * 0.6, 0.07 + random() ** 3 * 0.55);
    }
  }
  for (const line of RIVERS) {
    line.slice(1).forEach(([lon, lat], i) => {
      const [fromLon, fromLat] = line[i];
      for (let t = 0; t < 1; t += 0.02) {
        dot(fromLon + (lon - fromLon) * t + gaussian() * 0.12, fromLat + (lat - fromLat) * t, 0.1 + random() * 0.35);
      }
    });
  }

  return Buffer.from(light.map((v) => Math.round(255 * (1 - Math.exp(-1.7 * v)))));
}

const raw = { raw: { width: W, height: H, channels: 1 } };
const [clouds, lights] = [buildClouds(), await buildLights()];
await sharp(clouds, raw).webp({ quality: 62 }).toFile("public/earth-clouds.webp");
await sharp(lights, raw).webp({ quality: 72 }).toFile("public/earth-lights.webp");
