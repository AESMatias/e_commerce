/**
 * GLSL for the hero scene. Positions are in CSS pixels (y up).
 * View space: planet radii from its centre, z towards the screen.
 */

export const starVertex = `#version 300 es
in vec2 aPosition;   // 0 to 1 across the stage
in vec4 aLook;       // size, phase, speed, warmth
uniform vec2 uView;
uniform vec2 uShift;
uniform float uTime;
uniform float uPixelRatio;
uniform float uOpacity;
out vec4 vColor;
out float vFlare;

void main() {
  float size = aLook.x;
  vec2 at = aPosition + uShift * size / uView;
  gl_Position = vec4(fract(at) * 2.0 - 1.0, 0.0, 1.0);

  float wave = sin(uTime * aLook.z + aLook.y) * sin(uTime * aLook.z * 0.43 + aLook.y * 2.7);
  float light = 0.62 + 0.38 * wave;
  vFlare = smoothstep(2.1, 2.7, size);
  gl_PointSize = size * uPixelRatio * mix(1.6, 7.0 + 2.5 * wave, vFlare);

  vec3 tint = mix(vec3(0.72, 0.84, 1.0), vec3(1.0, 0.88, 0.7), aLook.w);
  vColor = vec4(tint, light * uOpacity * mix(0.45 + 0.25 * size, 1.0, vFlare));
}`;

export const starFragment = `#version 300 es
precision mediump float;
in vec4 vColor;
in float vFlare;
out vec4 outColor;

void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = length(p);
  float dot_ = smoothstep(1.0, 0.25, r);
  float rays = max(0.0, 1.0 - abs(p.x) * 14.0) * (1.0 - abs(p.y)) + max(0.0, 1.0 - abs(p.y) * 14.0) * (1.0 - abs(p.x));
  float bright = exp(-r * r * 38.0) + 0.16 * exp(-r * r * 7.0) * (1.0 - r) + 0.4 * rays * (1.0 - r);
  float a = clamp(mix(dot_, bright, vFlare), 0.0, 1.0) * vColor.a;
  outColor = vec4(vColor.rgb * a, a * 0.6);
}`;

export const globeVertex = `#version 300 es
in vec2 aCorner;
uniform vec2 uView;
uniform vec2 uCenter;
uniform float uRadius;
out vec2 vPoint;

void main() {
  vPoint = aCorner * 1.6;
  gl_Position = vec4((uCenter + vPoint * uRadius) / uView * 2.0 - 1.0, 0.0, 1.0);
}`;

export const globeFragment = (relief: boolean) => `#version 300 es
precision highp float;
${relief ? "#define RELIEF" : ""}
in vec2 vPoint;
uniform mat3 uTurn;        // view space to the turned planet
uniform vec3 uSun;         // view space
uniform float uRadius;
uniform float uTime;
uniform float uNight;      // 0 in the light theme, 1 in the dark one
uniform vec3 uReady;       // how far each map has faded in
uniform sampler2D uDay;
uniform sampler2D uClouds;
uniform sampler2D uLights;
out vec4 outColor;

const float PI = 3.14159265;

// Two copies of the longitude to avoid the seam at the date line
vec2 mapAt(vec3 e) {
  float a = atan(e.x, e.z) / (2.0 * PI) + 0.5;
  float b = fract(a + 0.5) - 0.5;
  float u = fwidth(a) <= fwidth(b) + 0.0001 ? a : b;
  return vec2(u, 0.5 - asin(clamp(e.y, -1.0, 1.0)) / PI);
}

float hash(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

void main() {
  float r = length(vPoint);
  if (r > 1.6) {
    outColor = vec4(0.0);
    return;
  }
  vec2 away = vPoint / max(r, 0.0001);
  float pixel = 1.5 / uRadius;
  float disc = 1.0 - smoothstep(1.0 - pixel, 1.0, r);

  float rimLight = dot(vec3(away, 0.0), uSun);
  float rimDay = smoothstep(-0.35, 0.75, rimLight);

  // Atmosphere and sun
  vec3 color = vec3(0.0);
  float alpha = 0.0;
  float window = smoothstep(1.6, 1.12, r);
  float height = max(r - 1.0, 0.0);
  float thin = exp(-height * 46.0);
  float wide = exp(-height * 9.0);
  vec3 air = mix(vec3(0.16, 0.42, 1.0), vec3(0.55, 0.82, 1.0), thin);
  float glow = (thin * 0.62 + wide * 0.3) * mix(0.16 + 0.1 * (1.0 - uNight), 1.0, rimDay);
  color += air * glow * window;
  alpha += glow * window * 0.55;

  float behind = smoothstep(0.05, -0.5, uSun.z);
  if (behind > 0.0) {
    vec2 sunAt = normalize(uSun.xy);
    vec2 d = vPoint - sunAt * 1.004;
    float along = dot(d, vec2(-sunAt.y, sunAt.x));
    float across = dot(d, sunAt);
    float q = length(d);
    float breathe = 1.0 + 0.05 * sin(uTime * 0.9);
    float core = exp(-q * q * 900.0) * 1.6 + 0.022 / (q + 0.022) * exp(-q * 3.4);
    float smear = exp(-abs(r - 1.0) * 120.0) * exp(-along * along * 9.0) * 0.9;
    float streak = exp(-abs(d.y) * 190.0) * exp(-abs(d.x) * 4.2) * 0.5;
    vec3 fire = vec3(1.0, 0.86, 0.66) * core * breathe + vec3(1.0, 0.68, 0.4) * smear + vec3(0.7, 0.85, 1.0) * streak;
    float inFront = mix(0.35, 1.0, smoothstep(-0.12, 0.0, across));
    color += fire * behind * inFront * window;
    alpha += (core * 0.6 + smear * 0.5) * behind * inFront * window;
  }

  if (disc > 0.0) {
    float z = sqrt(max(1.0 - r * r, 0.0004));
    vec3 n = vec3(vPoint, z);
    vec3 e = uTurn * n;
    vec2 uv = mapAt(e);
    vec3 sunHere = uTurn * uSun;

    // Sun direction on the map, for relief and cloud shadows
    vec3 east = normalize(vec3(e.z, 0.0, -e.x) + vec3(0.00001, 0.0, 0.0));
    vec3 north = cross(e, east);
    vec2 toSun = vec2(dot(sunHere, east) / max(sqrt(1.0 - e.y * e.y), 0.25) * 0.5, -dot(sunHere, north)) / PI;

    vec3 ground = texture(uDay, uv).rgb;
    float water = smoothstep(0.02, 0.14, ground.b - ground.r);
    vec2 drift = vec2(uTime * 0.00055, 0.0);
    float cloud = texture(uClouds, uv + drift).r * uReady.y;
    float shadow = 0.0;
#ifdef RELIEF
    shadow = texture(uClouds, uv + drift + toSun * 0.018).r * uReady.y * (1.0 - cloud);
    float slope = dot(ground - texture(uDay, uv + toSun * 0.006).rgb, vec3(0.6));
    ground *= 1.0 + clamp(slope * 2.2, -0.35, 0.45) * (1.0 - water);
#endif
    ground = mix(vec3(dot(ground, vec3(0.3, 0.59, 0.11))), ground, 1.28);
    ground = mix(max(ground, 0.0) * 1.22, ground * 1.05 + vec3(0.004, 0.04, 0.115), water);

    float facing = dot(n, uSun);
    float day = smoothstep(-0.1, 0.32, facing);
    float dusk = smoothstep(-0.16, 0.03, facing) * (1.0 - smoothstep(0.03, 0.34, facing));
    vec3 sunlight = mix(vec3(1.0, 0.56, 0.3), vec3(1.0, 0.985, 0.95), smoothstep(0.0, 0.4, facing));

    // Reflection on the sea
    vec3 halfway = normalize(uSun + vec3(0.0, 0.0, 1.0));
    float gleam = pow(max(dot(n, halfway), 0.0), 38.0) * water * (1.0 - cloud * 0.9) * smoothstep(-0.2, 0.3, uSun.z);

    vec3 lit = ground * (1.0 - shadow * 0.5);
    lit += vec3(1.0, 0.92, 0.78) * gleam * 0.5;
    lit = mix(lit, vec3(0.95, 0.97, 1.0), cloud * 0.9);
    lit *= sunlight * (0.2 + 0.92 * max(facing, 0.0)) * day;

    // Night side
    vec3 dark = (ground * 0.1 + vec3(0.004, 0.012, 0.034)) * (1.0 + uNight * 0.7);
    dark = mix(dark, vec3(0.05, 0.075, 0.13), cloud * 0.55);
    float city = texture(uLights, uv).r * uReady.z;
    city *= 0.93 + 0.07 * sin(uTime * 2.3 + uv.x * 900.0 + uv.y * 700.0);
    vec3 lamps = mix(vec3(1.0, 0.55, 0.2), vec3(1.0, 0.9, 0.7), city) * (city * 1.5 + city * city * 1.1);
    dark += lamps * (1.0 - cloud * 0.72) * (0.72 + 0.28 * uNight);

    // Aurora
    float latitude = 0.5 - uv.y;
    float wander = 0.012 * sin(uv.x * 37.7 + uTime * 0.21) + 0.007 * sin(uv.x * 94.2 - uTime * 0.33);
    float band = latitude - 0.352 - wander;
    float curtain = exp(-band * band * 9000.0) + 0.45 * smoothstep(0.0, 0.01, band) * exp(-max(band, 0.0) * 42.0);
    float folds = 0.55 + 0.45 * sin(uv.x * 301.6 + sin(uv.x * 62.8 + uTime * 0.5) * 3.0 + uTime * 0.7);
    float patches = smoothstep(-0.3, 0.8, sin(uv.x * 18.85 - uTime * 0.12));
    dark += mix(vec3(0.1, 0.95, 0.5), vec3(0.42, 0.3, 0.95), smoothstep(0.0, 0.05, band)) * curtain * folds * patches * 0.62;

    vec3 surface = mix(dark, lit, day);
    surface += vec3(1.0, 0.4, 0.16) * dusk * (0.05 + 0.2 * cloud);

    float edge = pow(1.0 - z, 2.6);
    vec3 haze = mix(vec3(0.1, 0.3, 0.85), vec3(0.45, 0.74, 1.0), edge);
    surface += haze * (edge * 0.6 + 0.02) * mix(0.1, 1.0, smoothstep(-0.2, 0.55, facing));

    surface += color * 0.75 * (1.0 - smoothstep(0.0, 0.5, 1.0 - r));

    // Compress highlights, snow and clouds were burning out
    surface = mix(surface, 0.62 + 0.38 * (1.0 - exp(-(surface - 0.62) / 0.38)), step(0.62, surface));

    color = mix(color, surface, disc);
    alpha = mix(alpha, 1.0, disc);
  }

  color += (hash(gl_FragCoord.xy) - 0.5) / 160.0 * step(0.004, alpha);
  color *= uReady.x;
  alpha *= uReady.x;
  outColor = vec4(max(color, 0.0), clamp(alpha, 0.0, 1.0));
}`;

// Satellite trails and shooting stars
export const trailVertex = `#version 300 es
in vec2 aStrip;      // 0 at the tail to 1 at the head, and -1 or 1 for the side
uniform vec2 uView;
uniform vec2 uCenter;
uniform float uRadius;
uniform vec3 uAxisA;
uniform vec3 uAxisB;
uniform vec2 uArc;   // angle at the head, length of the arc
uniform float uWidth;
out float vAlong;
out float vSide;
out vec3 vPoint;

vec3 onOrbit(float angle) {
  return uAxisA * cos(angle) + uAxisB * sin(angle);
}

void main() {
  float angle = uArc.x - (1.0 - aStrip.x) * uArc.y;
  vec3 here = onOrbit(angle);
  vec2 ahead = onOrbit(angle + 0.01 * sign(uArc.y)).xy - here.xy;
  vec2 side = normalize(vec2(-ahead.y, ahead.x) + vec2(0.000001, 0.0));
  vAlong = aStrip.x;
  vSide = aStrip.y;
  vPoint = here;
  vec2 at = uCenter + here.xy * uRadius + side * aStrip.y * uWidth * (0.25 + 0.75 * aStrip.x);
  gl_Position = vec4(at / uView * 2.0 - 1.0, 0.0, 1.0);
}`;

export const trailFragment = `#version 300 es
precision mediump float;
in float vAlong;
in float vSide;
in vec3 vPoint;
uniform vec4 uColor;
out vec4 outColor;

void main() {
  float hidden = vPoint.z < 0.0 ? smoothstep(1.03, 0.995, length(vPoint.xy)) : 0.0;
  float a = uColor.a * vAlong * vAlong * (1.0 - vSide * vSide) * (1.0 - hidden);
  outColor = vec4(uColor.rgb * a, a * 0.5);
}`;

// Each satellite is drawn large into its own cell of a texture, then scaled
// down on the page. That is what keeps such small shapes sharp.
export const satelliteVertex = `#version 300 es
in vec3 aPosition;
in vec3 aNormal;
in vec3 aSurface;    // u, v, material
uniform mat3 uPose;
uniform float uReach;
out vec3 vNormal;
out vec3 vSurface;
out vec3 vLocal;
out float vDepth;

void main() {
  vec3 turned = uPose * aPosition;
  vNormal = uPose * aNormal;
  vSurface = aSurface;
  vLocal = aPosition;
  vDepth = turned.z;
  gl_Position = vec4(turned.xy * (1.0 + turned.z * 0.1) / uReach, -turned.z * 0.4, 1.0);
}`;

export const satelliteFragment = `#version 300 es
precision highp float;
in vec3 vNormal;
in vec3 vSurface;
in vec3 vLocal;
in float vDepth;
uniform vec3 uSun;
uniform vec3 uEarth;   // direction to the planet
uniform float uBlink;
out vec4 outColor;

void main() {
  vec3 n = normalize(vNormal);
  if (n.z < 0.0) n = -n;
  float material = vSurface.z;

  // crumpled foil
  if (material > 0.5 && material < 1.5) {
    vec3 q = vLocal * 34.0;
    n = normalize(n + 0.3 * vec3(sin(q.y * 1.3 + sin(q.x * 1.7)), sin(q.x + q.z * 1.6 + sin(q.y)), 0.0));
  }

  // A soft light from the front, or they go black when the sun is behind
  float sun = max(max(dot(n, uSun), 0.0), 0.85 * max(dot(n, vec3(-0.41, 0.5, 0.76)), 0.0));
  float bounce = 0.5 + 0.5 * dot(n, uEarth);
  vec3 halfway = normalize(mix(uSun, vec3(-0.41, 0.5, 0.76), 0.5) + vec3(0.0, 0.0, 1.0));
  float shine = max(dot(n, halfway), 0.0);
  vec3 earthLight = vec3(0.45, 0.68, 1.0) * bounce;

  vec3 color;
  if (material < 0.5) {
    vec2 cell = abs(fract(vSurface.xy) - 0.5);
    vec2 edge = min(vSurface.xy, vec2(2.0, 4.0) - vSurface.xy);
    float line = smoothstep(0.43, 0.47, max(cell.x, cell.y));
    float frame = 1.0 - smoothstep(0.08, 0.13, min(edge.x, edge.y));
    float sheen = 0.5 + 0.5 * sin(abs(vLocal.x) * 1.6 + vLocal.y * 3.0 + n.x * 2.0 + n.y * 2.0);
    vec3 glass = mix(vec3(0.04, 0.13, 0.42), vec3(0.14, 0.38, 0.92), sheen);
    glass *= 0.75 + 0.6 * sun;
    glass += vec3(0.6, 0.8, 1.0) * pow(shine, 30.0) * 0.2;
    color = mix(glass, vec3(0.38, 0.55, 0.9), line * 0.45);
    color = mix(color, vec3(0.8, 0.86, 0.95) * (0.6 + 0.4 * sun), frame);
  } else if (material < 1.5) {
    color = vec3(1.0, 0.68, 0.24) * (0.34 + 0.95 * sun) + earthLight * 0.13;
    color += vec3(1.0, 0.88, 0.6) * pow(shine, 14.0) * 0.6;
  } else if (material < 2.5) {
    color = vec3(0.95, 0.97, 1.0) * (0.46 + 0.62 * sun) + earthLight * 0.16;
  } else if (material < 3.5) {
    color = vec3(0.66, 0.71, 0.8) * (0.4 + 0.7 * sun) + pow(shine, 20.0) * 0.4;
  } else {
    color = mix(vec3(0.45, 0.08, 0.08), vec3(1.0, 0.42, 0.34), uBlink);
  }
  color *= 0.9 + 0.12 * clamp(vDepth * 2.0, -1.0, 1.0);
  outColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}`;

export const spriteVertex = `#version 300 es
in vec2 aCorner;
uniform vec2 uView;
uniform vec2 uCenter;
uniform float uRadius;
uniform vec3 uAt;    // view space
uniform float uSize; // CSS pixels
uniform vec4 uCell;  // x, y, width and height in the texture
out vec2 vUv;
out vec3 vPoint;

void main() {
  vec2 offset = aCorner * uSize;
  vUv = uCell.xy + (aCorner * 0.5 + 0.5) * uCell.zw;
  vPoint = vec3(uAt.xy + offset / uRadius, uAt.z);
  gl_Position = vec4((uCenter + uAt.xy * uRadius + offset) / uView * 2.0 - 1.0, 0.0, 1.0);
}`;

export const spriteFragment = `#version 300 es
precision highp float;
in vec2 vUv;
in vec3 vPoint;
uniform sampler2D uImage;
uniform float uOpacity;
out vec4 outColor;

void main() {
  float hidden = vPoint.z < 0.0 ? smoothstep(1.006, 1.0, length(vPoint.xy)) : 0.0;
  outColor = texture(uImage, vUv, -0.4) * uOpacity * (1.0 - hidden);
}`;

export const copyVertex = `#version 300 es
in vec2 aCorner;
out vec2 vUv;

void main() {
  vUv = aCorner * 0.5 + 0.5;
  gl_Position = vec4(aCorner, 0.0, 1.0);
}`;

export const copyFragment = `#version 300 es
precision mediump float;
in vec2 vUv;
uniform sampler2D uImage;
out vec4 outColor;

void main() {
  outColor = texture(uImage, vUv);
}`;
