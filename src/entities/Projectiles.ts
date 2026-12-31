import { AdditiveBlending, Color, DoubleSide, Group, IcosahedronGeometry, Mesh, MeshBasicMaterial, RingGeometry, Vector3, type BufferGeometry, type Scene } from 'three';
import type { AssetFactory } from '../assets/AssetFactory';
import { BOW, FIRE } from '../core/Config';
import { clamp, smoothstep } from '../core/MathUtils';
import type { Obstacles } from '../world/Obstacles';
import type { Particles } from '../world/Particles';
import { withWorld, type WorldUniforms } from '../world/Shading';
import type { Terrain } from '../world/Terrain';
import type { FlyingCreature } from './FlyingCreature';

export interface ProjectileEvents {
  onArrowHit(at: Vector3, damage: number): void;
  onExplosion(at: Vector3): void;
}

interface Arrow {
  readonly mesh: Group;
  readonly velocity: Vector3;
  mode: 'free' | 'flying' | 'stuck';
  age: number;
  damage: number;
  homing: boolean;
}

interface Fireball {
  readonly mesh: Mesh;
  readonly ring: Mesh<RingGeometry, MeshBasicMaterial>;
  readonly velocity: Vector3;
  readonly goal: Vector3;
  active: boolean;
  age: number;
  flight: number;
}

interface Burn { readonly at: Vector3; left: number }

const AHEAD = new Vector3(0, 0, 1);

/** Flechas do cavaleiro e bolas de fogo das criaturas, em reservas de tamanho fixo. */
export class Projectiles {
  readonly group = new Group();
  private readonly arrows: Arrow[] = [];
  private readonly balls: Fireball[] = [];
  private readonly burns: Burn[] = [];
  private nextArrow = 0;
  private nextBurn = 0;
  private emberClock = 0;
  private readonly arrowGeometry: BufferGeometry;
  private readonly arrowMaterial: MeshBasicMaterial;
  private readonly ballGeometry = new IcosahedronGeometry(0.34, 2);
  private readonly ringGeometry = new RingGeometry(0.86, 1, 40).rotateX(-Math.PI / 2);
  private readonly ballMaterial: MeshBasicMaterial;
  private readonly before = new Vector3();
  private readonly dir = new Vector3();

  constructor(
    scene: Scene, assets: AssetFactory, uniforms: WorldUniforms,
    private readonly terrain: Terrain, private readonly obstacles: Obstacles,
    private readonly flames: Particles, private readonly smoke: Particles, private readonly events: ProjectileEvents,
  ) {
    scene.add(this.group);
    this.arrowGeometry = assets.createArrow();
    this.arrowMaterial = withWorld(new MeshBasicMaterial({ vertexColors: true }), uniforms, { key: 'arrow' });
    this.ballMaterial = new MeshBasicMaterial({ color: new Color(1.9, 0.62, 0.12) });
    for (let i = 0; i < BOW.POOL; i++) {
      const mesh = new Group();
      const shaft = new Mesh(this.arrowGeometry, this.arrowMaterial);
      // A ponta fica na origem do grupo: é ela que encosta no alvo.
      shaft.position.z = -0.7 * BOW.ARROW_SCALE;
      shaft.scale.setScalar(BOW.ARROW_SCALE);
      mesh.add(shaft);
      mesh.visible = false;
      this.group.add(mesh);
      this.arrows.push({ mesh, velocity: new Vector3(), mode: 'free', age: 0, damage: 0, homing: false });
    }
    for (let i = 0; i < FIRE.POOL; i++) {
      const mesh = new Mesh(this.ballGeometry, this.ballMaterial);
      const ring = new Mesh(this.ringGeometry, new MeshBasicMaterial({
        color: 0xff5a24, transparent: true, opacity: 0, depthWrite: false, depthTest: false, side: DoubleSide, blending: AdditiveBlending,
      }));
      ring.renderOrder = 5;
      mesh.visible = ring.visible = false;
      this.group.add(mesh, ring);
      this.balls.push({ mesh, ring, velocity: new Vector3(), goal: new Vector3(), active: false, age: 0, flight: 1 });
    }
    for (let i = 0; i < FIRE.POOL; i++) this.burns.push({ at: new Vector3(), left: 0 });
  }

  shoot(from: Vector3, direction: Vector3, speed: number, damage: number, homing: boolean): void {
    const a = this.arrows[this.nextArrow]!;
    this.nextArrow = (this.nextArrow + 1) % this.arrows.length;
    this.group.add(a.mesh);
    a.mesh.scale.setScalar(1);
    a.mesh.position.copy(from);
    a.velocity.copy(direction).normalize().multiplyScalar(speed);
    a.mesh.quaternion.setFromUnitVectors(AHEAD, this.dir.copy(direction).normalize());
    a.mode = 'flying';
    a.age = 0;
    a.damage = damage;
    a.homing = homing;
    a.mesh.visible = true;
  }

  /** Lança fogo que cai em `goal`; o anel no chão avisa onde. */
  spit(from: Vector3, goal: Vector3, speed: number): void {
    const b = this.balls.find((x) => !x.active);
    if (!b) return;
    b.active = true;
    b.age = 0;
    b.goal.copy(goal).setY(this.terrain.heightAt(goal.x, goal.z) + 0.2);
    b.mesh.position.copy(from);
    b.velocity.subVectors(b.goal, from);
    b.flight = Math.max(0.35, b.velocity.length() / speed);
    b.velocity.divideScalar(b.flight);
    b.ring.position.copy(b.goal).y += 0.35;
    b.mesh.visible = b.ring.visible = true;
  }

  update(dt: number, creature: FlyingCreature | null): void {
    for (const a of this.arrows) if (a.mode === 'flying') this.flyArrow(a, dt, creature);
    for (const b of this.balls) if (b.active) this.flyBall(b, dt);
    this.emberClock += dt;
    const ember = this.emberClock > 0.045;
    if (ember) this.emberClock = 0;
    for (const f of this.burns) {
      if (f.left <= 0) continue;
      f.left -= dt;
      if (ember) this.flame(f.at, FIRE.BURN_RADIUS * 0.8, Math.min(1, f.left));
    }
  }

  /** Dano por segundo do chão em chamas neste ponto. */
  burning(p: Vector3): number {
    return this.burns.some((f) => f.left > 0 && Math.hypot(p.x - f.at.x, p.z - f.at.z) < FIRE.BURN_RADIUS && p.y - f.at.y < 1.2) ? FIRE.BURN_DAMAGE : 0;
  }

  /** Apaga tudo e recolhe as flechas cravadas na criatura. */
  clear(): void {
    for (const a of this.arrows) {
      a.mode = 'free';
      a.mesh.visible = false;
      this.group.add(a.mesh);
    }
    for (const b of this.balls) this.retire(b);
    for (const f of this.burns) f.left = 0;
  }

  dispose(): void {
    this.clear();
    this.group.removeFromParent();
    this.arrowGeometry.dispose();
    this.arrowMaterial.dispose();
    this.ballGeometry.dispose();
    this.ballMaterial.dispose();
    this.ringGeometry.dispose();
    this.balls.forEach((b) => b.ring.material.dispose());
  }

  // ---------------------------------------------------------------- flechas

  private flyArrow(a: Arrow, dt: number, creature: FlyingCreature | null): void {
    const p = a.mesh.position;
    a.age += dt;
    const target = creature?.huntable ? creature : null;
    if (a.homing && target) {
      const speed = a.velocity.length();
      this.dir.subVectors(target.position, p).normalize();
      const away = this.dir.angleTo(a.velocity);
      if (away < 1 && away > 1e-3) a.velocity.normalize().lerp(this.dir, Math.min(1, (BOW.HOMING * dt) / away)).normalize().multiplyScalar(speed);
    } else {
      a.velocity.y -= BOW.GRAVITY * dt;
    }
    this.before.copy(p);
    p.addScaledVector(a.velocity, dt);
    a.mesh.quaternion.setFromUnitVectors(AHEAD, this.dir.copy(a.velocity).normalize());

    if (target) {
      // Ponto do trecho percorrido mais próximo do corpo.
      const step = this.dir.subVectors(p, this.before);
      const t = clamp((target.position.x - this.before.x) * step.x + (target.position.y - this.before.y) * step.y + (target.position.z - this.before.z) * step.z, 0, step.lengthSq()) / Math.max(step.lengthSq(), 1e-6);
      const near = this.before.addScaledVector(step, t);
      const reach = target.stats.scale * BOW.HIT_RADIUS;
      if (near.distanceTo(target.position) < reach) {
        // Crava perto da superfície do corpo, não no ar.
        p.copy(near).lerp(target.position, 0.55);
        target.rig.body.updateWorldMatrix(true, false);
        target.rig.body.attach(a.mesh);
        a.mode = 'stuck';
        this.events.onArrowHit(near, a.damage);
        return;
      }
      this.before.copy(p).addScaledVector(a.velocity, -dt);
    }
    const wall = this.obstacles.ropeHit(this.before.x, this.before.y, this.before.z, p.x, p.y, p.z);
    const ground = this.terrain.heightAt(p.x, p.z);
    if (wall || p.y < ground) {
      if (wall) p.lerpVectors(this.before, p.clone(), wall.t);
      else p.y = ground + 0.1;
      a.mode = 'stuck';
      return;
    }
    if (a.age > BOW.LIFE) {
      a.mode = 'free';
      a.mesh.visible = false;
    }
  }

  // ---------------------------------------------------------------- fogo

  private flyBall(b: Fireball, dt: number): void {
    const p = b.mesh.position;
    this.before.copy(p);
    b.age += dt;
    p.addScaledVector(b.velocity, dt);
    b.mesh.scale.setScalar(1 + 0.18 * Math.sin(b.age * 38));
    const t = clamp(b.age / b.flight, 0, 1);
    // O anel fecha até o tamanho real da explosão no instante do impacto.
    b.ring.scale.setScalar(FIRE.RADIUS * (1.9 - 0.9 * t));
    b.ring.material.opacity = 0.25 + 0.6 * smoothstep(0, 1, t);
    for (let i = 0; i < 2; i++) {
      this.flames.emit({
        x: p.x + (Math.random() - 0.5) * 0.4, y: p.y + (Math.random() - 0.5) * 0.4, z: p.z + (Math.random() - 0.5) * 0.4,
        vx: b.velocity.x * 0.12, vy: b.velocity.y * 0.12 + 0.6, vz: b.velocity.z * 0.12,
        life: 0.3 + Math.random() * 0.35, size: 1.5, grow: 0.25, alpha: 0.75, color: i ? 0xff7a22 : 0xffb84a,
      });
    }
    const wall = this.obstacles.ropeHit(this.before.x, this.before.y, this.before.z, p.x, p.y, p.z);
    if (wall || t >= 1 || p.y < this.terrain.heightAt(p.x, p.z)) {
      if (wall) p.lerpVectors(this.before, p.clone(), wall.t);
      this.explode(p, wall === null);
      this.retire(b);
    }
  }

  private explode(at: Vector3, onGround: boolean): void {
    for (let i = 0; i < 34; i++) {
      const a = Math.random() * Math.PI * 2;
      const k = 3 + Math.random() * 8;
      this.flames.emit({
        x: at.x, y: at.y + 0.3, z: at.z, vx: Math.cos(a) * k, vy: 1 + Math.random() * 7, vz: Math.sin(a) * k,
        life: 0.35 + Math.random() * 0.5, size: 2, grow: 0.3, alpha: 0.85, color: i % 3 ? 0xff6a1e : 0xffc45a, drag: 2.6,
      });
    }
    for (let i = 0; i < 7; i++) {
      this.smoke.emit({
        x: at.x + (Math.random() - 0.5) * 2, y: at.y + 0.6, z: at.z + (Math.random() - 0.5) * 2,
        vx: (Math.random() - 0.5) * 2, vy: 1.6 + Math.random() * 2, vz: (Math.random() - 0.5) * 2,
        life: 1.6 + Math.random(), size: 1.4, grow: 3, alpha: 0.34, color: 0x2b2624, drag: 0.8,
      });
    }
    this.events.onExplosion(at);
    if (!onGround) return;
    const f = this.burns[this.nextBurn]!;
    this.nextBurn = (this.nextBurn + 1) % this.burns.length;
    f.at.copy(at);
    f.left = FIRE.BURN_TIME;
  }

  private flame(at: Vector3, radius: number, strength: number): void {
    for (let i = 0; i < 2; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * radius;
      const x = at.x + Math.cos(a) * r;
      const z = at.z + Math.sin(a) * r;
      this.flames.emit({
        x, y: this.terrain.heightAt(x, z) + 0.25, z, vx: 0.5, vy: 1.6 + Math.random() * 1.8, vz: 0.3,
        life: 0.45 + Math.random() * 0.4, size: 1.05, grow: 0.25, alpha: 0.7 * strength, color: i ? 0xff6a1e : 0xffae3c,
      });
    }
  }

  private retire(b: Fireball): void {
    b.active = false;
    b.mesh.visible = b.ring.visible = false;
  }
}
