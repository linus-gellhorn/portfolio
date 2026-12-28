import {
  cloudsAt,
  createPuffs,
  DETAIL,
  LOGO,
  smooth,
  TITLE,
  type Camera,
  type Cloud,
  type View,
} from "./scene";
import {
  CLOUD_BOX,
  cloudFragment,
  compositeFragment,
  lightFragment,
  noiseFragment,
  quadVertex,
  shapeFragment,
} from "./shaders";

const SHAPES = 3;
const FULL_SCREEN = [-1, -1, 1, 1] as const;

export interface Frame {
  view: View;
  camera: Camera;
  /** 0: clouds cover the name, 1: they have parted. */
  parted: number;
  /** 0: open sky, 1: plain page blue. */
  flatten: number;
  /** Half width (0 to 1) kept free of clouds once flattened. */
  clearing: number;
  time: number;
}

type Program = {
  handle: WebGLProgram;
  at: (name: string) => WebGLUniformLocation | null;
};

function createProgram(gl: WebGL2RenderingContext, fragment: string): Program {
  const handle = gl.createProgram()!;
  for (const [type, source] of [
    [gl.VERTEX_SHADER, quadVertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(handle, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(handle);
  if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) {
    const logs = gl.getAttachedShaders(handle)?.map(gl.getShaderInfoLog, gl);
    throw new Error(`Intro shader failed: ${logs?.join("\n")}`);
  }
  const locations = new Map<string, WebGLUniformLocation | null>();
  return {
    handle,
    at(name) {
      if (!locations.has(name)) {
        locations.set(name, gl.getUniformLocation(handle, name));
      }
      return locations.get(name)!;
    },
  };
}

/** Rasterises part of the logo (in artwork units) at the given width. */
async function rasterise(
  svg: string,
  area: { x: number; y: number; width: number; height: number },
  width: number
) {
  const height = Math.round((width * area.height) / area.width);
  const sized = svg.replace(
    /viewBox="[^"]*" width="[^"]*" height="[^"]*"/,
    `viewBox="${area.x} ${area.y} ${area.width} ${area.height}" width="${width}" height="${height}"`
  );
  const url = URL.createObjectURL(new Blob([sized], { type: "image/svg+xml" }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d")!.drawImage(image, 0, 0, width, height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Throws if WebGL2 is unavailable, so callers can fall back to an image. */
export async function createRenderer(
  canvas: HTMLCanvasElement,
  logo: string,
  compact: boolean
) {
  const [wide, detail] = await Promise.all([
    rasterise(logo, { x: 0, y: 0, ...LOGO }, compact ? 2048 : 4096),
    rasterise(
      logo,
      { x: DETAIL.x, y: DETAIL.y, width: DETAIL.size, height: DETAIL.size },
      compact ? 1024 : 2048
    ),
  ]);

  const context = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    powerPreference: "high-performance",
  });
  if (!context) throw new Error("WebGL2 is not available");
  const gl = context;

  gl.bindVertexArray(gl.createVertexArray());

  const bind = (unit: number, target: number, texture: WebGLTexture | null) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(target, texture);
  };
  const draw = (program: Program, rect: readonly number[] = FULL_SCREEN) => {
    gl.uniform4fv(program.at("uRect"), rect as number[]);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };

  // --- Bake the clouds -----------------------------------------------------

  const framebuffer = gl.createFramebuffer();

  function bakeVolume(
    program: Program,
    [width, height, depth]: [number, number, number],
    wrap: number,
    setup?: () => void
  ) {
    const texture = gl.createTexture()!;
    bind(1, gl.TEXTURE_3D, texture);
    gl.texStorage3D(gl.TEXTURE_3D, 1, gl.RG8, width, height, depth);
    for (const [key, value] of [
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
      [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, wrap],
      [gl.TEXTURE_WRAP_T, wrap],
      [gl.TEXTURE_WRAP_R, wrap],
    ]) {
      gl.texParameteri(gl.TEXTURE_3D, key, value);
    }
    bind(1, gl.TEXTURE_3D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.viewport(0, 0, width, height);
    gl.useProgram(program.handle);
    setup?.();
    for (let slice = 0; slice < depth; slice++) {
      gl.framebufferTextureLayer(
        gl.FRAMEBUFFER,
        gl.COLOR_ATTACHMENT0,
        texture,
        0,
        slice
      );
      gl.uniform1f(program.at("uSlice"), (slice + 0.5) / depth);
      draw(program);
    }
    return texture;
  }

  const noiseProgram = createProgram(gl, noiseFragment);
  const shapeProgram = createProgram(gl, shapeFragment);
  const lightProgram = createProgram(gl, lightFragment);
  const noise = bakeVolume(noiseProgram, [32, 32, 32], gl.REPEAT);
  const size: [number, number, number] = compact
    ? [112, 68, 68]
    : [160, 96, 96];
  const volumes = Array.from({ length: SHAPES }, (_, seed) => {
    const shape = bakeVolume(shapeProgram, size, gl.CLAMP_TO_EDGE, () => {
      gl.uniform1f(shapeProgram.at("uSeed"), seed);
      gl.uniform4fv(shapeProgram.at("uPuffs"), createPuffs(seed + 1));
    });
    const lit = bakeVolume(lightProgram, size, gl.CLAMP_TO_EDGE, () => {
      bind(0, gl.TEXTURE_3D, shape);
      gl.uniform1i(lightProgram.at("uShape"), 0);
    });
    gl.deleteTexture(shape);
    return lit;
  });
  for (const { handle } of [noiseProgram, shapeProgram, lightProgram]) {
    gl.deleteProgram(handle);
  }
  gl.deleteFramebuffer(framebuffer);

  // --- Lettering -----------------------------------------------------------

  const [titleTexture, detailTexture] = [wide, detail].map((source) => {
    const texture = gl.createTexture()!;
    bind(0, gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA8,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      source
    );
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(
      gl.TEXTURE_2D,
      gl.TEXTURE_MIN_FILTER,
      gl.LINEAR_MIPMAP_LINEAR
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return texture;
  });

  // --- Cloud layers: drawn small and soft, then scaled up ------------------

  const createLayer = () => ({
    texture: gl.createTexture()!,
    framebuffer: gl.createFramebuffer()!,
  });
  const far = createLayer();
  const near = createLayer();
  let layerWidth = 0;
  let layerHeight = 0;

  function resizeLayers(width: number, height: number) {
    if (width === layerWidth && height === layerHeight) return;
    layerWidth = width;
    layerHeight = height;
    for (const layer of [far, near]) {
      bind(0, gl.TEXTURE_2D, layer.texture);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA8,
        width,
        height,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        null
      );
      for (const [key, value] of [
        [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
        [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
        [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
        [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
      ]) {
        gl.texParameteri(gl.TEXTURE_2D, key, value);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer);
      gl.framebufferTexture2D(
        gl.FRAMEBUFFER,
        gl.COLOR_ATTACHMENT0,
        gl.TEXTURE_2D,
        layer.texture,
        0
      );
    }
  }

  const cloudProgram = createProgram(gl, cloudFragment);
  const compositeProgram = createProgram(gl, compositeFragment);

  /** Screen area a cloud covers, or null if it is out of sight. */
  function boundsOf(cloud: Cloud, camera: Camera, view: View) {
    const [hx, hy, hz] = CLOUD_BOX.map((n) => n * cloud.scale);
    const front = camera.z - cloud.z - hz;
    const back = camera.z - cloud.z + hz;
    if (back <= 0.01) return null;
    if (front <= 0.05) return FULL_SCREEN;
    const x = cloud.x - camera.x;
    const y = cloud.y - camera.y;
    const edge = (centre: number, half: number, tan: number) => {
      const values = [centre - half, centre + half].flatMap((n) => [
        n / (front * tan),
        n / (back * tan),
      ]);
      return [
        Math.max(Math.min(...values), -1),
        Math.min(Math.max(...values), 1),
      ];
    };
    const [x0, x1] = edge(x, hx, view.tanX);
    const [y0, y1] = edge(y, hy, view.tanY);
    return x0 < x1 && y0 < y1 ? [x0, y0, x1, y1] : null;
  }

  function drawClouds(
    layer: typeof far,
    clouds: Cloud[],
    { view, camera, time }: Frame
  ) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    for (const cloud of clouds) {
      const bounds = boundsOf(cloud, camera, view);
      if (!bounds) continue;
      bind(0, gl.TEXTURE_3D, volumes[cloud.shape]);
      gl.uniform3f(
        cloudProgram.at("uOrigin"),
        ((camera.x - cloud.x) / cloud.scale) * cloud.flip,
        (camera.y - cloud.y) / cloud.scale,
        (camera.z - cloud.z) / cloud.scale
      );
      gl.uniform1f(cloudProgram.at("uFlip"), cloud.flip);
      gl.uniform1f(cloudProgram.at("uHaze"), cloud.haze);
      gl.uniform1f(cloudProgram.at("uTime"), time);
      draw(cloudProgram, bounds);
    }
  }

  return {
    /** quality scales the cloud layers only; the lettering stays sharp. */
    resize(width: number, height: number, quality: number) {
      const ratio = Math.min(window.devicePixelRatio, 2);
      const w = Math.round(width * ratio);
      const h = Math.round(height * ratio);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const fit = Math.min(1, Math.sqrt(600_000 / (width * height)));
      resizeLayers(
        Math.max(1, Math.round(width * fit * quality)),
        Math.max(1, Math.round(height * fit * quality))
      );
    },

    render(frame: Frame) {
      const { view, camera } = frame;
      const clouds = cloudsAt(view, frame.parted, frame.time);

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.viewport(0, 0, layerWidth, layerHeight);
      gl.useProgram(cloudProgram.handle);
      gl.uniform2f(cloudProgram.at("uTan"), view.tanX, view.tanY);
      gl.uniform1i(cloudProgram.at("uCloud"), 0);
      gl.uniform1i(cloudProgram.at("uNoise"), 1);
      bind(1, gl.TEXTURE_3D, noise);
      const isNear = (cloud: Cloud) => cloud.inFront;
      const isFar = (cloud: Cloud) => !cloud.inFront;
      drawClouds(far, clouds.filter(isFar), frame);
      drawClouds(near, clouds.filter(isNear), frame);

      gl.disable(gl.BLEND);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      const p = compositeProgram;
      gl.useProgram(p.handle);
      [titleTexture, detailTexture, far.texture, near.texture].forEach(
        (texture, unit) => bind(unit + 2, gl.TEXTURE_2D, texture)
      );
      gl.uniform1i(p.at("uTitle"), 2);
      gl.uniform1i(p.at("uTitleDetail"), 3);
      gl.uniform1i(p.at("uFar"), 4);
      gl.uniform1i(p.at("uNear"), 5);
      gl.uniform2f(p.at("uTan"), view.tanX, view.tanY);
      gl.uniform3f(p.at("uCamera"), camera.x, camera.y, camera.z);
      gl.uniform2f(p.at("uTexel"), 1 / layerWidth, 1 / layerHeight);
      gl.uniform1f(p.at("uPixel"), (2 * view.tanX) / canvas.width);
      gl.uniform1f(p.at("uFlatten"), frame.flatten);
      gl.uniform1f(p.at("uClearing"), frame.clearing);
      gl.uniform1f(
        p.at("uTitleAlpha"),
        smooth(0.03, 0.06, camera.z + TITLE.depth)
      );
      gl.uniform4f(
        p.at("uTitleSize"),
        TITLE.halfWidth,
        TITLE.halfHeight,
        TITLE.depth,
        0
      );
      gl.uniform4f(
        p.at("uDetail"),
        DETAIL.x / LOGO.width,
        DETAIL.y / LOGO.height,
        DETAIL.size / LOGO.width,
        DETAIL.size / LOGO.height
      );
      draw(p);
    },

    dispose() {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}

export type Renderer = Awaited<ReturnType<typeof createRenderer>>;
