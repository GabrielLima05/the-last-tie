export type GameState =
  | 'TITLE' | 'INTRO'
  | 'PLAYING_RIDING' | 'PLAYING_CLIMBING' | 'PLAYING_FLYING' | 'FALLEN'
  | 'ALTAR_DELIVERY' | 'FINAL_CHOICE' | 'BOSS_FIGHT'
  | 'ENDING_YES' | 'ENDING_NO' | 'CREDITS' | 'PAUSED';

const TRANSITIONS: Record<Exclude<GameState, 'PAUSED'>, readonly GameState[]> = {
  TITLE: ['INTRO'],
  INTRO: ['PLAYING_RIDING'],
  PLAYING_RIDING: ['PLAYING_CLIMBING', 'ALTAR_DELIVERY', 'FALLEN'],
  FALLEN: ['PLAYING_RIDING'],
  PLAYING_CLIMBING: ['PLAYING_FLYING', 'PLAYING_RIDING'],
  PLAYING_FLYING: ['ALTAR_DELIVERY', 'PLAYING_RIDING'],
  ALTAR_DELIVERY: ['PLAYING_RIDING', 'FINAL_CHOICE', 'CREDITS'],
  FINAL_CHOICE: ['ENDING_YES', 'BOSS_FIGHT'],
  BOSS_FIGHT: ['ENDING_NO'],
  ENDING_YES: ['CREDITS'],
  ENDING_NO: ['CREDITS'],
  CREDITS: ['PLAYING_RIDING'],
};

const PAUSABLE: ReadonlySet<GameState> = new Set<GameState>([
  'INTRO', 'PLAYING_RIDING', 'PLAYING_CLIMBING', 'PLAYING_FLYING', 'FALLEN', 'ALTAR_DELIVERY', 'BOSS_FIGHT',
]);

export type StateListener = (next: GameState, previous: GameState) => void;

export class StateMachine {
  private state: GameState = 'TITLE';
  private resumeTo: GameState | null = null;

  constructor(private readonly onChange: StateListener) {}

  get current(): GameState { return this.state; }
  is(...states: GameState[]): boolean { return states.includes(this.state); }

  go(next: Exclude<GameState, 'PAUSED'>): void {
    if (this.state === 'PAUSED' || !TRANSITIONS[this.state].includes(next)) {
      throw new Error(`Transição inválida: ${this.state} -> ${next}`);
    }
    this.set(next);
  }

  pause(): boolean {
    if (!PAUSABLE.has(this.state)) return false;
    this.resumeTo = this.state;
    this.set('PAUSED');
    return true;
  }

  resume(): void {
    if (this.state !== 'PAUSED' || !this.resumeTo) return;
    const target = this.resumeTo;
    this.resumeTo = null;
    this.set(target);
  }

  /** Volta ao título de qualquer lugar (reinício). */
  reset(): void {
    this.resumeTo = null;
    this.set('TITLE');
  }

  private set(next: GameState): void {
    const previous = this.state;
    this.state = next;
    this.onChange(next, previous);
  }
}
