import './ui/styles.css';
import { GameEngine } from './core/GameEngine';

const host = document.querySelector<HTMLElement>('#game')!;
const loading = document.querySelector<HTMLElement>('#loading')!;

function boot(): void {
  try {
    const game = new GameEngine(host);
    game.start();
    loading.remove();
    if (import.meta.env.DEV) {
      Object.assign(window, { nimian: game });
      import.meta.hot?.dispose(() => game.dispose());
    }
  } catch (error) {
    loading.textContent = 'Não foi possível abrir o jogo. Ele precisa de um navegador com WebGL 2 e aceleração gráfica ligada.';
    throw error;
  }
}

// Dois quadros de folga para a tela de carregamento aparecer antes de montar o mundo.
requestAnimationFrame(() => requestAnimationFrame(boot));
