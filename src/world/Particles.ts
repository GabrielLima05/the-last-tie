import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, NormalBlending, Points, ShaderMaterial, type ColorRepresentation } from 'three';

export interface Emission {
  x: number; y: number; z: number;
  vx?: number; vy?: number; vz?: number;
  life: number;
  size: number;
  /** Multiplicador do tamanho ao fim da vida. */
  grow?: number;
  alpha: number;
  color: ColorRepresentation;
  gravity?: number;
  drag?: number;
}

/** Reserva fixa de partículas; nada é alocado durante o jogo. */
export class Particles {
  readonly points: Points<BufferGeometry, ShaderMaterial>;
  private cursor = 0;
  private readonly pos: Float32Array;
  private readonly col: Float32Array;
  private readonly size: Float32Array;
  /** vx, vy, vz, idade, vida, tamanho, crescimento, alfa, gravidade, arrasto */
  private readonly sim: Float32Array;
  private readonly tmp = new Color();
  private static readonly STRIDE = 10;

  constructor(private readonly capacity: number, additive: boolean) {
    this.pos = new Float32Array(capacity * 3);
    this.col = new Float32Array(capacity * 4);
    this.size = new Float32Array(capacity);
    this.sim = new Float32Array(capacity * Particles.STRIDE);
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(this.pos, 3));
    geo.setAttribute('aColor', new BufferAttribute(this.col, 4));
    geo.setAttribute('aSize', new BufferAttribute(this.size, 1));
    this.points = new Points(geo, new ShaderMaterial({
      uniforms: { uScale: { value: 600 } },
      transparent: true,
      depthWrite: false,
      blending: additive ? AdditiveBlending : NormalBlending,
      vertexShader: /* glsl */ `
attribute vec4 aColor;
attribute float aSize;
uniform float uScale;
varying vec4 vColor;
void main() {
  vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = min(aSize * uScale / max(-mv.z, 0.1), 260.0);
}`,
      fragmentShader: /* glsl */ `
varying vec4 vColor;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = vColor.a * ${additive ? 'pow(max(1.0 - d, 0.0), 1.6)' : 'smoothstep(1.0, 0.1, d)'};
  if (a < 0.004) discard;
  gl_FragColor = vec4(vColor.rgb, a);
  #include <colorspace_fragment>
}`,
    }));
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 8 : 6;
  }

  emit(e: Emission): void {
    const i = this.cursor;
    this.cursor = (i + 1) % this.capacity;
    this.pos.set([e.x, e.y, e.z], i * 3);
    this.sim.set([e.vx ?? 0, e.vy ?? 0, e.vz ?? 0, 0, e.life, e.size, e.grow ?? 1, e.alpha, e.gravity ?? 0, e.drag ?? 0], i * Particles.STRIDE);
    this.tmp.set(e.color).toArray(this.col, i * 4);
  }

  update(dt: number, viewportHeight: number): void {
    const { pos, col, size, sim } = this;
    this.points.material.uniforms.uScale!.value = viewportHeight * 0.9;
    for (let i = 0; i < this.capacity; i++) {
      const s = i * Particles.STRIDE;
      const life = sim[s + 4]!;
      if (life <= 0) continue;
      const age = (sim[s + 3]! += dt);
      if (age >= life) {
        sim[s + 4] = 0;
        size[i] = 0;
        col[i * 4 + 3] = 0;
        continue;
      }
      const drag = Math.exp(-sim[s + 9]! * dt);
      sim[s] = sim[s]! * drag;
      sim[s + 1] = sim[s + 1]! * drag - sim[s + 8]! * dt;
      sim[s + 2] = sim[s + 2]! * drag;
      pos[i * 3] = pos[i * 3]! + sim[s]! * dt;
      pos[i * 3 + 1] = pos[i * 3 + 1]! + sim[s + 1]! * dt;
      pos[i * 3 + 2] = pos[i * 3 + 2]! + sim[s + 2]! * dt;
      const t = age / life;
      size[i] = sim[s + 5]! * (1 + (sim[s + 6]! - 1) * t);
      col[i * 4 + 3] = sim[s + 7]! * Math.min(1, t * 8) * (1 - t);
    }
    const g = this.points.geometry;
    g.getAttribute('position').needsUpdate = true;
    g.getAttribute('aColor').needsUpdate = true;
    g.getAttribute('aSize').needsUpdate = true;
  }

  clear(): void {
    this.sim.fill(0);
    this.size.fill(0);
    this.col.fill(0);
  }

  dispose(): void {
    this.points.geometry.dispose();
    this.points.material.dispose();
  }
}
