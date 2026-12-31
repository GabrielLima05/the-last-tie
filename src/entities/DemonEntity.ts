import { DoubleSide, Group, Mesh, PlaneGeometry, ShaderMaterial, type Vector3 } from 'three';
import { WORLD } from '../core/Config';
import { clamp, damp } from '../core/MathUtils';
import type { WorldUniforms } from '../world/Shading';

/** Rosto de luz vermelha e branca suspenso entre os monólitos. */
export class DemonEntity {
  readonly group = new Group();
  /** 0..1: boca aberta enquanto fala. */
  speaking = false;
  flare = 0;
  private readonly geometry = new PlaneGeometry(17, 25, 1, 1);
  private readonly material: ShaderMaterial;
  private mouth = 0;
  private time = 0;

  constructor(uniforms: WorldUniforms) {
    this.material = new ShaderMaterial({
      uniforms: { uTime: uniforms.uTime, uNoise: uniforms.uNoise, uPower: { value: 1 }, uMouth: { value: 0 } },
      transparent: true, depthWrite: false, side: DoubleSide, premultipliedAlpha: true,
      vertexShader: 'varying vec2 vP; void main() { vP = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
varying vec2 vP;
uniform float uTime;
uniform float uPower;
uniform float uMouth;
uniform sampler2D uNoise;
void main() {
  vec2 p = vP * vec2(1.0, 1.3);
  float n1 = texture2D(uNoise, vec2(p.x * 0.32, p.y * 0.2 - uTime * 0.07)).r - 0.5;
  float n2 = texture2D(uNoise, vec2(p.x * 0.8 + 0.3, p.y * 0.42 - uTime * 0.17)).b - 0.6;
  vec2 q = p + vec2(n1 * 0.22, n1 * 0.1);
  // Contorno: crânio alongado que se desfaz em chama para cima.
  float up = max(p.y, 0.0);
  float jaw = mix(1.0, 0.62, smoothstep(0.1, -0.9, p.y));
  float r = length(vec2(q.x / (0.62 * jaw), q.y / 0.92));
  float body = smoothstep(1.12 + n2 * 0.55 + up * 0.15, 0.35, r);
  float rim = smoothstep(0.2, 0.0, abs(r - 0.82 - n2 * 0.25));
  // Olhos amendoados e inclinados.
  vec2 e = vec2(abs(q.x) - 0.245, q.y - 0.2);
  e = mat2(0.93, -0.37, 0.37, 0.93) * e;
  float eye = smoothstep(1.0, 0.45, length(e / vec2(0.15, 0.052)));
  float socket = smoothstep(1.0, 0.2, length(e / vec2(0.25, 0.17)));
  float brow = smoothstep(0.045, 0.0, abs(e.y - 0.125 - e.x * 0.12)) * smoothstep(0.24, 0.1, abs(e.x));
  float nose = smoothstep(0.05, 0.0, abs(abs(q.x) - 0.045 - (0.1 - q.y) * 0.09)) * smoothstep(-0.18, -0.08, q.y) * smoothstep(0.16, 0.02, q.y);
  float open = 0.035 + uMouth * 0.12;
  float mouthD = length(vec2(q.x / 0.27, (q.y + 0.42 + q.x * q.x * 0.5) / open));
  float mouth = smoothstep(1.0, 0.55, mouthD);
  float lips = smoothstep(0.4, 0.0, abs(mouthD - 1.15));
  float streak = smoothstep(0.05, 0.35, n2 + 0.12);
  float dark = clamp(socket * (1.0 - eye) + mouth, 0.0, 1.0);
  float glow = body * (0.26 + streak * 0.42) * (1.0 - dark * 0.92);
  glow += (rim * 0.45 + brow * 0.6 + nose * 0.4 + lips * 0.5) * body;
  vec3 color = mix(vec3(0.85, 0.06, 0.03), vec3(1.0, 0.42, 0.26), clamp(glow * 1.1, 0.0, 1.0)) * glow * 0.95;
  color += vec3(1.0, 0.9, 0.82) * (eye * 1.4 + mouth * uMouth * 0.35 + rim * body * 0.12);
  float halo = exp(-dot(vP, vP) * 2.6) * 0.16;
  color += vec3(1.0, 0.16, 0.08) * halo;
  float edge = smoothstep(1.0, 0.72, abs(vP.x)) * smoothstep(1.0, 0.78, abs(vP.y));
  float flick = 0.92 + 0.08 * sin(uTime * 7.0) * sin(uTime * 3.1);
  float solid = body * 0.82 * edge * min(uPower, 1.0);
  gl_FragColor = vec4(color * edge * uPower * flick, solid);
  #include <colorspace_fragment>
}`,
    });
    const face = new Mesh(this.geometry, this.material);
    face.renderOrder = 6;
    this.group.add(face);
    this.group.position.set(0, WORLD.ALTAR_HEIGHT + 16, 0);
  }

  update(dt: number, viewer: Vector3, glow: number): void {
    this.time += dt;
    const talk = this.speaking ? 0.45 + 0.35 * Math.sin(this.time * 9) + 0.2 * Math.sin(this.time * 23) : 0;
    this.mouth = damp(this.mouth, clamp(talk + this.flare, 0, 1.4), 12, dt);
    this.material.uniforms.uMouth!.value = this.mouth;
    this.material.uniforms.uPower!.value = 0.55 + glow * 0.4 + this.flare * 1.1;
    // Acompanha quem olha, mas nunca encosta nos monólitos.
    const yaw = Math.atan2(viewer.x, viewer.z);
    this.group.rotation.y = Math.abs(yaw) > Math.PI / 2 ? Math.PI + clamp(yaw - Math.sign(yaw) * Math.PI, -0.6, 0.6) : clamp(yaw, -0.6, 0.6);
    this.group.position.y = WORLD.ALTAR_HEIGHT + 16 + Math.sin(this.time * 0.7) * 0.5;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
