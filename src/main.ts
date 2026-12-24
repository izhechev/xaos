import { createEntrance } from './entrance/index.ts';
import { Speakers } from './garage/audio/speakers.ts';
import { AFTER_DOOR, guard, STRAIGHT_IN } from './guard.ts';
import type { EntranceHandle, EntranceOptions, House } from './entrance/index.ts';
import { Route } from './route.ts';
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
let inside: ScreeningHandle | null = null;
const route = new Route((room) => void inside?.go(room));

/** Everything behind the door. Prepared while the visitor is still in front of it, so that the dark in between stays short. */
const prepare = (house: House | null): ScreeningHandle => {
  if (inside?.fits(house)) return inside;
  inside?.dispose();
  return (inside = createScreening(container, house, { links: LINKS, autoplay: !byHand, onRoom: (room) => route.went(room), ...calm, ...seed }));
};

/** Has the visitor got anywhere? */
const arrived = (): boolean => !!inside && inside.stage !== 'dark' && inside.stage !== 'striking';
/** The garage has not come up: throw it out and show the plain version. */
let gaveUp = '';
const giveUp = (): void => {
  gaveUp = `gave up: entrance ${entrance.phase}, inside ${inside?.stage ?? 'none'}`;
  console.warn(`XAOS: ${gaveUp}`);
  for (const dispose of [() => entrance.dispose(), () => inside?.dispose()]) {
    try {
      dispose();
    } catch (e) {
      console.error(e);
    }
  }
  container.replaceChildren();
  inside = createScreening(container, null, { links: LINKS, onRoom: (room) => route.went(room), ...calm });
  inside.begin({ audio: null, speakers: new Speakers(), house: null, room: params.has('tracks') ? 'album' : route.room });
};
// Whoever is sent a link to the film or to the tracks wants to go there, not stand in front of a door.
const skip = Route.given || params.has('pari') || params.has('tracks');

const options: EntranceOptions = {
  container,
  skip,
  onEnter: () => {
    if (!byHand) guard(AFTER_DOOR, arrived, giveUp);
  },
  autoplay: !byHand,
  ...calm,
  ...seed,
  onIdle: () => void setTimeout(() => entrance.house && prepare(entrance.house), 1200),
  onComplete: ({ audio, speakers, takeHouse }) => {
    const house = takeHouse();
    if (!house) entrance.dispose();
    prepare(house).begin({ audio, speakers, house, room: params.has('tracks') ? 'album' : route.room });
    dispatchEvent(new CustomEvent('xaos:entered'));
  },
};

const quality = params.get('quality');
if (quality === 'high' || quality === 'medium' || quality === 'low') options.quality = quality;

entrance = createEntrance(options);
if (skip && !byHand) guard(STRAIGHT_IN, arrived, giveUp);

if (flag('why')) {
  void import('./dev/why.ts').then((m) =>
    m.why(() => {
      const s = inside as unknown as Record<string, unknown> | null;
      return { entrance: entrance.phase, stage: inside?.stage, built: s?.['built'], film: !!s?.['film'], lost: s?.['lost'], gaveUp };
    }),
  );
}

// R replays, 1-7 jump to that second, F shows frame times. Development builds, or any build opened with ?dev.
// ?bench plays the whole entrance once, silently, and reports how long the frames took.
if (import.meta.env.DEV || flag('dev') || byHand) {
  void import('./dev/devtools.ts').then((m) => {
    if (flag('bench')) return m.bench(entrance);
    m.attach(entrance, () => inside);
    return undefined;
  });
}
