import { GAME_SUBTITLE, GAME_TITLE, type QualityLevel } from '../core/Config';
import type { SettingsData } from '../core/Settings';
import { button, el, formatTime } from './dom';
import { INTRO_CARDS } from './Dialogues';

export interface MenuEvents {
  onPlay(): void;
  onResume(): void;
  onRestart(): void;
  onIntroDone(): void;
  onKeepRiding(): void;
  onSettings(changed: Partial<SettingsData>): void;
}

const CONTROLS: readonly (readonly [string, string])[] = [
  ['W / S', 'acelerar, frear'],
  ['A / D', 'virar'],
  ['Shift', 'disparada (gasta vigor)'],
  ['Espaço', 'saltar'],
  ['Mouse', 'olhar e mirar'],
  ['Segurar clique ou F', 'puxar o arco; solte para atirar'],
  ['Clique ou F', 'laçar a criatura enfraquecida'],
  ['C ou botão direito', 'olhar para a criatura'],
  ['Esc ou P', 'pausar'],
];

export class Menus {
  readonly root = el('div', 'menus');
  private readonly title: HTMLElement;
  private readonly intro: HTMLElement;
  private readonly pause: HTMLElement;
  private readonly chapter: HTMLElement;
  private readonly introText = el('p');
  private readonly chapterTime = el('strong');
  private readonly refreshers: ((s: SettingsData) => void)[] = [];
  private card = 0;
  private cardLeft = 0;

  constructor(private readonly events: MenuEvents, settings: SettingsData) {
    this.title = el('section', 'screen title-screen', [
      el('div', 'title-block', [
        el('h1', '', [GAME_TITLE]),
        el('p', 'tagline', [GAME_SUBTITLE]),
        button('Cavalgar', 'primary', () => events.onPlay()),
        el('p', 'small', ['Melhor com fones de ouvido']),
      ]),
      this.controlsList(),
    ]);

    const skip = button('Pular', 'quiet', () => this.finishIntro());
    this.intro = el('section', 'screen intro-screen', [this.introText, skip]);
    this.intro.addEventListener('click', (e) => { if (e.target !== skip) this.nextCard(); });

    this.pause = el('section', 'screen pause-screen', [
      el('div', 'panel', [
        el('h2', '', ['Pausa']),
        this.settingsForm(settings),
        el('div', 'row', [
          button('Continuar', 'primary', () => events.onResume()),
          button('Reiniciar', 'quiet', () => events.onRestart()),
        ]),
        this.controlsList(),
      ]),
    ]);

    this.chapter = el('section', 'screen chapter-screen', [
      el('div', 'panel', [
        el('h2', '', ['Duas voam. Duas arderam.']),
        el('p', '', ['A terra parece melhor. É o que ela quer que você veja.']),
        el('p', 'small', ['Tempo de jornada: ', this.chapterTime]),
        el('p', 'small', ['O Vale dos Ossos Gigantes chega na próxima fase.']),
        el('div', 'row', [
          button('Continuar cavalgando', 'primary', () => events.onKeepRiding()),
          button('Recomeçar', 'quiet', () => events.onRestart()),
        ]),
      ]),
    ]);
    this.root.append(this.title, this.intro, this.pause, this.chapter);
    this.sync(settings);
  }

  show(screen: 'title' | 'intro' | 'pause' | 'chapter' | null, playTime = 0): void {
    this.title.classList.toggle('on', screen === 'title');
    this.intro.classList.toggle('on', screen === 'intro');
    this.pause.classList.toggle('on', screen === 'pause');
    this.chapter.classList.toggle('on', screen === 'chapter');
    if (screen === 'chapter') this.chapterTime.textContent = formatTime(playTime);
    if (screen !== null && screen !== 'intro') {
      const section = { title: this.title, pause: this.pause, chapter: this.chapter }[screen];
      section.querySelector<HTMLButtonElement>('button.primary')?.focus({ preventScroll: true });
    } else if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  }

  startIntro(): void {
    this.card = -1;
    this.nextCard();
  }

  updateIntro(dt: number): void {
    this.cardLeft -= dt;
    if (this.cardLeft <= 0) this.nextCard();
  }

  nextCard(): void {
    this.card++;
    const text = INTRO_CARDS[this.card];
    if (text === undefined) {
      this.finishIntro();
      return;
    }
    this.cardLeft = 5.2;
    this.introText.textContent = text;
    // Reinicia a animação de entrada do cartão.
    this.introText.style.animation = 'none';
    void this.introText.offsetWidth;
    this.introText.style.animation = '';
  }

  finishIntro(): void { this.events.onIntroDone(); }

  sync(settings: SettingsData): void { this.refreshers.forEach((r) => r(settings)); }

  private controlsList(): HTMLElement {
    return el('dl', 'controls', CONTROLS.map(([k, v]) => el('div', '', [el('dt', '', [k]), el('dd', '', [v])])));
  }

  private choice<T extends string | boolean>(label: string, options: readonly (readonly [T, string])[], read: (s: SettingsData) => T, write: (v: T) => Partial<SettingsData>): HTMLElement {
    const buttons = options.map(([value, text]) => {
      const b = button(text, '', () => this.events.onSettings(write(value)));
      this.refreshers.push((s) => b.setAttribute('aria-pressed', String(read(s) === value)));
      return b;
    });
    return el('div', 'field', [el('span', '', [label]), el('div', 'segmented', buttons, { role: 'group', 'aria-label': label })]);
  }

  private settingsForm(settings: SettingsData): HTMLElement {
    const volume = el('input', '', [], { type: 'range', min: '0', max: '1', step: '0.05', 'aria-label': 'Volume', value: String(settings.volume) });
    volume.addEventListener('input', () => this.events.onSettings({ volume: Number(volume.value), muted: false }));
    this.refreshers.push((s) => { volume.value = String(s.volume); });
    return el('div', 'settings', [
      this.choice<QualityLevel>('Gráficos', [['baixa', 'Baixa'], ['media', 'Média'], ['alta', 'Alta']], (s) => s.quality, (quality) => ({ quality })),
      this.choice<boolean>('Mouse', [[true, 'Preso ao jogo'], [false, 'Clicar e arrastar']], (s) => s.pointerLock, (pointerLock) => ({ pointerLock })),
      el('div', 'field', [el('span', '', ['Volume']), volume]),
      this.choice<boolean>('Som', [[false, 'Ligado'], [true, 'Mudo']], (s) => s.muted, (muted) => ({ muted })),
    ]);
  }
}
