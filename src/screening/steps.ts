/**
 * One step on or one step back, by whatever the visitor has at hand: a turn of the
 * wheel, a flick of the finger, the keys that page through things.
 */
export function watchSteps(step: (to: 1 | -1, byKey: boolean) => void, signal: AbortSignal): void {
  const o = { signal, passive: true };

  let turned = 0;
  let last = -1e4;
  let spent = false;
  addEventListener(
    'wheel',
    (e) => {
      if (e.ctrlKey) return;
      const pause = e.timeStamp - last;
      last = e.timeStamp;
      // A trackpad keeps rolling long after the fingers have left it. One roll, one step.
      if (pause > 180) spent = false;
      if (pause > 600) turned = 0;
      if (spent) return;
      turned += e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY;
      if (Math.abs(turned) < 60) return;
      spent = true;
      const on = turned > 0;
      turned = 0;
      step(on ? 1 : -1, false);
    },
    o,
  );

  let down: { x: number; y: number; at: number; id: number } | null = null;
  addEventListener(
    'pointerdown',
    (e) => {
      if (e.pointerType === 'touch') down = e.isPrimary ? { x: e.clientX, y: e.clientY, at: e.timeStamp, id: e.pointerId } : null;
    },
    o,
  );
  addEventListener('pointercancel', () => (down = null), o);
  addEventListener(
    'pointerup',
    (e) => {
      if (!down || e.pointerId !== down.id) return;
      const dx = e.clientX - down.x;
      const dy = e.clientY - down.y;
      // A slow drag moves the torch, only a flick turns the page.
      if (e.timeStamp - down.at < 380 && Math.abs(dy) > 54 && Math.abs(dy) > Math.abs(dx) * 1.6) step(dy < 0 ? 1 : -1, false);
      down = null;
    },
    o,
  );

  addEventListener(
    'keydown',
    (e) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const onControl = (e.target as Element | null)?.closest?.('a, button, iframe');
      if (e.key === 'PageDown' || e.key === 'ArrowDown') step(1, true);
      else if (e.key === 'PageUp' || e.key === 'ArrowUp') step(-1, true);
      else if (e.key === ' ' && !onControl) step(e.shiftKey ? -1 : 1, true);
    },
    { signal },
  );
}
