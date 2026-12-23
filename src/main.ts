import { createEntrance } from './entrance/index.ts';
import type { EntranceHandle, EntranceOptions, House } from './entrance/index.ts';
import { createScreening, LINKS } from './screening/index.ts';
import type { ScreeningHandle } from './screening/index.ts';

const params = new URLSearchParams(location.search);
/** ?name in the address, or #name where the host strips the query. */
const flag = (name: string): boolean => params.has(name) || location.hash === `#${name}`;
const container = document.getElementById('stage')!;
const byHand = params.has('capture') || flag('bench');
const calm = flag('calm') ? { reducedMotion: true } : {};
const seed = byHand ? { seed: Number(params.get('seed') ?? 7) } : {};

let entrance: EntranceHandle;
let screening: ScreeningHandle | null = null;

/** Chapter 1. Prepared behind the entrance's back, so that the dark in between stays short. */
const prepare = (house: House | null): ScreeningHandle => {
  if (screening?.fits(house)) return screening;
  screening?.dispose();
  return (screening = createScreening(container, house, { links: LINKS, autoplay: !byHand, ...calm, ...seed }));
};

const options: EntranceOptions = {
  container,
  // Whoever is sent a link with #pari wants the film, not the door.
  skip: flag('pari'),
  autoplay: !byHand,
  ...calm,
  ...seed,
  onIdle: () => void setTimeout(() => entrance.house && prepare(entrance.house), 1200),
  onComplete: ({ audio, speakers, takeHouse }) => {
    const house = takeHouse();
    if (!house) entrance.dispose();
    prepare(house).begin({ audio, speakers, house });
    dispatchEvent(new CustomEvent('xaos:entered'));
  },
};

const quality = params.get('quality');
if (quality === 'high' || quality === 'medium' || quality === 'low') options.quality = quality;

entrance = createEntrance(options);

// R replays, 1-7 jump to that second, F shows frame times. Development builds, or any build opened with ?dev.
// ?bench plays the whole entrance once, silently, and reports how long the frames took.
if (import.meta.env.DEV || flag('dev') || byHand) {
  void import('./dev/devtools.ts').then((m) => {
    if (flag('bench')) return m.bench(entrance);
    m.attach(entrance, () => screening);
    return undefined;
  });
}
