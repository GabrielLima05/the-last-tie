import { PerspectiveCamera, Vector3 } from 'three';
import type { HorsePlayer } from '../entities/HorsePlayer';
import type { Terrain } from '../world/Terrain';
import { CAMERA, HORSE } from './Config';
import { clamp, damp, dampAngle, lerp, smoothstep, wrapAngle } from './MathUtils';

const BASE_PITCH = -0.09;

/** Câmera em 3ª pessoa com amortecimento, mira livre pelo mouse e enquadramento assistido. */
export class CameraRig {
  readonly camera = new PerspectiveCamera(CAMERA.FOV, 1, 0.3, CAMERA.FAR);
  readonly forward = new Vector3(0, 0, -1);
  private readonly pivot = new Vector3();
  private readonly eye = new Vector3();
  private readonly look = new Vector3();
  private yaw = 0;
  private offsetYaw = 0;
  private offsetPitch = 0;
  private assistYaw = 0;
  private assistPitch = 0;
  private sinceMouse = 10;
  private distance: number = CAMERA.DISTANCE;
  private shake = 0;
  private time = 0;

  constructor(private readonly terrain: Terrain) {}

  resize(width: number, height: number): void {
    this.camera.aspect = width / Math.max(height, 1);
    this.camera.updateProjectionMatrix();
  }

  addShake(amount: number): void { this.shake = Math.min(1, this.shake + amount); }

  /** Coloca a câmera atrás do cavaleiro sem transição. */
  snap(horse: HorsePlayer): void {
    this.yaw = horse.yaw;
    this.offsetYaw = this.offsetPitch = this.assistYaw = this.assistPitch = 0;
    this.pivot.copy(horse.position);
    this.pivot.y += CAMERA.LOOK_HEIGHT;
    this.distance = CAMERA.DISTANCE;
  }

  follow(dt: number, horse: HorsePlayer, mouse: { x: number; y: number }, interest: Vector3 | null, lookAtInterest: boolean, hauling: boolean): void {
    this.time += dt;
    const pace = Math.max(0, horse.speed);
    if (mouse.x !== 0 || mouse.y !== 0) this.sinceMouse = 0;
    else this.sinceMouse += dt;
    this.offsetYaw = wrapAngle(this.offsetYaw - mouse.x * CAMERA.MOUSE_SENSITIVITY);
    this.offsetPitch = clamp(this.offsetPitch - mouse.y * CAMERA.MOUSE_SENSITIVITY, CAMERA.PITCH_MIN, CAMERA.PITCH_MAX);
    if (this.sinceMouse > CAMERA.RECENTER_DELAY && pace > 4) {
      this.offsetYaw = damp(this.offsetYaw, 0, CAMERA.RECENTER_SPEED, dt);
      this.offsetPitch = damp(this.offsetPitch, 0, CAMERA.RECENTER_SPEED, dt);
    }

    this.yaw = dampAngle(this.yaw, horse.yaw, CAMERA.YAW_FOLLOW, dt);
    let wantYaw = 0;
    let wantPitch = 0;
    if (interest) {
      const dx = interest.x - this.pivot.x;
      const dz = interest.z - this.pivot.z;
      const flat = Math.hypot(dx, dz);
      const bearing = wrapAngle(Math.atan2(dx, dz) - this.yaw - this.offsetYaw);
      const elevation = Math.atan2(interest.y - this.pivot.y, flat);
      if (lookAtInterest) {
        wantYaw = bearing;
        wantPitch = clamp(elevation - BASE_PITCH, -0.4, 0.75);
      } else {
        // Ajuda discreta: aproxima a criatura do centro sem tirar o controle do jogador.
        const near = (1 - smoothstep(55, 95, flat)) * (1 - smoothstep(0.55, 1.25, Math.abs(bearing)));
        wantYaw = bearing * 0.55 * near;
        wantPitch = clamp((elevation - BASE_PITCH) * 0.62, 0, 0.5) * near;
      }
    }
    const rate = lookAtInterest ? 6 : 2.4;
    this.assistYaw = dampAngle(this.assistYaw, wantYaw, rate, dt);
    this.assistPitch = damp(this.assistPitch, wantPitch, rate, dt);

    const yaw = this.yaw + this.offsetYaw + this.assistYaw;
    const pitch = clamp(BASE_PITCH + this.offsetPitch + this.assistPitch, -1.1, 0.85);
    this.forward.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));

    // O pivô atrasa um pouco em relação ao cavalo: o galope "estica" a distância.
    const k = CAMERA.FOLLOW;
    this.pivot.x = damp(this.pivot.x, horse.position.x, k * 1.7, dt);
    this.pivot.z = damp(this.pivot.z, horse.position.z, k * 1.7, dt);
    this.pivot.y = damp(this.pivot.y, horse.position.y + CAMERA.LOOK_HEIGHT, k * 0.8, dt);
    this.distance = damp(this.distance, CAMERA.DISTANCE + (hauling ? 2.6 : 0), 1.5, dt);

    this.eye.copy(this.pivot).addScaledVector(this.forward, -this.distance);
    this.eye.y += (CAMERA.HEIGHT - CAMERA.LOOK_HEIGHT) * 0.9;
    this.clampToGround(this.eye);
    this.look.copy(this.eye).addScaledVector(this.forward, 40);

    const fast = smoothstep(HORSE.TROT_SPEED, HORSE.GALLOP_SPEED, pace);
    const sprint = smoothstep(HORSE.GALLOP_SPEED + 1, HORSE.SPRINT_SPEED, pace);
    const fov = lerp(lerp(CAMERA.FOV, CAMERA.FOV_GALLOP, fast), CAMERA.FOV_SPRINT, sprint);
    this.apply(dt, fov, 0.018 * sprint);
  }

  /** Plano cinematográfico: desliza até uma posição olhando para um ponto. */
  cinematic(dt: number, eye: Vector3, look: Vector3, rate: number, fov = 50): void {
    this.time += dt;
    const k = 1 - Math.exp(-rate * dt);
    this.eye.lerp(eye, k);
    this.look.lerp(look, k);
    this.clampToGround(this.eye);
    this.apply(dt, fov, 0);
    this.forward.subVectors(this.look, this.eye).normalize();
  }

  private clampToGround(p: Vector3): void {
    let floor = this.terrain.heightAt(p.x, p.z);
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) floor = Math.max(floor, this.terrain.heightAt(p.x + dx, p.z + dz));
    p.y = Math.max(p.y, floor + CAMERA.GROUND_CLEARANCE);
  }

  private apply(dt: number, fov: number, hum: number): void {
    this.shake = damp(this.shake, 0, 5, dt);
    const s = this.shake * 0.35 + hum;
    const t = this.time;
    this.camera.position.copy(this.eye);
    this.camera.position.x += Math.sin(t * 41) * s;
    this.camera.position.y += Math.sin(t * 53 + 1) * s;
    this.camera.lookAt(this.look);
    const next = damp(this.camera.fov, fov, 2.6, dt);
    if (Math.abs(next - this.camera.fov) > 0.002) {
      this.camera.fov = next;
      this.camera.updateProjectionMatrix();
    }
    this.camera.updateMatrixWorld();
  }
}
