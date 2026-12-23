/** Every address on the site, in one place. */
export const LINKS = {
  /** I$KREN x YM DR.DONOR - PARI (OFFICIAL VIDEO) */
  video: '96LwuOIixSs',
  youtube: 'https://www.youtube.com/@IskrenManekencheto',
  /** The album. */
  spotify: 'https://open.spotify.com/album/7iN6AcgCbRiB8MOuLwljxA',
  /**
   * The artist page, in whatever country the visitor is in: on 23 December 2026 the album
   * was not on Apple Music yet. Once it is, https://geo.music.apple.com/album/<number>.
   */
  appleMusic: 'https://geo.music.apple.com/artist/1603443598',
} as const;

export type Links = Record<keyof typeof LINKS, string>;

export const watchUrl = (id: string): string => `https://www.youtube.com/watch?v=${id}`;
