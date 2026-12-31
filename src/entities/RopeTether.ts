import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Group, Mesh, MeshBasicMaterial, TorusGeometry, Vector3 } from 'three';
import { LASSO, TENSION_MAX, TETHER, TETHER_MAX_LENGTH, TETHER_REST_LENGTH } from '../core/Config';
import { clamp, damp, lerp, smoothstep } from '../core/MathUtils';
import type { Obstacle, Obstacles } from '../world/Obstacles';
import { withWorld, type WorldUniforms } from '../world/Shading';
import type { FlyingCreature } from './FlyingCreature';
import type { HorsePlayer } from './HorsePlayer';

export type TetherState = 'idle' | 'throwing' | 'missing' | 'attached' | 'snapped';

export interface TetherEvents {
  onAttach(creature: FlyingCreature): void;
  onSnap(creature: FlyingCreature, at: Vector3): void;
  /** Corda roçando num tronco; `at` é o ponto de contato. */
  onSnag(at: Vector3): void;
}

const RADIAL = 6;
const POINTS = TETHER.SEGMENTS + 1;

/** O laço: arremesso, corda presa, tensão, ruptura e a malha que representa tudo isso. */
export class RopeTether {
  readonly group = new Group();
  state: TetherState = 'idle';
  tension = 0;
  /** Segundos que a corda está encostada em um obstáculo. */
  snagTime = 0;
  /** Distância atual entre a mão e a criatura. */
  length = 0;
  cooldown = 0;

  private creature: FlyingCreature | null = null;
  private progress = 0;
  private time = 0;
  private extraTension = 0;
  /** Corda ainda por recolher: quem laça de longe não a rompe no primeiro instante. */
  private payout = 0;
  private readonly end = new Vector3();
  private readonly missDir = new Vector3();
  private readonly force = new Vector3();
  private readonly dir = new Vector3();
  private readonly contact = new Vector3();
  private readonly points = Array.from({ length: POINTS }, () => new Vector3());
  private readonly core: Mesh<BufferGeometry, MeshBasicMaterial>;
  private readonly glow: Mesh<BufferGeometry, MeshBasicMaterial>;
  private readonly loop: Mesh<TorusGeometry, MeshBasicMaterial>;
  private readonly calm = new Color(0xc79a5b);
  private readonly hot = new Color(0xffd58a);
  private readonly danger = new Color(0xff5a35);

  constructor(private readonly obstacles: Obstacles, uniforms: WorldUniforms, private readonly events: TetherEvents) {
    this.core = new Mesh(createTube(), withWorld(new MeshBasicMaterial({ color: this.calm }), uniforms));
    this.glow = new Mesh(createTube(), new MeshBasicMaterial({
      color: 0xffb35a, transparent: true, opacity: 0.2, blending: AdditiveBlending, depthWrite: false,
    }));
    this.loop = new Mesh(new TorusGeometry(1, 0.07, 6, 24), this.core.material);
    this.glow.renderOrder = 7;
    this.group.add(this.core, this.glow, this.loop);
    for (const m of [this.core, this.glow]) m.frustumCulled = false;
    this.group.visible = false;
  }

  get target(): FlyingCreature | null { return this.creature; }
  get attached(): boolean { return this.state === 'attached'; }
  get ready(): boolean { return this.state === 'idle' && this.cooldown <= 0; }
  /** Ponta solta da corda, para o braço apontar. */
  get tip(): Vector3 { return this.end; }

  throwAt(creature: FlyingCreature): void {
    this.creature = creature;
    this.progress = 0;
    this.state = 'throwing';
  }

  /** Arremesso sem alvo travado: a corda vai até onde alcança e volta. */
  throwMiss(direction: Vector3): void {
    this.creature = null;
    this.progress = 0;
    this.missDir.copy(direction).normalize();
    this.state = 'missing';
  }

  /** Pancada do cavalo em um obstáculo. */
  jolt(kind: Obstacle['kind'], speed: number): void {
    if (!this.attached) return;
    this.tension += kind === 'rock' ? TETHER.ROCK_TENSION : TETHER.HIT_TENSION_BASE + speed * TETHER.HIT_TENSION_PER_SPEED;
  }

  /** Solta sem romper (entrega ou reinício). */
  release(): void {
    this.creature = null;
    this.state = 'idle';
    this.tension = this.snagTime = this.extraTension = 0;
    this.cooldown = LASSO.COOLDOWN;
    this.group.visible = false;
  }

  update(dt: number, horse: HorsePlayer, eye: Vector3): void {
    this.time += dt;
    this.cooldown = Math.max(0, this.cooldown - dt);
    if (this.state === 'idle') return;
    const hand = horse.hand;

    switch (this.state) {
      case 'throwing': {
        const collar = this.creature!.collar;
        this.length = hand.distanceTo(collar);
        this.progress += (LASSO.THROW_SPEED * dt) / Math.max(this.length, 1);
        this.end.lerpVectors(hand, collar, Math.min(1, this.progress));
        if (this.progress >= 1) {
          this.state = 'attached';
          this.tension = 25;
          this.payout = Math.max(0, this.length - TETHER_REST_LENGTH);
          this.snagTime = this.extraTension = 0;
          this.creature!.catch();
          this.events.onAttach(this.creature!);
        }
        break;
      }
      case 'missing': {
        this.progress += dt * 1.9;
        const reach = LASSO.MISS_REACH * Math.sin(Math.min(1, this.progress) * Math.PI);
        this.end.copy(hand).addScaledVector(this.missDir, reach);
        this.end.y -= this.progress * this.progress * 5;
        if (this.progress >= 1) this.release();
        break;
      }
      case 'attached': this.pull(dt, horse, hand); break;
      case 'snapped': {
        this.progress += dt * 1.6;
        this.end.y -= 14 * dt * this.progress;
        this.end.lerp(hand, 1 - Math.exp(-3 * dt));
        if (this.progress >= 1) this.release();
        break;
      }
    }
    if (this.isActive()) this.draw(hand, eye);
  }

  dispose(): void {
    this.core.geometry.dispose();
    this.glow.geometry.dispose();
    this.loop.geometry.dispose();
    this.core.material.dispose();
    this.glow.material.dispose();
  }

  // update() pode voltar a 'idle' no meio do switch.
  private isActive(): boolean { return this.state !== 'idle'; }

  private pull(dt: number, horse: HorsePlayer, hand: Vector3): void {
    const c = this.creature!;
    const collar = c.collar;
    this.end.copy(collar);
    this.dir.subVectors(hand, collar);
    this.length = this.dir.length();
    this.dir.divideScalar(Math.max(this.length, 0.01));

    // Mola só em tração: a corda não empurra.
    this.payout = Math.max(0, this.payout - TETHER.REEL_IN * dt);
    const length = this.length - this.payout;
    // A mola usa o comprimento real (é o que recolhe a criatura); só a tensão desconta a folga.
    const stretch = clamp(this.length - TETHER_REST_LENGTH, 0, this.payout > 0 ? 22 : Infinity);
    if (stretch > 0) {
      const closing = c.velocity.dot(this.dir) - horse.velocity.dot(this.dir);
      const magnitude = Math.max(0, stretch * TETHER.SPRING - closing * TETHER.DAMPING);
      this.force.copy(this.dir).multiplyScalar(magnitude);
      c.addForce(this.force);
      horse.addRopeForce(this.force.negate());
    }

    const ratio = Math.max(0, length - TETHER_REST_LENGTH) / (TETHER_MAX_LENGTH - TETHER_REST_LENGTH);
    let goal = TETHER.BASE_TENSION + TETHER.STRETCH_TENSION * Math.min(1, ratio) ** 1.15
      + Math.max(0, length - TETHER_MAX_LENGTH) * TETHER.OVERSTRETCH_TENSION
      + TETHER.BURST_TENSION * c.burst * smoothstep(0.1, 0.6, ratio);

    const hit = this.obstacles.ropeHit(hand.x, hand.y, hand.z, collar.x, collar.y, collar.z);
    if (hit) {
      this.snagTime += dt;
      this.contact.lerpVectors(hand, collar, hit.t);
      this.events.onSnag(this.contact);
    } else {
      this.snagTime = Math.max(0, this.snagTime - dt * 2.5);
    }
    // Depois da tolerância a tensão dispara; soltar-se do tronco ainda salva a corda.
    this.extraTension = this.snagTime > TETHER.SNAG_GRACE
      ? this.extraTension + TETHER.SNAG_TENSION_RATE * dt
      : damp(this.extraTension, 0, 4, dt);
    goal += this.extraTension;

    this.tension = damp(this.tension, goal, goal > this.tension ? TETHER.RISE_RATE : TETHER.FALL_RATE, dt);
    if (this.tension >= TENSION_MAX) this.snap(horse);
  }

  private snap(horse: HorsePlayer): void {
    const c = this.creature!;
    this.tension = TENSION_MAX;
    this.state = 'snapped';
    this.progress = 0;
    this.creature = null;
    c.escape(horse.position);
    this.events.onSnap(c, this.contact.lerpVectors(horse.hand, this.end, 0.5));
    this.tension = 0;
    this.snagTime = 0;
  }

  // ---------------------------------------------------------------- malha

  private draw(hand: Vector3, eye: Vector3): void {
    this.group.visible = true;
    const heat = this.attached ? clamp(this.tension / TENSION_MAX, 0, 1) : 0;
    const slack = this.attached ? Math.max(0, TETHER_REST_LENGTH + 5 - this.length) : 3;
    const sag = lerp(0.3, 0.16, heat) * slack + 0.35;
    const side = this.dir.subVectors(this.end, hand);
    const len = side.length();
    side.set(side.z, 0, -side.x).normalize();
    const buzz = heat > 0.55 ? (heat - 0.55) * 0.42 : 0;

    for (let i = 0; i < POINTS; i++) {
      const t = i / (POINTS - 1);
      const p = this.points[i]!.lerpVectors(hand, this.end, t);
      const belly = 4 * t * (1 - t);
      p.y -= sag * belly;
      const wobble = Math.sin(t * 9 - this.time * 5) * 0.14 * (1 - heat) + Math.sin(this.time * 90 + i * 2.1) * buzz;
      const throwWave = this.attached ? 0 : Math.sin(t * 15 - this.time * 26) * 0.55 * t;
      p.addScaledVector(side, belly * wobble + throwWave * Math.min(1, len / 20));
    }
    writeTube(this.core.geometry, this.points, 0.045 + 0.012 * heat, eye);
    writeTube(this.glow.geometry, this.points, 0.1 + 0.1 * heat, eye);

    const c = this.core.material.color.copy(this.calm).lerp(this.hot, smoothstep(0.1, 0.5, heat));
    c.lerp(this.danger, smoothstep(0.68, 0.95, heat));
    c.multiplyScalar(1 + heat * 0.35);
    this.glow.material.color.copy(c);
    this.glow.material.opacity = 0.08 + heat * 0.34;

    const r = this.attached && this.creature ? 0.36 * this.creature.stats.scale : 0.75;
    this.loop.visible = this.state !== 'snapped';
    this.loop.scale.setScalar(r);
    this.loop.position.copy(this.end);
    if (this.attached && this.creature) {
      this.creature.rig.neck[0]!.getWorldQuaternion(this.loop.quaternion);
    } else {
      this.loop.rotation.set(Math.PI / 2 + 0.3, 0, this.time * 9);
    }
  }
}

function createTube(): BufferGeometry {
  const geo = new BufferGeometry();
  const position = new BufferAttribute(new Float32Array(POINTS * RADIAL * 3), 3);
  position.setUsage(DynamicDrawUsage);
  geo.setAttribute('position', position);
  const idx: number[] = [];
  for (let i = 0; i < POINTS - 1; i++) {
    for (let j = 0; j < RADIAL; j++) {
      const a = i * RADIAL + j;
      const b = i * RADIAL + ((j + 1) % RADIAL);
      idx.push(a, b, a + RADIAL, b, b + RADIAL, a + RADIAL);
    }
  }
  geo.setIndex(idx);
  return geo;
}

const T = new Vector3();
const A = new Vector3();
const B = new Vector3();
const Y = new Vector3(0, 1, 0);

/** Reescreve o tubo no lugar, afinando o trecho que passa rente à câmera durante o arraste. */
function writeTube(geo: BufferGeometry, points: readonly Vector3[], thickness: number, eye: Vector3): void {
  const pos = geo.getAttribute('position');
  points.forEach((p, i) => {
    T.subVectors(points[Math.min(i + 1, points.length - 1)]!, points[Math.max(i - 1, 0)]!).normalize();
    A.crossVectors(Y, T);
    if (A.lengthSq() < 1e-6) A.set(1, 0, 0);
    A.normalize();
    B.crossVectors(T, A);
    const radius = thickness * clamp((p.distanceTo(eye) - 0.6) / 8, 0.04, 1);
    for (let j = 0; j < RADIAL; j++) {
      const a = (j / RADIAL) * Math.PI * 2;
      const c = Math.cos(a) * radius;
      const s = Math.sin(a) * radius;
      pos.setXYZ(i * RADIAL + j, p.x + A.x * c + B.x * s, p.y + A.y * c + B.y * s, p.z + A.z * c + B.z * s);
    }
  });
  pos.needsUpdate = true;
}
