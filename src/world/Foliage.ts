import {
  BufferGeometry, Color, Float32BufferAttribute, Group, InstancedMesh, MeshLambertMaterial, Object3D, PlaneGeometry,
  ShaderMaterial, Vector3, type Material,
} from 'three';
import type { AssetFactory } from '../assets/AssetFactory';
import { FOLIAGE, PLAYER_START, WORLD, ZONES } from '../core/Config';
import { TAU, clamp, createRng, fbm, lerp, type Rng } from '../core/MathUtils';
import type { Obstacles } from './Obstacles';
import { FOG_GLSL, withWorld, type WorldUniforms } from './Shading';
import { HEIGHT_GLSL, riverDistance, trailDistance, type Terrain } from './Terrain';

const FOREST_ZONE = ZONES[1];

/** Árvores, pedras, ruínas e grama, tudo em InstancedMesh. */
export class Foliage {
  readonly group = new Group();
  private readonly owned: { dispose(): void }[] = [];
  private grass: InstancedMesh | null = null;
  private readonly grassGeometry: BufferGeometry;
  private readonly grassMaterial: ShaderMaterial;
  private readonly rng: Rng = createRng(WORLD.SEED + 300);
  private readonly dummy = new Object3D();
  private readonly shadows: { x: number; z: number; size: number; length: number }[] = [];

  constructor(
    private readonly terrain: Terrain,
    private readonly obstacles: Obstacles,
    private readonly assets: AssetFactory,
    private readonly uniforms: WorldUniforms,
  ) {
    const sway = (key: string, amount: string): Material => withWorld(new MeshLambertMaterial({ vertexColors: true }), uniforms, {
      key: `foliage-${key}`,
      vertexBody: /* glsl */ `
#ifdef USE_INSTANCING
  float swayPhase = instanceMatrix[3][0] * 0.13 + instanceMatrix[3][2] * 0.17;
  float swayAmt = transformed.y * transformed.y * ${amount};
  transformed.x += sin(uTime * 1.1 + swayPhase) * swayAmt;
  transformed.z += sin(uTime * 0.83 + swayPhase * 1.7) * swayAmt * 0.7;
#endif`,
      fragmentHead: 'uniform vec3 uFoliage;',
      fragmentColor: 'diffuseColor.rgb *= uFoliage;',
    });
    const leaves = sway('trees', '0.0011');
    const stone = withWorld(new MeshLambertMaterial({ vertexColors: true }), uniforms);
    this.owned.push(leaves, stone);

    this.placeRuins(stone);
    this.placeTrees(leaves);
    this.placeRocks(stone);
    this.placeDistantPines(leaves);
    this.placeGroundShadows();

    this.grassGeometry = createTuft();
    this.grassMaterial = this.createGrassMaterial();
    this.owned.push(this.grassGeometry, this.grassMaterial);
  }

  setGrassCount(count: number): void {
    if (this.grass?.count === count) return;
    if (this.grass) {
      this.group.remove(this.grass);
      this.grass.dispose();
    }
    const mesh = new InstancedMesh(this.grassGeometry, this.grassMaterial, count);
    const rng = createRng(WORLD.SEED + 900);
    const span = FOLIAGE.GRASS_RADIUS * 2;
    const d = this.dummy;
    for (let i = 0; i < count; i++) {
      d.position.set(rng() * span, 0, rng() * span);
      d.rotation.set(0, rng() * TAU, 0);
      const s = 0.65 + rng() * 0.75;
      d.scale.set(s, s * (0.75 + rng() * 0.6), s);
      d.updateMatrix();
      mesh.setMatrixAt(i, d.matrix);
    }
    mesh.frustumCulled = false;
    this.grass = mesh;
    this.group.add(mesh);
  }

  dispose(): void {
    this.group.traverse((o) => { if (o instanceof InstancedMesh) o.dispose(); });
    this.owned.forEach((o) => o.dispose());
  }

  // ---------------------------------------------------------------- distribuição

  private slopeAt(x: number, z: number): number {
    return 1 - this.terrain.normalAt(x, z, new Vector3()).y;
  }

  private farFromLandmarks(x: number, z: number, altar: number, zone: number, trail: number): boolean {
    return Math.hypot(x, z) > altar
      && Math.hypot(x - PLAYER_START.x, z - PLAYER_START.z) > 14
      && ZONES.every((q) => Math.hypot(x - q.x, z - q.z) > zone)
      && trailDistance(x, z) > trail
      && riverDistance(x, z) > 21;
  }

  private instanced(geo: BufferGeometry, material: Material, items: { x: number; y: number; z: number; sx: number; sy: number; tilt?: number; tint?: Color }[]): InstancedMesh {
    const mesh = new InstancedMesh(geo, material, items.length);
    const d = this.dummy;
    items.forEach((it, i) => {
      d.position.set(it.x, it.y, it.z);
      const tilt = it.tilt ?? 0;
      d.rotation.set((this.rng() - 0.5) * tilt, this.rng() * TAU, (this.rng() - 0.5) * tilt);
      d.scale.set(it.sx, it.sy, it.sx);
      d.updateMatrix();
      mesh.setMatrixAt(i, d.matrix);
      if (it.tint) mesh.setColorAt(i, it.tint);
    });
    mesh.computeBoundingSphere();
    this.owned.push(geo);
    this.group.add(mesh);
    return mesh;
  }

  /** Instâncias espalhadas pelo mapa, divididas em quadrantes para o frustum descartar o que não aparece. */
  private scatter(make: () => BufferGeometry, material: Material, items: Parameters<Foliage['instanced']>[2]): void {
    const geo = make();
    for (const qx of [-1, 1]) {
      for (const qz of [-1, 1]) {
        const part = items.filter((i) => (i.x < 0 ? -1 : 1) === qx && (i.z < 0 ? -1 : 1) === qz);
        if (part.length) this.instanced(geo, material, part);
      }
    }
  }

  private placeTrees(material: Material): void {
    const rng = this.rng;
    const total = FOLIAGE.PINES + FOLIAGE.BROADLEAF;
    const pines: Parameters<Foliage['instanced']>[2] = [];
    const broad: Parameters<Foliage['instanced']>[2] = [];
    const route = Math.hypot(FOREST_ZONE.x, FOREST_ZONE.z);
    for (let guard = 0; pines.length + broad.length < total && guard < 60000; guard++) {
      let x: number;
      let z: number;
      const roll = rng();
      if (roll < 0.36) {
        // Floresta de obstáculos em volta do segundo farol e no caminho de volta ao altar.
        const along = lerp(0.42, 1.28, rng()) * route;
        const side = (rng() + rng() - 1) * 105;
        const dx = FOREST_ZONE.x / route;
        const dz = FOREST_ZONE.z / route;
        x = dx * along - dz * side;
        z = dz * along + dx * side;
      } else {
        const a = rng() * TAU;
        const r = Math.sqrt(rng()) * 512;
        x = Math.cos(a) * r;
        z = Math.sin(a) * r;
        if (fbm(x * 0.013 + 7, z * 0.013, 3, WORLD.SEED + 70) < 0.5) continue;
      }
      const r = Math.hypot(x, z);
      if (r > 512 || !this.farFromLandmarks(x, z, 44, 19, 4.5)) continue;
      if (this.slopeAt(x, z) > 0.17 || !this.obstacles.isClear(x, z, 4.6)) continue;
      const pine = broad.length >= FOLIAGE.BROADLEAF || (pines.length < FOLIAGE.PINES && rng() < 0.74);
      const s = 0.78 + rng() * 0.62;
      const y = this.terrain.heightAt(x, z);
      const shade = 0.82 + rng() * 0.32;
      const tint = new Color(shade * (0.95 + rng() * 0.12), shade, shade * 0.95);
      const height = (pine ? 12.6 : 8) * s;
      (pine ? pines : broad).push({ x, y, z, sx: s, sy: s, tilt: 0.07, tint });
      this.obstacles.add({ x, z, radius: 0.42 * s, top: y + height * FOLIAGE.TRUNK_SNAG, kind: 'tree' });
      this.shadows.push({ x, z, size: (pine ? 2.6 : 3) * s, length: height * 1.15 });
    }
    this.scatter(() => this.assets.createPine(createRng(5)), material, pines);
    this.scatter(() => this.assets.createBroadleaf(createRng(9)), material, broad);
  }

  private placeRuins(material: Material): void {
    const rng = this.rng;
    const items: Parameters<Foliage['instanced']>[2] = [];
    const put = (x: number, z: number, radius: number, height: number, tilt: number): void => {
      const y = this.terrain.heightAt(x, z);
      items.push({ x, y: y - 0.4, z, sx: radius, sy: height, tilt });
      this.obstacles.add({ x, z, radius: radius * 0.92, top: y + height * 0.95, kind: 'pillar' });
      this.shadows.push({ x, z, size: radius * 1.25, length: height * 1.5 });
    };
    // Círculo de menires em volta do altar, aberto nas trilhas.
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * TAU + 0.35;
      const x = Math.cos(a) * 33;
      const z = Math.sin(a) * 33;
      if (trailDistance(x, z) > 4) put(x, z, 1.15, 4 + rng() * 3.5, 0.12);
    }
    const sites: readonly (readonly [number, number])[] = [[88, -62], [-118, 62], [-196, -122], [214, 58], [62, 262], [-330, 90], [250, -330]];
    for (let guard = 0; items.length < FOLIAGE.PILLARS && guard < 4000; guard++) {
      const [cx, cz] = sites[Math.floor(rng() * sites.length)]!;
      const a = rng() * TAU;
      const r = 6 + rng() * 22;
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      if (!this.farFromLandmarks(x, z, 40, 18, 4) || !this.obstacles.isClear(x, z, 3.6) || this.slopeAt(x, z) > 0.15) continue;
      put(x, z, 0.9 + rng() * 0.6, 3 + rng() * 6.5, 0.2);
    }
    this.scatter(() => this.assets.createPillar(createRng(21)), material, items);
  }

  private placeRocks(material: Material): void {
    const rng = this.rng;
    const items: Parameters<Foliage['instanced']>[2] = [];
    for (let guard = 0; items.length < FOLIAGE.ROCKS && guard < 9000; guard++) {
      const a = rng() * TAU;
      const r = Math.sqrt(rng()) * 515;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (!this.farFromLandmarks(x, z, 40, 15, 2.6) || !this.obstacles.isClear(x, z, 2.4)) continue;
      const s = 0.45 + rng() ** 2 * 1.35;
      const flat = 0.6 + rng() * 0.4;
      const y = this.terrain.heightAt(x, z);
      items.push({ x, y: y + s * 0.12, z, sx: s, sy: s * flat, tilt: 0.35 });
      // Pedrinhas são só cenário; as médias dá para saltar.
      if (s > 0.7) this.obstacles.add({ x, z, radius: s * 0.85, top: y + s * flat * 0.8, kind: 'rock' });
      this.shadows.push({ x, z, size: s * 1.15, length: s * 1.7 });
    }
    this.scatter(() => this.assets.createRock(createRng(33)), material, items);
  }

  private placeDistantPines(material: Material): void {
    const rng = this.rng;
    const items: Parameters<Foliage['instanced']>[2] = [];
    for (let guard = 0; items.length < FOLIAGE.DISTANT_PINES && guard < 20000; guard++) {
      const a = rng() * TAU;
      const r = lerp(578, 650, rng());
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (Math.abs(x) > 596 || Math.abs(z) > 596 || fbm(x * 0.02, z * 0.02, 2, 88) < 0.45) continue;
      const s = 0.8 + rng() * 0.8;
      items.push({ x, y: this.terrain.heightAt(x, z) - 0.8, z, sx: s, sy: s * 1.1 });
    }
    this.scatter(() => this.assets.createDistantPine(), material, items);
  }

  /** Sombras pintadas no chão: as dinâmicas ficam só para o cavalo e a criatura. */
  private placeGroundShadows(): void {
    const geo = new PlaneGeometry(1, 1, 3, 8).rotateX(-Math.PI / 2).translate(0, 0, 0.5);
    const material = new ShaderMaterial({
      uniforms: { ...this.uniforms, uHeight: this.terrain.heightUniform },
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      vertexShader: /* glsl */ `
${HEIGHT_GLSL}
varying vec2 vUv;
varying vec3 vWorldPos;
void main() {
  vUv = uv;
  vec4 w = instanceMatrix * vec4(position, 1.0);
  w.y = terrainAt(w.xz).x + 0.05;
  vWorldPos = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`,
      fragmentShader: /* glsl */ `
varying vec2 vUv;
varying vec3 vWorldPos;
uniform float uFogDensity;
void main() {
  vec2 p = vec2(vUv.x * 2.0 - 1.0, 1.0 - vUv.y);
  float width = mix(1.0, 0.35, p.y);
  float a = smoothstep(1.0, 0.25, abs(p.x) / width) * smoothstep(1.0, 0.45, p.y) * smoothstep(0.0, 0.07, p.y);
  float d = distance(vWorldPos, cameraPosition) * uFogDensity;
  gl_FragColor = vec4(0.012, 0.018, 0.024, a * 0.46 * exp(-d * d * 2.0));
}`,
    });
    const mesh = new InstancedMesh(geo, material, this.shadows.length);
    const sun = this.uniforms.uSunDir.value;
    const yaw = Math.atan2(-sun.x, -sun.z);
    const d = this.dummy;
    this.shadows.forEach((s, i) => {
      d.position.set(s.x, 0, s.z);
      d.rotation.set(0, yaw, 0);
      d.scale.set(s.size * 2, 1, clamp(s.length, s.size, 17));
      d.updateMatrix();
      mesh.setMatrixAt(i, d.matrix);
    });
    mesh.frustumCulled = false;
    this.group.add(mesh);
    this.owned.push(geo, material);
  }

  // ---------------------------------------------------------------- grama

  private createGrassMaterial(): ShaderMaterial {
    const span = (FOLIAGE.GRASS_RADIUS * 2).toFixed(1);
    return new ShaderMaterial({
      uniforms: { ...this.uniforms, uHeight: this.terrain.heightUniform },
      side: 2,
      vertexShader: /* glsl */ `
${HEIGHT_GLSL}
attribute float aBlade;
uniform vec3 uPlayer;
uniform float uTime;
uniform sampler2D uNoise;
varying vec3 vWorldPos;
varying float vTip;
varying float vTone;
varying float vDry;
void main() {
  vec4 w = instanceMatrix * vec4(position, 1.0);
  vec2 root = instanceMatrix[3].xz;
  // A mancha de grama acompanha o jogador, repetindo a mesma distribuição (toro).
  vec2 cell = mod(root - uPlayer.xz, ${span}) - ${span} * 0.5;
  vec2 world = uPlayer.xz + cell;
  vec2 ground = terrainAt(world);
  float dist = length(cell);
  float keep = step(fract(sin(dot(root, vec2(12.99, 78.23))) * 43758.5), ground.y);
  float grow = keep * (1.0 - smoothstep(${span} * 0.33, ${span} * 0.49, dist));
  vec2 local = (w.xz - root) * grow;
  float tip = position.y / 0.62;
  float gust = texture2D(uNoise, world * 0.012 - vec2(uTime * 0.045, uTime * 0.03)).r - 0.4;
  vec2 bend = vec2(0.55, 0.42) * (gust * 1.5 + 0.09 * sin(uTime * 3.1 + root.x * 2.0));
  // O cavalo abre caminho.
  vec2 away = world - uPlayer.xz;
  bend += normalize(away + 0.001) * smoothstep(1.9, 0.5, length(away)) * 0.9;
  float h = w.y * grow;
  local += bend * tip * tip * h;
  vWorldPos = vec3(world.x + local.x, ground.x + h * (1.0 - 0.35 * dot(bend, bend) * tip) - 0.03, world.y + local.y);
  vTip = tip;
  vTone = texture2D(uNoise, world * 0.0034).r * 0.6 + texture2D(uNoise, world * 0.021).a * 0.4;
  vDry = aBlade;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorldPos, 1.0);
}`,
      fragmentShader: /* glsl */ `
varying vec3 vWorldPos;
varying float vTip;
varying float vTone;
varying float vDry;
uniform vec3 uGrassA;
uniform vec3 uGrassB;
uniform vec3 uSunColor;
uniform vec3 uZenith;
uniform float uAmbient;
${FOG_GLSL}
void main() {
  vec3 base = mix(uGrassA, uGrassB, smoothstep(0.35, 0.68, vTone));
  base = mix(base, uGrassB * vec3(1.25, 1.12, 0.85), vDry * vTip * 0.65);
  vec3 view = normalize(vWorldPos - cameraPosition);
  float back = pow(max(dot(view, uSunDir), 0.0), 3.0);
  float light = mix(0.5, 1.15, vTip);
  vec3 color = base * light * (uHorizon * 0.3 * uAmbient + uSunColor * (0.36 + back * 1.6 * vTip));
  gl_FragColor = vec4(applyHaze(color, vWorldPos), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
    });
  }
}

/** Tufo com oito lâminas curvas. */
function createTuft(): BufferGeometry {
  const rng = createRng(77);
  const pos: number[] = [];
  const blade: number[] = [];
  const idx: number[] = [];
  for (let b = 0; b < 8; b++) {
    const a = rng() * TAU;
    const r = 0.05 + rng() * 0.34;
    const cx = Math.cos(a) * r;
    const cz = Math.sin(a) * r;
    const f = rng() * TAU;
    const w = 0.028 + rng() * 0.02;
    const h = 0.36 + rng() * 0.26;
    const lean = 0.08 + rng() * 0.18;
    const dry = rng() < 0.3 ? 1 : 0;
    const base = pos.length / 3;
    for (const [t, k] of [[0, 1], [0.5, 0.75], [1, 0]] as const) {
      const lx = Math.cos(a) * lean * t * t;
      const lz = Math.sin(a) * lean * t * t;
      for (const s of k > 0 ? [-1, 1] : [0]) {
        pos.push(cx + lx + Math.cos(f) * w * k * s, h * t, cz + lz + Math.sin(f) * w * k * s);
        blade.push(dry);
      }
    }
    idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2, base + 2, base + 3, base + 4);
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setAttribute('aBlade', new Float32BufferAttribute(blade, 1));
  geo.setIndex(idx);
  return geo;
}
