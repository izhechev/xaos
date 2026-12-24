/**
 * The real video, in YouTube's own player. Nothing is loaded from YouTube before the
 * visitor asks for it, and then from its cookie-free address. The page talks to the
 * player the way YouTube's own script does, by messages, so no foreign code runs here.
 * If the player never answers, it still plays: only the light in the room has to guess.
 */
const HOST = 'https://www.youtube-nocookie.com';

export type Playing = 'loading' | 'playing' | 'paused' | 'ended';

export interface PlayerEvents {
  onState(s: Playing): void;
  /** This page is not allowed to embed anything. */
  onRefused(): void;
}

/** False inside somebody else's frame: previews and embeds hardly ever let a player in. */
export const canEmbed = (): boolean => {
  try {
    return window.self === window.top;
  } catch {
    return false;
  }
};

export class Player {
  readonly frame: HTMLIFrameElement;
  state: Playing = 'loading';
  private at = 0;
  private since = 0;
  private rate = 1;
  private heard = false;
  private blind = false;
  private w = 1;
  private h = 1;
  private nudge = 0;
  private readonly abort = new AbortController();

  /** Has to be created inside the click, or the browser will not let it start with sound. */
  constructor(parent: HTMLElement, id: string, title: string, private readonly on: PlayerEvents) {
    const f = document.createElement('iframe');
    const q = new URLSearchParams({ autoplay: '1', playsinline: '1', rel: '0', color: 'white', iv_load_policy: '3', enablejsapi: '1' });
    if (location.protocol.startsWith('http')) q.set('origin', location.origin);
    f.src = `${HOST}/embed/${id}?${q}`;
    f.title = title;
    f.allow = 'autoplay; encrypted-media; picture-in-picture';
    f.allowFullscreen = true;
    // YouTube refuses to play for a page that does not say who it is.
    f.referrerPolicy = 'strict-origin-when-cross-origin';
    f.className = 'xaos-player';
    const { signal } = this.abort;
    addEventListener('message', (e) => this.listen(e), { signal });
    addEventListener(
      'securitypolicyviolation',
      (e) => {
        if (/frame-src|child-src|default-src/.test(e.effectiveDirective || e.violatedDirective)) this.on.onRefused();
      },
      { signal },
    );
    f.addEventListener('load', () => this.say({ event: 'listening' }), { signal });
    // The player only starts talking once it has been spoken to, and it may not be listening yet.
    this.nudge = window.setInterval(() => (this.heard ? clearInterval(this.nudge) : this.say({ event: 'listening' })), 250);
    this.frame = f;
    this.since = performance.now();
    parent.append(f);
  }

  private say(message: Record<string, unknown>): void {
    this.frame.contentWindow?.postMessage(JSON.stringify({ id: 1, channel: 'widget', ...message }), HOST);
  }

  private command(func: string, ...args: unknown[]): void {
    this.say({ event: 'command', func, args });
  }

  private listen(e: MessageEvent): void {
    if (e.origin !== HOST || e.source !== this.frame.contentWindow || typeof e.data !== 'string') return;
    let m: { event?: string; info?: { currentTime?: number; playerState?: number; playbackRate?: number } | null };
    try {
      m = JSON.parse(e.data) as typeof m;
    } catch {
      return;
    }
    this.heard = true;
    this.blind = false;
    // Phones ignore the autoplay in the address, but not a request made right after a tap.
    if (m.event === 'onReady') this.command('playVideo');
    const i = m.info;
    if (!i || typeof i !== 'object') return;
    if (typeof i.playbackRate === 'number' && i.playbackRate > 0) this.rate = i.playbackRate;
    if (typeof i.currentTime === 'number') {
      this.at = i.currentTime;
      this.since = performance.now();
    }
    if (typeof i.playerState === 'number') {
      const next = ({ 0: 'ended', 1: 'playing', 2: 'paused' } as Record<number, Playing | undefined>)[i.playerState];
      if (next && next !== this.state) {
        this.at = this.time();
        this.since = performance.now();
        this.state = next;
        this.on.onState(next);
      }
    }
  }

  /** Is there a video to be in step with? One that never answers is taken to run since it was shown. */
  get rolling(): boolean {
    return this.state !== 'loading' || this.blind;
  }

  /** Lays the player out for this many pixels. */
  size(w: number, h: number): void {
    if (this.w === w && this.h === h) return;
    this.w = w;
    this.h = h;
    this.frame.style.width = `${w}px`;
    this.frame.style.height = `${h}px`;
  }

  /** Puts it over this part of the page. On the way to its final size it is only scaled: a new layout for every frame would stutter. */
  cover(r: { x: number; y: number; w: number; h: number }): void {
    this.frame.style.transform = `translate(${r.x.toFixed(2)}px, ${r.y.toFixed(2)}px) scale(${(r.w / this.w).toFixed(5)}, ${(r.h / this.h).toFixed(5)})`;
  }

  reveal(): void {
    if (this.frame.hasAttribute('data-on')) return;
    this.frame.toggleAttribute('data-on', true);
    // The space bar belongs to the video now.
    this.frame.focus({ preventScroll: true });
    if (this.heard) return;
    this.blind = true;
    this.since = performance.now();
  }

  /** Seconds into the video. Its messages come four times a second, so this fills in between. */
  time(): number {
    const gone = (performance.now() - this.since) / 1000;
    // If the messages stop, so does the light: the video may be stuck.
    return this.at + (this.state === 'playing' ? Math.min(1.5, gone) * this.rate : this.blind ? gone : 0);
  }

  pause(): void {
    this.command('pauseVideo');
  }

  dispose(): void {
    clearInterval(this.nudge);
    this.abort.abort();
    this.frame.remove();
  }
}
