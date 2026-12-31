import { BufferGeometry, Float32BufferAttribute, InstancedMesh, Matrix4, ShaderMaterial } from 'three';
import { createRng } from '../core/MathUtils';
import { FOG_GLSL, type WorldUniforms } from './Shading';

/** Bando distante de pássaros, só para dar vida e escala ao céu. */
export class Birds {
  readonly mesh: InstancedMesh;
  private readonly geometry = new BufferGeometry();
  private readonly material: ShaderMaterial;

  constructor(uniforms: WorldUniforms) {
    this.geometry.setAttribute('position', new Float32BufferAttribute([0, 0, 0.5, 0, 0, -0.5, 1.6, 0, -0.35, 0, 0, 0.5, -1.6, 0, -0.35, 0, 0, -0.5], 3));
    this.material = new ShaderMaterial({
      uniforms: { ...uniforms },
      side: 2,
      vertexShader: /* glsl */ `
uniform float uTime;
varying vec3 vWorldPos;
void main() {
  vec4 seed = instanceMatrix[3];
  float t = uTime * 0.045 + floor(seed.x * 0.3) * 2.1;
  vec3 p = position;
  p.y += abs(p.x) * 0.55 * sin(uTime * (5.0 + seed.y) + seed.z * 5.0);
  float c = cos(-t); float s = sin(-t);
  p.xz = mat2(c, -s, s, c) * p.xz;
  float R = 210.0 + seed.x * 6.0;
  vec3 center = vec3(cos(t) * R, 74.0 + seed.y * 9.0 + 5.0 * sin(t * 3.0 + seed.z), sin(t) * R);
  vWorldPos = center + vec3(seed.z * 5.0, 0.0, seed.x * 4.0) + p;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorldPos, 1.0);
}`,
      fragmentShader: /* glsl */ `
varying vec3 vWorldPos;
${FOG_GLSL}
void main() {
  gl_FragColor = vec4(applyHaze(vec3(0.03, 0.032, 0.035), vWorldPos), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
    });
    this.mesh = new InstancedMesh(this.geometry, this.material, 26);
    const rng = createRng(8);
    const m = new Matrix4();
    for (let i = 0; i < 26; i++) this.mesh.setMatrixAt(i, m.makeTranslation(rng() * 9, rng() * 2, rng() * 9));
    this.mesh.frustumCulled = false;
  }

  dispose(): void {
    this.mesh.dispose();
    this.geometry.dispose();
    this.material.dispose();
  }
}
