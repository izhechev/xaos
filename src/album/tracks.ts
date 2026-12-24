/**
 * The album, in the order and the spelling it has on Spotify. Everything on it is by
 * I$KREN and O3ONE; the guests are whoever else is on a track.
 */
export interface Track {
  title: string;
  /** What stands in brackets after the title. */
  aside?: string;
  guests: readonly string[];
  /** Spotify's number for it. */
  id: string;
}

export const TRACKS: readonly Track[] = [
  { title: 'XAOS', guests: [], id: '1N4KxjZx2vUAtfY2o9jqP2' },
  { title: 'DOBUR KREDIT', aside: 'VRUSHTAI KESHA', guests: ['Secta'], id: '2CsHrW8oZecFZ4tPqoDhOK' },
  { title: 'FOR REAL', guests: ['DEVA'], id: '0cS2hZXTnuPYptrsvtkR1t' },
  { title: 'BRICKS', guests: ['kabybrayan', 'Yung Stoney'], id: '2eZjS3OhCHCm6lp76RgjtR' },
  { title: 'PARI', guests: ['Dr.Donor'], id: '0WAKZIlDbG5LM15OooIDmP' },
  { title: 'KREK', guests: ['Beetle1uice'], id: '6aSCG2g4xo1BYDU3IDdemU' },
  { title: '2 MIN FREESTYLE', aside: 'ROBOTA', guests: ['CEKO'], id: '4b453GH2m8EteG4cFvs1oA' },
  { title: 'KAT SE VIIM', guests: ['Dr.Donor', 'Makashi'], id: '2JtFx9Ln0kJIjUJ3mPC1iy' },
  { title: 'TESLA', guests: [], id: '01cEUR4gzGkl0zt7oWuKE8' },
  { title: 'misery.', guests: ['Adamn Killa'], id: '1bR4QypsFhxlOElLop9OkI' },
  { title: 'TEB', guests: [], id: '7fPohEsVAOa2LUCdjqv5gb' },
];

/** Who made it, and the day it came out. */
export const CREDIT = { by: ['I$KREN', 'O3ONE'], date: '18.12.2026' } as const;

export const trackUrl = (t: Track): string => `https://open.spotify.com/track/${t.id}`;

/** The way a person would say it. */
export function spoken(t: Track): string {
  const title = t.aside ? `${t.title} (${t.aside})` : t.title;
  const guests = t.guests.length > 1 ? `${t.guests.slice(0, -1).join(', ')} and ${t.guests[t.guests.length - 1]}` : t.guests[0];
  return guests ? `${title}, with ${guests}` : title;
}
