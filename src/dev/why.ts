/** ?why in the address: what the page is doing, written on it, for a screenshot from a phone. */
export function why(state: () => Record<string, unknown>): void {
  const errors: string[] = [];
  const keep = (s: unknown): void => void (errors.length < 6 && errors.push(String(s).slice(0, 300)));
  addEventListener('error', (e) => keep(e.message));
  addEventListener('unhandledrejection', (e) => keep(e.reason));
  const log = console.error.bind(console);
  console.error = (...a: unknown[]) => {
    keep(a.join(' '));
    log(...a);
  };
  const box = document.createElement('pre');
  box.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:99;margin:0;padding:8px;font:11px/1.4 monospace;white-space:pre-wrap;color:#fff;background:rgba(0,0,0,.75);pointer-events:none';
  document.body.append(box);
  const gl = document.createElement('canvas').getContext('webgl2');
  const info = gl?.getExtension('WEBGL_debug_renderer_info');
  const gpu = gl ? String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) : 'no WebGL2';
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  // When each thing happened, in seconds since the page opened.
  const times: string[] = [];
  let seen = '';
  setInterval(() => {
    const s = state();
    const now = `${String(s['entrance'])}/${String(s['stage'] ?? '-')}`;
    if (now !== seen) times.push(`${(seen = now)} ${(performance.now() / 1000).toFixed(1)}s`);
    box.textContent = [`${innerWidth}x${innerHeight} @${devicePixelRatio}`, gpu, JSON.stringify(s), times.join(', '), ...errors].join('\n');
  }, 500);
}
