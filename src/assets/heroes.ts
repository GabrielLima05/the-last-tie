import {
  Bone, BoxGeometry, BufferAttribute, BufferGeometry, Color, CylinderGeometry, DoubleSide, Group, Mesh, MeshStandardMaterial,
  Object3D, Skeleton, SkinnedMesh, SphereGeometry, TorusGeometry, Vector3, type ColorRepresentation, type Material,
} from 'three';
import { createRng, fbm, lerp, smoothstep, type Rng } from '../core/MathUtils';
import { withWorld, type WorldUniforms } from '../world/Shading';
import { loft, merge, paint, type Section } from './geometry';
import { Sculpture, rigid, withSkin, type Muscle, type P3 } from './sculpt';

/** Cadeia de ossos de uma perna, do alto até o casco. */
export interface LegRig { front: boolean; joints: Bone[] }

export interface ArmRig { upper: Bone; fore: Bone; hand: Object3D }

export interface CapeRig { mesh: Mesh; columns: number; rows: number; hem: Float32Array }

export interface HorseRig {
  root: Group;
  body: Bone;
  hips: Bone;
  neck: Bone;
  neckTop: Bone;
  head: Bone;
  /** Ordem: traseira esquerda, traseira direita, dianteira esquerda, dianteira direita. */
  legs: LegRig[];
  tail: Bone[];
  rider: Bone;
  torso: Bone;
  riderHead: Bone;
  leftArm: ArmRig;
  rightArm: ArmRig;
  /** Arco na mão esquerda; a corda acompanha `pull` (0..1). */
  bow: Group;
  setBowPull(pull: number): void;
  bowOnBack: Object3D;
  nockedArrow: Object3D;
  noose: Mesh;
  cape: CapeRig;
  /** 0..1: vento na crina e na cauda. */
  pace: { value: number };
  dispose(): void;
}

export const REST = { BODY: 1.2, RIDER: 1.76, UPPER_ARM: 0.28, FOREARM: 0.3, SHOULDER_X: 0.215, SHOULDER_Y: 0.44 } as const;

const v3 = (p: P3): Vector3 => new Vector3(p[0], p[1], p[2]);

/** Ossos descritos em coordenadas absolutas da pose de repouso. */
class Armature {
  readonly root = new Group();
  readonly bones: Bone[] = [];
  readonly index = new Map<string, number>();
  private readonly rest = new Map<string, Vector3>();

  bone(name: string, parent: string | null, at: P3): Bone {
    const b = new Bone();
    b.name = name;
    const abs = v3(at);
    b.position.copy(abs);
    if (parent) {
      b.position.sub(this.rest.get(parent)!);
      this.get(parent).add(b);
    } else {
      this.root.add(b);
    }
    this.rest.set(name, abs);
    this.index.set(name, this.bones.length);
    this.bones.push(b);
    return b;
  }

  get(name: string): Bone { return this.bones[this.index.get(name)!]!; }
  id(name: string): number { return this.index.get(name)!; }
}

export function createHorseAndRider(uniforms: WorldUniforms): HorseRig {
  const arm = new Armature();
  const pace = { value: 0 };
  const owned: { dispose(): void }[] = [];

  // ---------------------------------------------------------------- esqueleto
  const body = arm.bone('body', null, [0, REST.BODY, 0]);
  const hips = arm.bone('hips', 'body', [0, 1.38, -0.4]);
  const neck = arm.bone('neck', 'body', [0, 1.42, 0.6]);
  const neckTop = arm.bone('neckTop', 'neck', [0, 1.76, 0.86]);
  const head = arm.bone('head', 'neckTop', [0, 2.13, 1.08]);
  const chain = (suffix: 'L' | 'R', front: boolean): LegRig => {
    const s = suffix === 'L' ? 1 : -1;
    const spec: readonly (readonly [string, P3])[] = front
      ? [['forearm', [0.17 * s, 1.14, 0.54]], ['cannonF', [0.16 * s, 0.63, 0.555]], ['footF', [0.16 * s, 0.2, 0.55]]]
      : [['thigh', [0.15 * s, 1.32, -0.56]], ['gaskin', [0.17 * s, 0.97, -0.47]], ['cannonH', [0.15 * s, 0.63, -0.78]], ['footH', [0.15 * s, 0.2, -0.71]]];
    let parent = front ? 'body' : 'hips';
    const joints = spec.map(([name, at]) => {
      const b = arm.bone(name + suffix, parent, at);
      parent = name + suffix;
      return b;
    });
    return { front, joints };
  };
  const legs = [chain('L', false), chain('R', false), chain('L', true), chain('R', true)];
  const tail: Bone[] = [];
  for (let i = 0; i < 5; i++) tail.push(arm.bone(`tail${i}`, i === 0 ? 'hips' : `tail${i - 1}`, [0, 1.5 - i * 0.24, -1.0]));

  const rider = arm.bone('rider', 'body', [0, REST.RIDER, -0.02]);
  const torso = arm.bone('torso', 'rider', [0, REST.RIDER + 0.02, -0.02]);
  const riderHead = arm.bone('riderHead', 'torso', [0, 2.36, 0]);
  const makeArm = (suffix: 'L' | 'R'): ArmRig => {
    const x = REST.SHOULDER_X * (suffix === 'L' ? 1 : -1);
    const y = REST.RIDER + 0.02 + REST.SHOULDER_Y;
    const upper = arm.bone(`arm${suffix}`, 'torso', [x, y, -0.02]);
    const fore = arm.bone(`fore${suffix}`, `arm${suffix}`, [x, y, -0.02 + REST.UPPER_ARM]);
    const hand = new Object3D();
    hand.position.set(-0.02 * Math.sign(x), 0, REST.FOREARM);
    fore.add(hand);
    return { upper, fore, hand };
  };
  const leftArm = makeArm('L');
  const rightArm = makeArm('R');
  arm.root.updateMatrixWorld(true);
  const skeleton = new Skeleton(arm.bones);
  owned.push(skeleton);

  // ---------------------------------------------------------------- materiais
  const surface = (key: string, roughness: number, grain: number, extra: { side?: typeof DoubleSide } = {}, hair = false): MeshStandardMaterial => {
    const m = withWorld(new MeshStandardMaterial({ vertexColors: true, roughness, ...extra }), uniforms, {
      key: `hero-${key}`,
      uniforms: { uPace: pace },
      vertexHead: `varying vec3 vRest;${hair ? '\nattribute float aSway;\nuniform float uPace;' : ''}`,
      vertexBody: `vRest = position;${hair ? /* glsl */ `
float swayT = uTime * mix(1.6, 11.0, uPace) + position.y * 7.0 + position.z * 5.0 + position.x * 30.0;
transformed += vec3(sin(swayT), 0.35 * cos(swayT * 1.3), 0.5 * sin(swayT * 0.8)) * aSway * mix(0.25, 1.0, uPace);
transformed += vec3(0.0, 0.55, -1.0) * aSway * uPace * 1.3;` : ''}`,
      fragmentHead: 'varying vec3 vRest;\nuniform sampler2D uNoise;',
      fragmentColor: /* glsl */ `
float grainA = texture2D(uNoise, vRest.zy * 1.9).g;
float grainB = texture2D(uNoise, vRest.xy * 2.3 + 0.37).g;
diffuseColor.rgb *= 0.86 + 0.28 * mix(grainA, grainB, 0.5);`,
      fragmentNormal: /* glsl */ `
normal = normalize(normal + (vec3(texture2D(uNoise, vRest.zy * 3.1).g, texture2D(uNoise, vRest.xy * 3.3).g, 0.5) - 0.5) * ${grain.toFixed(2)});`,
      // Contraluz: recorta a silhueta mesmo cavalgando de frente para o sol.
      fragmentFinal: /* glsl */ `
float rimEdge = pow(1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0), 3.2);
vec3 rimDir = normalize(vWorldPos - cameraPosition);
gl_FragColor.rgb += uSunGlow * rimEdge * (0.05 + 0.34 * max(dot(rimDir, uSunDir), 0.0));`,
    });
    owned.push(m);
    return m;
  };
  const hide = surface('hide', 0.52, 0.14);
  const cloth = surface('cloth', 0.86, 0.3);
  const hairMat = surface('hair', 0.6, 0.2, { side: DoubleSide }, true);
  const eyes = withWorld(new MeshStandardMaterial({ vertexColors: true, roughness: 0.12 }), uniforms, { key: 'eyes' });
  const plain = withWorld(new MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: DoubleSide }), uniforms, { key: 'plain' });
  owned.push(eyes, plain);
  const skinned = (parts: BufferGeometry[], material: Material): void => {
    const geo = merge(parts);
    owned.push(geo);
    const mesh = new SkinnedMesh(geo, material);
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    arm.root.add(mesh);
    mesh.bind(skeleton, mesh.matrixWorld);
  };

  const rng = createRng(1717);
  buildHorse(arm, rng, skinned, { hide, cloth, hair: hairMat, eyes });
  buildRider(arm, rng, skinned, { skin: hide, cloth, hair: hairMat, eyes });

  // ---------------------------------------------------------------- arco, flecha, laço e capa
  const solid = (geo: BufferGeometry, parent: Object3D): Mesh => {
    owned.push(geo);
    const m = new Mesh(geo, plain);
    m.castShadow = true;
    parent.add(m);
    return m;
  };
  const bow = new Group();
  leftArm.hand.add(bow);
  solid(bowGeometry(), bow);
  const stringGeo = paint(new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(24 * 3), 3)), 0xd9cfb4);
  stringGeo.setAttribute('normal', new BufferAttribute(new Float32Array(24 * 3).map((_, i) => (i % 3 === 0 ? 1 : 0)), 3));
  const string = solid(stringGeo, bow);
  string.frustumCulled = false;
  const setBowPull = (pull: number): void => {
    const nock = new Vector3(0, 0, -0.16 - pull * 0.4);
    const pos = stringGeo.getAttribute('position');
    let i = 0;
    const w = 0.004;
    // Duas fitas cruzadas por trecho, visíveis de qualquer lado.
    for (const y of [0.6, -0.6]) {
      for (const [dx, dy] of [[w, 0], [0, w]] as const) {
        const q: readonly P3[] = [[-dx, y - dy, -0.16], [dx, y + dy, -0.16], [dx, dy, nock.z], [-dx, y - dy, -0.16], [dx, dy, nock.z], [-dx, -dy, nock.z]];
        for (const c of q) pos.setXYZ(i++, ...c);
      }
    }
    pos.needsUpdate = true;
  };
  setBowPull(0);

  const bowOnBack = new Group();
  bowOnBack.position.set(0.02, 0.3, -0.235);
  bowOnBack.rotation.set(0, Math.PI / 2, 0.62, 'ZYX');
  solid(bowGeometry(), bowOnBack);
  torso.add(bowOnBack);

  const nockedArrow = new Group();
  solid(createArrowGeometry(), nockedArrow);
  nockedArrow.visible = false;
  bow.add(nockedArrow);

  const noose = solid(paint(new TorusGeometry(0.42, 0.016, 6, 32).rotateX(Math.PI / 2), 0xd8b070), torso);
  noose.visible = false;

  const cape = createCape();
  owned.push(cape.mesh.geometry, cape.mesh.material as Material);
  withWorld(cape.mesh.material as MeshStandardMaterial, uniforms, { key: 'cape' });
  cape.mesh.position.set(0, 0.5, -0.1);
  torso.add(cape.mesh);

  return {
    root: arm.root, body, hips, neck, neckTop, head, legs, tail, rider, torso, riderHead, leftArm, rightArm,
    bow, setBowPull, bowOnBack, nockedArrow, noose, cape, pace,
    dispose: () => owned.forEach((o) => o.dispose()),
  };
}

type Skinned = (parts: BufferGeometry[], material: Material) => void;

// ==================================================================== cavalo

const COAT = 0x86502e;
const POINTS = 0x2b1b13;

const HORSE_MUSCLES: readonly Muscle[] = [
  { bone: 'body', a: [0, 1.24, 0.42], b: [0, 1.25, -0.3], ra: 0.335, rb: 0.305, flat: 0.88 },
  { bone: 'hips', a: [0, 1.31, -0.46], b: [0, 1.32, -0.7], ra: 0.3, rb: 0.255, flat: 0.92, k: 0.16 },
  { bone: 'hips', a: [0, 1.46, -0.55], b: [0, 1.46, -0.86], ra: 0.135, rb: 0.1, k: 0.12 },
  { bone: 'body', a: [0, 1.5, 0.5], b: [0, 1.45, 0.12], ra: 0.115, rb: 0.09, flat: 0.8, k: 0.14 },
  { bone: 'body', a: [0, 1.22, 0.6], b: [0, 1.22, 0.7], ra: 0.265, rb: 0.2, flat: 0.92, k: 0.12 },
  { bone: 'body', a: [0.095, 1.15, 0.78], b: [0.1, 1.05, 0.72], ra: 0.105, rb: 0.08, k: 0.06 },
  // Paleta, braço e tríceps
  { bone: 'body', a: [0.15, 1.45, 0.44], b: [0.185, 1.17, 0.66], ra: 0.1, rb: 0.125, k: 0.07 },
  { bone: 'body', a: [0.18, 1.24, 0.42], b: [0.18, 1.08, 0.5], ra: 0.13, rb: 0.1, k: 0.06 },
  { bone: 'forearm', a: [0.17, 1.1, 0.545], b: [0.165, 0.88, 0.56], ra: 0.115, rb: 0.08, k: 0.09 },
  { bone: 'forearm', a: [0.165, 0.9, 0.56], b: [0.16, 0.67, 0.56], ra: 0.08, rb: 0.053, k: 0.05 },
  { bone: 'forearm', a: [0.16, 0.65, 0.565], b: [0.16, 0.65, 0.565], ra: 0.06, rb: 0.06, k: 0.03, color: 0x4a2c1c },
  { bone: 'cannonF', a: [0.16, 0.61, 0.562], b: [0.16, 0.6, 0.56], ra: 0.056, rb: 0.05, k: 0.03, color: POINTS },
  { bone: 'cannonF', a: [0.16, 0.57, 0.562], b: [0.16, 0.24, 0.556], ra: 0.04, rb: 0.034, k: 0.03, color: POINTS },
  { bone: 'cannonF', a: [0.16, 0.55, 0.53], b: [0.16, 0.24, 0.528], ra: 0.026, rb: 0.024, k: 0.02, color: POINTS },
  { bone: 'cannonF', a: [0.16, 0.205, 0.545], b: [0.16, 0.2, 0.55], ra: 0.049, rb: 0.047, k: 0.03, color: POINTS },
  { bone: 'footF', a: [0.16, 0.18, 0.56], b: [0.16, 0.105, 0.605], ra: 0.04, rb: 0.044, k: 0.03, color: POINTS },
  { bone: 'footF', a: [0.16, 0.085, 0.612], b: [0.16, 0.02, 0.635], ra: 0.056, rb: 0.07, k: 0.008, color: 0x554a3f },
  // Garupa, coxa, perna, jarrete
  { bone: 'thigh', a: [0.13, 1.36, -0.62], b: [0.16, 1.14, -0.6], ra: 0.19, rb: 0.18, k: 0.12 },
  { bone: 'thigh', a: [0.12, 1.3, -0.84], b: [0.145, 1.02, -0.78], ra: 0.135, rb: 0.1, k: 0.09 },
  { bone: 'thigh', a: [0.17, 1.1, -0.52], b: [0.175, 0.99, -0.45], ra: 0.15, rb: 0.105, k: 0.08 },
  { bone: 'gaskin', a: [0.17, 0.97, -0.49], b: [0.155, 0.74, -0.7], ra: 0.105, rb: 0.062, k: 0.06 },
  { bone: 'gaskin', a: [0.15, 0.9, -0.66], b: [0.15, 0.71, -0.82], ra: 0.05, rb: 0.026, k: 0.05 },
  { bone: 'cannonH', a: [0.15, 0.64, -0.77], b: [0.15, 0.7, -0.825], ra: 0.056, rb: 0.03, k: 0.04, color: 0x4a2c1c },
  { bone: 'cannonH', a: [0.15, 0.6, -0.765], b: [0.15, 0.25, -0.72], ra: 0.045, rb: 0.037, k: 0.03, color: POINTS },
  { bone: 'cannonH', a: [0.15, 0.58, -0.8], b: [0.15, 0.25, -0.75], ra: 0.027, rb: 0.025, k: 0.02, color: POINTS },
  { bone: 'cannonH', a: [0.15, 0.205, -0.715], b: [0.15, 0.2, -0.71], ra: 0.05, rb: 0.048, k: 0.03, color: POINTS },
  { bone: 'footH', a: [0.15, 0.18, -0.695], b: [0.15, 0.105, -0.65], ra: 0.041, rb: 0.045, k: 0.03, color: POINTS },
  { bone: 'footH', a: [0.15, 0.085, -0.645], b: [0.15, 0.02, -0.62], ra: 0.056, rb: 0.069, k: 0.008, color: 0x554a3f },
  // Pescoço
  { bone: 'neck', a: [0, 1.36, 0.6], b: [0, 1.7, 0.86], ra: 0.265, rb: 0.185, flat: 0.62, k: 0.13 },
  { bone: 'neckTop', a: [0, 1.7, 0.86], b: [0, 2.05, 1.06], ra: 0.185, rb: 0.128, flat: 0.64, k: 0.05 },
  { bone: 'neck', a: [0, 1.6, 0.52], b: [0, 1.86, 0.76], ra: 0.075, rb: 0.07, k: 0.08 },
  { bone: 'neckTop', a: [0, 1.86, 0.76], b: [0, 2.19, 0.99], ra: 0.07, rb: 0.05, k: 0.06 },
];

const HORSE_HEAD: readonly Muscle[] = [
  { bone: 'neckTop', a: [0, 1.92, 0.98], b: [0, 2.08, 1.08], ra: 0.135, rb: 0.115, flat: 0.68 },
  { bone: 'head', a: [0, 2.16, 1.12], b: [0, 2.1, 1.24], ra: 0.095, rb: 0.092, flat: 0.95, k: 0.05 },
  { bone: 'head', a: [0.035, 2.05, 1.18], b: [0.032, 1.98, 1.27], ra: 0.088, rb: 0.07, flat: 0.8, k: 0.04 },
  { bone: 'head', a: [0, 2.09, 1.26], b: [0, 1.9, 1.52], ra: 0.082, rb: 0.055, flat: 0.92, k: 0.05 },
  { bone: 'head', a: [0, 1.98, 1.26], b: [0, 1.81, 1.48], ra: 0.066, rb: 0.04, flat: 0.8, k: 0.05 },
  { bone: 'head', a: [0, 1.885, 1.54], b: [0, 1.845, 1.585], ra: 0.06, rb: 0.056, k: 0.04, color: 0x3a241a },
  { bone: 'head', a: [0.03, 1.875, 1.592], b: [0.034, 1.855, 1.6], ra: 0.032, rb: 0.03, k: 0.02, color: 0x2a1a14 },
  { bone: 'head', a: [0, 1.805, 1.555], b: [0, 1.8, 1.575], ra: 0.038, rb: 0.033, k: 0.012, color: 0x2a1a14 },
  { bone: 'head', a: [0, 1.79, 1.5], b: [0, 1.785, 1.53], ra: 0.036, rb: 0.03, k: 0.02, color: 0x2f1d15 },
  // Arcada do olho e osso da face
  { bone: 'head', a: [0.072, 2.135, 1.225], b: [0.075, 2.115, 1.275], ra: 0.03, rb: 0.026, k: 0.025 },
  { bone: 'head', a: [0.068, 2.06, 1.25], b: [0.045, 1.96, 1.42], ra: 0.024, rb: 0.018, k: 0.03 },
  { bone: 'head', a: [0.098, 2.098, 1.255], b: [0.1, 2.096, 1.27], ra: 0.02, rb: 0.018, k: 0.02, carve: true, color: 0x100a08 },
  { bone: 'head', a: [0.055, 1.872, 1.625], b: [0.05, 1.862, 1.62], ra: 0.013, rb: 0.012, k: 0.012, carve: true, color: 0x100a08 },
];

function strand(points: readonly P3[], width: number, thick: number, color: ColorRepresentation, taper = 0.12): BufferGeometry {
  const last = points.length - 1;
  const sections: Section[] = points.map((p, i) => {
    const t = i / last;
    const w = lerp(1, taper, t * t) * (0.6 + 0.4 * Math.min(1, t * 4));
    return { p, rx: thick * w, ry: width * w };
  });
  return loft(sections, { color, radial: 5 });
}

const withSway = (geo: BufferGeometry, sway: (p: Vector3) => number): BufferGeometry => {
  const pos = geo.getAttribute('position');
  const p = new Vector3();
  const out = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) out[i] = sway(p.fromBufferAttribute(pos, i));
  return geo.setAttribute('aSway', new BufferAttribute(out, 1));
};

function buildHorse(arm: Armature, rng: Rng, skinned: Skinned, mat: { hide: Material; cloth: Material; hair: Material; eyes: Material }): void {
  const frame = new Sculpture(HORSE_MUSCLES, COAT, arm.index);
  const skull = new Sculpture(HORSE_HEAD, COAT, arm.index);
  const belly = new Color(0x5a3420);
  const light = new Color(0xa56a3f);
  const white = new Color(0xe2d8c8);
  const coat = (p: Vector3, n: Vector3, c: Color): void => {
    if (p.y > 0.85) {
      c.lerp(belly, 0.55 * smoothstep(0.1, -0.9, n.y));
      const dapple = fbm(p.z * 9 + 40, p.y * 9 + Math.abs(p.x) * 5 + 40, 3, 71);
      c.lerp(light, 0.5 * smoothstep(0.5, 0.75, dapple) * smoothstep(-0.2, 0.6, n.y + 0.3));
    }
    // Uma pata calçada, como na referência.
    if (p.x > 0 && p.z < -0.5 && p.y > 0.09) c.lerp(white, smoothstep(0.36, 0.3, p.y + 0.03 * Math.sin(p.z * 60)));
  };
  const blaze = (p: Vector3, n: Vector3, c: Color): void => {
    coat(p, n, c);
    const along = smoothstep(1.24, 1.3, p.z) * smoothstep(1.56, 1.5, p.z);
    c.lerp(white, along * smoothstep(0.03, 0.017, Math.abs(p.x + 0.006 * Math.sin(p.z * 40))) * smoothstep(0.25, 0.6, n.y));
  };
  const ears = [1, -1].map((s) => {
    const ear = loft([
      { p: [0.05 * s, 2.2, 1.08], rx: 0.03, ry: 0.024 }, { p: [0.062 * s, 2.27, 1.085], rx: 0.036, ry: 0.024 },
      { p: [0.07 * s, 2.34, 1.1], rx: 0.024, ry: 0.016 }, { p: [0.066 * s, 2.4, 1.12], rx: 0.004, ry: 0.004, color: POINTS },
    ], { color: COAT, radial: 10 });
    const inner = loft([
      { p: [0.052 * s, 2.225, 1.1], rx: 0.016, ry: 0.012 }, { p: [0.064 * s, 2.28, 1.106], rx: 0.02, ry: 0.012 }, { p: [0.069 * s, 2.35, 1.115], rx: 0.006, ry: 0.005 },
    ], { color: 0x2c1a12, radial: 8 });
    return [rigid(ear, arm.id('head')), rigid(inner, arm.id('head'))];
  }).flat();
  skinned([frame.build(0.023, coat), skull.build(0.0125, blaze), ...ears], mat.hide);
  skinned([1, -1].map((s) => rigid(paint(new SphereGeometry(0.023, 14, 10).translate(0.083 * s, 2.099, 1.257), 0x140b07), arm.id('head'))), mat.eyes);

  // ---- arreios
  const leather = 0x6b4128;
  const dark = 0x3f2618;
  const blanket = frame.build(0.02, (p, _n, c) => {
    const edge = Math.min(p.z + 0.52, 0.3 - p.z, p.y - 1.08);
    c.set(0x6d6048);
    if (edge < 0.05) c.set(0x3e3426);
    else if (edge < 0.075) c.set(0xb09a68);
    else if (Math.sin(p.z * 46) > 0.72) c.set(0x7f5135);
  }, (f, _x, y, z) => Math.max(f - 0.02, Math.abs(z + 0.11) - 0.41, 1.08 - y));
  const saddle = new Sculpture([
    { bone: 'body', a: [0, 1.6, 0.16], b: [0, 1.58, -0.18], ra: 0.075, rb: 0.085, flat: 1.7 },
    { bone: 'body', a: [0, 1.66, -0.26], b: [0.1, 1.64, -0.25], ra: 0.05, rb: 0.045, k: 0.05 },
    { bone: 'body', a: [0, 1.68, 0.2], b: [0, 1.73, 0.24], ra: 0.04, rb: 0.03, k: 0.05 },
    { bone: 'body', a: [0.12, 1.56, 0.02], b: [0.3, 1.36, 0.06], ra: 0.05, rb: 0.03, k: 0.05 },
    { bone: 'body', a: [0.27, 1.42, 0.0], b: [0.33, 1.2, 0.1], ra: 0.036, rb: 0.03, k: 0.06 },
    { bone: 'body', a: [0.27, 1.42, 0.12], b: [0.33, 1.2, 0.18], ra: 0.036, rb: 0.028, k: 0.06 },
  ], leather, arm.index).build(0.018, (p, _n, c) => { if (p.y > 1.69 || Math.abs(p.z + 0.27) < 0.012) c.set(dark); });
  const bags = new Sculpture([
    { bone: 'hips', a: [0.35, 1.38, -0.42], b: [0.36, 1.24, -0.42], ra: 0.075, rb: 0.08, k: 0.03 },
    { bone: 'hips', a: [0.35, 1.38, -0.58], b: [0.36, 1.24, -0.57], ra: 0.07, rb: 0.075, k: 0.06 },
    { bone: 'hips', a: [0.38, 1.41, -0.4], b: [0.38, 1.4, -0.6], ra: 0.055, rb: 0.05, k: 0.012, color: dark },
  ], 0x80522f, arm.index).build(0.018, (p, _n, c) => { if (Math.abs(p.z + 0.5) < 0.014 && p.x !== 0) c.set(dark); });
  const band = (cut: (x: number, y: number, z: number) => number, thick: number): BufferGeometry =>
    frame.build(0.0165, (_p, _n, c) => { c.set(dark); }, (f, x, y, z) => Math.max(f - thick, cut(x, y, z)));
  const girth = band((_x, y, z) => Math.max(Math.abs(z - 0.16) - 0.035, y - 1.4), 0.03);
  const breast = band((x, y, z) => Math.max(Math.abs(y - 1.22 - (0.86 - z) * 0.32) - 0.02, 0.2 - z, x - 0.4), 0.016);

  const parts: BufferGeometry[] = [blanket, saddle, bags, girth, breast];
  for (const s of [1, -1]) {
    // Estribo e loro
    parts.push(rigid(loft([{ p: [0.335 * s, 1.36, 0.12], rx: 0.008, ry: 0.02 }, { p: [0.4 * s, 1.1, 0.17], rx: 0.008, ry: 0.018 }], { color: dark, radial: 6 }), arm.id('body')));
    parts.push(rigid(paint(new TorusGeometry(0.066, 0.009, 6, 16, Math.PI * 1.25).rotateZ(-Math.PI * 0.125).translate(0.395 * s, 1.055, 0.18), 0x8d877a), arm.id('body')));
    parts.push(rigid(paint(new BoxGeometry(0.12, 0.012, 0.05).translate(0.395 * s, 1.018, 0.18), 0x8d877a), arm.id('body')));
    // Rédea: do freio até o colo do cavaleiro
    parts.push(frame.drape(loft([
      { p: [0.075 * s, 1.85, 1.5], rx: 0.004, ry: 0.009 }, { p: [0.15 * s, 1.78, 1.22], rx: 0.004, ry: 0.009 },
      { p: [0.17 * s, 1.74, 0.9], rx: 0.004, ry: 0.009 }, { p: [0.12 * s, 1.8, 0.6], rx: 0.004, ry: 0.009 }, { p: [0.03 * s, 1.855, 0.31], rx: 0.004, ry: 0.009 },
    ], { color: dark, radial: 5 })));
    parts.push(rigid(paint(new TorusGeometry(0.02, 0.0045, 6, 14).rotateY(Math.PI / 2).translate(0.062 * s, 1.845, 1.51), 0xa79a80), arm.id('head')));
  }
  // Cabeçada: tiras recortadas da própria cabeça
  const strap = (cut: (x: number, y: number, z: number) => number): BufferGeometry =>
    skull.build(0.0105, (_p, _n, c) => { c.set(dark); }, (f, x, y, z) => Math.max(f - 0.007, cut(x, y, z)));
  const along = (y: number, z: number): number => (z - 1.12) * 0.77 - (y - 2.16) * 0.64;
  parts.push(
    strap((_x, y, z) => Math.abs(along(y, z) - 0.35) - 0.011),
    strap((_x, y, z) => Math.abs(along(y, z) - 0.02) - 0.011),
    strap((x, y, z) => Math.max(Math.abs((y - 2.16) * 0.77 + (z - 1.12) * 0.64 + 0.045) - 0.01, 0.02 - along(y, z), along(y, z) - 0.42, 0.03 - x)),
  );
  // Rolo de dormir amarrado e corda enrolada
  const roll: BufferGeometry[] = [paint(new CylinderGeometry(0.1, 0.1, 0.62, 20, 6).rotateZ(Math.PI / 2), 0xa28c63, (p, c) => c.multiplyScalar(0.88 + 0.12 * Math.sin(p.x * 60)))];
  for (const s of [1, -1]) {
    roll.push(paint(new TorusGeometry(0.103, 0.011, 6, 20).rotateY(Math.PI / 2).translate(0.17 * s, 0, 0), dark));
    for (const r of [0.03, 0.06, 0.088]) roll.push(paint(new TorusGeometry(r, 0.008, 5, 18).rotateY(Math.PI / 2).translate(0.31 * s, 0, 0), 0x7c6a48));
  }
  for (const g of roll) parts.push(rigid(g.translate(0, 1.7, -0.43), arm.id('hips')));
  for (let i = 0; i < 5; i++) {
    parts.push(rigid(paint(new TorusGeometry(0.15 + rng() * 0.025, 0.012, 6, 26).rotateY(Math.PI / 2 + (rng() - 0.5) * 0.16).rotateX(rng()).translate(-0.345 - i * 0.014, 1.33, 0.29), i % 2 ? 0xb89560 : 0xa38250), arm.id('body')));
  }
  skinned(parts, mat.cloth);

  // ---- crina, topete e cauda em mechas
  const hair: BufferGeometry[] = [];
  const crest: readonly P3[] = [[0, 1.62, 0.5], [0, 1.78, 0.62], [0, 1.95, 0.77], [0, 2.1, 0.9], [0, 2.22, 1.0]];
  const n = 54;
  for (let i = 0; i < n; i++) {
    const t = (i + rng() * 0.6) / n;
    const u = t * (crest.length - 1);
    const j = Math.min(crest.length - 2, Math.floor(u));
    const root = v3(crest[j]!).lerp(v3(crest[j + 1]!), u - j);
    const length = lerp(0.24, 0.36, Math.sin(t * Math.PI)) * (0.8 + rng() * 0.4);
    // Cai para a direita do cavalo; algumas mechas rebeldes para o outro lado.
    const s = rng() < 0.84 ? -1 : 1;
    const out = 0.075 + rng() * 0.035;
    const shade = new Color(POINTS).multiplyScalar(0.75 + rng() * 0.9);
    const g = strand([
      [0, root.y - 0.01, root.z], [0.045 * s, root.y + 0.03, root.z - 0.02], [out * s, root.y - length * 0.3, root.z - 0.02 + rng() * 0.02],
      [(out + 0.045) * s, root.y - length * 0.68, root.z + (rng() - 0.4) * 0.05], [(out + 0.05) * s, root.y - length, root.z + (rng() - 0.3) * 0.09],
    ], 0.03, 0.009, shade);
    hair.push(withSway(frame.drape(g), (p) => Math.min(0.09, Math.max(0, root.y - p.y) * 0.24)));
  }
  for (let i = 0; i < 9; i++) {
    const x = (rng() - 0.5) * 0.05;
    const g = strand([[x, 2.23, 1.06], [x * 1.6, 2.25, 1.14], [x * 2, 2.19, 1.24], [x * 2.3, 2.11 - rng() * 0.05, 1.31]], 0.016, 0.007, new Color(POINTS).multiplyScalar(0.8 + rng() * 0.7));
    hair.push(withSway(rigid(g, arm.id('head')), (p) => Math.max(0, p.z - 1.12) * 0.1));
  }
  for (let i = 0; i < 46; i++) {
    const a = rng() * Math.PI * 2;
    const r = Math.sqrt(rng());
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const length = 0.86 + rng() * 0.3;
    const curve = (t: number): P3 => {
      const spread = 0.022 + 0.075 * Math.sin(Math.min(1, t * 1.25) * Math.PI * 0.72);
      return [x * spread, 1.52 - t * length, -1.0 + z * spread];
    };
    const g = strand([0, 0.12, 0.3, 0.5, 0.72, 1].map(curve), 0.026, 0.02, new Color(POINTS).multiplyScalar(0.7 + rng() * 0.95), 0.1);
    hair.push(withSway(tailSkin(g, arm), (p) => Math.max(0, 1.35 - p.y) * 0.035));
  }
  skinned(hair, mat.hair);
}

/** Pesos ao longo da cadeia da cauda, pela altura do vértice. */
function tailSkin(geo: BufferGeometry, arm: Armature): BufferGeometry {
  const pos = geo.getAttribute('position');
  const index: number[] = [];
  const weight: number[] = [];
  for (let i = 0; i < pos.count; i++) {
    const u = Math.min(3.999, Math.max(0, (1.5 - pos.getY(i)) / 0.24 - 0.5));
    const j = Math.floor(u);
    index.push(arm.id(`tail${j}`), arm.id(`tail${j + 1}`), 0, 0);
    weight.push(1 - (u - j), u - j, 0, 0);
  }
  return withSkin(geo, index, weight);
}

// ==================================================================== cavaleiro

const SY = REST.RIDER + 0.02 + REST.SHOULDER_Y;
const SX = REST.SHOULDER_X;
const SLEEVE = 0x7a705a;
const TROUSER = 0x5a5443;
const BOOT = 0x4d3221;
const FLESH = 0xc08a64;

const TRUNK: readonly Muscle[] = [
  { bone: 'rider', a: [0.055, 1.755, -0.02], b: [0.06, 1.75, -0.03], ra: 0.125, rb: 0.12 },
  { bone: 'torso', a: [0, 1.87, -0.02], b: [0, 1.92, -0.015], ra: 0.118, rb: 0.125, flat: 1.22, k: 0.08 },
  { bone: 'torso', a: [0, 2.02, -0.01], b: [0, 2.12, -0.02], ra: 0.14, rb: 0.135, flat: 1.28, k: 0.08 },
  { bone: 'torso', a: [0.075, 2.11, 0.055], b: [0.09, 2.13, 0.05], ra: 0.07, rb: 0.065, k: 0.06 },
  { bone: 'torso', a: [0.07, 2.25, -0.03], b: [0.17, 2.225, -0.025], ra: 0.065, rb: 0.062, k: 0.06 },
  { bone: 'torso', a: [0, 2.24, -0.02], b: [0, 2.36, 0.005], ra: 0.066, rb: 0.055, k: 0.05 },
];

function buildRider(arm: Armature, rng: Rng, skinned: Skinned, mat: { skin: Material; cloth: Material; hair: Material; eyes: Material }): void {
  const trunk = new Sculpture(TRUNK, SLEEVE, arm.index);
  const clothes = new Sculpture([
    ...TRUNK,
    { bone: 'arm', a: [SX, SY, -0.02], b: [SX, SY, 0.1], ra: 0.068, rb: 0.06, k: 0.05 },
    { bone: 'arm', a: [SX, SY, 0.1], b: [SX, SY, 0.255], ra: 0.06, rb: 0.05, k: 0.03 },
    { bone: 'fore', a: [SX, SY, 0.27], b: [SX, SY - 0.004, 0.35], ra: 0.05, rb: 0.049, k: 0.03 },
    { bone: 'fore', a: [SX, SY, 0.35], b: [SX, SY, 0.5], ra: 0.047, rb: 0.033, k: 0.03 },
    { bone: 'rider', a: [0.1, 1.74, 0], b: [0.24, 1.63, 0.19], ra: 0.105, rb: 0.088, k: 0.05, color: TROUSER },
    { bone: 'rider', a: [0.24, 1.63, 0.19], b: [0.35, 1.52, 0.335], ra: 0.088, rb: 0.068, k: 0.04, color: TROUSER },
    { bone: 'rider', a: [0.355, 1.5, 0.345], b: [0.365, 1.47, 0.335], ra: 0.068, rb: 0.064, k: 0.04, color: TROUSER },
    // Botas de cano alto
    { bone: 'rider', a: [0.37, 1.43, 0.31], b: [0.385, 1.32, 0.245], ra: 0.066, rb: 0.063, k: 0.012, color: BOOT },
    { bone: 'rider', a: [0.385, 1.32, 0.245], b: [0.392, 1.11, 0.165], ra: 0.063, rb: 0.043, k: 0.03, color: BOOT },
    { bone: 'rider', a: [0.392, 1.08, 0.155], b: [0.395, 1.06, 0.24], ra: 0.046, rb: 0.041, k: 0.04, color: BOOT },
    { bone: 'rider', a: [0.395, 1.055, 0.24], b: [0.398, 1.055, 0.315], ra: 0.041, rb: 0.03, k: 0.03, color: BOOT },
  ], SLEEVE, arm.index);

  const wrap = new Color(0x8b7a58);
  const parts: BufferGeometry[] = [];
  parts.push(clothes.build(0.0165, (p, _n, c) => {
    const x = Math.abs(p.x);
    // Dobras do tecido
    c.multiplyScalar(0.84 + 0.3 * fbm(p.x * 13 + 30, p.y * 16 + p.z * 11 + 30, 3, 5));
    if (p.y < 1.4 && p.y > 1.12 && x > 0.3 && Math.sin((p.y + p.z * 0.4) * 105) > 0.45) c.lerp(wrap, 0.75);
    if (p.y < 1.022) c.set(0x21160f);
  }));

  // Couraça, saiote, cinto e correias: cascas recortadas do próprio corpo.
  const cuirass = trunk.build(0.0135, (p, _n, c) => {
    c.set(0x7c5434).multiplyScalar(0.8 + 0.4 * fbm(p.x * 12 + 9, p.y * 12 + 9, 3, 8));
    const row = ((p.y - 1.84) / 0.075) % 1;
    if (row < 0.16) c.multiplyScalar(0.42);
    else if (row > 0.86) c.lerp(wrap, 0.35);
    if (Math.abs(p.x) < 0.008 && p.z > 0) c.multiplyScalar(0.45);
  }, (f, x, y) => Math.max(f - 0.02, 1.83 - y, y - 2.235 + x * 0.16, x - 0.2));
  const skirt = clothes.build(0.0145, (p, _n, c) => {
    c.set(0x5b3c27).multiplyScalar(0.8 + 0.35 * fbm(p.x * 15 + 9, p.z * 15 + p.y * 6 + 9, 3, 18));
    const flap = Math.abs(((Math.atan2(p.x, p.z + 0.02) / (Math.PI / 6)) % 1 + 1) % 1 - 0.5);
    if (flap > 0.43) c.multiplyScalar(0.35);
  }, (f, x, y, z) => Math.max(f - 0.027, y - 1.86, 1.655 - y, z - 0.17, x - 0.25));
  const belt = trunk.build(0.0115, (_p, _n, c) => { c.set(0x2f1d13); }, (f, _x, y) => Math.max(f - 0.036, Math.abs(y - 1.862) - 0.026));
  const straps = trunk.build(0.0115, (_p, _n, c) => { c.set(0x3a2517); }, (f, x, y) => Math.max(f - 0.031, Math.abs(x * 0.78 - (y - 2.05) * 0.63) - 0.016, 1.87 - y, y - 2.27));
  parts.push(cuirass, skirt, belt, straps);
  const bracer = clothes.build(0.0115, (p, _n, c) => {
    c.set(0x583821).multiplyScalar(0.85 + 0.3 * fbm(p.y * 20, p.z * 20, 2, 3));
    if (Math.abs(((p.z - 0.33) / 0.042) % 1) < 0.24) c.set(0x2a1a11);
  }, (f, x, y, z) => Math.max(f - 0.013, 0.325 - z, z - 0.475, 2.05 - y, 0.12 - x));
  parts.push(bracer);

  const torso = arm.id('torso');
  parts.push(
    rigid(paint(new BoxGeometry(0.062, 0.052, 0.016).translate(0, 1.862, 0.152), 0xb09258), torso),
    rigid(paint(new CylinderGeometry(0.03, 0.03, 0.014, 14).rotateX(Math.PI / 2).translate(0, 2.05, 0.152), 0xa88b55), torso),
  );
  const pouches = new Sculpture([
    { bone: 'torso', a: [0.13, 1.81, 0.11], b: [0.135, 1.785, 0.11], ra: 0.042, rb: 0.045, k: 0.01 },
    { bone: 'torso', a: [0.17, 1.81, -0.05], b: [0.175, 1.785, -0.05], ra: 0.038, rb: 0.042, k: 0.01 },
    { bone: 'torso', a: [0.137, 1.83, 0.115], b: [0.137, 1.83, 0.115], ra: 0.041, rb: 0.041, k: 0.004, color: 0x3a2517 },
  ], 0x74502f, arm.index);
  parts.push(pouches.build(0.0115));

  // Ombreiras em três lâminas
  for (const s of [1, -1]) {
    for (let i = 0; i < 3; i++) {
      const plate = new SphereGeometry(0.1 - i * 0.007, 18, 9, 0, Math.PI * 2, 0, Math.PI * 0.4);
      const g = paint(plate, i % 2 ? 0x6a4529 : 0x7f5635, (p, c) => { if (p.y < 0.042) c.multiplyScalar(0.45); })
        .scale(0.98, 0.85, 1.1).rotateZ(-s * (0.5 + i * 0.42)).translate((0.195 + i * 0.022) * s, SY - 0.004 - i * 0.03, -0.02);
      parts.push(rigid(g, i === 0 ? torso : arm.id(s > 0 ? 'armL' : 'armR')));
    }
  }
  // Lenço e capuz caído
  const scarf = new Sculpture([
    { bone: 'torso', a: [0, 2.28, 0.075], b: [0.07, 2.295, 0.045], ra: 0.042, rb: 0.04 },
    { bone: 'torso', a: [0.07, 2.295, 0.045], b: [0.095, 2.31, -0.03], ra: 0.04, rb: 0.042, k: 0.02 },
    { bone: 'torso', a: [0.095, 2.31, -0.03], b: [0, 2.3, -0.11], ra: 0.042, rb: 0.055, k: 0.02 },
    { bone: 'torso', a: [0, 2.245, 0.095], b: [0.055, 2.265, 0.075], ra: 0.036, rb: 0.034, k: 0.012 },
    { bone: 'torso', a: [0.04, 2.24, -0.13], b: [0, 2.2, -0.15], ra: 0.055, rb: 0.045, k: 0.03 },
  ], 0x6d6450, arm.index);
  parts.push(scarf.build(0.0115, (p, _n, c) => c.multiplyScalar(0.75 + 0.45 * fbm(p.x * 26 + 9, p.y * 30 + p.z * 14 + 9, 3, 44))));

  // Aljava com flechas
  const quiver = (g: BufferGeometry): BufferGeometry => rigid(g.rotateZ(0.5).translate(-0.055, 2.04, -0.2), torso);
  parts.push(quiver(paint(new CylinderGeometry(0.052, 0.04, 0.46, 16, 4), 0x5c3a24, (p, c) => { if (Math.abs(Math.abs(p.y) - 0.23) < 0.02) c.set(0x2c1b11); })));
  for (const y of [0.16, -0.12]) parts.push(quiver(paint(new TorusGeometry(0.05 + y * 0.012, 0.007, 6, 18).rotateX(Math.PI / 2).translate(0, y, 0), 0xa88b55)));
  for (let i = 0; i < 7; i++) {
    const a = i * 0.9;
    const r = i === 0 ? 0 : 0.028;
    const lift = rng() * 0.03;
    parts.push(quiver(paint(new CylinderGeometry(0.0045, 0.0045, 0.2, 5).translate(Math.cos(a) * r, 0.29 + lift, Math.sin(a) * r), 0xb9a279)));
    for (const turn of [0, 1]) parts.push(quiver(paint(new BoxGeometry(0.03, 0.08, 0.002).rotateY(turn * Math.PI / 2 + a).translate(Math.cos(a) * r, 0.345 + lift, Math.sin(a) * r), i % 3 ? 0xd8cdb2 : 0x9a4a36)));
  }
  skinned(parts, mat.cloth);

  // ---- cabeça e mãos
  const fingers: Muscle[] = [];
  for (let i = 0; i < 4; i++) {
    const y = SY + 0.03 - i * 0.021;
    const z = 0.575 - (i === 3 ? 0.008 : 0);
    fingers.push(
      { bone: 'fore', a: [SX + 0.012, y, z - 0.03], b: [SX + 0.006, y, z + 0.008], ra: 0.0125, rb: 0.012, k: 0.008 },
      { bone: 'fore', a: [SX + 0.006, y, z + 0.008], b: [SX - 0.026, y, z + 0.018], ra: 0.012, rb: 0.011, k: 0.006 },
      { bone: 'fore', a: [SX - 0.026, y, z + 0.018], b: [SX - 0.04, y, z - 0.012], ra: 0.011, rb: 0.0095, k: 0.006 },
    );
  }
  const hands = new Sculpture([
    { bone: 'fore', a: [SX, SY, 0.46], b: [SX, SY, 0.5], ra: 0.031, rb: 0.028 },
    { bone: 'fore', a: [SX + 0.004, SY + 0.014, 0.515], b: [SX + 0.006, SY + 0.016, 0.55], ra: 0.026, rb: 0.022, k: 0.02 },
    { bone: 'fore', a: [SX + 0.004, SY - 0.014, 0.515], b: [SX + 0.006, SY - 0.018, 0.548], ra: 0.025, rb: 0.021, k: 0.02 },
    { bone: 'fore', a: [SX - 0.012, SY + 0.03, 0.52], b: [SX - 0.03, SY + 0.045, 0.555], ra: 0.015, rb: 0.012, k: 0.015 },
    ...fingers,
  ], FLESH, arm.index).build(0.0072);

  const HX = 2.5;
  const face = new Sculpture([
    { bone: 'riderHead', a: [0, HX + 0.03, -0.022], b: [0, HX + 0.035, 0.012], ra: 0.095, rb: 0.092, flat: 0.88 },
    { bone: 'riderHead', a: [0, HX - 0.03, 0.03], b: [0, HX - 0.06, 0.04], ra: 0.07, rb: 0.058, flat: 0.92, k: 0.04 },
    { bone: 'riderHead', a: [0.042, HX - 0.06, 0.012], b: [0, HX - 0.095, 0.075], ra: 0.03, rb: 0.026, k: 0.03 },
    { bone: 'riderHead', a: [0, HX - 0.09, 0.076], b: [0.012, HX - 0.09, 0.075], ra: 0.024, rb: 0.022, k: 0.02 },
    { bone: 'riderHead', a: [0.046, HX - 0.022, 0.062], b: [0.056, HX - 0.018, 0.035], ra: 0.021, rb: 0.022, k: 0.03 },
    { bone: 'riderHead', a: [0.012, HX + 0.021, 0.091], b: [0.05, HX + 0.02, 0.069], ra: 0.0145, rb: 0.0135, k: 0.02 },
    { bone: 'riderHead', a: [0, HX + 0.012, 0.094], b: [0, HX - 0.024, 0.112], ra: 0.011, rb: 0.0125, k: 0.014 },
    { bone: 'riderHead', a: [0.0125, HX - 0.028, 0.099], b: [0.011, HX - 0.028, 0.1], ra: 0.0095, rb: 0.009, k: 0.008 },
    { bone: 'riderHead', a: [0, HX - 0.052, 0.092], b: [0.02, HX - 0.055, 0.083], ra: 0.0085, rb: 0.006, k: 0.008, color: 0xa06650 },
    { bone: 'riderHead', a: [0, HX - 0.065, 0.09], b: [0.017, HX - 0.063, 0.083], ra: 0.009, rb: 0.006, k: 0.006, color: 0xa06650 },
    { bone: 'riderHead', a: [0.033, HX + 0.0, 0.094], b: [0.036, HX + 0.0, 0.092], ra: 0.014, rb: 0.013, k: 0.012, carve: true },
    { bone: 'riderHead', a: [0.022, HX + 0.0085, 0.0885], b: [0.047, HX + 0.006, 0.0795], ra: 0.0065, rb: 0.006, k: 0.004 },
    { bone: 'riderHead', a: [0.024, HX - 0.0115, 0.0865], b: [0.045, HX - 0.0115, 0.0785], ra: 0.005, rb: 0.005, k: 0.005 },
    { bone: 'riderHead', a: [0.084, HX + 0.012, -0.006], b: [0.086, HX - 0.022, -0.002], ra: 0.02, rb: 0.013, flat: 0.5, k: 0.01 },
    { bone: 'torso', a: [0, 2.28, -0.01], b: [0, HX - 0.09, 0.0], ra: 0.058, rb: 0.055, k: 0.03 },
  ], FLESH, arm.index);
  const HAIR = 0x3b2417;
  const noisy = (p: Vector3, c: Color, amount: number): void => { c.multiplyScalar(1 - amount / 2 + amount * fbm(p.x * 60 + 40, p.y * 34 + p.z * 30 + 40, 2, 9)); };
  const flesh = face.build(0.0072, (p, _n, c) => {
    c.multiplyScalar(0.94 + 0.12 * fbm(p.x * 25 + 9, p.y * 25 + 9, 2, 6));
    const brow = Math.hypot((p.y - HX - 0.024 - p.x * p.x * 0.5) * 2.4, Math.max(0, Math.abs(Math.abs(p.x) - 0.033) - 0.018));
    if (p.z > 0.05 && brow < 0.011) c.set(0x3b2417);
    // Olheiras de quem não dorme há muito tempo
    if (p.z > 0.05 && Math.abs(p.y - HX + 0.012) < 0.012 && Math.abs(Math.abs(p.x) - 0.034) < 0.022) c.multiplyScalar(0.72);
  });
  const cap = face.build(0.0085, (p, _n, c) => { c.set(HAIR); noisy(p, c, 0.7); }, (f, x, y, z) => {
    const line = z > 0.045 ? HX + 0.072 : lerp(HX + 0.055, HX - 0.06, smoothstep(0.045, -0.05, z));
    return Math.max(f - 0.013, line - y + Math.sin(x * 190) * 0.004);
  });
  const beard = face.build(0.0068, (p, _n, c) => { c.set(HAIR); noisy(p, c, 0.8); }, (f, x, y, z) => {
    const top = HX - 0.044 + smoothstep(0.052, 0.09, x) * 0.05;
    const mouth = Math.hypot(x * 0.55, (y - HX + 0.058) * 1.15) - 0.0125;
    return Math.max(f - 0.0062, y - top, HX - 0.128 - y, -0.004 - z, -mouth);
  });
  skinned([hands, flesh], mat.skin);
  skinned([cap, beard], mat.cloth);
  skinned([1, -1].flatMap((s) => [
    rigid(paint(new SphereGeometry(0.0125, 12, 9).translate(0.034 * s, HX - 0.001, 0.0772), 0xb9b0a2), arm.id('riderHead')),
    rigid(paint(new SphereGeometry(0.0072, 10, 8).translate(0.034 * s, HX - 0.001, 0.0838), 0x1d1a14), arm.id('riderHead')),
  ]), mat.eyes);

  // Cabelo em mechas revoltas
  const locks: BufferGeometry[] = [];
  for (let i = 0; i < 150; i++) {
    const a = rng() * Math.PI * 2;
    const e = Math.pow(rng(), 0.7) * 1.45;
    const dir = new Vector3(Math.sin(a) * Math.sin(e), Math.cos(e), Math.cos(a) * Math.sin(e));
    if (dir.z > 0.55 && dir.y < 0.62) continue;
    const root = new Vector3(dir.x * 0.09, HX + 0.034 + dir.y * 0.094, -0.008 + dir.z * 0.1);
    const flow = new Vector3(dir.x * 0.7 + (rng() - 0.5) * 0.7, -0.75 - rng() * 0.6, dir.z * 0.5 - 0.45 + (rng() - 0.5) * 0.4).normalize();
    const length = 0.06 + rng() * 0.055;
    const at = (t: number, lift: number): P3 => {
      const p = root.clone().addScaledVector(dir, lift).addScaledVector(flow, length * t);
      return [p.x, p.y, p.z];
    };
    const g = strand([at(0, -0.006), at(0.3, 0.015), at(0.68, 0.019), at(1, 0.016)], 0.017, 0.009, new Color(HAIR).multiplyScalar(0.7 + rng() * 0.9), 0.08);
    locks.push(withSway(rigid(g, arm.id('riderHead')), (p) => p.distanceTo(root) * 0.1));
  }
  skinned(locks, mat.hair);
}

// ==================================================================== equipamento

/** Arco recurvo com o punho na origem, apontado para +Z. */
function bowGeometry(): BufferGeometry {
  const limb = (s: number): BufferGeometry => loft([
    { p: [0, 0.05 * s, 0.0], rx: 0.013, ry: 0.016, color: 0x3a2416 }, { p: [0, 0.2 * s, 0.02], rx: 0.017, ry: 0.011 },
    { p: [0, 0.38 * s, -0.035], rx: 0.014, ry: 0.009 }, { p: [0, 0.52 * s, -0.12], rx: 0.011, ry: 0.008 },
    { p: [0, 0.6 * s, -0.16], rx: 0.008, ry: 0.007 }, { p: [0, 0.645 * s, -0.15], rx: 0.005, ry: 0.005, color: 0xc9b78e },
  ], { color: 0x8a5a33, radial: 8 });
  return merge([limb(1), limb(-1), paint(new CylinderGeometry(0.0165, 0.0165, 0.13, 10, 6), 0x3a2416, (p, c) => { if (Math.sin(p.y * 260) > 0.3) c.multiplyScalar(1.7); })]);
}

/** Flecha ao longo de +Z, com o encaixe na origem. */
export function createArrowGeometry(): BufferGeometry {
  const parts = [
    paint(new CylinderGeometry(0.006, 0.006, 0.74, 6).rotateX(Math.PI / 2).translate(0, 0, 0.37), 0xc0a878),
    loft([{ p: [0, 0, 0.72], rx: 0.007, ry: 0.007 }, { p: [0, 0, 0.75], rx: 0.02, ry: 0.007 }, { p: [0, 0, 0.83], rx: 0.001, ry: 0.001 }], { color: 0x8f9490, radial: 6 }),
  ];
  for (let i = 0; i < 3; i++) parts.push(paint(new BoxGeometry(0.002, 0.03, 0.11).translate(0, 0.018, 0.085).rotateZ((i * Math.PI * 2) / 3), i ? 0xd8cdb2 : 0x9a4a36));
  return merge(parts);
}

function createCape(): CapeRig {
  const columns = 15;
  const rows = 17;
  const pos = new Float32Array(columns * rows * 3);
  const col = new Float32Array(columns * rows * 3);
  const idx: number[] = [];
  const hem = new Float32Array(columns);
  for (let c = 0; c < columns; c++) hem[c] = 0.78 + 0.22 * Math.abs(Math.sin(c * 2.17 + 0.6)) * (c % 3 === 1 ? 0.7 : 1);
  const base = new Color(0x6b5d47);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const k = r * columns + c;
      const worn = 0.72 + 0.5 * fbm(c * 0.7 + 9, r * 0.5 + 9, 3, 90) - (r / rows) * 0.22;
      new Color(base).multiplyScalar(worn).toArray(col, k * 3);
      if (r < rows - 1 && c < columns - 1) idx.push(k, k + columns, k + 1, k + 1, k + columns, k + columns + 1);
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(pos, 3));
  geo.setAttribute('normal', new BufferAttribute(new Float32Array(pos.length), 3));
  geo.setAttribute('color', new BufferAttribute(col, 3));
  geo.setIndex(idx);
  const mesh = new Mesh(geo, new MeshStandardMaterial({ vertexColors: true, roughness: 0.95, side: DoubleSide }));
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  return { mesh, columns, rows, hem };
}
