import { Vector3, type Scene } from 'three';
import type { AssetFactory } from '../assets/AssetFactory';
import { FlyingCreature } from '../entities/FlyingCreature';
import type { HorsePlayer } from '../entities/HorsePlayer';
import type { RopeTether } from '../entities/RopeTether';
import type { BeaconZone } from '../world/BeaconZone';
import type { Terrain } from '../world/Terrain';
import { ALTAR, BOW, HUNTS, LASSO, LASSO_MAX_RANGE } from './Config';

export type LockState = 'none' | 'near' | 'locked';

/** Conduz a sequência de caçadas: qual zona brilha, qual criatura voa, se dá para laçar. */
export class HuntDirector {
  /** Entregas concluídas. */
  delivered = 0;
  creature: FlyingCreature | null = null;
  lock: LockState = 'none';
  onLock: (() => void) | null = null;
  onStruggle: ((pitch: number) => void) | null = null;
  private lockTime = 0;
  private readonly toTarget = new Vector3();

  constructor(
    private readonly scene: Scene,
    private readonly assets: AssetFactory,
    private readonly terrain: Terrain,
    private readonly zones: readonly BeaconZone[],
    private readonly rope: RopeTether,
    private readonly altar: Vector3,
  ) {}

  get finished(): boolean { return this.delivered >= HUNTS.length; }

  /** Para onde a bússola verde aponta, ou null quando a criatura já está presa. */
  get objective(): Vector3 | null {
    const hunt = HUNTS[this.delivered];
    if (!hunt || !this.creature || this.rope.attached || this.creature.state === 'offered') return null;
    return this.zones[hunt.zone]!.position;
  }

  begin(): void {
    this.clearCreature();
    const hunt = HUNTS[this.delivered];
    this.zones.forEach((z, i) => { z.active = i === hunt?.zone; });
    if (!hunt) return;
    const c = new FlyingCreature(hunt.creature, this.assets, this.terrain, this.zones[hunt.zone]!.position);
    c.onStruggle = () => this.onStruggle?.(c.stats.voicePitch);
    this.creature = c;
    this.scene.add(c.rig.root);
  }

  restart(): void {
    this.delivered = 0;
    this.lock = 'none';
    this.begin();
  }

  /** Laço só quando a criatura já cedeu; até lá, arco. */
  get mode(): 'bow' | 'lasso' { return this.creature?.huntable && !this.creature.weak ? 'bow' : 'lasso'; }

  setBeacon(on: boolean): void {
    const hunt = HUNTS[this.delivered];
    if (hunt) this.zones[hunt.zone]!.active = on;
  }

  updateLock(dt: number, eye: Vector3, forward: Vector3, horse: HorsePlayer): void {
    const c = this.creature;
    const before = this.lock;
    this.lock = 'none';
    const bow = this.mode === 'bow';
    if (c && (bow ? this.rope.state === 'idle' : c.catchable && this.rope.ready)) {
      const collar = bow ? c.position : c.collar;
      const [range, cone, keep, time] = bow
        ? [BOW.RANGE, BOW.LOCK_CONE, BOW.LOCK_KEEP_CONE, BOW.LOCK_TIME]
        : [LASSO_MAX_RANGE, LASSO.LOCK_CONE, LASSO.LOCK_KEEP_CONE, LASSO.LOCK_TIME];
      const distance = horse.hand.distanceTo(collar);
      if (distance <= range) {
        this.lock = 'near';
        const angle = this.toTarget.subVectors(collar, eye).angleTo(forward);
        if (angle < (before === 'locked' ? keep : cone)) this.lockTime += dt;
        else this.lockTime = 0;
        if (this.lockTime >= time) this.lock = 'locked';
      }
    }
    if (this.lock === 'none') this.lockTime = 0;
    if (!bow && this.lock === 'locked' && before !== 'locked') this.onLock?.();
  }

  /** O cavaleiro trouxe a criatura presa para dentro do círculo? */
  canDeliver(horse: HorsePlayer): boolean {
    return this.rope.attached
      && Math.hypot(horse.position.x - this.altar.x, horse.position.z - this.altar.z) <= ALTAR.DELIVERY_RADIUS;
  }

  offer(): void {
    this.rope.release();
    this.creature?.offer();
  }

  /** Conta a entrega e retira a criatura do mundo. */
  complete(): void {
    this.delivered++;
    this.clearCreature();
  }

  clearCreature(): void {
    if (!this.creature) return;
    this.scene.remove(this.creature.rig.root);
    this.creature.dispose();
    this.creature = null;
  }
}
