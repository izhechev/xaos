import { createEntrance } from './entrance/index.ts';
import type { EntranceHandle, EntranceOptions } from './entrance/index.ts';

const params = new URLSearchParams(location.search);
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
if (params.has('calm')) options.reducedMotion = true;
if (params.has('capture')) {
  options.autoplay = false;
  options.seed = Number(params.get('seed') ?? 7);
}

const entrance: EntranceHandle = createEntrance(options);

// R replays, 1-7 jump to that second. Development builds, or any build opened with ?dev.
if (import.meta.env.DEV || params.has('dev') || params.has('capture')) {
  void import('./dev/devtools.ts').then((m) => m.attach(entrance));
}
