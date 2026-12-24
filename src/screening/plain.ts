import type { ScreeningHandle } from './index.ts';
import { canEmbed, Player } from './player.ts';
import type { ScreeningOptions, Stage } from './screening.ts';
import { Panel } from './ui/panel.ts';

/** The chapter without WebGL: a screen, three names, black. Same links, same player. */
export function createPlain(container: HTMLElement, o: Omit<ScreeningOptions, 'strip'>): ScreeningHandle {
  const root = document.createElement('div');
  root.className = 'xaos';
  container.append(root);
  let stage: Stage = 'dark';
  let player: Player | null = null;
  let strike!: () => void;
  const ready = new Promise<void>((ok) => (strike = ok));

  const stop = (): boolean => {
    if (!player) return false;
    player.dispose();
    player = null;
    stage = 'waiting';
    panel.element.toggleAttribute('data-playing', false);
    return true;
  };
  const play = (): boolean => {
    if (stage !== 'waiting' || !canEmbed()) return false;
    stage = 'watching';
    const p = new Player(panel.picture.parentElement!, o.links.video, 'Pari, the official video', {
      onState: (s) => {
        if (s === 'playing') p.reveal();
        if (s === 'ended') stop();
      },
      onRefused: stop,
    });
    player = p;
    fit();
    setTimeout(() => player === p && p.reveal(), 2600);
    panel.element.toggleAttribute('data-playing', true);
    return true;
  };
  const fit = (): void => {
    if (!player) return;
    const { offsetLeft: x, offsetTop: y, offsetWidth: w, offsetHeight: h } = panel.picture;
    player.size(w, h);
    player.cover({ x, y, w, h });
  };
  const panel = new Panel(root, o.links, play, () => undefined);
  panel.element.classList.add('plain');
  const abort = new AbortController();
  addEventListener('resize', fit, { signal: abort.signal });
  addEventListener('keydown', (e) => e.key === 'Escape' && stop(), { signal: abort.signal });

  return {
    ready,
    get stage() {
      return stage;
    },
    fits: (house) => house === null,
    begin: () => {
      setTimeout(() => {
        stage = 'waiting';
        panel.show(true);
        strike();
      }, 700);
    },
    play,
    stop,
    go: () => false,
    dispose: () => {
      abort.abort();
      player?.dispose();
      root.remove();
    },
  };
}
