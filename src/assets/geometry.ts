import {
  BufferAttribute, BufferGeometry, Color, ConeGeometry, Float32BufferAttribute, IcosahedronGeometry,
  Vector3, type ColorRepresentation,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { fbm, type Rng } from '../core/MathUtils';

export interface Section {
  readonly p: readonly [number, number, number];
  /** Meia-largura (eixo lateral) e meia-altura da elipse. */
  readonly rx: number;
  readonly ry: number;
  readonly color?: ColorRepresentation;
}

export interface LoftOptions {
  readonly color: ColorRepresentation;
  /** Cor do lado oposto à normal da curva (barriga). */
  readonly under?: ColorRepresentation;
  readonly side?: 'x' | 'z';
  readonly radial?: number;
}

const _t = new Vector3();
const _s = new Vector3();
const _n = new Vector3();

/** Pele contínua por cima de seções elípticas: base de todos os corpos orgânicos. */
export function loft(sections: readonly Section[], opt: LoftOptions): BufferGeometry {
  const radial = opt.radial ?? 10;
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const base = new Color(opt.color);
  const under = opt.under === undefined ? null : new Color(opt.under);
  const c = new Color();
  const at = (i: number): Vector3 => new Vector3(...sections[i]!.p);
  const last = sections.length - 1;

  sections.forEach((sec, i) => {
    _t.copy(at(Math.min(i + 1, last))).sub(at(Math.max(i - 1, 0))).normalize();
    _s.set(opt.side === 'z' ? 0 : 1, 0, opt.side === 'z' ? 1 : 0);
    _s.addScaledVector(_t, -_s.dot(_t)).normalize();
    _n.crossVectors(_t, _s);
    for (let j = 0; j < radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const ca = Math.cos(a) * sec.rx;
      const sa = Math.sin(a) * sec.ry;
      pos.push(sec.p[0] + _s.x * ca + _n.x * sa, sec.p[1] + _s.y * ca + _n.y * sa, sec.p[2] + _s.z * ca + _n.z * sa);
      c.copy(sec.color === undefined ? base : _tmp.set(sec.color));
      if (under) c.lerp(under, Math.max(0, -Math.sin(a) - 0.15) / 0.85);
      col.push(c.r, c.g, c.b);
    }
  });
  for (let i = 0; i < last; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * radial + j;
      const b = i * radial + ((j + 1) % radial);
      idx.push(a, b, a + radial, b, b + radial, a + radial);
    }
  }
  for (const end of [0, last]) {
    const sec = sections[end]!;
    // A tampa tem vértices próprios para não entortar as normais da lateral nas emendas.
    const ring = pos.length / 3;
    pos.push(...pos.slice(end * radial * 3, (end + 1) * radial * 3));
    col.push(...col.slice(end * radial * 3, (end + 1) * radial * 3));
    const center = pos.length / 3;
    pos.push(...sec.p);
    c.set(sec.color ?? opt.color);
    col.push(c.r, c.g, c.b);
    for (let j = 0; j < radial; j++) {
      const a = ring + j;
      const b = ring + ((j + 1) % radial);
      if (end === 0) idx.push(center, b, a);
      else idx.push(center, a, b);
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}
const _tmp = new Color();

/** Deixa uma geometria do Three no formato comum (posição, normal, cor, índice). */
export function paint(geo: BufferGeometry, color: ColorRepresentation, shade?: (p: Vector3, c: Color) => void): BufferGeometry {
  geo.deleteAttribute('uv');
  const count = geo.getAttribute('position').count;
  if (!geo.index) geo.setIndex(Array.from({ length: count }, (_, i) => i));
  const data = new Float32Array(count * 3);
  const base = new Color(color);
  const c = new Color();
  const p = new Vector3();
  for (let i = 0; i < count; i++) {
    c.copy(base);
    shade?.(p.fromBufferAttribute(geo.getAttribute('position'), i), c);
    c.toArray(data, i * 3);
  }
  geo.setAttribute('color', new BufferAttribute(data, 3));
  return geo;
}

/** Une e descarta as partes. */
export function merge(parts: BufferGeometry[]): BufferGeometry {
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  if (!merged) throw new Error('Geometrias incompatíveis ao unir um modelo');
  return merged;
}

/** Normais por face, para pedra com aspecto lascado. */
export function faceted(geo: BufferGeometry): BufferGeometry {
  const flat = geo.index ? geo.toNonIndexed() : geo.clone();
  geo.dispose();
  flat.computeVertexNormals();
  return flat;
}

/** Bloco de pedra irregular, com base em y = 0. */
export function stoneBlock(w: number, h: number, d: number, rng: Rng, color: ColorRepresentation, moss = 0): BufferGeometry {
  const geo = new IcosahedronGeometry(1, 3);
  const pos = geo.getAttribute('position');
  const seed = Math.floor(rng() * 1000);
  const v = new Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    // Superelipse: aproxima a esfera de uma caixa com quinas gastas.
    const k = Math.pow(Math.abs(v.x) ** 7 + Math.abs(v.y) ** 7 + Math.abs(v.z) ** 7, 1 / 7);
    v.divideScalar(k);
    const n = fbm(v.x * 1.7 + v.y * 2.3 + 20, v.z * 1.7 - v.y * 1.1 + 20, 3, seed) - 0.5;
    v.multiplyScalar(1 + n * 0.22);
    pos.setXYZ(i, v.x * w * 0.5, (v.y * 0.5 + 0.5) * h, v.z * d * 0.5);
  }
  const flat = faceted(geo);
  const normal = flat.getAttribute('normal');
  let i = 0;
  return paint(flat, color, (p, c) => {
    const ny = normal.getY(i++);
    const g = 0.78 + 0.44 * fbm(p.x * 0.9 + p.y * 0.7 + 30, p.z * 0.9 + p.y * 0.4 + 30, 3, seed + 3);
    c.multiplyScalar(g);
    if (moss > 0 && ny > 0.35) c.lerp(_tmp.set(0x56682f), moss * Math.min(1, ny));
  });
}

export function boulder(rng: Rng, color: ColorRepresentation): BufferGeometry {
  const geo = new IcosahedronGeometry(1, 2);
  const pos = geo.getAttribute('position');
  const seed = Math.floor(rng() * 1000);
  const v = new Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const n = fbm(v.x * 1.3 + v.y + 20, v.z * 1.3 - v.y * 0.7 + 20, 3, seed);
    v.multiplyScalar(0.68 + n * 0.64);
    pos.setXYZ(i, v.x, v.y * 0.72, v.z);
  }
  const flat = faceted(geo);
  const normal = flat.getAttribute('normal');
  let i = 0;
  return paint(flat, color, (p, c) => {
    c.multiplyScalar(0.7 + 0.6 * fbm(p.x * 2 + 20, p.z * 2 + p.y + 20, 3, seed + 2));
    if (normal.getY(i++) > 0.75) c.lerp(_tmp.set(0x5c6a38), 0.4);
  });
}

/** Camada de galhos de pinheiro: cone com franja recortada e caída. */
export function pineLayer(radius: number, height: number, y: number, rng: Rng, color: ColorRepresentation): BufferGeometry {
  const spokes = 14;
  const geo = new ConeGeometry(radius, height, spokes, 2, true);
  const pos = geo.getAttribute('position');
  const spin = rng() * 6;
  const jag = Array.from({ length: spokes }, (_, i) => (i % 2 ? 0.62 : 1) * (0.82 + rng() * 0.36));
  for (let i = 0; i < pos.count; i++) {
    const v = new Vector3().fromBufferAttribute(pos, i);
    const t = 0.5 - v.y / height;
    const spoke = i % (spokes + 1) % spokes;
    const k = 1 + (jag[spoke]! - 1) * t;
    const a = Math.atan2(v.z, v.x) + spin;
    const r = Math.hypot(v.x, v.z) * k;
    pos.setXYZ(i, Math.cos(a) * r, v.y + y - t * t * radius * 0.22 * (spoke % 2 ? 0.4 : 1.2), Math.sin(a) * r);
  }
  geo.computeVertexNormals();
  return paint(geo, color, (p, c) => c.multiplyScalar(0.55 + 0.75 * Math.min(1, Math.hypot(p.x, p.z) / radius)));
}
