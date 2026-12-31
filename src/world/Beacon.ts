import { AdditiveBlending, Color, CylinderGeometry, DoubleSide, Group, Mesh, ShaderMaterial } from 'three';
import { damp } from '../core/MathUtils';
import type { WorldUniforms } from './Shading';

const HEIGHT = 420;

/** Feixe vertical de luz visível de qualquer ponto do mapa. */
export class Beacon {
  readonly group = new Group();
  /** 0 = apagado, 1 = objetivo ativo. */
  target = 0;
  private readonly geometry = new CylinderGeometry(1, 1, HEIGHT, 20, 1, true).translate(0, HEIGHT / 2, 0);
  private readonly material: ShaderMaterial;

  constructor(uniforms: WorldUniforms, color: number, radius: number, base = 0) {
    this.material = new ShaderMaterial({
      uniforms: { uTime: uniforms.uTime, uNoise: uniforms.uNoise, uColor: { value: new Color(color) }, uPower: { value: 0 }, uRadius: { value: radius }, uBase: { value: base } },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      side: DoubleSide,
      vertexShader: /* glsl */ `
uniform float uRadius;
varying vec3 vN;
varying vec3 vView;
varying float vY;
varying float vAngle;
varying float vDist;
void main() {
  vec3 base = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vDist = distance(base.xz, cameraPosition.xz);
  // Engrossa com a distância para nunca ficar mais fino que alguns pixels.
  float grow = uRadius + vDist * 0.0034;
  vec3 w = base + vec3(position.x * grow, position.y, position.z * grow);
  vN = vec3(position.x, 0.0, position.z);
  vView = cameraPosition - w;
  vY = position.y;
  vAngle = atan(position.z, position.x);
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}`,
      fragmentShader: /* glsl */ `
uniform float uTime;
uniform float uPower;
uniform float uBase;
uniform vec3 uColor;
uniform sampler2D uNoise;
varying vec3 vN;
varying vec3 vView;
varying float vY;
varying float vAngle;
varying float vDist;
void main() {
  float facing = abs(dot(normalize(vN.xz), normalize(vView.xz)));
  float core = pow(facing, 7.0);
  float halo = pow(facing, 1.8);
  float flow = texture2D(uNoise, vec2(vAngle * 0.318, vY * 0.012 - uTime * 0.16)).r;
  float wisps = smoothstep(0.42, 0.75, flow);
  float fade = pow(1.0 - vY / ${HEIGHT.toFixed(1)}, 1.4);
  float near = mix(0.55, 1.0, smoothstep(10.0, 90.0, vDist));
  float a = (halo * (0.16 + wisps * 0.42) + core * 0.5) * fade * near * uPower * mix(0.12, 1.0, smoothstep(uBase * 0.55, uBase + 1.0, vY));
  gl_FragColor = vec4(mix(uColor, vec3(1.0), core * 0.45) * a, a);
  #include <colorspace_fragment>
}`,
    });
    const mesh = new Mesh(this.geometry, this.material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 5;
    this.group.add(mesh);
  }

  get power(): number { return this.material.uniforms.uPower!.value as number; }

  update(dt: number): void {
    const u = this.material.uniforms.uPower!;
    u.value = damp(u.value as number, this.target, 1.6, dt);
    this.group.visible = (u.value as number) > 0.004;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
