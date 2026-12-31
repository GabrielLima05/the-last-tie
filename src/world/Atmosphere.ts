import {
  BackSide, Color, DirectionalLight, Group, HemisphereLight, Mesh, ShaderMaterial, SphereGeometry, Vector3,
} from 'three';
import { ATMOSPHERE, type AtmospherePreset } from '../core/Config';
import { damp } from '../core/MathUtils';
import { FOG_GLSL, type WorldUniforms } from './Shading';

type ColorKey = 'horizon' | 'zenith' | 'sun' | 'sunGlow' | 'cloudLight' | 'cloudDark' | 'grassA' | 'grassB' | 'foliage';

const TARGETS = {
  horizon: 'uHorizon', zenith: 'uZenith', sun: 'uSunColor', sunGlow: 'uSunGlow', cloudLight: 'uCloudLight',
  cloudDark: 'uCloudDark', grassA: 'uGrassA', grassB: 'uGrassB', foliage: 'uFoliage',
} as const satisfies Record<ColorKey, keyof WorldUniforms>;
const COLOR_KEYS = Object.keys(TARGETS) as ColorKey[];

const SHADOW_HALF = 26;

/** Céu, sol, luz ambiente e a transição visual do mundo entre entregas. */
export class Atmosphere {
  readonly group = new Group();
  /** Intensidade do brilho do altar no estágio atual. */
  altarGlow = 1;
  private readonly sun = new DirectionalLight(0xffffff, 3);
  private readonly hemi = new HemisphereLight(0xffffff, 0x3a3a2a, 1.3);
  private readonly sky: Mesh<SphereGeometry, ShaderMaterial>;
  private preset: AtmospherePreset = ATMOSPHERE[0]!;
  private readonly targets = {} as Record<ColorKey, Color>;
  private readonly offset = new Vector3();

  constructor(private readonly uniforms: WorldUniforms) {
    this.sky = new Mesh(new SphereGeometry(1500, 32, 20), new ShaderMaterial({
      side: BackSide,
      depthWrite: false,
      depthTest: false,
      uniforms: { ...uniforms },
      vertexShader: /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,
      fragmentShader: /* glsl */ `
varying vec3 vDir;
uniform sampler2D uNoise;
uniform vec3 uZenith;
uniform vec3 uSunColor;
uniform vec3 uCloudLight;
uniform vec3 uCloudDark;
uniform float uCloudCover;
uniform float uTime;
${FOG_GLSL}
float cloudField(vec2 p) {
  vec2 w = vec2(uTime * 0.0011, uTime * 0.0004);
  float big = texture2D(uNoise, p * 0.09 + w).r;
  float mid = texture2D(uNoise, p * 0.27 + w * 2.1 + big * 0.06).a;
  float fine = texture2D(uNoise, p * 0.95 + w * 3.4).r;
  return big * 0.58 + mid * 0.29 + fine * 0.13;
}
void main() {
  vec3 dir = normalize(vDir);
  float up = max(dir.y, 0.0);
  float s = max(dot(dir, uSunDir), 0.0);
  vec3 color = mix(hazeColor(dir), uZenith, smoothstep(0.02, 0.62, up));
  color += uSunGlow * (pow(s, 9.0) * 0.22 + pow(s, 60.0) * 0.55);
  color += uSunColor * smoothstep(0.9994, 0.9998, s) * 6.0;

  vec2 p = dir.xz / (up + 0.16);
  vec2 toSun = normalize(uSunDir.xz) * 0.16;
  float d = cloudField(p);
  float lo = mix(0.6, 0.38, uCloudCover);
  float cover = smoothstep(lo, lo + 0.17, d);
  float thick = smoothstep(lo + 0.02, lo + 0.34, d);
  float shade = clamp((d - cloudField(p + toSun)) * 4.2 + 0.55, 0.0, 1.0);
  vec3 cloud = mix(uCloudDark, uCloudLight, shade * (1.0 - thick * 0.45));
  cloud += uSunGlow * pow(s, 5.0) * (1.0 - thick) * 0.85;
  float fade = smoothstep(0.015, 0.2, dir.y);
  color = mix(color, cloud, cover * fade * 0.95);
  gl_FragColor = vec4(color, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
    }));
    this.sky.renderOrder = -10;
    this.sky.frustumCulled = false;
    this.group.add(this.sky, this.sun, this.sun.target, this.hemi);

    const cam = this.sun.shadow.camera;
    cam.left = cam.bottom = -SHADOW_HALF;
    cam.right = cam.top = SHADOW_HALF;
    cam.near = 1;
    cam.far = 170;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.04;
    for (const key of COLOR_KEYS) this.targets[key] = new Color();
    this.setStage(0, true);
  }

  setStage(delivered: number, instant = false): void {
    this.preset = ATMOSPHERE[Math.min(delivered, ATMOSPHERE.length - 1)]!;
    for (const key of COLOR_KEYS) this.targets[key].set(this.preset[key]);
    if (instant) this.blend(1e4, 1);
  }

  setShadowSize(size: number): void {
    this.sun.castShadow = size > 0;
    if (size > 0 && this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
  }

  update(dt: number, cameraPos: Vector3, focus: Vector3): void {
    this.uniforms.uTime.value += dt;
    this.blend(0.55, dt);
    this.sky.position.copy(cameraPos);
    // Frustum de sombra compacto, preso a uma grade para a sombra não tremer.
    const snap = 0.5;
    this.sun.target.position.set(Math.round(focus.x / snap) * snap, focus.y, Math.round(focus.z / snap) * snap);
    this.sun.position.copy(this.sun.target.position).add(this.offset.copy(this.uniforms.uSunDir.value).multiplyScalar(85));
  }

  dispose(): void {
    this.sky.geometry.dispose();
    this.sky.material.dispose();
    this.sun.dispose();
    this.hemi.dispose();
  }

  private blend(rate: number, dt: number): void {
    const u = this.uniforms;
    const p = this.preset;
    const k = 1 - Math.exp(-rate * dt);
    for (const key of COLOR_KEYS) u[TARGETS[key]].value.lerp(this.targets[key], k);
    u.uFogDensity.value = damp(u.uFogDensity.value, p.fogDensity, rate, dt);
    u.uCloudCover.value = damp(u.uCloudCover.value, p.cloudCover, rate, dt);
    u.uAmbient.value = damp(u.uAmbient.value, p.ambient, rate, dt);
    this.altarGlow = damp(this.altarGlow, p.altarGlow, rate, dt);
    this.sun.intensity = damp(this.sun.intensity, p.sunIntensity, rate, dt);
    this.sun.color.copy(u.uSunColor.value);
    this.hemi.intensity = u.uAmbient.value;
    this.hemi.color.copy(u.uHorizon.value).lerp(u.uZenith.value, 0.35).multiplyScalar(1.35);
    this.hemi.groundColor.copy(u.uGrassA.value).multiplyScalar(0.8);
  }
}
