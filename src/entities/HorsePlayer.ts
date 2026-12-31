import { Matrix4, Quaternion, Vector3 } from 'three';
import type { AssetFactory } from '../assets/AssetFactory';
import { REST, type ArmRig, type CapeRig, type HorseRig } from '../assets/heroes';
import { HORSE, PLAYER_START, TETHER } from '../core/Config';
import { TAU, clamp, damp, lerp, smoothstep, wrapAngle } from '../core/MathUtils';
import type { Boundary } from '../world/Boundary';
import type { Obstacle, ObstacleKind, Obstacles } from '../world/Obstacles';
import type { Terrain } from '../world/Terrain';

export interface RiderInput { throttle: number; steer: number; sprint: boolean; jump: boolean }

export interface HorseEvents {
  onHoof(strength: number, inWater: boolean): void;
  onImpact(kind: ObstacleKind, speed: number): void;
  onJump(): void;
  onLand(): void;
}

export type ArmPose = 'reins' | 'ready' | 'aim' | 'bow';

const IDLE: RiderInput = { throttle: 0, steer: 0, sprint: false, jump: false };
const TROT = [0, Math.PI, Math.PI, 0] as const;
const GALLOP = [0, 0.85, 2.7, 3.55] as const;

export class HorsePlayer {
  readonly rig: HorseRig;
  readonly position = new Vector3();
  readonly velocity = new Vector3();
  readonly forward = new Vector3();
  yaw = 0;
  yawRate = 0;
  speed = 0;
  stamina: number = HORSE.STAMINA_MAX;
  sprinting = false;
  grounded = true;
  /** 0..1: quanto a borda do mapa está empurrando. */
  edge = 0;
  armPose: ArmPose = 'reins';
  readonly aimPoint = new Vector3();
  /** 0..1: quanto a corda do arco está puxada. */
  draw = 0;
  /** Há flecha encaixada no arco? */
  nocked = false;

  private verticalSpeed = 0;
  private exhausted = false;
  private stumble = 0;
  private impactCooldown = 0;
  private phase = 0;
  private time = 0;
  private pitch = 0;
  private slopeRoll = 0;
  private lean = 0;
  private capeFlow = 0;
  private readonly ropeForce = new Vector3();
  private readonly n = new Vector3();
  private readonly q = new Quaternion();
  private twist = 0;
  private bowRaise = 0;
  private readonly leftGoal = new Vector3();
  private readonly rightGoal = new Vector3();
  private readonly aimLocal = new Vector3();
  private readonly handWorld = new Vector3();

  constructor(
    assets: AssetFactory,
    private readonly terrain: Terrain,
    private readonly obstacles: Obstacles,
    private readonly boundary: Boundary,
    private readonly events: HorseEvents,
  ) {
    this.rig = assets.createHorse();
    this.rig.root.rotation.order = 'YXZ';
    this.reset();
  }

  reset(): void { this.place(PLAYER_START.x, PLAYER_START.z, PLAYER_START.yaw); }

  /** Coloca o cavaleiro parado em um ponto do mapa. */
  place(x: number, z: number, yaw: number): void {
    this.position.set(x, 0, z);
    this.position.y = this.terrain.heightAt(this.position.x, this.position.z);
    this.velocity.set(0, 0, 0);
    this.yaw = yaw;
    this.yawRate = this.speed = this.verticalSpeed = this.stumble = this.impactCooldown = 0;
    this.stamina = HORSE.STAMINA_MAX;
    this.grounded = true;
    this.exhausted = this.sprinting = false;
    this.armPose = 'reins';
    this.draw = 0;
    this.nocked = false;
    this.ropeForce.set(0, 0, 0);
    this.update(0.016, IDLE);
  }

  /** Força da corda sobre o cavalo neste quadro (zera depois de usada). */
  addRopeForce(f: Vector3): void { this.ropeForce.add(f); }

  /** Posição da mão que segura a corda, em coordenadas do mundo. */
  get hand(): Vector3 { return this.rig.rightArm.hand.getWorldPosition(this.handWorld); }

  /** Punho do arco, de onde as flechas saem. */
  get bowHand(): Vector3 { return this.rig.leftArm.hand.getWorldPosition(this.handWorld); }

  /** Susto ou pancada: perde o ritmo por um instante. */
  stagger(seconds: number, keep: number): void {
    this.stumble = Math.max(this.stumble, seconds);
    this.speed *= keep;
  }

  coast(dt: number): void { this.update(dt, IDLE); }

  update(dt: number, input: RiderInput): void {
    this.time += dt;
    this.stumble = Math.max(0, this.stumble - dt);
    this.impactCooldown = Math.max(0, this.impactCooldown - dt);
    this.drive(dt, input);
    this.collide();
    this.vertical(dt, input.jump);
    this.animate(dt);
  }

  dispose(): void { this.rig.dispose(); }

  // ---------------------------------------------------------------- física

  private drive(dt: number, input: RiderInput): void {
    const f = this.forward.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    const { x, z } = this.position;
    const inWater = this.grounded && this.terrain.waterDepth(x, z) > 0.25;

    if (this.stamina <= 0) this.exhausted = true;
    else if (this.stamina > HORSE.STAMINA_MIN_TO_START) this.exhausted = false;
    this.sprinting = input.sprint && input.throttle > 0.3 && !this.exhausted && this.speed > HORSE.TROT_SPEED * 0.6;
    this.stamina = clamp(this.stamina + (this.sprinting ? -HORSE.STAMINA_DRAIN : HORSE.STAMINA_REGEN) * dt, 0, HORSE.STAMINA_MAX);

    const grade = this.terrain.heightAt(x + f.x * 2, z + f.z * 2) - this.terrain.heightAt(x, z);
    const back = Math.max(0, -this.ropeForce.dot(f));
    let top: number = this.sprinting ? HORSE.SPRINT_SPEED : HORSE.GALLOP_SPEED;
    top *= clamp(1 - grade * 0.28, 0.5, 1.08) * (inWater ? HORSE.WATER_SLOWDOWN : 1) * (this.stumble > 0 ? 0.35 : 1);
    top = Math.max(4, top - back * TETHER.HORSE_DRAG);

    if (input.throttle > 0.05) {
      const goal = top * Math.min(1, input.throttle);
      const accel = this.speed < HORSE.TROT_SPEED ? HORSE.ACCEL_TROT : this.sprinting ? HORSE.ACCEL_SPRINT : HORSE.ACCEL_GALLOP;
      this.speed = this.speed < goal ? Math.min(goal, this.speed + accel * dt) : Math.max(goal, this.speed - HORSE.COAST * dt);
    } else if (input.throttle < -0.05) {
      this.speed = this.speed > 0 ? Math.max(0, this.speed - HORSE.BRAKE * dt) : Math.max(-HORSE.REVERSE_SPEED, this.speed - 6 * dt);
    } else {
      this.speed = this.speed > 0 ? Math.max(0, this.speed - HORSE.COAST * dt) : Math.min(0, this.speed + HORSE.COAST * dt);
    }

    const pace = clamp(Math.abs(this.speed) / HORSE.GALLOP_SPEED, 0, 1);
    const maxTurn = lerp(HORSE.TURN_SLOW, HORSE.TURN_FAST, pace) * (this.grounded ? 1 : 0.35);
    this.yawRate = damp(this.yawRate, input.steer * maxTurn * (this.speed < -0.5 ? -1 : 1), HORSE.TURN_RESPONSE, dt);
    this.yaw = wrapAngle(this.yaw + this.yawRate * dt);
    f.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));

    // O corpo leva um instante para acompanhar a cabeça: é a inércia das curvas.
    const grip = this.grounded ? HORSE.GRIP : 1.2;
    this.velocity.x = damp(this.velocity.x, f.x * this.speed, grip, dt);
    this.velocity.z = damp(this.velocity.z, f.z * this.speed, grip, dt);
    if (Math.abs(this.speed) > 1) {
      const lx = f.z;
      const lz = -f.x;
      const lateral = (this.ropeForce.x * lx + this.ropeForce.z * lz) * TETHER.HORSE_SIDE_PULL;
      this.velocity.x += lx * lateral * dt;
      this.velocity.z += lz * lateral * dt;
    }
    this.ropeForce.set(0, 0, 0);

    this.edge = this.boundary.apply(this.position, this.velocity, dt);
    if (this.edge > 0) {
      // Também gira o cavalo de volta para o interior.
      const inward = Math.atan2(-this.position.x, -this.position.z);
      this.yaw = wrapAngle(this.yaw + clamp(wrapAngle(inward - this.yaw), -1, 1) * this.edge * 1.8 * dt);
      this.speed = Math.min(this.speed, lerp(HORSE.GALLOP_SPEED, 7, this.edge));
    }
    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;
  }

  private collide(): void {
    // Dois círculos: peito e garupa.
    for (const offset of [0.75, -0.55]) {
      const px = this.position.x + this.forward.x * offset;
      const pz = this.position.z + this.forward.z * offset;
      const o = this.obstacles.hit(px, pz, HORSE.RADIUS * 0.7, this.position.y + 0.25);
      if (o) this.resolveHit(o, px, pz);
    }
  }

  private resolveHit(o: Obstacle, px: number, pz: number): void {
    let nx = px - o.x;
    let nz = pz - o.z;
    const d = Math.hypot(nx, nz) || 1;
    nx /= d;
    nz /= d;
    const push = HORSE.RADIUS * 0.7 + o.radius - d;
    const into = -(this.velocity.x * nx + this.velocity.z * nz);
    const pace = Math.hypot(this.velocity.x, this.velocity.z);
    this.position.x += nx * push;
    this.position.z += nz * push;
    if (into <= 0) return;

    const head = into / Math.max(pace, 0.01);
    this.velocity.x += nx * into * 1.15;
    this.velocity.z += nz * into * 1.15;
    if (o.kind === 'rock') {
      if (this.impactCooldown <= 0 && pace > 5) {
        this.speed *= 0.55;
        this.stumble = 0.35;
        this.impactCooldown = 0.8;
        this.events.onImpact('rock', pace);
      }
      return;
    }
    // De raspão só desliza; de frente derruba o ritmo.
    this.speed *= lerp(0.985, 0.12, smoothstep(0.35, 0.8, head));
    if (this.impactCooldown <= 0 && head > 0.5 && into > 4) {
      this.stumble = 0.55;
      this.impactCooldown = 0.7;
      this.events.onImpact(o.kind, into);
    }
  }

  private vertical(dt: number, jump: boolean): void {
    const ground = this.terrain.heightAt(this.position.x, this.position.z);
    if (this.grounded) {
      if (jump && this.stumble <= 0) {
        this.grounded = false;
        this.verticalSpeed = HORSE.JUMP_VELOCITY;
        this.events.onJump();
      } else {
        this.position.y = ground;
      }
    }
    if (!this.grounded) {
      this.verticalSpeed -= HORSE.GRAVITY * dt;
      this.position.y += this.verticalSpeed * dt;
      if (this.position.y <= ground && this.verticalSpeed < 0) {
        this.position.y = ground;
        this.grounded = true;
        this.verticalSpeed = 0;
        this.events.onLand();
      }
    }
  }

  // ---------------------------------------------------------------- animação

  private animate(dt: number): void {
    const { root, body, hips, neck, neckTop, head, legs, tail, rider, torso, riderHead } = this.rig;
    const v = this.speed;
    const pace = Math.abs(v);
    const run = smoothstep(HORSE.TROT_SPEED * 0.9, HORSE.GALLOP_SPEED * 0.8, pace);
    const move = smoothstep(0.2, 3, pace);
    const t = this.time;

    const stride = lerp(3.1, 7.2, run);
    const before = this.phase;
    this.phase += (v / stride) * TAU * dt;
    if (this.grounded && pace > 0.8) this.emitHoofs(before, this.phase, run, pace);

    this.terrain.normalAt(this.position.x, this.position.z, this.n);
    const f = this.forward;
    const along = this.n.x * f.x + this.n.z * f.z;
    const across = this.n.x * f.z - this.n.z * f.x;
    const airPitch = this.grounded ? 0 : clamp(-this.verticalSpeed * 0.05, -0.38, 0.32);
    this.pitch = damp(this.pitch, Math.asin(clamp(along, -0.6, 0.6)) + airPitch, 9, dt);
    this.slopeRoll = damp(this.slopeRoll, -Math.asin(clamp(across, -0.5, 0.5)) * 0.6, 6, dt);
    this.lean = damp(this.lean, -this.yawRate * clamp(v / HORSE.GALLOP_SPEED, 0, 1.2) * HORSE.BANK, 7, dt);

    root.position.copy(this.position);
    root.rotation.set(this.pitch, this.yaw, this.slopeRoll);

    const ph = this.phase;
    const bob = lerp(0.028 * Math.abs(Math.sin(ph)), 0.085 * Math.sin(ph + 0.6), run) * move;
    body.position.y = REST.BODY + bob + 0.007 * Math.sin(t * 1.7) * (1 - move);
    body.rotation.x = 0.075 * Math.sin(ph + 2.1) * run + (this.stumble > 0 ? 0.13 * Math.sin(this.stumble * 9) : 0);
    body.rotation.z = this.lean;

    hips.rotation.x = -0.1 * Math.sin(ph + 1.2) * run;

    const settle = 1 - Math.exp(-(this.grounded ? 34 : 13) * dt);
    legs.forEach((leg, i) => {
      const p = ph + lerp(TROT[i]!, GALLOP[i]!, run);
      const swing = -Math.sin(p) * lerp(0.36, 0.66, run) * move;
      const lift = Math.max(0, Math.cos(p)) * lerp(0.72, 1.15, run) * move;
      // Parado, uma traseira descansa na ponta do casco.
      const rest = i === 1 ? (1 - move) * 0.16 : 0;
      let pose: readonly number[] = leg.front
        ? [swing - 0.22 * lift, 1.12 * lift, 0.55 * lift + Math.max(0, swing) * 0.5]
        : [swing * 0.85 - 0.24 * lift - rest, 0.72 * lift + rest * 1.7, -0.78 * lift - rest * 1.3 - swing * 0.12, 0.62 * lift + rest * 2 + Math.max(0, swing) * 0.4];
      if (!this.grounded) {
        const tuck = clamp(this.verticalSpeed / HORSE.JUMP_VELOCITY, -1, 1);
        pose = leg.front ? [-0.72 - tuck * 0.3, 1.2 + tuck * 0.5, 0.5] : [0.4 + tuck * 0.3, 0.35 - tuck * 0.2, -0.3, 0.6];
      }
      leg.joints.forEach((j, n) => { j.rotation.x = lerp(j.rotation.x, pose[n]!, settle); });
    });

    neck.rotation.x = lerp(0.03 * Math.sin(t * 0.9), 0.2 + 0.09 * Math.sin(ph + 0.4), run) + 0.04 * Math.sin(ph * 2) * move * (1 - run);
    neck.rotation.y = damp(neck.rotation.y, this.yawRate * 0.12, 6, dt);
    neckTop.rotation.x = neck.rotation.x * 0.35;
    neckTop.rotation.y = neck.rotation.y * 0.7;
    head.rotation.x = -neck.rotation.x * 0.7 + 0.04 * Math.sin(t * 0.7 + 1);

    tail.forEach((seg, i) => {
      const lift = i === 0 ? lerp(0.12, 0.95, run) + 0.08 * Math.sin(ph) * run : lerp(-0.02, 0.07, run);
      seg.rotation.x = lift + 0.1 * Math.sin(ph - i * 0.9) * run;
      seg.rotation.z = (0.07 * Math.sin(t * 1.3 - i * 0.7) + 0.08 * Math.sin(t * 5 - i) * run) - this.yawRate * 0.1;
    });
    this.rig.pace.value = clamp(pace / HORSE.SPRINT_SPEED, 0, 1);

    rider.position.y = REST.RIDER - REST.BODY + 0.05 * Math.max(0, Math.sin(ph + 1.1)) * move;
    this.bowRaise = damp(this.bowRaise, this.armPose === 'bow' ? 1 : 0, 9, dt);
    const lean = (lerp(0.04, 0.4, run) + 0.05 * Math.sin(ph + 0.4) * run - this.pitch * 0.35) * (1 - 0.65 * this.bowRaise);
    // De arco armado, o ombro esquerdo vai à frente e o tronco gira para o alvo.
    let turn = 0;
    if (this.armPose === 'bow') turn = clamp(this.bearingTo(this.aimPoint) - 0.62, -1.35, 1.1);
    else if (this.armPose === 'aim') turn = clamp(this.bearingTo(this.aimPoint) * 0.5, -0.9, 0.9);
    this.twist = damp(this.twist, turn, 9, dt);
    torso.rotation.set(lean, this.twist, -this.lean * 0.4, 'YXZ');
    riderHead.rotation.x = -lean * 0.75;
    const gaze = this.armPose === 'reins' ? this.yawRate * 0.28 : clamp(this.bearingTo(this.aimPoint) - this.twist, -1.1, 1.1);
    riderHead.rotation.y = damp(riderHead.rotation.y, gaze, 8, dt);
    this.animateArms(dt);
    this.animateCape(dt, this.rig.cape, pace);
  }

  /** Ângulo até um ponto do mundo, relativo à frente do cavalo; positivo = esquerda. */
  private bearingTo(p: Vector3): number {
    return wrapAngle(Math.atan2(p.x - this.position.x, p.z - this.position.z) - this.yaw);
  }

  private emitHoofs(from: number, to: number, run: number, pace: number): void {
    if (to <= from) return;
    const offsets = run > 0.5 ? GALLOP : TROT;
    const wet = this.terrain.waterDepth(this.position.x, this.position.z) > 0.15;
    let last = -1;
    for (const o of offsets) {
      // O casco toca o chão no fim do avanço da perna.
      const s = (x: number): number => Math.floor((x + o - 1.9) / TAU);
      if (s(to) > s(from) && o !== last) {
        last = o;
        this.events.onHoof(clamp(0.35 + pace / 38, 0, 1), wet);
      }
    }
  }

  private animateArms(dt: number): void {
    const { torso, leftArm, rightArm, noose, bow, bowOnBack, nockedArrow } = this.rig;
    torso.updateWorldMatrix(true, false);
    const aim = torso.worldToLocal(this.aimLocal.copy(this.aimPoint));
    // Rédeas: as mãos ficam presas ao colo, não ao tronco que balança.
    const reins = (v: Vector3, side: number): Vector3 => v.set(0.055 * side, 0.1, 0.36).sub(torso.position).applyQuaternion(this.q.copy(torso.quaternion).invert());
    reins(this.leftGoal, 1);
    reins(this.rightGoal, -1);

    const bowing = this.armPose === 'bow';
    bow.visible = this.bowRaise > 0.25;
    bowOnBack.visible = !bow.visible;
    nockedArrow.visible = bowing && this.nocked;
    if (bowing) {
      const from = LEFT_SHOULDER;
      this.leftGoal.subVectors(aim, from).normalize();
      lookRotation(BOW_TURN, this.leftGoal, UP);
      this.leftGoal.multiplyScalar(0.55).add(from);
      this.rightGoal.set(0, 0, -0.17 - this.draw * 0.4).applyQuaternion(BOW_TURN).add(this.leftGoal);
    } else if (this.armPose === 'aim') {
      this.rightGoal.subVectors(aim, RIGHT_SHOULDER).normalize().multiplyScalar(0.53).add(RIGHT_SHOULDER);
    } else if (this.armPose === 'ready') {
      const s = this.time * 9;
      this.rightGoal.set(-0.34 + 0.07 * Math.cos(s), 0.9, 0.1 + 0.07 * Math.sin(s));
    }
    const k = 1 - Math.exp(-(bowing ? 20 : this.armPose === 'reins' && this.bowRaise < 0.1 ? 26 : 12) * dt);
    bendArm(leftArm, LEFT_SHOULDER, this.leftGoal, LEFT_POLE, k);
    bendArm(rightArm, RIGHT_SHOULDER, this.rightGoal, bowing ? DRAW_POLE : RIGHT_POLE, k);
    if (bow.visible) {
      this.q.copy(leftArm.upper.quaternion).multiply(leftArm.fore.quaternion).invert();
      if (!bowing) lookRotation(BOW_TURN, AHEAD, UP);
      bow.quaternion.copy(this.q).multiply(BOW_TURN);
      this.rig.setBowPull(this.draw);
      nockedArrow.position.z = -0.16 - this.draw * 0.4;
    }

    noose.visible = this.armPose === 'ready';
    if (noose.visible) {
      const s = this.time * 9;
      noose.position.set(-0.34 + 0.16 * Math.cos(s), 1.0, 0.1 + 0.16 * Math.sin(s));
      noose.rotation.set(0.16 * Math.sin(s), s, 0.16 * Math.cos(s));
      noose.quaternion.premultiply(this.q.copy(torso.quaternion).invert().slerp(IDENTITY, 0.4));
    }
  }

  private animateCape(dt: number, cape: CapeRig, pace: number): void {
    const { columns, rows, hem, mesh } = cape;
    this.capeFlow = damp(this.capeFlow, clamp(pace / HORSE.SPRINT_SPEED, 0, 1), 3, dt);
    const flow = this.capeFlow;
    const pos = mesh.geometry.getAttribute('position');
    const t = this.time;
    const length = 1.12;
    for (let c = 0; c < columns; c++) {
      const u = c / (columns - 1) - 0.5;
      let y = 0;
      let z = -0.05 - 0.06 * Math.cos(u * Math.PI);
      const seg = (length * hem[c]!) / (rows - 1);
      for (let r = 0; r < rows; r++) {
        const v = r / (rows - 1);
        const x = u * lerp(0.44, 0.86, v ** 0.7);
        const wave = Math.sin(t * lerp(1.6, 10.5, flow) - v * 5.2 + u * 2.4);
        pos.setXYZ(r * columns + c, x + 0.05 * v * wave * flow + this.yawRate * 0.13 * v, y, z + 0.035 * Math.cos(u * 15) * v);
        // Ângulo a partir da vertical: cai parado, voa para trás no galope.
        const angle = lerp(0.12, 1.42, flow) * lerp(0.75, 1.05, v) + wave * lerp(0.05, 0.34, flow) * v;
        y -= Math.cos(angle) * seg;
        z -= Math.sin(angle) * seg;
      }
    }
    pos.needsUpdate = true;
    mesh.geometry.computeVertexNormals();
  }
}

const IDENTITY = new Quaternion();
const UP = new Vector3(0, 1, 0);
const AHEAD = new Vector3(0, 0, 1);
const LEFT_SHOULDER = new Vector3(REST.SHOULDER_X, REST.SHOULDER_Y, 0);
const RIGHT_SHOULDER = new Vector3(-REST.SHOULDER_X, REST.SHOULDER_Y, 0);
const LEFT_POLE = new Vector3(0.7, -1, -0.25).normalize();
const RIGHT_POLE = new Vector3(-0.7, -1, -0.25).normalize();
/** Cotovelo alto e para fora enquanto puxa a corda do arco. */
const DRAW_POLE = new Vector3(-1, 0.15, -0.3).normalize();
const BOW_TURN = new Quaternion();
const BASIS = new Matrix4();
const X = new Vector3();
const Y = new Vector3();
const ELBOW = new Vector3();
const REACH = new Vector3();
const BEND = new Vector3();
const UPPER_TURN = new Quaternion();
const FORE_TURN = new Quaternion();

/** Rotação que leva +Z até `dir`, com +Y o mais perto possível de `up`. */
function lookRotation(out: Quaternion, dir: Vector3, up: Vector3): Quaternion {
  X.crossVectors(up, dir);
  if (X.lengthSq() < 1e-6) X.set(1, 0, 0);
  X.normalize();
  return out.setFromRotationMatrix(BASIS.makeBasis(X, Y.crossVectors(dir, X), dir));
}

/** Cinemática inversa de dois ossos, no espaço do tronco. */
function bendArm(arm: ArmRig, shoulder: Vector3, goal: Vector3, pole: Vector3, k: number): void {
  const u: number = REST.UPPER_ARM;
  const f: number = REST.FOREARM;
  REACH.subVectors(goal, shoulder);
  const d = clamp(REACH.length(), 0.12, u + f - 0.004);
  REACH.normalize();
  BEND.copy(pole).addScaledVector(REACH, -pole.dot(REACH)).normalize();
  const c = clamp((u * u + d * d - f * f) / (2 * u * d), -1, 1);
  ELBOW.copy(REACH).multiplyScalar(u * c).addScaledVector(BEND, u * Math.sqrt(1 - c * c));
  REACH.multiplyScalar(d).sub(ELBOW).normalize();
  ELBOW.normalize();
  lookRotation(UPPER_TURN, ELBOW, UP);
  lookRotation(FORE_TURN, REACH, UP);
  arm.upper.quaternion.slerp(UPPER_TURN, k);
  arm.fore.quaternion.slerp(FORE_TURN.premultiply(UPPER_TURN.invert()), k);
}
