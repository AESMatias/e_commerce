import { buildSatelliteMesh, SATELLITE_REACH, SATELLITE_STRIDE } from "./satellite-mesh";
import {
  copyFragment,
  copyVertex,
  globeFragment,
  globeVertex,
  satelliteFragment,
  satelliteVertex,
  spriteFragment,
  spriteVertex,
  starFragment,
  starVertex,
  trailFragment,
  trailVertex,
} from "./shaders";

/**
 * Hero scene in plain WebGL 2: stars, globe and satellites.
 * The globe is the expensive part, so it has its own texture: it can drop in
 * resolution on slow devices while the rest stays sharp. Nothing is drawn
 * while the hero is off screen.
 */

type Vec3 = readonly [number, number, number];

// globe, canvas
const QUALITY_STEPS = [
  [1, 1],
  [0.8, 1],
  [0.62, 1],
  [0.5, 1],
  [0.5, 0.75],
] as const;
const SLOW_FRAME_MS = 23;
const FRAMES_PER_CHECK = 40;
const GOOD_CHECKS_TO_RETRY = 12;
const MAX_RETRIES = 2;

const INTRO_SECONDS = 2.8;
const SPIN_PER_SECOND = 0.022;
const SCROLL_SPIN = 1.5;

// Dark theme: the sun is behind the planet
const SUN_LIGHT: Vec3 = [-0.6, 0.56, 0.5];
const SUN_DARK: Vec3 = [0.4, 0.5, -0.82];

const START_LONGITUDE = -1.25;
const VIEW_LATITUDE = -0.3;
const ROLL = 0.2;

const ORBITS = [
  { radius: 1.12, rise: 0.93, node: 0.12, speed: 0.11, phase: 0.85, size: 1 },
  { radius: 1.32, rise: 0.62, node: -0.62, speed: -0.085, phase: 1.05, size: 0.86 },
  { radius: 1.1, rise: 0.3, node: 0.95, speed: 0.13, phase: 1.48, size: 0.72 },
  { radius: 1.38, rise: -0.78, node: -0.16, speed: 0.07, phase: 0.37, size: 0.6 },
  { radius: 1.24, rise: 0.5, node: -1.05, speed: 0.095, phase: 0.04, size: 0.66 },
];

type Orbiting = (typeof ORBITS)[number] & { axisA: Vec3; axisB: Vec3; angle: number; at: Vec3 };

const SPRITE_SIZE = 256;
const SPRITE_COLUMNS = 4;
const SPRITE_ROWS = 2;
const GLOBE_UNIT = 3;
const SPRITE_UNIT = 4;

const TRAIL_SEGMENTS = 40;
const STAR_STRIDE = 6;

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
const normalize = ([x, y, z]: Vec3): Vec3 => {
  const length = Math.hypot(x, y, z) || 1;
  return [x / length, y / length, z / length];
};
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
// Easing that does not depend on the frame rate
const approach = (from: number, to: number, rate: number, dt: number) => to + (from - to) * Math.exp(-rate * dt);

export type EarthScene = {
  /** 0 to 1 */
  setScroll(progress: number): void;
  setDark(dark: boolean): void;
  /** -1 to 1 on each axis */
  setPointer(x: number, y: number): void;
  /** dx in CSS pixels */
  drag(dx: number): void;
  release(): void;
  dispose(): void;
};

type Options = {
  dark: boolean;
  /** Single frame, for reduced motion */
  still: boolean;
  contentBottom: () => number;
  onReady: () => void;
  onLost: () => void;
};

/** Returns null if WebGL 2 is not available. */
export function createEarthScene(stage: HTMLElement, canvas: HTMLCanvasElement, options: Options): EarthScene | null {
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: "low-power",
    // no software rendering, the CSS planet is better in that case
    failIfMajorPerformanceCaveat: true,
  });
  if (!gl) return null;

  const touch = window.matchMedia("(pointer: coarse)").matches;

  const compile = (vertex: string, fragment: string) => {
    const program = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ] as const) {
      const shader = gl.createShader(type);
      if (!shader) return null;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      if (process.env.NODE_ENV !== "production") {
        const logs = gl.getAttachedShaders(program)?.map((shader) => gl.getShaderInfoLog(shader));
        console.error("Earth scene shader failed:", gl.getProgramInfoLog(program), logs);
      }
      return null;
    }
    const uniforms = new Map<string, WebGLUniformLocation | null>();
    const uniform = (name: string) => {
      if (!uniforms.has(name)) uniforms.set(name, gl.getUniformLocation(program, name));
      return uniforms.get(name) ?? null;
    };
    return { program, uniform };
  };

  const starProgram = compile(starVertex, starFragment);
  const globeProgram = compile(globeVertex, globeFragment(!touch));
  const trailProgram = compile(trailVertex, trailFragment);
  const satelliteProgram = compile(satelliteVertex, satelliteFragment);
  const spriteProgram = compile(spriteVertex, spriteFragment);
  const copyProgram = compile(copyVertex, copyFragment);
  if (!starProgram || !globeProgram || !trailProgram || !satelliteProgram || !spriteProgram || !copyProgram) {
    return null;
  }

  const mesh = (program: WebGLProgram, data: Float32Array, stride: number, attributes: [string, number][]) => {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    let offset = 0;
    for (const [name, size] of attributes) {
      const location = gl.getAttribLocation(program, name);
      if (location >= 0) {
        gl.enableVertexAttribArray(location);
        gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride * 4, offset * 4);
      }
      offset += size;
    }
    return { vao, count: data.length / stride };
  };

  const area = stage.clientWidth * stage.clientHeight;
  const starCount = Math.round(clamp(area / 2300, 150, 620));
  const stars = mesh(starProgram.program, scatterStars(starCount), STAR_STRIDE, [
    ["aPosition", 2],
    ["aLook", 4],
  ]);
  const square = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
  const globe = mesh(globeProgram.program, square, 2, [["aCorner", 2]]);
  const sprite = mesh(spriteProgram.program, square, 2, [["aCorner", 2]]);
  const copy = mesh(copyProgram.program, square, 2, [["aCorner", 2]]);
  const strip: number[] = [];
  for (let i = 0; i <= TRAIL_SEGMENTS; i++) strip.push(i / TRAIL_SEGMENTS, -1, i / TRAIL_SEGMENTS, 1);
  const trail = mesh(trailProgram.program, new Float32Array(strip), 2, [["aStrip", 2]]);
  const satellite = mesh(satelliteProgram.program, buildSatelliteMesh(), SATELLITE_STRIDE, [
    ["aPosition", 3],
    ["aNormal", 3],
    ["aSurface", 3],
  ]);

  const target = (unit: number) => {
    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    const buffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    return buffer;
  };

  const globeTarget = target(GLOBE_UNIT);
  const globeSize = { width: 0, height: 0 };

  // Multisampled buffer, resolved into a texture with mipmaps
  const sheet = { width: SPRITE_SIZE * SPRITE_COLUMNS, height: SPRITE_SIZE * SPRITE_ROWS };
  const spriteTarget = target(SPRITE_UNIT);
  gl.texStorage2D(gl.TEXTURE_2D, 4, gl.RGBA8, sheet.width, sheet.height);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  const spriteBuffer = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, spriteBuffer);
  const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES) as number);
  for (const [format, attachment] of [
    [gl.RGBA8, gl.COLOR_ATTACHMENT0],
    [gl.DEPTH_COMPONENT16, gl.DEPTH_ATTACHMENT],
  ] as const) {
    const buffer = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, sheet.width, sheet.height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, attachment, gl.RENDERBUFFER, buffer);
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);

  let disposed = false;
  let frame = 0;
  const ready = { day: 0, clouds: 0, lights: 0 };
  const loaded = { day: false, clouds: false, lights: false };
  const anisotropic = gl.getExtension("EXT_texture_filter_anisotropic");

  const loadMap = async (name: keyof typeof loaded, unit: number, source: string, color: boolean) => {
    const image = new Image();
    image.decoding = "async";
    image.src = source;
    await image.decode();
    if (disposed) return;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    if (color) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, gl.RGB, gl.UNSIGNED_BYTE, image);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, image);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    if (anisotropic) gl.texParameteri(gl.TEXTURE_2D, anisotropic.TEXTURE_MAX_ANISOTROPY_EXT, touch ? 2 : 6);
    loaded[name] = true;
    if (name === "day") options.onReady();
    wake();
  };

  loadMap("day", 0, "/earth-light.webp", true).catch(() => {
    if (!disposed) options.onLost();
  });
  // Optional, the globe works without them
  loadMap("clouds", 1, "/earth-clouds.webp", false).catch(() => undefined);
  loadMap("lights", 2, "/earth-lights.webp", false).catch(() => undefined);

  let width = 1;
  let height = 1;
  let pixelRatio = 1;
  let quality = 0;
  let globeStale = true;
  let horizon = 0;
  let baseRadius = 1;

  let time = 0;
  let intro = options.still ? 1 : 0;
  let scrollTarget = 0;
  let scroll = 0;
  let nightTarget = options.dark ? 1 : 0;
  let night = nightTarget;
  let spin = 0;
  let spinSpeed = SPIN_PER_SECOND;
  let held = false;
  let dragged = 0;
  const pointer = { x: 0, y: 0, targetX: 0, targetY: 0 };
  let shootingStar = { start: 4.5, x: 0.75, y: 0.88, angle: -2.6 };

  const measure = () => {
    width = Math.max(stage.clientWidth, 1);
    height = Math.max(stage.clientHeight, 1);

    const [globeScale, canvasScale] = QUALITY_STEPS[quality]!;
    const fit = (cap: number, budget: number) =>
      Math.min(window.devicePixelRatio || 1, cap, Math.sqrt(budget / (width * height)));

    pixelRatio = fit(touch ? 2.25 : 2, touch ? 2.2e6 : 5e6) * canvasScale;
    const [w, h] = [Math.round(width * pixelRatio), Math.round(height * pixelRatio)];
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    const globeRatio = Math.min(fit(touch ? 1.75 : 2, touch ? 1.1e6 : 2.2e6) * globeScale, pixelRatio);
    const [gw, gh] = [Math.round(width * globeRatio), Math.round(height * globeRatio)];
    if (globeSize.width !== gw || globeSize.height !== gh) {
      globeSize.width = gw;
      globeSize.height = gh;
      gl.activeTexture(gl.TEXTURE0 + GLOBE_UNIT);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gw, gh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    }
    globeStale = true;

    // Keep the horizon below the buttons
    const gap = clamp(height * 0.085, 46, 104);
    horizon = Math.max(height * 0.56, options.contentBottom() + gap);
    // On tall windows it follows the height, so the globe still runs off the bottom
    baseRadius = clamp(Math.max(width * 0.385, (height - horizon) * 0.6), 235, 860);
  };

  const begin = (current: NonNullable<ReturnType<typeof compile>>, shape: { vao: WebGLVertexArrayObject }) => {
    gl.useProgram(current.program);
    gl.bindVertexArray(shape.vao);
    gl.uniform2f(current.uniform("uView"), width, height);
    return current.uniform;
  };

  const draw = () => {
    const opening = 1 - Math.pow(1 - intro, 5);
    const radius = baseRadius * mix(0.226, 1, opening) * (1 - scroll * 0.22);
    const top = horizon + scroll * height * 0.1;
    const centerX = width / 2 + pointer.x * 5;
    const centerY = height - top - radius - pointer.y * 4;

    const swing = night * night * (3 - 2 * night);
    const sun = normalize([
      mix(SUN_LIGHT[0], SUN_DARK[0], swing) + pointer.x * 0.05,
      mix(SUN_LIGHT[1], SUN_DARK[1], swing) + Math.sin(swing * Math.PI) * 0.5,
      mix(SUN_LIGHT[2], SUN_DARK[2], swing),
    ]);

    const presence = clamp((intro - 0.35) * 2.2, 0, 1) * clamp(1.15 - scroll * 1.4, 0, 1);
    const orbits = (width < 640 ? ORBITS.slice(0, 4) : ORBITS).map((orbit) => {
      const reach = orbit.radius * (1 + scroll * 0.35 + (1 - opening) * 0.8);
      const [axisA, axisB] = orbitAxes(reach, orbit.rise, orbit.node);
      const angle = orbit.phase + time * orbit.speed + scroll * orbit.speed * 6;
      const [c, s] = [Math.cos(angle), Math.sin(angle)];
      const at: Vec3 = [axisA[0] * c + axisB[0] * s, axisA[1] * c + axisB[1] * s, axisA[2] * c + axisB[2] * s];
      return { ...orbit, axisA, axisB, angle, at };
    });

    gl.clearColor(0, 0, 0, 0);
    gl.disable(gl.BLEND);
    let uniform;

    if (globeStale && ready.day > 0) {
      globeStale = false;
      const longitude = START_LONGITUDE - spin - scroll * SCROLL_SPIN + (1 - opening) * 2.6;
      gl.bindFramebuffer(gl.FRAMEBUFFER, globeTarget);
      gl.viewport(0, 0, globeSize.width, globeSize.height);
      gl.clear(gl.COLOR_BUFFER_BIT);
      uniform = begin(globeProgram, globe);
      gl.uniform2f(uniform("uCenter"), centerX, centerY);
      gl.uniform1f(uniform("uRadius"), radius);
      gl.uniformMatrix3fv(uniform("uTurn"), false, turnMatrix(longitude, VIEW_LATITUDE + pointer.y * 0.03, ROLL));
      gl.uniform3f(uniform("uSun"), ...sun);
      gl.uniform1f(uniform("uTime"), time);
      gl.uniform1f(uniform("uNight"), night);
      gl.uniform3f(uniform("uReady"), ready.day, ready.clouds, ready.lights);
      gl.uniform1i(uniform("uDay"), 0);
      gl.uniform1i(uniform("uClouds"), 1);
      gl.uniform1i(uniform("uLights"), 2);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, globe.count);
      if (presence > 0) drawSprites(orbits, sun);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    uniform = begin(starProgram, stars);
    gl.uniform1f(uniform("uTime"), time);
    gl.uniform1f(uniform("uPixelRatio"), pixelRatio);
    gl.uniform1f(uniform("uOpacity"), Math.min(intro * 2.5, 1) * mix(0.8, 1, night));
    gl.uniform2f(uniform("uShift"), -pointer.x * 4 - time * 0.35, pointer.y * 4 + scroll * 30);
    gl.drawArrays(gl.POINTS, 0, stars.count);

    drawShootingStar();
    if (ready.day <= 0) return;

    uniform = begin(copyProgram, copy);
    gl.uniform1i(uniform("uImage"), GLOBE_UNIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, copy.count);

    if (presence <= 0) return;

    uniform = begin(trailProgram, trail);
    gl.uniform2f(uniform("uCenter"), centerX, centerY);
    gl.uniform1f(uniform("uRadius"), radius);
    gl.uniform1f(uniform("uWidth"), 1.5);
    for (const { axisA, axisB, angle, speed } of orbits) {
      gl.uniform3f(uniform("uAxisA"), ...axisA);
      gl.uniform3f(uniform("uAxisB"), ...axisB);
      gl.uniform2f(uniform("uArc"), angle, 1.5 * Math.sign(speed));
      gl.uniform4f(uniform("uColor"), 0.55, 0.78, 1, 0.75 * presence);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, trail.count);
    }

    const size = clamp(baseRadius * 0.078, 25, 42) * SATELLITE_REACH;
    uniform = begin(spriteProgram, sprite);
    gl.uniform2f(uniform("uCenter"), centerX, centerY);
    gl.uniform1f(uniform("uRadius"), radius);
    gl.uniform1f(uniform("uOpacity"), presence);
    gl.uniform1i(uniform("uImage"), SPRITE_UNIT);
    orbits.forEach(({ at, size: scale }, i) => {
      const [column, row] = [i % SPRITE_COLUMNS, Math.floor(i / SPRITE_COLUMNS)];
      gl.uniform3f(uniform("uAt"), ...at);
      gl.uniform1f(uniform("uSize"), size * scale * (1 + at[2] * 0.16));
      gl.uniform4f(uniform("uCell"), column / SPRITE_COLUMNS, row / SPRITE_ROWS, 1 / SPRITE_COLUMNS, 1 / SPRITE_ROWS);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, sprite.count);
    });
  };

  const drawSprites = (orbits: Orbiting[], sun: Vec3) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, spriteBuffer);
    gl.viewport(0, 0, sheet.width, sheet.height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    const uniform = begin(satelliteProgram, satellite);
    gl.uniform1f(uniform("uReach"), SATELLITE_REACH);
    gl.uniform3f(uniform("uSun"), ...sun);
    orbits.forEach(({ axisA, axisB, angle, at, speed, phase }, i) => {
      const [c, s] = [Math.cos(angle), Math.sin(angle)];
      const along = Math.sign(speed);
      const heading: Vec3 = [
        (axisB[0] * c - axisA[0] * s) * along,
        (axisB[1] * c - axisA[1] * s) * along,
        (axisB[2] * c - axisA[2] * s) * along,
      ];
      const [column, row] = [i % SPRITE_COLUMNS, Math.floor(i / SPRITE_COLUMNS)];
      gl.viewport(column * SPRITE_SIZE, row * SPRITE_SIZE, SPRITE_SIZE, SPRITE_SIZE);
      gl.uniform3f(uniform("uEarth"), ...normalize([-at[0], -at[1], 0.4]));
      gl.uniformMatrix3fv(uniform("uPose"), false, satellitePose(at, heading, Math.sin(time * 0.35 + phase) * 0.65));
      gl.uniform1f(uniform("uBlink"), Math.pow(0.5 + 0.5 * Math.sin(time * 4 + phase * 3), 6));
      gl.drawArrays(gl.TRIANGLES, 0, satellite.count);
    });
    gl.disable(gl.DEPTH_TEST);

    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, spriteTarget);
    const { width: w, height: h } = sheet;
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.activeTexture(gl.TEXTURE0 + SPRITE_UNIT);
    gl.generateMipmap(gl.TEXTURE_2D);
  };

  const drawShootingStar = () => {
    const life = (time - shootingStar.start) / 1.1;
    if (life < 0 || options.still) return;
    if (life > 1) {
      shootingStar = {
        start: time + 6 + Math.random() * 9,
        x: 0.35 + Math.random() * 0.6,
        y: 0.72 + Math.random() * 0.2,
        angle: -2.75 + Math.random() * 0.4,
      };
      return;
    }
    // An arc of a very wide circle, looks like a straight line
    const reach = 4000;
    const { angle } = shootingStar;
    const travel = (Math.min(width, 1100) * 0.55 * (1 - (1 - life) ** 2)) / reach;
    const uniform = begin(trailProgram, trail);
    gl.uniform2f(uniform("uCenter"), shootingStar.x * width - Math.sin(angle) * reach, shootingStar.y * height + Math.cos(angle) * reach);
    gl.uniform1f(uniform("uRadius"), reach);
    gl.uniform3f(uniform("uAxisA"), Math.sin(angle), -Math.cos(angle), 0);
    gl.uniform3f(uniform("uAxisB"), Math.cos(angle), Math.sin(angle), 0);
    gl.uniform2f(uniform("uArc"), travel, Math.max(0.045 * Math.min(life * 4, 1), 0.001));
    gl.uniform1f(uniform("uWidth"), 1.8);
    gl.uniform4f(uniform("uColor"), 0.88, 0.95, 1, Math.sin(Math.min(life * 1.15, 1) * Math.PI) * 0.95);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, trail.count);
  };

  let onScreen = true;
  let last = 0;
  let previousTick = 0;
  let spent = 0;
  let counted = 0;
  let skipped = false;
  let goodChecks = 0;
  let retries = 0;
  let lastActive = 0;

  const tick = (now: number) => {
    frame = 0;
    if (disposed || !onScreen || document.hidden) {
      previousTick = 0;
      last = 0;
      return;
    }
    frame = window.requestAnimationFrame(tick);

    const sinceTick = previousTick ? now - previousTick : 0;
    previousTick = now;
    if (loaded.day && intro > 0.3 && sinceTick > 0 && sinceTick < 250) {
      spent += sinceTick;
      counted += 1;
      if (counted === FRAMES_PER_CHECK) {
        if (spent / counted > SLOW_FRAME_MS) {
          goodChecks = 0;
          if (quality < QUALITY_STEPS.length - 1) {
            quality += 1;
            measure();
          }
        } else if (quality > 0 && retries < MAX_RETRIES && ++goodChecks >= GOOD_CHECKS_TO_RETRY) {
          // It may have been slow only while the page was loading
          goodChecks = 0;
          retries += 1;
          quality -= 1;
          measure();
        }
        spent = 0;
        counted = 0;
      }
    }

    // 30 fps on phones when nothing is happening, to save battery
    const active = intro < 1 || held || now - lastActive < 400 || Math.abs(night - nightTarget) > 0.002;
    const calm = !active && (touch || quality >= 2);
    const interval = calm ? 1000 / 30 : 1000 / 60;
    if (last && now - last < interval - 4) return;
    const dt = last ? Math.min((now - last) / 1000, 0.1) : 1 / 60;
    last = now;

    time += dt;
    if (loaded.day) intro = Math.min(intro + dt / INTRO_SECONDS, 1);
    if (loaded.day) ready.day = Math.min(ready.day + dt * 3, 1);
    if (loaded.clouds) ready.clouds = Math.min(ready.clouds + dt * 0.9, 1);
    if (loaded.lights) ready.lights = Math.min(ready.lights + dt * 0.9, 1);
    scroll = approach(scroll, scrollTarget, 11, dt);
    night = approach(night, nightTarget, 2.1, dt);
    pointer.x = approach(pointer.x, pointer.targetX, 3, dt);
    pointer.y = approach(pointer.y, pointer.targetY, 3, dt);

    if (held) {
      const turned = dragged / Math.max(baseRadius, 1);
      dragged = 0;
      spin += turned;
      spinSpeed = approach(spinSpeed, clamp(turned / dt, -3, 3), 14, dt);
    } else {
      spinSpeed = approach(spinSpeed, SPIN_PER_SECOND, 1.4, dt);
      spin += spinSpeed * dt;
    }

    // The globe barely moves on its own, every other frame is enough
    const steady = !active && !calm && Math.hypot(pointer.x - pointer.targetX, pointer.y - pointer.targetY) < 0.01;
    skipped = steady && !skipped;
    if (!skipped) globeStale = true;
    draw();
  };

  const renderStill = () => {
    if (disposed) return;
    ready.day = loaded.day ? 1 : 0;
    ready.clouds = loaded.clouds ? 1 : 0;
    ready.lights = loaded.lights ? 1 : 0;
    night = nightTarget;
    globeStale = true;
    draw();
  };

  function wake() {
    if (disposed) return;
    if (options.still) {
      renderStill();
      return;
    }
    if (frame === 0) frame = window.requestAnimationFrame(tick);
  }

  const resize = new ResizeObserver(() => {
    measure();
    // resizing clears the canvas
    draw();
    wake();
  });
  resize.observe(stage);

  const visibility = new IntersectionObserver(([entry]) => {
    onScreen = entry?.isIntersecting ?? true;
    if (onScreen) wake();
  });
  visibility.observe(stage);
  document.addEventListener("visibilitychange", wake);

  const onContextLost = (event: Event) => {
    event.preventDefault();
    if (!disposed) options.onLost();
  };
  canvas.addEventListener("webglcontextlost", onContextLost);

  measure();
  wake();

  return {
    setScroll(progress) {
      if (options.still) return;
      scrollTarget = progress;
      lastActive = performance.now();
      wake();
    },
    setDark(dark) {
      nightTarget = dark ? 1 : 0;
      wake();
    },
    setPointer(x, y) {
      pointer.targetX = x;
      pointer.targetY = y;
    },
    drag(dx) {
      held = true;
      dragged += dx;
    },
    release() {
      held = false;
    },
    dispose() {
      disposed = true;
      if (frame !== 0) window.cancelAnimationFrame(frame);
      resize.disconnect();
      visibility.disconnect();
      document.removeEventListener("visibilitychange", wake);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}

/** x, y, size, phase, speed, warmth */
function scatterStars(count: number): Float32Array {
  const data = new Float32Array(count * STAR_STRIDE);
  for (let i = 0; i < count; i++) {
    const bright = i < count * 0.045;
    const size = bright ? 2.4 + Math.random() * 1.3 : 0.7 + Math.random() ** 3 * 1.2;
    data.set(
      [
        Math.random(),
        Math.random(),
        size,
        Math.random() * Math.PI * 2,
        0.5 + Math.random() * 1.7,
        Math.random() < 0.22 ? 0.6 + Math.random() * 0.4 : Math.random() * 0.25,
      ],
      i * STAR_STRIDE,
    );
  }
  return data;
}

function turnMatrix(longitude: number, latitude: number, roll: number): Float32Array {
  const [cl, sl] = [Math.cos(longitude), Math.sin(longitude)];
  const [cp, sp] = [Math.cos(latitude), Math.sin(latitude)];
  const [cr, sr] = [Math.cos(roll), Math.sin(roll)];
  const column = (x: number, y: number, z: number) => {
    const [x1, y1] = [x * cr - y * sr, x * sr + y * cr];
    const [y2, z2] = [y1 * cp + z * sp, z * cp - y1 * sp];
    return [x1 * cl + z2 * sl, y2, z2 * cl - x1 * sl];
  };
  return new Float32Array([...column(1, 0, 0), ...column(0, 1, 0), ...column(0, 0, 1)]);
}

/** The two axes of a tilted orbit. `rise` is its height / width on screen. */
function orbitAxes(radius: number, rise: number, node: number): [Vec3, Vec3] {
  const [c, s] = [Math.cos(node), Math.sin(node)];
  const depth = Math.sqrt(1 - rise * rise);
  const tall = Math.abs(rise);
  return [
    [radius * c, radius * s, 0],
    [-radius * s * tall, radius * c * tall, radius * depth * Math.sign(rise)],
  ];
}

/** Panels along the orbit, dish towards the Earth. */
function satellitePose(at: Vec3, heading: Vec3, rock: number): Float32Array {
  const ahead = normalize([heading[0], heading[1], heading[2] * 0.4]);
  const out = normalize([at[0], at[1], 0.35]);
  // The model is symmetrical, so it can fly backwards to keep the dish down
  const x: Vec3 = cross(ahead, out)[2] < 0 ? [-ahead[0], -ahead[1], -ahead[2]] : ahead;
  const facing = normalize(cross(x, out));
  const y0 = cross(facing, x);
  const [c, s] = [Math.cos(rock), Math.sin(rock)];
  const y: Vec3 = [y0[0] * c + facing[0] * s, y0[1] * c + facing[1] * s, y0[2] * c + facing[2] * s];
  const z = cross(x, y);
  return new Float32Array([...x, ...y, ...z]);
}
