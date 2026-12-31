import {
  BufferGeometry, Color, ConeGeometry, DoubleSide, Float32BufferAttribute,
  Group, IcosahedronGeometry, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, SphereGeometry,   Vector3, type ColorRepresentation, type Material,
} from 'three';
import { ALTAR, type CreatureKind } from '../core/Config';
import type { Rng } from '../core/MathUtils';
import { withWorld, type WorldUniforms } from '../world/Shading';
import { createArrowGeometry, createHorseAndRider, type HorseRig } from './heroes';
import { boulder, loft, merge, paint, pineLayer, stoneBlock, type Section } from './geometry';

/*
 * Todos os modelos nascem aqui. Para trocar um deles por um .glb no futuro, carregue o arquivo com
 * GLTFLoader e devolva um rig com os mesmos nós (HorseRig, CreatureRig...): o resto do jogo só
 * conversa com esses nós, nunca com a geometria.
 */

export interface CreatureRig {
  root: Group;
  body: Group;
  neck: Group[];
  head: Group;
  jaw: Group;
  tail: Group[];
  wings: { inner: Group; outer: Group }[];
  legs: Group[];
  /** Ponto onde o laço fecha. */
  collar: Object3D;
  dispose(): void;
}

interface CreatureLook {
  skin: ColorRepresentation; belly: ColorRepresentation; bone: ColorRepresentation;
  membrane: ColorRepresentation; membraneEdge: ColorRepresentation;
  glow: number | null; eyes: number; wingSpan: number; slim: number; spikes: number;
}

const LOOKS: Record<CreatureKind, CreatureLook> = {
  menor: {
    skin: 0x8f7755, belly: 0xc9ae84, bone: 0x594836, membrane: 0xc98a52, membraneEdge: 0x7e5236,
    glow: null, eyes: 0xffc25a, wingSpan: 1, slim: 1, spikes: 0.75,
  },
  agil: {
    skin: 0x586b6c, belly: 0x9aa69c, bone: 0x394244, membrane: 0xa87c52, membraneEdge: 0x5d564d,
    glow: 0x4dffb0, eyes: 0x8dffd0, wingSpan: 1.12, slim: 0.86, spikes: 1.15,
  },
};

const edge = new Color();

export class AssetFactory {
  constructor(private readonly uniforms: WorldUniforms) {}

  private skin(roughness = 0.75, extra: { side?: typeof DoubleSide; emissive?: number } = {}): MeshStandardMaterial {
    return withWorld(new MeshStandardMaterial({ vertexColors: true, roughness, ...extra }), this.uniforms, {
      key: 'hero',
      // Contraluz: recorta a silhueta mesmo cavalgando de frente para o sol.
      fragmentFinal: /* glsl */ `
float rimEdge = pow(1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0), 2.6);
vec3 rimDir = normalize(vWorldPos - cameraPosition);
gl_FragColor.rgb += uSunGlow * rimEdge * (0.1 + 0.5 * max(dot(rimDir, uSunDir), 0.0));`,
    });
  }

  createHorse(): HorseRig { return createHorseAndRider(this.uniforms); }
  createArrow(): BufferGeometry { return createArrowGeometry(); }

  // ---------------------------------------------------------------- criaturas aladas

  createCreature(kind: CreatureKind): CreatureRig {
    const look = LOOKS[kind];
    const skin = this.skin(0.62);
    const membrane = this.skin(0.85, { side: DoubleSide });
    const eyeMat = withWorld(new MeshBasicMaterial({ color: look.eyes }), this.uniforms);
    const glowMat = withWorld(new MeshBasicMaterial({ color: look.glow ?? 0xffffff }), this.uniforms);
    const owned: { dispose(): void }[] = [skin, membrane, eyeMat, glowMat];
    const add = (parts: BufferGeometry[], mat: Material, parent: Object3D): Mesh => {
      const geo = merge(parts);
      owned.push(geo);
      const m = new Mesh(geo, mat);
      m.castShadow = true;
      parent.add(m);
      return m;
    };
    const node = (parent: Object3D, x: number, y: number, z: number): Group => {
      const g = new Group();
      g.position.set(x, y, z);
      parent.add(g);
      return g;
    };
    const w = look.slim;
    const spike = (y: number, z: number, h: number): BufferGeometry =>
      paint(new ConeGeometry(0.055, h * look.spikes, 5).rotateX(-0.75).translate(0, y + h * 0.3, z), look.bone);
    const gem = (x: number, y: number, z: number, s: number): BufferGeometry =>
      paint(new IcosahedronGeometry(s, 0).scale(0.5, 0.55, 1.7).translate(x, y, z), 0xffffff);

    const root = new Group();
    const body = node(root, 0, 0, 0);
    add([
      loft([
        { p: [0, 0.04, -1.15], rx: 0.13 * w, ry: 0.14 }, { p: [0, 0.02, -0.75], rx: 0.25 * w, ry: 0.27 },
        { p: [0, 0, -0.2], rx: 0.34 * w, ry: 0.37 }, { p: [0, 0, 0.35], rx: 0.41 * w, ry: 0.46 },
        { p: [0, 0.04, 0.78], rx: 0.32 * w, ry: 0.36 }, { p: [0, 0.12, 1.12], rx: 0.18 * w, ry: 0.2 },
      ], { color: look.skin, under: look.belly, radial: 14 }),
      spike(0.36, -0.55, 0.22), spike(0.42, -0.2, 0.26), spike(0.48, 0.15, 0.3), spike(0.45, 0.5, 0.28), spike(0.38, 0.82, 0.24),
    ], skin, body);
    if (look.glow !== null) {
      const gems: BufferGeometry[] = [];
      for (const s of [1, -1]) {
        for (let i = 0; i < 7; i++) {
          const z = -0.85 + i * 0.29;
          const r = (0.27 + 0.16 * Math.sin(((i + 0.6) / 7) * Math.PI)) * w;
          gems.push(gem(s * r * 0.97, 0.13 + 0.03 * Math.sin(i * 2), z, 0.055));
        }
      }
      add(gems, glowMat, body).castShadow = false;
    }

    // Pescoço, cabeça e mandíbula
    const neck: Group[] = [];
    let at: Group = node(body, 0, 0.12, 1.02);
    const nr = [0.2, 0.165, 0.14, 0.125];
    for (let i = 0; i < 3; i++) {
      const seg = i === 0 ? at : node(at, 0, 0, 0.42);
      add([
        loft([
          { p: [0, 0, -0.08], rx: nr[i]! * w, ry: nr[i]! * 1.08 }, { p: [0, 0, 0.2], rx: (nr[i]! + nr[i + 1]!) * 0.5 * w, ry: (nr[i]! + nr[i + 1]!) * 0.54 },
          { p: [0, 0, 0.46], rx: nr[i + 1]! * w, ry: nr[i + 1]! * 1.05 },
        ], { color: look.skin, under: look.belly }),
        spike(nr[i]!, 0.1, 0.2), spike(nr[i]! * 0.92, 0.3, 0.18),
      ], skin, seg);
      if (look.glow !== null) add([gem(nr[i]! * 0.86 * w, 0.06, 0.2, 0.04), gem(-nr[i]! * 0.86 * w, 0.06, 0.2, 0.04)], glowMat, seg).castShadow = false;
      neck.push(seg);
      at = seg;
    }
    const collar = new Object3D();
    collar.position.set(0, 0, 0.12);
    neck[0]!.add(collar);

    const head = node(at, 0, 0.02, 0.42);
    const horn = (s: number): BufferGeometry => loft([
      { p: [0.08 * s, 0.1, 0.02], rx: 0.045, ry: 0.045 }, { p: [0.13 * s, 0.22, -0.16], rx: 0.034, ry: 0.034 },
      { p: [0.15 * s, 0.28, -0.36], rx: 0.02, ry: 0.02 }, { p: [0.12 * s, 0.38, -0.5], rx: 0.005, ry: 0.005 },
    ], { color: look.bone, radial: 6 });
    add([
      loft([
        { p: [0, 0.0, -0.1], rx: 0.12, ry: 0.12 }, { p: [0, 0.04, 0.06], rx: 0.155, ry: 0.135 },
        { p: [0, 0.03, 0.24], rx: 0.115, ry: 0.095 }, { p: [0, 0.01, 0.46], rx: 0.075, ry: 0.06 },
        { p: [0, 0.0, 0.58], rx: 0.045, ry: 0.035 },
      ], { color: look.skin }),
      horn(1), horn(-1),
      paint(new ConeGeometry(0.03, 0.14, 5).rotateX(-1.9).translate(0.14, 0, -0.1), look.bone),
      paint(new ConeGeometry(0.03, 0.14, 5).rotateX(-1.9).translate(-0.14, 0, -0.1), look.bone),
      paint(new ConeGeometry(0.018, 0.07, 4).rotateX(Math.PI).translate(0.05, -0.06, 0.48), 0xe8dcc0),
      paint(new ConeGeometry(0.018, 0.07, 4).rotateX(Math.PI).translate(-0.05, -0.06, 0.48), 0xe8dcc0),
    ], skin, head);
    add([
      paint(new SphereGeometry(0.027, 6, 5).translate(0.122, 0.08, 0.17), 0xffffff),
      paint(new SphereGeometry(0.027, 6, 5).translate(-0.122, 0.08, 0.17), 0xffffff),
    ], eyeMat, head).castShadow = false;
    const jaw = node(head, 0, -0.06, 0.02);
    add([loft([
      { p: [0, -0.02, -0.02], rx: 0.1, ry: 0.05 }, { p: [0, -0.02, 0.22], rx: 0.08, ry: 0.035 }, { p: [0, 0, 0.5], rx: 0.035, ry: 0.02 },
    ], { color: look.skin, under: look.belly, radial: 8 })], skin, jaw);

    // Cauda
    const tail: Group[] = [];
    at = node(body, 0, 0.04, -1.08);
    const tr = [0.14, 0.115, 0.092, 0.07, 0.05, 0.032, 0.012];
    for (let i = 0; i < 6; i++) {
      const seg = i === 0 ? at : node(at, 0, 0, -0.52);
      const parts = [loft([
        { p: [0, 0, 0.06], rx: tr[i]! * w, ry: tr[i]! * 1.05 }, { p: [0, 0, -0.55], rx: tr[i + 1]! * w, ry: tr[i + 1]! * 1.05 },
      ], { color: look.skin, radial: 8 }), spike(tr[i]! * 0.8, -0.12, 0.2 - i * 0.02), spike(tr[i]! * 0.7, -0.38, 0.18 - i * 0.02)];
      if (i === 5) {
        for (const s of [-0.5, 0, 0.5]) {
          parts.push(paint(new ConeGeometry(0.05, 0.5, 4).scale(1, 1, 0.4).rotateX(-Math.PI / 2).rotateY(s).translate(-Math.sin(s) * 0.2, 0, -0.62), look.bone));
        }
      }
      add(parts, skin, seg);
      tail.push(seg);
      at = seg;
    }

    // Patas recolhidas
    const legs: Group[] = [];
    for (const [z, k] of [[-0.62, 1.15], [0.58, 0.85]] as const) {
      for (const s of [1, -1]) {
        const g = node(body, 0.22 * s * w, -0.22, z);
        const claw = (a: number): BufferGeometry => paint(new ConeGeometry(0.024 * k, 0.17 * k, 4).rotateX(-1.9).rotateY(a).translate(Math.sin(a) * 0.08, -0.66 * k, -0.42 * k), look.bone);
        add([
          loft([
            { p: [0, 0.08, 0], rx: 0.13 * k, ry: 0.17 * k }, { p: [0.05 * s, -0.22 * k, 0.1 * k], rx: 0.09 * k, ry: 0.11 * k },
            { p: [0.05 * s, -0.38 * k, 0.05], rx: 0.055 * k, ry: 0.06 * k }, { p: [0.03 * s, -0.55 * k, -0.24 * k], rx: 0.04 * k, ry: 0.045 * k },
            { p: [0.03 * s, -0.64 * k, -0.36 * k], rx: 0.055 * k, ry: 0.04 * k },
          ], { color: look.skin, radial: 8 }),
          claw(-0.5), claw(0), claw(0.5),
        ], skin, g);
        legs.push(g);
      }
    }

    // Asas: dois ossos articulados com membrana recortada
    const wings: { inner: Group; outer: Group }[] = [];
    const S = look.wingSpan;
    for (const s of [1, -1]) {
      const mount = node(body, 0.24 * s * w, 0.28, 0.42);
      mount.scale.x = s;
      const inner = node(mount, 0, 0, 0);
      const outer = node(inner, 1.9 * S, 0, 0);
      const wrist = new Vector3(0, 0, 0.62);
      const tips = [
        new Vector3(2.75 * S, 0, 0.05), new Vector3(2.35 * S, 0, -1.15), new Vector3(1.35 * S, 0, -1.85), new Vector3(0, 0, -1.45),
      ];
      const bone = (a: Vector3, b: Vector3, r0: number, r1: number): BufferGeometry => {
        const mid = a.clone().lerp(b, 0.5);
        const sec: Section[] = [
          { p: [a.x, a.y, a.z], rx: r0, ry: r0 }, { p: [mid.x, mid.y + 0.02, mid.z], rx: (r0 + r1) / 2, ry: (r0 + r1) / 2 },
          { p: [b.x, b.y, b.z], rx: r1, ry: r1 },
        ];
        return loft(sec, { color: look.bone, side: Math.abs(b.x - a.x) > Math.abs(b.z - a.z) ? 'z' : 'x', radial: 6 });
      };
      add([
        bone(new Vector3(-0.08, 0, 0.1), new Vector3(1.0 * S, 0.02, 0.34), 0.1, 0.065),
        bone(new Vector3(1.0 * S, 0.02, 0.34), new Vector3(1.9 * S, 0, 0.62), 0.065, 0.055),
      ], skin, inner);
      add([
        bone(wrist, tips[0]!, 0.05, 0.01), bone(wrist, tips[1]!, 0.034, 0.008), bone(wrist, tips[2]!, 0.03, 0.008), bone(wrist, tips[3]!, 0.03, 0.008),
        paint(new ConeGeometry(0.035, 0.24, 5).rotateX(0.9).translate(0, 0.03, 0.74), look.bone),
      ], skin, outer);
      add([this.membraneFan([
        [new Vector3(1.9 * S, 0, 0.62), new Vector3(1.9 * S, 0, -1.45), new Vector3(0.95 * S, 0, -1.02), 0.12],
        [new Vector3(1.9 * S, 0, 0.62), new Vector3(0.95 * S, 0, -1.02), new Vector3(0, 0, 0.1), 0.0],
        [new Vector3(0, 0, 0.1), new Vector3(0.95 * S, 0, -1.02), new Vector3(0, 0, -0.95), 0.12],
      ], look)], membrane, inner);
      add([this.membraneFan([
        [wrist, tips[0]!, tips[1]!, 0.24], [wrist, tips[1]!, tips[2]!, 0.22], [wrist, tips[2]!, tips[3]!, 0.2],
      ], look)], membrane, outer);
      wings.push({ inner, outer });
    }

    return {
      root, body, neck, head, jaw, tail, wings, legs, collar,
      dispose: () => owned.forEach((o) => o.dispose()),
    };
  }

  /** Setores triangulares com a borda externa côncava, como tecido entre os dedos da asa. */
  private membraneFan(sectors: readonly (readonly [Vector3, Vector3, Vector3, number])[], look: CreatureLook): BufferGeometry {
    const parts = sectors.map(([apex, a, b, scoop]) => {
      const rings = 5;
      const cols = 8;
      const pos: number[] = [];
      const idx: number[] = [];
      for (let r = 0; r <= rings; r++) {
        for (let c = 0; c <= cols; c++) {
          const u = c / cols;
          const arch = 4 * u * (1 - u);
          const k = (r / rings) * (1 - scoop * arch);
          const p = a.clone().lerp(b, u).sub(apex).multiplyScalar(k).add(apex);
          p.y -= arch * 0.09 * Math.sin((r / rings) * Math.PI * 0.8);
          pos.push(p.x, p.y, p.z);
          if (r < rings && c < cols) {
            const i = r * (cols + 1) + c;
            idx.push(i, i + 1, i + cols + 1, i + 1, i + cols + 2, i + cols + 1);
          }
        }
      }
      const geo = new BufferGeometry();
      geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      let i = 0;
      return paint(geo, look.membrane, (_p, c) => {
        const r = Math.floor(i / (cols + 1)) / rings;
        const u = (i % (cols + 1)) / cols;
        i++;
        c.lerp(edge.set(look.membraneEdge), Math.max(r * r * 0.7, Math.abs(u - 0.5) * 0.6));
      });
    });
    return merge(parts);
  }

  // ---------------------------------------------------------------- cenário

  createPine(rng: Rng): BufferGeometry {
    const parts = [loft([
      { p: [0, -0.6, 0], rx: 0.5, ry: 0.5, color: 0x2c2018 }, { p: [0.03, 0.8, 0], rx: 0.33, ry: 0.33 },
      { p: [0.05, 6, 0.04], rx: 0.2, ry: 0.2 }, { p: [0, 12.6, 0], rx: 0.03, ry: 0.03 },
    ], { color: 0x4a3626, radial: 7 })];
    const layers = 9;
    for (let i = 0; i < layers; i++) {
      const t = i / (layers - 1);
      parts.push(pineLayer(2.75 * (1 - t) ** 0.85 + 0.38, 2.7 - t * 0.9, 3.9 + t * 8.6, rng, t > 0.6 ? 0x869a6c : 0x71875f));
    }
    return merge(parts);
  }

  createBroadleaf(rng: Rng): BufferGeometry {
    const limb = (x: number, z: number, y: number): BufferGeometry => loft([
      { p: [0, 2.4, 0], rx: 0.2, ry: 0.2 }, { p: [x * 0.5, y * 0.75, z * 0.5], rx: 0.13, ry: 0.13 }, { p: [x, y, z], rx: 0.05, ry: 0.05 },
    ], { color: 0x473729, radial: 6 });
    const parts = [
      loft([
        { p: [0, -0.6, 0], rx: 0.6, ry: 0.6, color: 0x2c2018 }, { p: [0.05, 0.7, 0], rx: 0.36, ry: 0.36 }, { p: [0.12, 3.2, 0.05], rx: 0.25, ry: 0.25 },
      ], { color: 0x473729, radial: 7 }),
      limb(1.5, 0.6, 5), limb(-1.4, 0.9, 5.3), limb(0.2, -1.5, 5.6),
    ];
    for (const [x, y, z, r] of [[1.6, 5.4, 0.6, 1.6], [-1.5, 5.7, 0.9, 1.7], [0.2, 5.9, -1.6, 1.6], [0.1, 7.2, 0.1, 1.9], [0.4, 5.2, 1.8, 1.25]] as const) {
      const blob = boulder(rng, 0x6b7c45);
      blob.scale(r, r * 1.15, r).translate(x, y, z);
      parts.push(paint(blob, 0x8b9862, (p, c) => c.multiplyScalar(0.55 + 0.65 * Math.min(1, Math.max(0, (p.y - 4) / 4.5)) + (rng() - 0.5) * 0.12)));
    }
    return merge(parts);
  }

  /** Silhueta barata para as encostas fora da área jogável. */
  createDistantPine(): BufferGeometry {
    return merge([0, 1, 2].map((i) => paint(
      new ConeGeometry(2.7 - i * 0.7, 5.4, 6, 1, true).rotateY(i).translate(0, 4 + i * 3, 0), 0x3c5235, (p, c) => c.multiplyScalar(0.7 + p.y * 0.035),
    )));
  }

  createRock(rng: Rng): BufferGeometry { return boulder(rng, 0x9b9587); }

  /** Pilar antigo de três blocos, com raio 1 e altura 1 para ser escalado por instância. */
  createPillar(rng: Rng): BufferGeometry {
    const parts = [0, 1, 2].map((i) => stoneBlock(1.75 - i * 0.08, 0.37, 1.65 - i * 0.05, rng, 0xa39c8a, i === 2 ? 0.9 : 0.25)
      .rotateY((rng() - 0.5) * 0.25).translate((rng() - 0.5) * 0.12, i * 0.325 - 0.04, (rng() - 0.5) * 0.12));
    return merge(parts);
  }

  /** Portal de pedra das zonas de farol. */
  createShrine(rng: Rng): BufferGeometry {
    const stone = 0xa8a08e;
    const parts: BufferGeometry[] = [];
    for (const s of [1, -1]) {
      parts.push(stoneBlock(2.3, 4.7, 2.2, rng, stone, 0.35).translate(4.1 * s, -0.5, 0));
      parts.push(stoneBlock(2.05, 4.4, 2, rng, stone, 0.35).translate(4.1 * s, 3.9, 0));
    }
    parts.push(stoneBlock(11.6, 1.9, 2.8, rng, stone, 0.9).translate(0, 8, 0));
    return merge(parts);
  }

  /** Um dos dois monólitos avermelhados do altar. */
  createMonolith(rng: Rng): BufferGeometry {
    const h = ALTAR.MONOLITH_HEIGHT;
    const parts: BufferGeometry[] = [];
    const levels = 5;
    let y = -1.5;
    for (let i = 0; i < levels; i++) {
      const t = i / (levels - 1);
      const lh = (h / levels) * (1.12 - t * 0.12);
      parts.push(stoneBlock(6.6 - t * 2.4, lh + 1.1, 5.8 - t * 1.9, rng, i % 2 ? 0x9f4c3b : 0x8d4134)
        .rotateY((rng() - 0.5) * 0.18).translate(t * t * 1.4, y, (rng() - 0.5) * 0.4));
      y += lh;
    }
    return merge(parts);
  }
}
