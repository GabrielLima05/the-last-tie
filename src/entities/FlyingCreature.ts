import { Vector3 } from 'three';
import type { AssetFactory, CreatureRig } from '../assets/AssetFactory';
import { CREATURES, TETHER, WEAKNESS, type CreatureKind, type CreatureStats } from '../core/Config';
import { clamp, damp, dampAngle, lerp, smoothstep, wrapAngle } from '../core/MathUtils';
import type { Terrain } from '../world/Terrain';

export type CreatureState = 'patrol' | 'caught' | 'escaping' | 'offered';

const DRAG_ALTITUDE = 11;

export class FlyingCreature {
  readonly rig: CreatureRig;
  readonly stats: CreatureStats;
  readonly position = new Vector3();
  readonly velocity = new Vector3();
  state: CreatureState = 'patrol';
  /** 0..1: força do puxão atual enquanto laçada. */
  burst = 0;
  health: number;
  /** 0..1: fogo se juntando na boca. */
  fireGlow = 0;
  /** Para onde a cabeça se vira quando está com raiva. */
  glare: Vector3 | null = null;
  /** Chamado no começo de cada puxão, para o grito. */
  onStruggle: (() => void) | null = null;

  private yaw = 0;
  private pitch = 0;
  private bank = 0;
  private flap = Math.random() * 6;
  private flapRate = 6;
  private time = 0;
  private burstClock = 3;
  private escapeLeft = 0;
  private offeredFor = 0;
  private jawOpen = 0;
  private flinch = 0;
  private fatigue = 0;
  private gazeYaw = 0;
  private readonly force = new Vector3();
  private readonly target = new Vector3();
  private readonly collarWorld = new Vector3();

  constructor(kind: CreatureKind, assets: AssetFactory, private readonly terrain: Terrain, private readonly home: Vector3) {
    this.stats = CREATURES[kind];
    this.health = this.stats.health;
    this.rig = assets.createCreature(kind);
    this.rig.root.scale.setScalar(this.stats.scale);
    this.rig.root.rotation.order = 'YXZ';
    this.position.set(home.x + this.stats.orbitRadius, 0, home.z);
    this.position.y = terrain.heightAt(this.position.x, this.position.z) + this.stats.altitude;
    this.velocity.set(0, 0, -this.stats.cruiseSpeed);
    this.yaw = Math.PI;
    this.pose(0.016);
  }

  /** Está voando livre: pode levar flechada. */
  get huntable(): boolean { return this.state === 'patrol'; }
  get weak(): boolean { return this.health <= this.stats.health * WEAKNESS.THRESHOLD; }
  get catchable(): boolean { return this.huntable && this.weak; }

  /** Flechada. Devolve true no golpe que a enfraquece. */
  hurt(damage: number): boolean {
    const before = this.weak;
    this.health = Math.max(this.stats.health * WEAKNESS.FLOOR, this.health - damage);
    this.jawOpen = 0.8;
    this.flinch = 1;
    return this.weak && !before;
  }

  roar(): void { this.jawOpen = 1.2; }

  /** Ponto em que o laço prende, no pescoço. */
  get collar(): Vector3 { return this.rig.collar.getWorldPosition(this.collarWorld); }

  addForce(f: Vector3): void { this.force.add(f); }

  catch(): void {
    this.state = 'caught';
    this.burstClock = 2.2;
    this.burst = 0;
    this.jawOpen = 1;
  }

  escape(from: Vector3): void {
    this.state = 'escaping';
    this.health = Math.max(this.health, this.stats.health * WEAKNESS.ESCAPE_HEALTH);
    this.burst = 0;
    this.jawOpen = 1;
    this.escapeLeft = lerp(TETHER.ESCAPE_MIN, TETHER.ESCAPE_MAX, Math.random());
    this.target.subVectors(this.position, from).setY(0).normalize();
  }

  offer(): void {
    this.state = 'offered';
    this.offeredFor = 0;
  }

  /** Progresso da entrega, 0..1. */
  get offering(): number { return clamp(this.offeredFor / 3.4, 0, 1); }

  update(dt: number, player: Vector3, altar: Vector3): void {
    this.time += dt;
    switch (this.state) {
      case 'patrol': this.patrol(dt, player); break;
      case 'caught': this.struggle(dt, player, altar); break;
      case 'escaping': this.flee(dt); break;
      case 'offered': this.rise(dt, altar); break;
    }
    this.force.set(0, 0, 0);
    if (this.state !== 'offered') {
      const floor = this.terrain.heightAt(this.position.x, this.position.z) + TETHER.MIN_CLEARANCE;
      if (this.position.y < floor) {
        this.position.y = floor;
        this.velocity.y = Math.max(0, this.velocity.y);
      }
    }
    this.pose(dt);
  }

  dispose(): void { this.rig.dispose(); }

  // ---------------------------------------------------------------- comportamento

  private steerTo(target: Vector3, speed: number, agility: number, dt: number): void {
    this.force.subVectors(target, this.position).normalize().multiplyScalar(speed);
    this.velocity.x = damp(this.velocity.x, this.force.x, agility, dt);
    this.velocity.y = damp(this.velocity.y, clamp((target.y - this.position.y) * 1.1, -7, 7), agility, dt);
    this.velocity.z = damp(this.velocity.z, this.force.z, agility, dt);
    this.position.addScaledVector(this.velocity, dt);
  }

  private patrol(dt: number, player: Vector3): void {
    const s = this.stats;
    const near = 1 - smoothstep(20, 48, Math.hypot(player.x - this.position.x, player.z - this.position.z));
    this.fatigue = damp(this.fatigue, this.weak ? 1 : 0, 1.2, dt);
    const speed = (s.cruiseSpeed + s.flee * near) * lerp(1, WEAKNESS.SPEED, this.fatigue);
    const angle = Math.atan2(this.position.z - this.home.z, this.position.x - this.home.x) - 0.42;
    const r = s.orbitRadius + s.weave * Math.sin(this.time * s.weaveRate);
    const t = this.target.set(this.home.x + Math.cos(angle) * r, 0, this.home.z + Math.sin(angle) * r);
    t.y = this.terrain.heightAt(this.position.x, this.position.z) + s.altitude * lerp(1, WEAKNESS.ALTITUDE, this.fatigue) + s.altitudeSwing * Math.sin(this.time * 0.6);
    this.steerTo(t, speed, 1.9, dt);
    this.burst = 0;
  }

  private flee(dt: number): void {
    this.escapeLeft -= dt;
    // target guarda a direção de fuga; perto do limite do mapa, volta-se para casa.
    const far = Math.hypot(this.position.x, this.position.z) > 500;
    const dir = far ? new Vector3().subVectors(this.home, this.position).setY(0).normalize() : this.target;
    const goal = new Vector3().copy(this.position).addScaledVector(dir, 40);
    goal.y = this.terrain.heightAt(this.position.x, this.position.z) + 34;
    this.steerTo(goal, this.stats.cruiseSpeed + 11, 1.6, dt);
    if (this.escapeLeft <= 0) this.state = 'patrol';
  }

  private struggle(dt: number, player: Vector3, altar: Vector3): void {
    const s = this.stats;
    this.burstClock -= dt;
    if (this.burstClock <= -s.burstLength) this.burstClock = s.burstEvery * lerp(0.75, 1.25, Math.random());
    const pulling = this.burstClock <= 0;
    if (pulling && this.burst < 0.05) {
      this.onStruggle?.();
      this.jawOpen = 1;
    }
    this.burst = damp(this.burst, pulling ? 1 : 0, pulling ? 5 : 3, dt);

    // Tenta voar para longe do altar, serpenteando; quase em cima dele, foge do cavaleiro.
    const away = this.target.subVectors(this.position, altar).setY(0);
    if (away.length() < 30) away.subVectors(this.position, player).setY(0);
    away.normalize();
    const pull = s.pull + s.burst * this.burst;
    const sway = Math.sin(this.time * 1.25) * s.pull * 0.75;
    const v = this.velocity;
    const ax = this.force.x + away.x * pull - away.z * sway - v.x * TETHER.AIR_DRAG;
    const az = this.force.z + away.z * pull + away.x * sway - v.z * TETHER.AIR_DRAG;
    const goalY = this.terrain.heightAt(this.position.x, this.position.z) + DRAG_ALTITUDE + 3 * this.burst + 1.5 * Math.sin(this.time * 1.9);
    const ay = (goalY - this.position.y) * 3 + this.force.y * 0.25 - v.y * 2.6;
    v.x += ax * dt;
    v.y += ay * dt;
    v.z += az * dt;
    this.position.addScaledVector(v, dt);
  }

  /** Puxada em espiral para a luz entre os monólitos. */
  private rise(dt: number, altar: Vector3): void {
    this.offeredFor += dt;
    const p = this.offering;
    const goal = this.target.set(altar.x, altar.y + 14, altar.z);
    const spin = this.offeredFor * 2.6;
    const r = 9 * (1 - p);
    goal.x += Math.cos(spin) * r;
    goal.z += Math.sin(spin) * r;
    const before = this.collarWorld.copy(this.position);
    this.position.lerp(goal, 1 - Math.exp(-lerp(0.8, 4.5, p) * dt));
    if (dt > 0) this.velocity.subVectors(this.position, before).divideScalar(dt);
    this.rig.root.scale.setScalar(this.stats.scale * (1 - smoothstep(0.72, 1, p) * 0.97));
    this.jawOpen = Math.max(this.jawOpen, 0.6);
  }

  // ---------------------------------------------------------------- animação

  private pose(dt: number): void {
    const { root, body, neck, head, jaw, tail, wings, legs } = this.rig;
    const v = this.velocity;
    const flat = Math.hypot(v.x, v.z);
    const caught = this.state === 'caught';

    let heading = flat > 1 ? Math.atan2(v.x, v.z) : this.yaw;
    if (caught && (this.burst > 0.35 || flat < 6)) heading = Math.atan2(this.target.x, this.target.z);
    const before = this.yaw;
    this.yaw = dampAngle(this.yaw, heading, caught ? 3 : 4.5, dt);
    const turn = wrapAngle(this.yaw - before) / Math.max(dt, 1e-4);
    this.pitch = damp(this.pitch, -Math.atan2(v.y, Math.max(flat, 6)) * 0.8 - this.burst * 0.35, 4, dt);
    this.bank = damp(this.bank, clamp(-turn * 0.6, -0.85, 0.85) + (caught ? 0.22 * Math.sin(this.time * 2.3) : 0), 4, dt);

    this.flinch = damp(this.flinch, 0, 3.5, dt);
    let gaze = 0;
    if (this.glare && this.state === 'patrol') gaze = clamp(wrapAngle(Math.atan2(this.glare.x - this.position.x, this.glare.z - this.position.z) - this.yaw), -1.9, 1.9);
    this.gazeYaw = damp(this.gazeYaw, gaze, 4, dt);
    const effort = caught ? 10 + this.burst * 6 : this.state === 'escaping' ? 13 : this.state === 'offered' ? 9 : 5.2 + Math.max(0, v.y) * 0.5;
    this.flapRate = damp(this.flapRate, effort, 4, dt);
    this.flap += this.flapRate * dt;
    const f = this.flap;
    // Em patrulha alterna batidas e planeio.
    const glide = this.state === 'patrol' && !this.weak ? smoothstep(0.1, 0.75, Math.sin(this.time * 0.65)) : 0;
    const beat = Math.sin(f);

    root.position.copy(this.position);
    root.position.y -= beat * 0.16 * this.stats.scale * (1 - glide);
    root.rotation.set(this.pitch, this.yaw, this.bank + this.flinch * 0.5 * Math.sin(this.time * 22) + (this.weak && !caught ? 0.13 * Math.sin(this.time * 3.1) : 0));

    for (const w of wings) {
      w.inner.rotation.z = lerp(0.18 + beat * 0.62, 0.16 + 0.03 * Math.sin(this.time * 2), glide);
      w.outer.rotation.z = lerp(-0.12 + Math.sin(f - 1.05) * 0.68, -0.14, glide);
      w.inner.rotation.y = lerp(0.1 * Math.cos(f), 0.02, glide);
    }
    body.rotation.x = 0.05 * Math.cos(f) * (1 - glide);
    neck.forEach((n, i) => {
      n.rotation.x = -0.16 + (i === 2 ? 0.28 : 0) - 0.04 * Math.sin(f - i * 0.6) - this.burst * 0.14;
      n.rotation.y = clamp(turn * 0.12, -0.3, 0.3) + (caught ? 0.17 * Math.sin(this.time * 4.1 - i) : 0.04 * Math.sin(this.time - i)) + this.gazeYaw * 0.24;
    });
    head.rotation.x = 0.2 - this.pitch * 0.3 + Math.abs(this.gazeYaw) * 0.12;
    head.rotation.y = this.gazeYaw * 0.3;
    this.jawOpen = damp(this.jawOpen, 0, 1.4, dt);
    jaw.rotation.x = 0.06 + Math.max(this.jawOpen, this.fireGlow) * 0.6;
    tail.forEach((s, i) => {
      s.rotation.x = 0.05 + 0.07 * Math.sin(f - 1 - i * 0.55) * (1 - glide * 0.6);
      s.rotation.y = 0.11 * Math.sin(this.time * (caught ? 5 : 1.7) - i * 0.65) - clamp(turn * 0.09, -0.2, 0.2);
    });
    legs.forEach((l, i) => { l.rotation.x = 0.35 + 0.07 * Math.sin(f + i) - this.burst * 0.5; });
  }
}
