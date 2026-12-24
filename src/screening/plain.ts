import './plain.css';
import { CREDIT, spoken, TRACKS, trackUrl } from '../album/tracks.ts';
import { lettering } from '../garage/ui/lettering.ts';
import type { ScreeningHandle } from './index.ts';
import type { Room } from './passage.ts';
import { canEmbed, Player } from './player.ts';
import type { ScreeningOptions, Stage } from './screening.ts';
import { inside, Panel } from './ui/panel.ts';

/** The album as a list on black. Same lettering, same links. */
function plainList(onBack: () => void): HTMLElement {
  const root = document.createElement('section');
  root.className = 'xaos-list';
  root.setAttribute('aria-label', 'XAOS, the album. Each track opens on Spotify.');
  const list = document.createElement('ol');
  TRACKS.forEach((t, i) => {
    const item = document.createElement('li');
    const number = lettering(String(i + 1), { tracking: 30 });
    number.classList.add('small');
    const a = document.createElement('a');
    a.href = trackUrl(t);
    a.target = '_blank';
    a.rel = 'noopener';
    a.setAttribute('aria-label', spoken(t));
    a.append(lettering(t.title, { tracking: 44 }));
    const rest = [t.aside && `(${t.aside})`, t.guests.join(', ').toUpperCase()].filter(Boolean).join('  ');
    if (rest) {
      const small = lettering(rest, { tracking: 50 });
      small.classList.add('small');
      a.append(small);
    }
    item.append(number, a);
    list.append(item);
  });
  const back = inside('#pari', onBack);
  back.setAttribute('aria-label', 'Back to the video');
  back.append(lettering('BACK', { brackets: true }));
  const credit = lettering(`${CREDIT.by.join(', ')}  ${CREDIT.date}`, { tracking: 50 });
  credit.classList.add('small');
  root.append(list, back, credit);
  return root;
}

/** The rooms without WebGL: a screen, four names, a list, black. One page that scrolls. */
export function createPlain(container: HTMLElement, o: Omit<ScreeningOptions, 'strip'>): ScreeningHandle {
  const root = document.createElement('div');
  root.className = 'xaos xaos-plain';
  container.append(root);
  const calm = o.reducedMotion ?? matchMedia('(prefers-reduced-motion: reduce)').matches;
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
    const p = new Player(panel.element, o.links.video, 'Pari, the official video', {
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
    // The tap was at the bottom of the screen; bring the picture to the eyes.
    panel.picture.scrollIntoView({ block: 'nearest', behavior: calm ? 'instant' : 'smooth' });
    return true;
  };
  const fit = (): void => {
    if (!player) return;
    const { offsetLeft: x, offsetTop: y, offsetWidth: w, offsetHeight: h } = panel.picture;
    player.size(w, h);
    player.cover({ x, y, w, h });
  };
  let room: Room = 'film';
  const go = (to: Room, _byKey?: boolean, at: ScrollBehavior = calm ? 'instant' : 'smooth'): boolean => {
    const there = to === 'album' ? list : panel.element;
    there.scrollIntoView({ behavior: at, block: 'start' });
    if (to === room) return false;
    room = to;
    o.onRoom?.(to);
    return true;
  };
  const panel = new Panel(root, o.links, play, () => void go('album'));
  const list = plainList(() => void go('film'));
  root.append(list);
  const abort = new AbortController();
  addEventListener('resize', fit, { signal: abort.signal });
  addEventListener('keydown', (e) => e.key === 'Escape' && stop(), { signal: abort.signal });
  panel.element.addEventListener('click', (e) => (e.target as Element).closest('.xaos-name[target]:not(.xaos-play)') && player?.pause(), { signal: abort.signal });

  return {
    ready,
    get stage() {
      return stage;
    },
    fits: (house) => house === null,
    begin: ({ room: first }) => {
      if (first === 'album') {
        room = first;
        list.scrollIntoView({ behavior: 'instant', block: 'start' });
      }
      setTimeout(() => {
        stage = 'waiting';
        panel.show(true);
        root.toggleAttribute('data-live', true);
        strike();
      }, 700);
    },
    play,
    stop,
    go,
    dispose: () => {
      abort.abort();
      player?.dispose();
      root.remove();
    },
  };
}
