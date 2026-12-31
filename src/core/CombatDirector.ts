import { Vector3 } from 'three';
import type { FlyingCreature } from '../entities/FlyingCreature';
import type { HorsePlayer } from '../entities/HorsePlayer';
import type { Projectiles } from '../entities/Projectiles';
import { BOW, FIRE, PLAYER } from './Config';
import { clamp, lerp, smoothstep } from './MathUtils';

export interface CombatEvents {
  onDraw(): void;
  onRelease(power: number): void;
  onInhale(creature: FlyingCreature): void;
  onSpit(creature: FlyingCreature): void;
  onHurt(amount: number): void;
  onWeakened(creature: FlyingCreature): void;
}

/** Arco do cavaleiro, fogo da criatura e a vida dos dois. */
export class CombatDirector {
  health: number = PLAYER.HEALTH;
  /** 0..1: quanto o arco está puxado. */
  draw = 0;
  /** Tempo desde o último dano, para a tela e a recuperação. */
  sinceHurt = 100;
  private drawing = false;
  private rearm = 0;
  private fireClock: number = FIRE.FIRST_DELAY;
  private inhaling = 0;
  private readonly from = new Vector3();
  private readonly goal = new Vector3();
  private readonly mouth = new Vector3();

  constructor(private readonly projectiles: Projectiles, private readonly events: CombatEvents) {}

  get fallen(): boolean { return this.health <= 0; }
  /** 1 logo antes de cuspir fogo. */
  get charge(): number { return this.inhaling > 0 ? 1 - this.inhaling / FIRE.TELEGRAPH : 0; }

  reset(): void {
    this.health = PLAYER.HEALTH;
    this.sinceHurt = 100;
    this.calm();
    this.projectiles.clear();
  }

  /** Nova criatura ou fim da perseguição: recomeça os relógios. */
  calm(): void {
    this.draw = this.rearm = this.inhaling = 0;
    this.drawing = false;
    this.fireClock = FIRE.FIRST_DELAY;
  }

  /**
   * Segurar puxa a corda, soltar dispara. `aim` é o ponto do mundo sob a mira;
   * com a criatura travada, a flecha sai adiantada na direção do voo dela.
   */
  updateBow(dt: number, held: boolean, horse: HorsePlayer, creature: FlyingCreature | null, aim: Vector3, locked: boolean): void {
    this.rearm = Math.max(0, this.rearm - dt);
    if (held && this.rearm <= 0) {
      if (!this.drawing) this.events.onDraw();
      this.drawing = true;
      this.draw = Math.min(1, this.draw + dt / BOW.DRAW_TIME);
    } else if (this.drawing) {
      this.release(horse, creature, aim, locked);
    }
    horse.draw = this.draw;
    horse.nocked = this.rearm <= BOW.REARM * 0.5;
  }

  /** Guarda o arco sem disparar. */
  lower(horse: HorsePlayer): void {
    this.draw = horse.draw = 0;
    this.drawing = false;
  }

  hurt(amount: number): void {
    if (amount <= 0 || this.fallen) return;
    this.health = Math.max(0, this.health - amount);
    this.sinceHurt = 0;
    this.events.onHurt(amount);
  }

  /** Dano da explosão conforme a distância; devolve se acertou o cavaleiro. */
  blast(at: Vector3, horse: HorsePlayer): boolean {
    const d = Math.hypot(at.x - horse.position.x, (at.y - horse.position.y) * 0.6, at.z - horse.position.z);
    if (d > FIRE.RADIUS) return false;
    this.hurt(FIRE.DAMAGE * lerp(1, 0.45, d / FIRE.RADIUS));
    return true;
  }

  strike(creature: FlyingCreature, damage: number): void {
    if (creature.hurt(damage)) {
      this.inhaling = 0;
      this.events.onWeakened(creature);
    }
  }

  update(dt: number, horse: HorsePlayer, creature: FlyingCreature | null): void {
    this.sinceHurt += dt;
    // Com a criatura no laço o combate acabou: as brasas não ferem mais.
    const burn = creature?.state === 'caught' ? 0 : this.projectiles.burning(horse.position);
    if (burn > 0 && !this.fallen) {
      this.health = Math.max(0, this.health - burn * dt);
      this.sinceHurt = Math.min(this.sinceHurt, 0.25);
    } else if (this.sinceHurt > PLAYER.REGEN_DELAY && !this.fallen) {
      this.health = Math.min(PLAYER.HEALTH, this.health + PLAYER.REGEN * dt);
    }
    if (creature) this.breathe(dt, horse, creature);
  }

  private breathe(dt: number, horse: HorsePlayer, c: FlyingCreature): void {
    const s = c.stats;
    const flat = Math.hypot(c.position.x - horse.position.x, c.position.z - horse.position.z);
    const angry = c.huntable && !c.weak && (flat < FIRE.AGGRO || (c.health < s.health && flat < FIRE.AGGRO * 1.6));
    c.glare = angry ? horse.position : null;
    if (!angry) {
      this.inhaling = 0;
      c.fireGlow = 0;
      return;
    }
    if (this.inhaling > 0) {
      this.inhaling -= dt;
      c.fireGlow = this.charge;
      if (this.inhaling <= 0) {
        this.spit(horse, c, flat);
        c.fireGlow = 0;
        this.fireClock = s.fireEvery * lerp(0.8, 1.2, Math.random());
      }
      return;
    }
    this.fireClock -= dt;
    if (this.fireClock <= 0) {
      this.inhaling = FIRE.TELEGRAPH;
      this.events.onInhale(c);
    }
  }

  private spit(horse: HorsePlayer, c: FlyingCreature, distance: number): void {
    const s = c.stats;
    c.rig.jaw.getWorldPosition(this.mouth);
    const time = Math.max(distance, c.position.y - horse.position.y) / s.fireSpeed;
    for (let i = 0; i < s.fireballs; i++) {
      // Uma bola busca o cavaleiro; as outras fecham a frente e a retaguarda.
      const lead = s.fireLead + (i === 0 ? 0 : (i === 1 ? 0.55 : -0.55));
      this.goal.copy(horse.position).addScaledVector(horse.velocity, time * lead);
      const spread = i === 0 ? 1.2 : 3;
      this.goal.x += (Math.random() - 0.5) * spread;
      this.goal.z += (Math.random() - 0.5) * spread;
      this.projectiles.spit(this.mouth, this.goal, s.fireSpeed * (1 - i * 0.07));
    }
    c.roar();
    this.events.onSpit(c);
  }

  private release(horse: HorsePlayer, creature: FlyingCreature | null, aim: Vector3, locked: boolean): void {
    const power = smoothstep(0, 1, clamp(this.draw, 0, 1));
    const speed = lerp(BOW.SPEED_MIN, BOW.SPEED, power);
    this.from.copy(horse.bowHand);
    this.goal.copy(aim);
    if (locked && creature) {
      this.goal.copy(creature.position);
      for (let i = 0; i < 2; i++) this.goal.copy(creature.position).addScaledVector(creature.velocity, this.from.distanceTo(this.goal) / speed);
    }
    this.projectiles.shoot(this.from, this.goal.sub(this.from), speed, lerp(BOW.DAMAGE_MIN, BOW.DAMAGE, power), locked);
    this.draw = 0;
    this.drawing = false;
    this.rearm = BOW.REARM;
    this.events.onRelease(power);
  }
}
