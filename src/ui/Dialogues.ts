import { el } from './dom';

export const INTRO_CARDS: readonly string[] = [
  'Houve um tempo em que esta terra respirava.',
  'Você esteve aqui quando ela parou.\nTalvez tenha sido você.',
  'Entre duas pedras vermelhas, algo ainda arde.\nE sabe o seu nome.',
];

export const OPENING_LINES: readonly string[] = [
  'Cavaleiro. Você voltou.',
  'Posso devolver o que se perdeu. Mas preciso de vidas que ainda voam.',
  'Siga a luz verde. Ela cospe fogo, e você tem um arco.',
  'Canse-a com flechas. Depois lace-a e traga-a. Viva.',
];

export const FALL_LINES: readonly string[] = [
  'Ainda não, cavaleiro. Levante-se.',
  'O fogo não é o seu fim. Eu decido qual é.',
  'De novo. A terra ainda espera.',
];

/** Falas da entidade depois de cada entrega. */
export const DELIVERY_LINES: readonly (readonly string[])[] = [
  [
    'Sim... Você sente? O vento voltou a ter cheiro.',
    'Há outra, mais arisca, onde as árvores se fecham.',
    'Não deixe a corda tocar nos troncos.',
  ],
  [
    'Veja como a cor retorna. Não é bonito?',
    'Faltam duas. A próxima voa sobre ossos que você conhece.',
    'Descanse, cavaleiro. Eu espero. Sempre esperei.',
  ],
];

/** Legendas da entidade, exibidas em fila. */
export class Dialogues {
  readonly root = el('div', 'subtitle', [], { role: 'status', 'aria-live': 'polite' });
  onLine: ((seconds: number) => void) | null = null;
  private queue: string[] = [];
  private left = 0;
  private gap = 0;

  get busy(): boolean { return this.left > 0 || this.queue.length > 0; }
  get speaking(): boolean { return this.left > 0.6; }

  say(lines: readonly string[]): void { this.queue.push(...lines); }

  skip(): void { this.left = Math.min(this.left, 0.01); }

  clear(): void {
    this.queue = [];
    this.left = this.gap = 0;
    this.root.classList.remove('on');
  }

  update(dt: number): void {
    if (this.left > 0) {
      this.left -= dt;
      if (this.left <= 0) {
        this.root.classList.remove('on');
        this.gap = 0.35;
      }
      return;
    }
    this.gap -= dt;
    if (this.gap > 0) return;
    const line = this.queue.shift();
    if (line === undefined) return;
    this.left = 1.7 + line.length * 0.052;
    this.root.textContent = line;
    this.root.classList.add('on');
    this.onLine?.(this.left);
  }
}
