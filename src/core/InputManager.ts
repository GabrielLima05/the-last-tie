import { clamp } from './MathUtils';

export type Action = 'lasso' | 'jump' | 'pause' | 'confirm' | 'mute';

const KEY_ACTIONS: Record<string, Action> = {
  KeyF: 'lasso', Space: 'jump', Escape: 'pause', KeyP: 'pause', Enter: 'confirm', KeyM: 'mute',
};
const CLICK_SLOP = 6;

/** Reúne teclado, mouse (travado ou arrastando) e toque em uma única interface. */
export class InputManager {
  /** Chamado quando o navegador solta o ponteiro sem o jogo pedir (ESC, troca de aba). */
  onPointerReleased: (() => void) | null = null;
  usePointerLock = true;
  /** Só durante o jogo ativo o clique vira laço e o mouse gira a câmera. */
  gameplay = false;

  private readonly held = new Set<string>();
  private readonly queue = new Set<Action>();
  private readonly abort = new AbortController();
  private lookX = 0;
  private lookY = 0;
  private dragId: number | null = null;
  private dragDistance = 0;
  private dragX = 0;
  private dragY = 0;
  private releasing = false;
  private touchX = 0;
  private touchY = 0;
  private touchSprint = false;
  private touchLookBack = false;
  private rightMouse = false;
  private leftMouse = false;
  private touchPrimary = false;
  /** O navegador recusou o PointerLock: cliques viram laço mesmo sem trava. */
  private lockDenied = false;

  constructor(private readonly surface: HTMLElement) {
    const signal = this.abort.signal;
    window.addEventListener('keydown', (e) => this.keyDown(e), { signal });
    window.addEventListener('keyup', (e) => this.held.delete(e.code), { signal });
    window.addEventListener('blur', () => this.releaseAll(), { signal });
    document.addEventListener('pointerlockchange', () => this.lockChanged(), { signal });
    document.addEventListener('pointerlockerror', () => { this.lockDenied = true; }, { signal });
    surface.addEventListener('contextmenu', (e) => e.preventDefault(), { signal });
    surface.addEventListener('pointerdown', (e) => this.pointerDown(e), { signal });
    surface.addEventListener('pointermove', (e) => this.pointerMove(e), { signal });
    surface.addEventListener('pointerup', (e) => this.pointerUp(e), { signal });
    surface.addEventListener('pointercancel', () => { this.dragId = null; this.leftMouse = false; }, { signal });
  }

  get locked(): boolean { return document.pointerLockElement === this.surface; }

  get throttle(): number {
    const k = (this.any('KeyW', 'ArrowUp') ? 1 : 0) - (this.any('KeyS', 'ArrowDown') ? 1 : 0);
    return clamp(k + this.touchY, -1, 1);
  }

  /** Positivo = virar à esquerda. */
  get steer(): number {
    const k = (this.any('KeyA', 'ArrowLeft') ? 1 : 0) - (this.any('KeyD', 'ArrowRight') ? 1 : 0);
    return clamp(k - this.touchX, -1, 1);
  }

  get sprint(): boolean { return this.any('ShiftLeft', 'ShiftRight') || this.touchSprint; }
  get lookAtCreature(): boolean { return this.any('KeyC') || this.rightMouse || this.touchLookBack; }

  /** Botão de ação segurado: puxa a corda do arco. */
  get primaryHeld(): boolean { return this.leftMouse || this.touchPrimary || this.any('KeyF'); }

  consume(action: Action): boolean { return this.queue.delete(action); }

  consumeLook(): { x: number; y: number } {
    const r = { x: this.lookX, y: this.lookY };
    this.lookX = 0;
    this.lookY = 0;
    return r;
  }

  /** Descarta apertos antigos ao trocar de tela. */
  flush(): void {
    this.leftMouse = false;
    this.queue.clear();
    this.lookX = 0;
    this.lookY = 0;
  }

  press(action: Action): void { this.queue.add(action); }
  setTouchStick(x: number, y: number): void { this.touchX = x; this.touchY = y; }
  setTouchSprint(on: boolean): void { this.touchSprint = on; }
  setTouchPrimary(on: boolean): void { this.touchPrimary = on; }
  setTouchLookBack(on: boolean): void { this.touchLookBack = on; }

  private get wantsLock(): boolean {
    return this.usePointerLock && !this.locked && matchMedia('(pointer: fine)').matches;
  }

  async lock(): Promise<void> {
    if (!this.wantsLock) return;
    try {
      await this.surface.requestPointerLock();
    } catch {
      // Sem gesto do usuário ou logo após ESC: segue no modo clicar e arrastar até o próximo clique.
      this.lockDenied = true;
    }
  }

  unlock(): void {
    if (!this.locked) return;
    this.releasing = true;
    document.exitPointerLock();
  }

  dispose(): void {
    this.unlock();
    this.abort.abort();
  }

  private any(...codes: string[]): boolean { return codes.some((c) => this.held.has(c)); }

  private releaseAll(): void {
    this.held.clear();
    this.rightMouse = this.leftMouse = false;
    this.dragId = null;
  }

  private keyDown(e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const target = e.target as HTMLElement | null;
    const onControl = target instanceof HTMLInputElement || target instanceof HTMLButtonElement || target instanceof HTMLSelectElement;
    if (onControl && e.code !== 'Escape' && !this.gameplay) return;
    if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
    this.held.add(e.code);
    const action = KEY_ACTIONS[e.code];
    if (action && !e.repeat) this.queue.add(action);
  }

  private lockChanged(): void {
    if (this.locked) {
      this.lockDenied = false;
      return;
    }
    this.rightMouse = this.leftMouse = false;
    if (this.releasing) this.releasing = false;
    else this.onPointerReleased?.();
  }

  private pointerDown(e: PointerEvent): void {
    if (!this.gameplay) return;
    if (e.button === 2) { this.rightMouse = true; return; }
    if (e.button !== 0) return;
    if (this.locked) {
      this.leftMouse = true;
      this.queue.add('lasso');
      return;
    }
    if (this.wantsLock && e.pointerType === 'mouse') {
      const firstTry = !this.lockDenied;
      void this.lock();
      if (firstTry) return;
    }
    this.dragId = e.pointerId;
    // Sem trava, segurar e arrastar puxa o arco e mira ao mesmo tempo; no toque há um botão próprio.
    this.leftMouse = e.pointerType !== 'touch';
    this.dragDistance = 0;
    this.dragX = e.clientX;
    this.dragY = e.clientY;
    this.surface.setPointerCapture(e.pointerId);
  }

  private pointerMove(e: PointerEvent): void {
    if (!this.gameplay) return;
    if (this.locked) {
      // Alguns navegadores soltam picos isolados de movimento; limitar evita saltos da câmera.
      this.lookX += clamp(e.movementX, -160, 160);
      this.lookY += clamp(e.movementY, -160, 160);
    } else if (this.dragId === e.pointerId) {
      const dx = e.clientX - this.dragX;
      const dy = e.clientY - this.dragY;
      this.dragX = e.clientX;
      this.dragY = e.clientY;
      this.dragDistance += Math.hypot(dx, dy);
      if (this.dragDistance > CLICK_SLOP) {
        this.lookX += dx * 1.8;
        this.lookY += dy * 1.8;
      }
    }
  }

  private pointerUp(e: PointerEvent): void {
    if (e.button === 2) { this.rightMouse = false; return; }
    if (e.button === 0) this.leftMouse = false;
    if (this.dragId !== e.pointerId) return;
    this.dragId = null;
    if (this.gameplay && this.dragDistance <= CLICK_SLOP && e.pointerType !== 'touch') this.queue.add('lasso');
  }
}
