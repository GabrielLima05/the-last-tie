import { BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshLambertMaterial, type Vector3 } from 'three';
import { WORLD } from '../core/Config';
import { TAU, fbm, lerp, smoothstep } from '../core/MathUtils';
import { withWorld, type WorldUniforms } from './Shading';

/** Cordilheira no horizonte e a força que devolve o cavaleiro ao mapa. */
export class Boundary {
  readonly group = new Group();
  private readonly geometry: BufferGeometry;
  private readonly material: MeshLambertMaterial;

  constructor(uniforms: WorldUniforms) {
    const around = 340;
    const rings = 16;
    const pos: number[] = [];
    const idx: number[] = [];
    for (let r = 0; r <= rings; r++) {
      const radius = lerp(610, 1180, r / rings);
      for (let a = 0; a < around; a++) {
        const t = (a / around) * TAU;
        const x = Math.cos(t) * radius;
        const z = Math.sin(t) * radius;
        const ridge = 1 - Math.abs(fbm(x * 0.0036 + 60, z * 0.0036 + 60, 4, 409) * 2 - 1);
        const tall = 0.45 + fbm(Math.cos(t) * 1.6 + 5, Math.sin(t) * 1.6 + 5, 2, 12);
        pos.push(x, -20 + smoothstep(600, 900, radius) * (30 + ridge * ridge * 215 * tall), z);
        if (r < rings) {
          const i = r * around + a;
          const j = r * around + ((a + 1) % around);
          idx.push(i, j, i + around, j, j + around, i + around);
        }
      }
    }
    this.geometry = new BufferGeometry();
    this.geometry.setAttribute('position', new Float32BufferAttribute(pos, 3));
    this.geometry.setIndex(idx);
    this.geometry.computeVertexNormals();
    this.material = withWorld(new MeshLambertMaterial({ color: 0x5e625c }), uniforms, {
      key: 'mountains',
      fragmentHead: 'uniform sampler2D uNoise; uniform vec3 uGrassA;',
      fragmentColor: /* glsl */ `
float mStrata = texture2D(uNoise, vec2(vWorldPos.y * 0.006 + vWorldPos.x * 0.001, vWorldPos.z * 0.0016)).b;
diffuseColor.rgb *= 0.6 + 0.7 * mStrata;
diffuseColor.rgb = mix(uGrassA * 0.9, diffuseColor.rgb, smoothstep(50.0, 130.0, vWorldPos.y + mStrata * 40.0));`,
    });
    const mesh = new Mesh(this.geometry, this.material);
    mesh.frustumCulled = false;
    this.group.add(mesh);
  }

  /** Empurra de leve para dentro a partir de EDGE_RADIUS; a força cresce até ficar intransponível. */
  apply(position: Vector3, velocity: Vector3, dt: number): number {
    const r = Math.hypot(position.x, position.z);
    if (r <= WORLD.EDGE_RADIUS) return 0;
    const depth = (r - WORLD.EDGE_RADIUS) / (WORLD.EDGE_HARD_RADIUS - WORLD.EDGE_RADIUS);
    const push = WORLD.EDGE_FORCE * depth * (1 + 2.5 * depth);
    const nx = position.x / r;
    const nz = position.z / r;
    velocity.x -= nx * push * dt;
    velocity.z -= nz * push * dt;
    const outward = velocity.x * nx + velocity.z * nz;
    if (outward > 0) {
      const cut = outward * Math.min(1, depth);
      velocity.x -= nx * cut;
      velocity.z -= nz * cut;
    }
    return Math.min(1, depth);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
