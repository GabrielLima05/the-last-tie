import {
  BufferAttribute, BufferGeometry, DataTexture, FloatType, Group, Mesh, MeshLambertMaterial,
  NearestFilter, RGFormat, ShaderMaterial, Vector2, Vector3, Vector4,
} from 'three';
import { PLAYER_START, WORLD, ZONES } from '../core/Config';
import { clamp, fbm, lerp, smoothstep } from '../core/MathUtils';
import { FOG_GLSL, withWorld, type WorldUniforms } from './Shading';

const N = WORLD.GRID + 1;
const CELL = WORLD.SIZE / WORLD.GRID;
const HALF = WORLD.SIZE / 2;
const CHUNKS = 6;

/** Trilhas de terra: do início e de cada zona até o altar. */
const TRAILS: readonly Vector4[] = [
  new Vector4(0, 0, PLAYER_START.x, PLAYER_START.z),
  ...ZONES.map((z) => new Vector4(0, 0, z.x, z.z)),
];

/** Leitura da altura na GPU com a mesma triangulação usada pela física. */
export const HEIGHT_GLSL = /* glsl */ `
uniform highp sampler2D uHeight;
vec2 terrainAt(vec2 p) {
  vec2 g = clamp((p + ${HALF.toFixed(1)}) / ${CELL.toFixed(1)}, vec2(0.0), vec2(${(WORLD.GRID - 0.001).toFixed(3)}));
  ivec2 i = ivec2(floor(g));
  vec2 f = fract(g);
  vec2 a = texelFetch(uHeight, i, 0).rg;
  vec2 b = texelFetch(uHeight, i + ivec2(1, 0), 0).rg;
  vec2 c = texelFetch(uHeight, i + ivec2(0, 1), 0).rg;
  vec2 d = texelFetch(uHeight, i + ivec2(1, 1), 0).rg;
  return f.x + f.y <= 1.0 ? a + (b - a) * f.x + (c - a) * f.y
                          : d + (c - d) * (1.0 - f.x) + (b - d) * (1.0 - f.y);
}`;

const TRAIL_GLSL = /* glsl */ `
uniform vec4 uTrails[${TRAILS.length}];
float trailDistance(vec2 p) {
  float best = 1e5;
  for (int i = 0; i < ${TRAILS.length}; i++) {
    vec2 a = uTrails[i].xy;
    vec2 ab = uTrails[i].zw - a;
    float len = length(ab);
    vec2 dir = ab / len;
    float s = clamp(dot(p - a, dir), 0.0, len);
    float side = (p.x - a.x) * dir.y - (p.y - a.y) * dir.x;
    float taper = smoothstep(0.0, 50.0, s) * smoothstep(0.0, 50.0, len - s);
    float wob = (9.0 * sin(s * 0.031 + float(i) * 2.0) + 4.0 * sin(s * 0.083 + float(i))) * taper;
    float beyond = max(0.0, abs(dot(p - a, dir) - len * 0.5) - len * 0.5);
    best = min(best, length(vec2(side - wob, beyond)));
  }
  return best;
}`;

export function trailDistance(x: number, z: number): number {
  let best = Infinity;
  TRAILS.forEach((t, i) => {
    const len = Math.hypot(t.z - t.x, t.w - t.y);
    const dx = (t.z - t.x) / len;
    const dz = (t.w - t.y) / len;
    const raw = (x - t.x) * dx + (z - t.y) * dz;
    const s = clamp(raw, 0, len);
    const side = (x - t.x) * dz - (z - t.y) * dx;
    const taper = smoothstep(0, 50, s) * smoothstep(0, 50, len - s);
    const wob = (9 * Math.sin(s * 0.031 + i * 2) + 4 * Math.sin(s * 0.083 + i)) * taper;
    best = Math.min(best, Math.hypot(side - wob, Math.max(0, Math.abs(raw - len / 2) - len / 2)));
  });
  return best;
}

export const riverX = (z: number): number => -150 + 45 * Math.sin(z * 0.011) + 20 * Math.sin(z * 0.027);

export function riverDistance(x: number, z: number): number {
  const slope = 0.495 * Math.cos(z * 0.011) + 0.54 * Math.cos(z * 0.027);
  return Math.abs(x - riverX(z)) / Math.sqrt(1 + slope * slope);
}

function baseHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const broad = fbm(x * 0.0055 + 40, z * 0.0055 + 40, 4, WORLD.SEED) - 0.5;
  const small = fbm(x * 0.021, z * 0.021, 3, WORLD.SEED + 5) - 0.5;
  let h = 10 + broad * 34 + small * 5;
  const ridge = 1 - Math.abs(fbm(x * 0.009 + 9, z * 0.009, 4, WORLD.SEED + 9) * 2 - 1);
  h += smoothstep(320, 520, r) * ridge * 17;
  // Suaviza vales para que a planície nunca fique abaixo do nível do rio.
  h = h < 4 ? 2 + 2 * Math.exp((h - 4) / 2) : h;
  return h;
}

function shapedHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  let h = baseHeight(x, z);
  h = lerp(WORLD.ALTAR_HEIGHT, h, smoothstep(30, 105, r));
  ZONES.forEach((zone, i) => {
    const d = Math.hypot(x - zone.x, z - zone.z);
    if (i === 2) h -= 7 * smoothstep(125, 45, d) * smoothstep(-2, 12, h);
    h = lerp(baseHeight(zone.x, zone.z) + (i === 2 ? -4 : 2), h, smoothstep(14, 52, d));
  });
  const river = riverDistance(x, z);
  const cut = smoothstep(46, 9, river) * (1 - smoothstep(505, 545, r));
  h = lerp(h, WORLD.RIVER_BED - 0.25 * Math.cos(river * 0.3), cut);
  const wall = smoothstep(518, 640, r);
  const peaks = 1 - Math.abs(fbm(x * 0.013, z * 0.013, 4, WORLD.SEED + 21) * 2 - 1);
  return h + wall * (62 + peaks * 85);
}

export class Terrain {
  readonly group = new Group();
  readonly heightUniform: { value: DataTexture };
  private readonly heights = new Float32Array(N * N);
  private readonly disposables: { dispose(): void }[] = [];

  constructor(uniforms: WorldUniforms) {
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) this.heights[j * N + i] = shapedHeight(i * CELL - HALF, j * CELL - HALF);
    }
    this.heightUniform = { value: this.buildHeightTexture() };
    this.buildGround(uniforms);
    this.buildRiver(uniforms);
  }

  heightAt(x: number, z: number): number {
    const gx = clamp((x + HALF) / CELL, 0, WORLD.GRID - 1e-4);
    const gz = clamp((z + HALF) / CELL, 0, WORLD.GRID - 1e-4);
    const i = Math.floor(gx);
    const j = Math.floor(gz);
    const fx = gx - i;
    const fz = gz - j;
    const k = j * N + i;
    const h = this.heights;
    const h10 = h[k + 1]!;
    const h01 = h[k + N]!;
    if (fx + fz <= 1) {
      const h00 = h[k]!;
      return h00 + (h10 - h00) * fx + (h01 - h00) * fz;
    }
    const h11 = h[k + N + 1]!;
    return h11 + (h01 - h11) * (1 - fx) + (h10 - h11) * (1 - fz);
  }

  normalAt(x: number, z: number, out: Vector3): Vector3 {
    const e = 1.5;
    return out.set(
      this.heightAt(x - e, z) - this.heightAt(x + e, z),
      2 * e,
      this.heightAt(x, z - e) - this.heightAt(x, z + e),
    ).normalize();
  }

  /** Profundidade de água em um ponto (0 fora do rio). */
  waterDepth(x: number, z: number): number {
    return riverDistance(x, z) < 24 ? Math.max(0, WORLD.WATER_LEVEL - this.heightAt(x, z)) : 0;
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }

  private buildHeightTexture(): DataTexture {
    const data = new Float32Array(N * N * 2);
    const n = new Vector3();
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const x = i * CELL - HALF;
        const z = j * CELL - HALF;
        const r = Math.hypot(x, z);
        const h = this.heights[j * N + i]!;
        const flat = smoothstep(0.78, 0.9, this.normalAt(x, z, n).y);
        const patchy = smoothstep(0.24, 0.5, fbm(x * 0.03, z * 0.03, 3, WORLD.SEED + 60));
        data[(j * N + i) * 2] = h;
        data[(j * N + i) * 2 + 1] = flat * smoothstep(0.5, 1.9, h) * smoothstep(17, 30, r)
          * (1 - smoothstep(530, 575, r)) * (0.45 + 0.55 * patchy);
      }
    }
    const tex = new DataTexture(data, N, N, RGFormat, FloatType);
    tex.minFilter = tex.magFilter = NearestFilter;
    tex.needsUpdate = true;
    this.disposables.push(tex);
    return tex;
  }

  private buildGround(uniforms: WorldUniforms): void {
    const position = new Float32Array(N * N * 3);
    const normal = new Float32Array(N * N * 3);
    const n = new Vector3();
    const H = (i: number, j: number): number => this.heights[clamp(j, 0, N - 1) * N + clamp(i, 0, N - 1)]!;
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const k = (j * N + i) * 3;
        position[k] = i * CELL - HALF;
        position[k + 1] = H(i, j);
        position[k + 2] = j * CELL - HALF;
        n.set(H(i - 1, j) - H(i + 1, j), 2 * CELL, H(i, j - 1) - H(i, j + 1)).normalize().toArray(normal, k);
      }
    }
    const posAttr = new BufferAttribute(position, 3);
    const norAttr = new BufferAttribute(normal, 3);
    const material = withWorld(new MeshLambertMaterial(), uniforms, {
      key: 'terrain',
      uniforms: { uTrails: { value: TRAILS } },
      vertexHead: 'varying vec3 vGroundNormal;',
      vertexBody: 'vGroundNormal = normal;',
      fragmentHead: /* glsl */ `
varying vec3 vGroundNormal;
uniform sampler2D uNoise;
uniform vec3 uGrassA;
uniform vec3 uGrassB;
${TRAIL_GLSL}
float groundBump(vec2 p) {
  return texture2D(uNoise, p * 0.11).g + texture2D(uNoise, p * 0.017).r * 0.7;
}`,
      fragmentColor: /* glsl */ `
vec2 gp = vWorldPos.xz;
vec4 nWide = texture2D(uNoise, gp * 0.0034);
vec4 nMid = texture2D(uNoise, gp * 0.021);
vec4 nFine = texture2D(uNoise, gp * 0.13);
vec3 grass = mix(uGrassA, uGrassB, smoothstep(0.35, 0.68, nWide.r * 0.6 + nMid.a * 0.4));
grass *= 0.8 + 0.34 * nFine.g;
vec3 dirt = mix(vec3(0.2, 0.145, 0.095), vec3(0.37, 0.29, 0.2), nFine.r) * (0.75 + 0.5 * nMid.g);
float strata = texture2D(uNoise, vec2(vWorldPos.y * 0.035 + nMid.r * 0.08, gp.x * 0.004 + gp.y * 0.004)).b;
vec3 rock = mix(vec3(0.21, 0.205, 0.19), vec3(0.47, 0.45, 0.41), strata * 0.65 + nFine.g * 0.45);
float slope = 1.0 - normalize(vGroundNormal).y;
float rockiness = smoothstep(0.13, 0.24, slope + (nMid.r - 0.5) * 0.14);
float edge = (nFine.r - 0.5) * 2.6 + (nMid.g - 0.5) * 3.0;
float worn = 1.0 - smoothstep(1.2, 3.4, trailDistance(gp) + edge);
float plaza = 1.0 - smoothstep(20.0, 29.0, length(gp) + edge * 2.0);
float bank = 1.0 - smoothstep(0.35, 1.9, vWorldPos.y + edge * 0.3);
vec3 ground = mix(grass, dirt, max(max(worn * 0.92, plaza * 0.8), bank));
ground = mix(ground, rock, rockiness);
ground *= mix(0.45, 1.0, smoothstep(-0.9, 0.15, vWorldPos.y));
diffuseColor.rgb = ground;`,
      fragmentNormal: /* glsl */ `
{
  float e = 0.35;
  float b0 = groundBump(vWorldPos.xz);
  vec3 bump = vec3(b0 - groundBump(vWorldPos.xz + vec2(e, 0.0)), 0.0, b0 - groundBump(vWorldPos.xz + vec2(0.0, e)));
  float fade = 1.0 - smoothstep(60.0, 260.0, distance(vWorldPos, cameraPosition));
  normal = normalize(normal + (viewMatrix * vec4(bump * 0.42 * fade, 0.0)).xyz);
}`,
    });
    this.disposables.push(material);

    const per = WORLD.GRID / CHUNKS;
    for (let cj = 0; cj < CHUNKS; cj++) {
      for (let ci = 0; ci < CHUNKS; ci++) {
        const index: number[] = [];
        for (let j = cj * per; j < (cj + 1) * per; j++) {
          for (let i = ci * per; i < (ci + 1) * per; i++) {
            const a = j * N + i;
            index.push(a, a + N, a + 1, a + 1, a + N, a + N + 1);
          }
        }
        const geo = new BufferGeometry();
        geo.setAttribute('position', posAttr);
        geo.setAttribute('normal', norAttr);
        geo.setIndex(index);
        // computeBoundingSphere usaria os vértices de todo o mapa; aqui basta o bloco.
        const size = per * CELL;
        geo.computeBoundingSphere();
        geo.boundingSphere!.center.set((ci + 0.5) * size - HALF, 75, (cj + 0.5) * size - HALF);
        geo.boundingSphere!.radius = Math.hypot(size * 0.71, 120);
        const mesh = new Mesh(geo, material);
        mesh.receiveShadow = true;
        mesh.matrixAutoUpdate = false;
        this.group.add(mesh);
        this.disposables.push(geo);
      }
    }
  }

  private buildRiver(uniforms: WorldUniforms): void {
    const steps = 260;
    const width = 24;
    const pos: number[] = [];
    const side: number[] = [];
    const index: number[] = [];
    for (let i = 0; i <= steps; i++) {
      const z = lerp(-560, 560, i / steps);
      const dx = riverX(z + 1) - riverX(z - 1);
      const dir = new Vector2(dx, 2).normalize();
      for (const s of [-1, 1]) {
        pos.push(riverX(z) + dir.y * width * s, WORLD.WATER_LEVEL, z - dir.x * width * s);
        side.push(s);
      }
      if (i < steps) {
        const a = i * 2;
        index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    geo.setAttribute('aSide', new BufferAttribute(new Float32Array(side), 1));
    geo.setIndex(index);
    const material = new ShaderMaterial({
      uniforms: { ...uniforms, uHeight: this.heightUniform },
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
varying vec3 vWorldPos;
void main() {
  vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorldPos, 1.0);
}`,
      fragmentShader: /* glsl */ `
varying vec3 vWorldPos;
uniform sampler2D uNoise;
uniform vec3 uZenith;
uniform vec3 uSunColor;
uniform float uTime;
${FOG_GLSL}
${HEIGHT_GLSL}
float ripple(vec2 p) {
  return texture2D(uNoise, p * vec2(0.055, 0.03) + vec2(0.01, 0.045) * uTime).r
       + texture2D(uNoise, p * 0.11 + vec2(-0.02, 0.06) * uTime).g * 0.5;
}
void main() {
  vec2 p = vWorldPos.xz;
  float depth = vWorldPos.y - terrainAt(p).x;
  float r0 = ripple(p);
  vec3 n = normalize(vec3(r0 - ripple(p + vec2(0.4, 0.0)), 0.95, r0 - ripple(p + vec2(0.0, 0.4))));
  vec3 view = normalize(cameraPosition - vWorldPos);
  float fres = 0.06 + 0.94 * pow(1.0 - max(dot(view, n), 0.0), 4.0);
  vec3 refl = reflect(-view, n);
  vec3 sky = mix(hazeColor(refl), uZenith, smoothstep(0.0, 0.6, refl.y));
  float glint = pow(max(dot(refl, uSunDir), 0.0), 180.0);
  vec3 color = mix(vec3(0.045, 0.075, 0.07), sky, fres) + uSunColor * glint * 2.5;
  float foam = smoothstep(0.22, 0.0, depth + (r0 - 0.7) * 0.25);
  color = mix(color, vec3(0.6, 0.63, 0.6), foam * 0.35);
  float alpha = smoothstep(0.0, 0.18, depth) * mix(0.72, 0.97, fres);
  gl_FragColor = vec4(applyHaze(color, vWorldPos), alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
    });
    const mesh = new Mesh(geo, material);
    mesh.frustumCulled = false;
    this.group.add(mesh);
    this.disposables.push(geo, material);
  }
}
