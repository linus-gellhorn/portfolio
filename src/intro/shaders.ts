/** Half extents of a cloud's bounding box, in its own space. */
export const CLOUD_BOX = [1, 0.6, 0.6] as const;
export const PUFF_COUNT = 16;

const box = `const vec3 BOX = vec3(${CLOUD_BOX.map((n) => n.toFixed(3)).join(", ")});`;

/** Draws a quad covering uRect (x0, y0, x1, y1 in clip space). */
export const quadVertex = `#version 300 es
uniform vec4 uRect;
out vec2 vNdc;
void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vNdc = mix(uRect.xy, uRect.zw, corner);
  gl_Position = vec4(vNdc, 0.0, 1.0);
}`;

const worley = `
vec3 hash3(vec3 p) {
  uvec3 q = uvec3(ivec3(p) + 4096) * uvec3(1597334673u, 3812015801u, 2798796415u);
  uint n = q.x ^ q.y ^ q.z;
  return vec3(n * uvec3(1597334673u, 3812015801u, 2798796415u)) / 4294967295.0;
}

// Rounded bumps: 1 in the middle of a cell, 0 at its creases. Tiles every
// "period" cells.
float billow(vec3 p, float period) {
  vec3 cell = floor(p);
  vec3 f = p - cell;
  float nearest = 1.0;
  for (int z = -1; z <= 1; z++)
  for (int y = -1; y <= 1; y++)
  for (int x = -1; x <= 1; x++) {
    vec3 o = vec3(x, y, z);
    vec3 d = o + hash3(mod(cell + o, period)) - f;
    nearest = min(nearest, dot(d, d));
  }
  return 1.0 - sqrt(nearest);
}`;

/** Small tiling noise that adds fine texture to cloud edges. */
export const noiseFragment = `#version 300 es
precision highp float;
precision highp int;
in vec2 vNdc;
uniform float uSlice;
out vec4 color;
${worley}
void main() {
  vec3 p = vec3(vNdc * 0.5 + 0.5, uSlice);
  float n = billow(p * 4.0, 4.0) * 0.6 + billow(p * 8.0, 8.0) * 0.4;
  color = vec4(n, 0.0, 0.0, 1.0);
}`;

/** One slice of a cloud's shape: a pile of spheres with billowy surfaces. */
export const shapeFragment = `#version 300 es
precision highp float;
precision highp int;
in vec2 vNdc;
uniform float uSlice;
uniform float uSeed;
uniform vec4 uPuffs[${PUFF_COUNT}];
out vec4 color;
${box}
${worley}
float smin(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}
void main() {
  vec3 p = vec3(vNdc, uSlice * 2.0 - 1.0) * BOX;
  float d = 1e3;
  for (int i = 0; i < ${PUFF_COUNT}; i++) {
    d = smin(d, length(p - uPuffs[i].xyz) - uPuffs[i].w, 0.07);
  }
  vec3 q = p + uSeed * 7.0 + 20.0;
  d -= (billow(q * 4.5, 512.0) - 0.45) * 0.17;
  d -= (billow(q * 10.0, 512.0) - 0.45) * 0.07;

  // Flatten the underside, the way fair-weather clouds sit.
  float floorPlane = -(p.y + 0.3 + 0.04 * billow(q * 3.0, 512.0));
  d = -smin(-d, -floorPlane, 0.14);

  // Never touch the box walls, or they would show as hard cuts.
  vec3 wall = BOX - abs(p);
  d = max(d, 0.07 - min(wall.x, min(wall.y, wall.z)));
  color = vec4(clamp(0.5 - d / 0.2, 0.0, 1.0), 0.0, 0.0, 1.0);
}`;

/** One slice of the finished cloud: shape in r, sunlight received in g. */
export const lightFragment = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 vNdc;
uniform float uSlice;
uniform sampler3D uShape;
out vec4 color;
${box}
void main() {
  vec3 uvw = vec3(vNdc * 0.5 + 0.5, uSlice);
  vec3 stepUv = normalize(vec3(0.42, 0.78, 0.5)) * 0.035 / (2.0 * BOX);
  float blocked = 0.0;
  vec3 s = uvw;
  for (int i = 0; i < 14; i++) {
    s += stepUv;
    if (any(lessThan(s, vec3(0.0))) || any(greaterThan(s, vec3(1.0)))) break;
    blocked += smoothstep(0.35, 0.8, texture(uShape, s).r);
  }
  // Shade each puff as a rounded form, not just the cloud as a whole.
  vec3 wide = stepUv * 2.2;
  float facing = texture(uShape, uvw - wide).r - texture(uShape, uvw + wide).r;
  float light = exp(-blocked * 0.24) * (0.62 + 0.38 * facing);
  color = vec4(texture(uShape, uvw).r, light, 0.0, 1.0);
}`;

/** Marches one baked cloud. Output is premultiplied. */
export const cloudFragment = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 vNdc;
uniform vec2 uTan;
uniform vec3 uOrigin;   // camera, in cloud space
uniform float uFlip;
uniform float uHaze;
uniform float uTime;
uniform sampler3D uCloud;
uniform sampler3D uNoise;
out vec4 color;
${box}
const int STEPS = 34;
void main() {
  vec3 dir = normalize(vec3(vNdc * uTan, -1.0));
  dir.x *= uFlip;
  vec3 inv = 1.0 / dir;
  vec3 a = (-BOX - uOrigin) * inv;
  vec3 b = (BOX - uOrigin) * inv;
  vec3 lo = min(a, b);
  vec3 hi = max(a, b);
  float t0 = max(max(lo.x, max(lo.y, lo.z)), 0.0);
  float t1 = min(hi.x, min(hi.y, hi.z));
  if (t0 >= t1) discard;

  float dt = (t1 - t0) / float(STEPS);
  float dither = fract(52.9829189 *
    fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float t = t0 + dt * dither;
  float clear = 1.0;
  float light = 0.0;

  for (int i = 0; i < STEPS; i++, t += dt) {
    vec3 p = uOrigin + dir * t;
    vec2 c = texture(uCloud, p / (2.0 * BOX) + 0.5).rg;
    if (c.r < 0.2) continue;
    float grain = texture(uNoise, p * 1.7 + vec3(uTime * 0.012, 0.0, 0.0)).r;
    float density = smoothstep(0.36, 0.72, c.r + (grain - 0.5) * 0.3);
    // Thin out right in front of the lens so flying through is misty.
    density *= smoothstep(0.0, 0.9, t);
    float absorbed = clear * (1.0 - exp(-density * dt * 26.0));
    // Mist right in front of the lens is evenly bright, not blotchy.
    float sun = mix(0.8, c.g, smoothstep(0.1, 1.4, t));
    light += absorbed * (sun + (grain - 0.5) * 0.12 + p.y * 0.22);
    clear -= absorbed;
    if (clear < 0.02) break;
  }

  float alpha = 1.0 - clear;
  if (alpha < 0.004) discard;
  float lit = smoothstep(0.02, 0.92, light / alpha);
  vec3 tint = mix(vec3(0.56, 0.72, 0.89), vec3(0.84, 0.92, 0.985), smoothstep(0.0, 0.5, lit));
  tint = mix(tint, vec3(1.0, 0.998, 0.985), smoothstep(0.4, 0.95, lit));
  tint = mix(tint, vec3(0.62, 0.82, 0.95), uHaze);
  color = vec4(tint, 1.0) * alpha;
}`;

/** Sky, far clouds, lettering, near clouds. */
export const compositeFragment = `#version 300 es
precision highp float;
in vec2 vNdc;
uniform vec2 uTan;
uniform vec3 uCamera;
uniform vec2 uTexel;
uniform float uPixel;     // one screen pixel, in world units at distance 1
uniform float uFlatten;   // 0: open sky, 1: the page's plain blue
uniform float uClearing;  // half width kept free of clouds on landing
uniform float uTitleAlpha;
uniform vec4 uTitleSize;  // half size in the world, then world depth
uniform vec4 uDetail;     // close-up's area within the title (uv)
uniform sampler2D uTitle;
uniform sampler2D uTitleDetail;
uniform sampler2D uFar;
uniform sampler2D uNear;
out vec4 color;

const vec3 PAGE = vec3(93.0, 165.0, 213.0) / 255.0;
const int LAYERS = 10;

vec4 soften(sampler2D map, vec2 uv) {
  vec2 o = uTexel * 0.75;
  return 0.25 * (
    texture(map, uv + vec2(o.x, o.y * 0.4)) +
    texture(map, uv + vec2(-o.x * 0.4, o.y)) +
    texture(map, uv + vec2(-o.x, -o.y * 0.4)) +
    texture(map, uv + vec2(o.x * 0.4, -o.y)));
}

// Coverage in x, yellowness in y. Everything faces the camera squarely, so
// mip levels and edge sharpness follow from the distance alone.
vec2 title(float depth) {
  vec2 world = uCamera.xy + vNdc * uTan * depth;
  vec2 uv = world / uTitleSize.xy * vec2(0.5, -0.5) + 0.5;
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) {
    return vec2(0.0);
  }
  float pixel = uPixel * depth / uTitleSize.x * 0.5;
  vec2 close = (uv - uDetail.xy) / uDetail.zw;
  vec2 edge = min(close, 1.0 - close);
  float texels;
  vec4 s;
  if (min(edge.x, edge.y) > 0.01) {
    texels = pixel / uDetail.z * float(textureSize(uTitleDetail, 0).x);
    s = textureLod(uTitleDetail, close, log2(max(texels, 1.0)));
  } else {
    texels = pixel * float(textureSize(uTitle, 0).x);
    s = textureLod(uTitle, uv, log2(max(texels, 1.0)));
  }
  float sharpen = clamp(1.0 / texels, 1.0, 40.0);
  return clamp((s.ar - 0.5) * sharpen + 0.5, 0.0, 1.0);
}

void main() {
  vec2 uv = vNdc * 0.5 + 0.5;
  float height = uv.y;
  vec3 sky = mix(vec3(0.70, 0.87, 0.96), PAGE, smoothstep(-0.05, 0.85, height));
  // Settle the bottom edge into the page colour so there is no seam.
  float settle = uFlatten;
  sky = mix(sky, PAGE, settle);
  // Leave clouds only at the sides, clear of the text and the bottom edge.
  float beside = smoothstep(uClearing, uClearing + 0.3, abs(vNdc.x));
  float keep = mix(1.0, beside * smoothstep(0.0, 0.25, height), settle);

  vec4 far = soften(uFar, uv) * keep;
  vec4 near = soften(uNear, uv) * keep;
  vec3 c = sky * (1.0 - far.a) + far.rgb;

  if (uTitleAlpha > 0.0 && near.a < 0.995) {
    // The painted face, then solid black sides wherever it leaves a gap.
    vec2 face = uCamera.z > 0.012 ? title(uCamera.z) : vec2(0.0);
    float side = face.x;
    for (int i = 1; i <= LAYERS && side < 0.995; i++) {
      float depth = uCamera.z + uTitleSize.z * float(i) / float(LAYERS);
      if (depth > 0.012) side = max(side, title(depth).x);
    }
    c = mix(c, vec3(0.0), side * uTitleAlpha);
    c = mix(c, vec3(1.0, 0.871, 0.0) * face.y, face.x * uTitleAlpha);
  }

  c = c * (1.0 - near.a) + near.rgb;

  // A little noise hides banding in the sky.
  float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  color = vec4(c + (n - 0.5) / 255.0 * (1.0 - settle), 1.0);
}`;
