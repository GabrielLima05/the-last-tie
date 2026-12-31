import { BufferAttribute, BufferGeometry, Color, Vector3, type ColorRepresentation } from 'three';
import { clamp, lerp, smoothstep } from '../core/MathUtils';

export type P3 = readonly [number, number, number];

/** Músculo ou osso: um cone arredondado de `a` até `b`, fundido aos vizinhos. */
export interface Muscle {
  readonly bone: string;
  readonly a: P3;
  readonly b: P3;
  readonly ra: number;
  readonly rb: number;
  /** Achatamento lateral: 1 = redondo, menor que 1 = mais estreito em x. */
  readonly flat?: number;
  /** Raio da fusão com o que veio antes. */
  readonly k?: number;
  readonly color?: ColorRepresentation;
  /** Escava em vez de somar. */
  readonly carve?: boolean;
}

interface Prepared extends Muscle { d: P3; len2: number; w: number; tint: Color | null }

/** Vértice pronto para ter cor: posição de repouso, normal e oclusão (0 escuro, 1 aberto). */
export type Painter = (p: Vector3, n: Vector3, c: Color, occlusion: number) => void;

/**
 * Escultura por campo de distância. Os músculos são descritos só no lado esquerdo (x >= 0);
 * o direito é o espelho. O resultado é uma malha única, sem emendas nas articulações.
 */
export class Sculpture {
  private readonly parts: Prepared[];
  private readonly base: Color;

  constructor(muscles: readonly Muscle[], base: ColorRepresentation, private readonly bones: ReadonlyMap<string, number>) {
    this.base = new Color(base);
    this.parts = muscles.map((m) => {
      const d: P3 = [m.b[0] - m.a[0], m.b[1] - m.a[1], m.b[2] - m.a[2]];
      return { ...m, d, len2: d[0] ** 2 + d[1] ** 2 + d[2] ** 2, w: m.flat ?? 1, tint: m.color === undefined ? null : new Color(m.color) };
    });
  }

  private static distance(m: Prepared, x: number, y: number, z: number): number {
    const px = x - m.a[0];
    const py = y - m.a[1];
    const pz = z - m.a[2];
    const t = m.len2 > 0 ? clamp((px * m.d[0] + py * m.d[1] + pz * m.d[2]) / m.len2, 0, 1) : 0;
    const qx = (px - m.d[0] * t) / m.w;
    const qy = py - m.d[1] * t;
    const qz = pz - m.d[2] * t;
    return (Math.sqrt(qx * qx + qy * qy + qz * qz) - (m.ra + (m.rb - m.ra) * t)) * Math.min(1, m.w);
  }

  field(xSigned: number, y: number, z: number): number {
    const x = Math.abs(xSigned);
    let f = 1e3;
    for (const m of this.parts) {
      const d = Sculpture.distance(m, x, y, z);
      const k = m.k ?? 0.05;
      if (m.carve) {
        const h = Math.max(k - Math.abs(f + d), 0) / k;
        f = Math.max(f, -d) + h * h * k * 0.25;
      } else {
        const h = Math.max(k - Math.abs(f - d), 0) / k;
        f = Math.min(f, d) - h * h * k * 0.25;
      }
    }
    return f;
  }

  /** Pesos de até 4 ossos em um ponto, com transição suave nas juntas. */
  weights(p: Vector3, index: number[], weight: number[]): void {
    const x = Math.abs(p.x);
    const left = smoothstep(-0.035, 0.035, p.x);
    const totals = new Map<number, number>();
    let min = Infinity;
    const ds = this.parts.map((m) => {
      const d = m.carve ? 1e3 : Sculpture.distance(m, x, p.y, p.z);
      min = Math.min(min, d);
      return d;
    });
    this.parts.forEach((m, i) => {
      const w = Math.exp(-(ds[i]! - min) / 0.032);
      if (w < 0.01) return;
      const add = (name: string, amount: number): void => {
        const b = this.bones.get(name);
        if (b === undefined) throw new Error(`Osso desconhecido: ${name}`);
        if (amount > 0) totals.set(b, (totals.get(b) ?? 0) + amount);
      };
      if (this.bones.has(m.bone)) add(m.bone, w);
      else {
        add(`${m.bone}L`, w * left);
        add(`${m.bone}R`, w * (1 - left));
      }
    });
    const top = [...totals].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const sum = top.reduce((s, e) => s + e[1], 0);
    for (let i = 0; i < 4; i++) {
      index.push(top[i]?.[0] ?? 0);
      weight.push((top[i]?.[1] ?? 0) / sum);
    }
  }

  private tint(p: Vector3, out: Color): void {
    const x = Math.abs(p.x);
    let min = Infinity;
    const ds = this.parts.map((m) => {
      const d = m.carve ? 1e3 : Sculpture.distance(m, x, p.y, p.z);
      min = Math.min(min, d);
      return d;
    });
    let r = 0;
    let g = 0;
    let b = 0;
    let sum = 0;
    this.parts.forEach((m, i) => {
      const w = Math.exp(-(ds[i]! - min) / 0.007);
      const c = m.tint ?? this.base;
      r += c.r * w;
      g += c.g * w;
      b += c.b * w;
      sum += w;
    });
    out.setRGB(r / sum, g / sum, b / sum);
  }

  /** Converte o campo em malha com pesos. `shell` permite recortar ou engrossar (mantas, armaduras). */
  build(cell: number, paint?: Painter, shell?: (f: number, x: number, y: number, z: number) => number): BufferGeometry {
    const lo = new Vector3(Infinity, Infinity, Infinity);
    const hi = new Vector3(-Infinity, -Infinity, -Infinity);
    for (const m of this.parts) {
      if (m.carve) continue;
      for (const [c, r] of [[m.a, m.ra], [m.b, m.rb]] as const) {
        lo.y = Math.min(lo.y, c[1] - r);
        lo.z = Math.min(lo.z, c[2] - r);
        hi.x = Math.max(hi.x, c[0] + r * Math.max(1, m.w));
        hi.y = Math.max(hi.y, c[1] + r);
        hi.z = Math.max(hi.z, c[2] + r);
      }
    }
    const pad = cell * 2 + 0.045;
    hi.addScalar(pad);
    lo.y -= pad;
    lo.z -= pad;
    // Grade simétrica em x: só metade precisa ser calculada.
    const half = Math.ceil(hi.x / cell);
    const nx = half * 2 + 1;
    const ny = Math.ceil((hi.y - lo.y) / cell) + 1;
    const nz = Math.ceil((hi.z - lo.z) / cell) + 1;
    const sample = (x: number, y: number, z: number): number => {
      const f = this.field(x, y, z);
      return shell ? shell(f, Math.abs(x), y, z) : f;
    };
    const F = new Float32Array(nx * ny * nz);
    const at = (i: number, j: number, k: number): number => (k * ny + j) * nx + i;
    for (let k = 0; k < nz; k++) {
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i <= half; i++) {
          const f = sample(i * cell, lo.y + j * cell, lo.z + k * cell);
          F[at(half + i, j, k)] = f;
          F[at(half - i, j, k)] = f;
          // Longe da superfície dá para pular células: o campo é uma distância.
          const skip = Math.floor(Math.abs(f) / cell / 2) - 1;
          for (let s = 0; s < skip && i < half; s++) {
            i++;
            F[at(half + i, j, k)] = f;
            F[at(half - i, j, k)] = f;
          }
        }
      }
    }
    return this.extract(F, nx, ny, nz, half, lo, cell, sample, paint);
  }

  /** Surface nets: um vértice por célula cortada pela superfície. */
  private extract(
    F: Float32Array, nx: number, ny: number, nz: number, half: number, lo: Vector3, cell: number,
    sample: (x: number, y: number, z: number) => number, paint?: Painter,
  ): BufferGeometry {
    const ids = new Int32Array(F.length).fill(-1);
    const pos: number[] = [];
    const at = (i: number, j: number, k: number): number => (k * ny + j) * nx + i;
    for (let k = 0; k < nz - 1; k++) {
      for (let j = 0; j < ny - 1; j++) {
        for (let i = 0; i < nx - 1; i++) {
          let mask = 0;
          for (let c = 0; c < 8; c++) if (F[at(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2))]! < 0) mask |= 1 << c;
          if (mask === 0 || mask === 255) continue;
          let x = 0;
          let y = 0;
          let z = 0;
          let n = 0;
          for (let c = 0; c < 8; c++) {
            for (const bit of [1, 2, 4]) {
              if (c & bit) continue;
              const e = c | bit;
              if (((mask >> c) & 1) === ((mask >> e) & 1)) continue;
              const f0 = F[at(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2))]!;
              const f1 = F[at(i + (e & 1), j + ((e >> 1) & 1), k + (e >> 2))]!;
              const t = f0 / (f0 - f1);
              x += lerp(c & 1, e & 1, t);
              y += lerp((c >> 1) & 1, (e >> 1) & 1, t);
              z += lerp(c >> 2, e >> 2, t);
              n++;
            }
          }
          ids[at(i, j, k)] = pos.length / 3;
          pos.push((i - half + x / n) * cell, lo.y + (j + y / n) * cell, lo.z + (k + z / n) * cell);
        }
      }
    }
    const idx: number[] = [];
    const quad = (a: number, b: number, c: number, d: number, flip: boolean): void => {
      if (flip) idx.push(a, c, b, a, d, c);
      else idx.push(a, b, c, a, c, d);
    };
    for (let k = 1; k < nz - 1; k++) {
      for (let j = 1; j < ny - 1; j++) {
        for (let i = 1; i < nx - 1; i++) {
          const inside = F[at(i, j, k)]! < 0;
          if (inside !== F[at(i + 1, j, k)]! < 0) quad(ids[at(i, j - 1, k - 1)]!, ids[at(i, j, k - 1)]!, ids[at(i, j, k)]!, ids[at(i, j - 1, k)]!, !inside);
          if (inside !== F[at(i, j + 1, k)]! < 0) quad(ids[at(i - 1, j, k - 1)]!, ids[at(i - 1, j, k)]!, ids[at(i, j, k)]!, ids[at(i, j, k - 1)]!, !inside);
          if (inside !== F[at(i, j, k + 1)]! < 0) quad(ids[at(i - 1, j - 1, k)]!, ids[at(i, j - 1, k)]!, ids[at(i, j, k)]!, ids[at(i - 1, j, k)]!, !inside);
        }
      }
    }

    const count = pos.length / 3;
    const nor = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const skinIndex: number[] = [];
    const skinWeight: number[] = [];
    const p = new Vector3();
    const n = new Vector3();
    const c = new Color();
    const e = cell * 0.6;
    for (let v = 0; v < count; v++) {
      p.fromArray(pos, v * 3);
      n.set(
        sample(p.x + e, p.y, p.z) - sample(p.x - e, p.y, p.z),
        sample(p.x, p.y + e, p.z) - sample(p.x, p.y - e, p.z),
        sample(p.x, p.y, p.z + e) - sample(p.x, p.y, p.z - e),
      ).normalize();
      n.toArray(nor, v * 3);
      const near = sample(p.x + n.x * 0.05, p.y + n.y * 0.05, p.z + n.z * 0.05) / 0.05;
      const far = sample(p.x + n.x * 0.16, p.y + n.y * 0.16, p.z + n.z * 0.16) / 0.16;
      const occlusion = clamp(0.5 * near + 0.5 * far, 0, 1);
      this.tint(p, c);
      paint?.(p, n, c, occlusion);
      c.multiplyScalar(0.45 + 0.55 * occlusion).toArray(col, v * 3);
      this.weights(p, skinIndex, skinWeight);
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    geo.setAttribute('normal', new BufferAttribute(nor, 3));
    geo.setAttribute('color', new BufferAttribute(col, 3));
    geo.setAttribute('skinIndex', new BufferAttribute(new Uint16Array(skinIndex), 4));
    geo.setAttribute('skinWeight', new BufferAttribute(new Float32Array(skinWeight), 4));
    geo.setIndex(idx);
    return geo;
  }

  /** Prende cada vértice de uma peça solta aos ossos da escultura mais próxima. */
  drape(geo: BufferGeometry): BufferGeometry {
    const pos = geo.getAttribute('position');
    const skinIndex: number[] = [];
    const skinWeight: number[] = [];
    const p = new Vector3();
    for (let i = 0; i < pos.count; i++) this.weights(p.fromBufferAttribute(pos, i), skinIndex, skinWeight);
    return withSkin(geo, skinIndex, skinWeight);
  }
}

/** Prende uma peça inteira a um único osso. */
export function rigid(geo: BufferGeometry, bone: number): BufferGeometry {
  const n = geo.getAttribute('position').count;
  return withSkin(geo, Array.from({ length: n * 4 }, (_, i) => (i % 4 === 0 ? bone : 0)), Array.from({ length: n * 4 }, (_, i) => (i % 4 === 0 ? 1 : 0)));
}

export function withSkin(geo: BufferGeometry, index: number[], weight: number[]): BufferGeometry {
  geo.setAttribute('skinIndex', new BufferAttribute(new Uint16Array(index), 4));
  geo.setAttribute('skinWeight', new BufferAttribute(new Float32Array(weight), 4));
  return geo;
}
