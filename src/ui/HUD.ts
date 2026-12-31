import { TOTAL_HUNTS, WEAKNESS } from '../core/Config';
import type { LockState } from '../core/HuntDirector';
import { Compass, type CompassMark } from './Compass';
import { el } from './dom';
import { Reticle, type ReticleMode } from './Reticle';

export interface HudFrame {
  bearing: number;
  marks: readonly CompassMark[];
  stamina: number;
  /** null = sem criatura laçada. */
  tension: number | null;
  /** Vida do cavaleiro, 0..1. */
  health: number;
  /** 0..1: clarão vermelho nas bordas. */
  pain: number;
  /** Criatura em combate; null esconde a barra. */
  foe: { name: string; health: number; weak: boolean } | null;
  mode: ReticleMode;
  draw: number;
  lock: LockState;
  lockScreen: { x: number; y: number; size: number } | null;
  delivered: number;
  hint: string;
}

export class HUD {
  readonly root = el('div', 'hud');
  readonly muteButton = el('button', 'icon-button mute', [], { type: 'button', 'aria-label': 'Ligar ou desligar o som' });
  private readonly compass = new Compass();
  private readonly reticle = new Reticle();
  private readonly stamina = el('i');
  private readonly tension = el('i');
  private readonly staminaBar = el('div', 'bar stamina', [el('span', '', ['Vigor']), el('b', '', [this.stamina])]);
  private readonly tensionBar = el('div', 'bar tension', [el('span', '', ['Corda']), el('b', '', [this.tension])]);
  private readonly health = el('i');
  private readonly healthBar = el('div', 'bar health', [el('span', '', ['Vida']), el('b', '', [this.health])]);
  private readonly foe = el('i');
  private readonly foeName = el('span');
  private readonly foeBar = el('div', 'foe', [this.foeName, el('b', '', [this.foe, el('em')])]);
  private readonly pain = el('div', 'pain');
  private readonly counter = el('div', 'counter');
  private readonly hint = el('div', 'hint', [], { role: 'status' });
  private readonly toast = el('div', 'toast', [], { role: 'status' });
  private hintText = '';
  private count = -1;
  private toastTimer = 0;

  constructor() {
    this.foeBar.style.setProperty('--notch', `${WEAKNESS.THRESHOLD * 100}%`);
    this.root.append(
      this.pain,
      el('div', 'hud-top', [this.compass.root, el('div', 'swap', [this.foeBar, this.tensionBar]), this.healthBar, this.staminaBar]),
      this.reticle.root, this.counter, this.hint, this.toast,
    );
  }

  set visible(on: boolean) { this.root.classList.toggle('on', on); }

  setMuted(muted: boolean): void {
    this.muteButton.dataset.muted = String(muted);
    this.muteButton.setAttribute('aria-pressed', String(muted));
    this.muteButton.title = muted ? 'Ligar som (M)' : 'Desligar som (M)';
  }

  notify(text: string): void {
    this.toast.textContent = text;
    this.toast.classList.add('on');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toast.classList.remove('on'), 3600);
  }

  update(f: HudFrame): void {
    this.compass.draw(f.bearing, f.marks);
    this.reticle.update(f.lock, f.lockScreen, f.mode, f.draw);
    this.health.style.transform = `scaleX(${f.health.toFixed(3)})`;
    this.healthBar.classList.toggle('full', f.health > 0.995);
    this.healthBar.classList.toggle('low', f.health < 0.35);
    this.pain.style.opacity = f.pain.toFixed(2);
    this.foeBar.classList.toggle('on', f.foe !== null);
    if (f.foe) {
      this.foe.style.transform = `scaleX(${f.foe.health.toFixed(3)})`;
      this.foeBar.classList.toggle('weak', f.foe.weak);
      const name = f.foe.weak ? `${f.foe.name}: enfraquecida` : f.foe.name;
      if (this.foeName.textContent !== name) this.foeName.textContent = name;
    }
    this.stamina.style.transform = `scaleX(${f.stamina.toFixed(3)})`;
    this.staminaBar.classList.toggle('full', f.stamina > 0.995);
    this.staminaBar.classList.toggle('low', f.stamina < 0.2);
    this.tensionBar.classList.toggle('on', f.tension !== null);
    if (f.tension !== null) {
      this.tension.style.transform = `scaleX(${f.tension.toFixed(3)})`;
      this.tensionBar.classList.toggle('danger', f.tension > 0.75);
    }
    if (f.hint !== this.hintText) {
      this.hintText = f.hint;
      this.hint.classList.toggle('on', f.hint !== '');
      if (f.hint) this.hint.textContent = f.hint;
    }
    if (f.delivered !== this.count) {
      this.count = f.delivered;
      this.counter.replaceChildren(
        ...Array.from({ length: TOTAL_HUNTS }, (_, i) => el('i', i < f.delivered ? 'done' : '')),
        el('span', '', [`${f.delivered} / ${TOTAL_HUNTS}`]),
      );
    }
  }

  dispose(): void { window.clearTimeout(this.toastTimer); }
}
