import {
  AdditiveBlending, CircleGeometry, Color, DoubleSide, Group, Mesh, MeshLambertMaterial, PointLight, ShaderMaterial, Vector3,
} from 'three';
import type { AssetFactory } from '../assets/AssetFactory';
import { ALTAR, WORLD } from '../core/Config';
import { createRng } from '../core/MathUtils';
import { Beacon } from './Beacon';
import type { Obstacles } from './Obstacles';
import { withWorld, type WorldUniforms } from './Shading';

/** Os dois monólitos avermelhados, o círculo de entrega e o farol vermelho. */
export class Altar {
  readonly group = new Group();
  readonly position = new Vector3(0, WORLD.ALTAR_HEIGHT, 0);
  /** 0..1: clarão durante uma entrega. */
  flare = 0;
  private readonly beacon: Beacon;
  private readonly runes: ShaderMaterial;
  private readonly light = new PointLight(0xff5a3c, 0, 70, 1.6);
  private readonly owned: { dispose(): void }[] = [];

  constructor(assets: AssetFactory, obstacles: Obstacles, uniforms: WorldUniforms) {
    this.group.position.copy(this.position);
    const stone = withWorld(new MeshLambertMaterial({ vertexColors: true }), uniforms);
    this.owned.push(stone);
    for (const s of [1, -1]) {
      const geo = assets.createMonolith(createRng(s > 0 ? 50 : 63));
      const m = new Mesh(geo, stone);
      m.position.x = -ALTAR.MONOLITH_OFFSET * s;
      m.rotation.y = s > 0 ? 0 : Math.PI;
      this.group.add(m);
      this.owned.push(geo);
      obstacles.add({
        x: -ALTAR.MONOLITH_OFFSET * s, z: 0, radius: ALTAR.MONOLITH_RADIUS,
        top: WORLD.ALTAR_HEIGHT + ALTAR.MONOLITH_HEIGHT, kind: 'pillar',
      });
    }

    const R = ALTAR.DELIVERY_RADIUS + 1;
    const disc = new CircleGeometry(R, 64).rotateX(-Math.PI / 2).translate(0, 0.06, 0);
    this.runes = new ShaderMaterial({
      uniforms: { uTime: uniforms.uTime, uNoise: uniforms.uNoise, uPower: { value: 1 }, uColor: { value: new Color(0xff4a2c) } },
      transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
      vertexShader: 'varying vec2 vP; void main() { vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
varying vec2 vP;
uniform float uTime;
uniform float uPower;
uniform vec3 uColor;
uniform sampler2D uNoise;
float line(float r, float at, float w) { return smoothstep(w, 0.0, abs(r - at)); }
void main() {
  float r = length(vP);
  float a = atan(vP.y, vP.x);
  float R = ${ALTAR.DELIVERY_RADIUS.toFixed(1)};
  float v = line(r, R, 0.12) + line(r, R - 2.0, 0.08) + line(r, 6.2, 0.1) * 0.8;
  // Runas: traços pseudoaleatórios em células ao longo do anel.
  float seg = (a + uTime * 0.012) * 9.0;
  float id = floor(seg);
  vec2 c = vec2(fract(seg), (R - r) / 2.0);
  float h1 = fract(sin(id * 91.7) * 4375.5);
  float h2 = fract(sin(id * 37.1) * 9631.3);
  float glyph = line(c.x, 0.25 + h1 * 0.4, 0.05) + line(c.y, 0.3 + h2 * 0.4, 0.05) * step(0.2, h1) + line(c.x + c.y * (h1 - 0.5), 0.6, 0.05) * step(h2, 0.7);
  v += glyph * step(0.16, c.x) * step(c.x, 0.84) * step(0.16, c.y) * step(c.y, 0.84);
  float worn = smoothstep(0.3, 0.55, texture2D(uNoise, vP * 0.035).r);
  float pulse = 0.65 + 0.35 * sin(uTime * 1.3 - r * 0.35);
  float glow = exp(-r * 0.16) * 0.32;
  float alpha = (v * worn * pulse * 0.75 + glow) * uPower;
  gl_FragColor = vec4(uColor * alpha, alpha);
  #include <colorspace_fragment>
}`,
    });
    const ring = new Mesh(disc, this.runes);
    ring.renderOrder = 2;
    this.beacon = new Beacon(uniforms, 0xff3b28, 2, 34);
    this.beacon.target = 0.85;
    this.light.position.set(0, 9, 3);
    this.group.add(ring, this.beacon.group, this.light);
    this.owned.push(disc, this.runes, this.beacon, this.light);
  }

  update(dt: number, glow: number): void {
    const p = glow + this.flare * 2.2;
    this.runes.uniforms.uPower!.value = p;
    this.beacon.target = 0.65 + glow * 0.2 + this.flare * 1.2;
    this.light.intensity = 260 * p;
    this.beacon.update(dt);
  }

  dispose(): void {
    this.owned.forEach((o) => o.dispose());
  }
}
