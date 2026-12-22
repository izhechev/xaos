import { createEntrance } from './entrance/index.ts';
import type { EntranceHandle, EntranceOptions } from './entrance/index.ts';

const params = new URLSearchParams(location.search);
/** ?name in the address, or #name where the host strips the query. */
const flag = (name: string): boolean => params.has(name) || location.hash === `#${name}`;
const container = document.getElementById('stage')!;

const options: EntranceOptions = {
  container,
  onComplete: () => {
    // The next chapter of the album site starts here. Until it exists, the screen stays black.
    dispatchEvent(new CustomEvent('xaos:entered'));
  },
};

const quality = params.get('quality');
if (quality === 'high' || quality === 'medium' || quality === 'low') options.quality = quality;
if (flag('calm')) options.reducedMotion = true;
if (params.has('capture') || flag('bench')) {
  options.autoplay = false;
  options.seed = Number(params.get('seed') ?? 7);
}

const entrance: EntranceHandle = createEntrance(options);

// R replays, 1-7 jump to that second, F shows frame times. Development builds, or any build opened with ?dev.
// ?bench plays the whole entrance once, silently, and reports how long the frames took.
if (import.meta.env.DEV || flag('dev') || flag('bench') || params.has('capture')) {
  void import('./dev/devtools.ts').then((m) => (flag('bench') ? m.bench(entrance) : m.attach(entrance)));
}
