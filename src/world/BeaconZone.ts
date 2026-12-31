import {
  AdditiveBlending, Color, DoubleSide, Group, Mesh, MeshLambertMaterial, PlaneGeometry, ShaderMaterial, Vector3,
} from 'three';
import type { AssetFactory } from '../assets/AssetFactory';
import { createRng } from '../core/MathUtils';
import { Beacon } from './Beacon';
import type { Obstacles } from './Obstacles';
import { withWorld, type WorldUniforms } from './Shading';
import type { Terrain } from './Terrain';

/** Portal de pedra com véu de luz e o farol verde de uma caçada. */
export class BeaconZone {
  readonly group = new Group();
  readonly position: Vector3;
  private readonly beacon: Beacon;
  private readonly owned: { dispose(): void }[] = [];

  constructor(index: number, x: number, z: number, terrain: Terrain, obstacles: Obstacles, assets: AssetFactory, uniforms: WorldUniforms) {
    const y = terrain.heightAt(x, z);
    this.position = new Vector3(x, y, z);
    this.group.position.copy(this.position);
    // O portal fica de frente para quem chega do altar.
    const yaw = Math.atan2(-x, -z);

    const stone = withWorld(new MeshLambertMaterial({ vertexColors: true }), uniforms);
    const shrineGeo = assets.createShrine(createRng(400 + index));
    const shrine = new Mesh(shrineGeo, stone);
    shrine.rotation.y = yaw;
    this.group.add(shrine);
    for (const s of [1, -1]) {
      obstacles.add({ x: x + Math.cos(yaw) * 4.1 * s, z: z - Math.sin(yaw) * 4.1 * s, radius: 1.35, top: y + 9, kind: 'pillar' });
    }

    this.beacon = new Beacon(uniforms, 0x35ff9a, 1.5);
    const veilGeo = new PlaneGeometry(6.6, 8.2).translate(0, 4, 0);
    const veilMat = new ShaderMaterial({
      uniforms: { uTime: uniforms.uTime, uNoise: uniforms.uNoise, uPower: { value: 0 }, uColor: { value: new Color(0x3dffa8) } },
      transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending,
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
varying vec2 vUv;
uniform float uTime;
uniform float uPower;
uniform vec3 uColor;
uniform sampler2D uNoise;
void main() {
  float n = texture2D(uNoise, vec2(vUv.x * 0.7, vUv.y * 0.35 - uTime * 0.09)).r;
  float m = texture2D(uNoise, vec2(vUv.x * 1.6 + n * 0.2, vUv.y * 0.8 - uTime * 0.2)).b;
  float side = smoothstep(0.0, 0.18, vUv.x) * smoothstep(1.0, 0.82, vUv.x);
  float rise = pow(1.0 - vUv.y, 0.8);
  float a = side * rise * (0.12 + smoothstep(0.55, 0.95, m) * 0.7 + smoothstep(0.5, 0.75, n) * 0.4) * uPower;
  gl_FragColor = vec4(uColor * a, a);
  #include <colorspace_fragment>
}`,
    });
    const veil = new Mesh(veilGeo, veilMat);
    veil.rotation.y = yaw;
    veil.renderOrder = 4;
    veil.onBeforeRender = () => { veilMat.uniforms.uPower!.value = this.beacon.power; };
    this.group.add(veil, this.beacon.group);
    this.owned.push(stone, shrineGeo, veilGeo, veilMat, this.beacon);
  }

  set active(on: boolean) { this.beacon.target = on ? 1 : 0; }

  update(dt: number): void {
    this.beacon.update(dt);
  }

  dispose(): void {
    this.owned.forEach((o) => o.dispose());
  }
}
