import type { HtmlTagDescriptor, Plugin } from 'vite';
import { CREDIT, spoken, TRACKS, trackUrl } from '../src/album/tracks.ts';
import { LINKS, watchUrl } from '../src/screening/links.ts';

/**
 * What the page says about itself to those who cannot see it: search engines, link
 * previews, and browsers without JavaScript. Written from the same list the wall is
 * painted from, so there is one place to change a track.
 */
const TITLE = `XAOS by ${CREDIT.by.join(' and ')}`;
const ABOUT = `XAOS, the album by ${CREDIT.by.join(' and ')}. ${TRACKS.length} tracks. Watch the video for Pari, listen on Spotify.`;
const [day, month, year] = CREDIT.date.split('.');

const escape = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

/**
 * site: the address the page will live at, from SITE_URL. Link previews only take full
 * addresses, so without it there is no picture in them.
 */
export function head(site: string | undefined): Plugin {
  const at = site ? new URL(site.endsWith('/') ? site : `${site}/`).href : undefined;
  const meta = (key: 'name' | 'property', name: string, content: string): HtmlTagDescriptor => ({ tag: 'meta', attrs: { [key]: name, content }, injectTo: 'head' });
  const tags: HtmlTagDescriptor[] = [
    meta('name', 'description', ABOUT),
    meta('property', 'og:type', 'website'),
    meta('property', 'og:title', TITLE),
    meta('property', 'og:description', ABOUT),
    meta('name', 'twitter:card', 'summary_large_image'),
  ];
  if (at) {
    tags.push(
      { tag: 'link', attrs: { rel: 'canonical', href: at }, injectTo: 'head' },
      meta('property', 'og:url', at),
      meta('property', 'og:image', `${at}preview.jpg`),
      meta('property', 'og:image:width', '1200'),
      meta('property', 'og:image:height', '630'),
      meta('property', 'og:image:alt', 'The word XAOS in liquid chrome, hanging in a dark concrete garage.'),
    );
  }
  const album = {
    '@context': 'https://schema.org',
    '@type': 'MusicAlbum',
    name: 'XAOS',
    byArtist: CREDIT.by.map((name) => ({ '@type': 'MusicGroup', name })),
    datePublished: `${year}-${month}-${day}`,
    numTracks: TRACKS.length,
    sameAs: LINKS.spotify,
    ...(at ? { url: at, image: `${at}preview.jpg` } : {}),
    track: TRACKS.map((t, i) => ({ '@type': 'MusicRecording', position: i + 1, name: t.aside ? `${t.title} (${t.aside})` : t.title, url: trackUrl(t) })),
  };
  tags.push({ tag: 'script', attrs: { type: 'application/ld+json' }, children: JSON.stringify(album).replace(/</g, '\\u003c'), injectTo: 'head' });

  const link = (href: string, text: string): string => `<a href="${escape(href)}">${escape(text)}</a>`;
  const plain = `<style>
        noscript { display: block; padding: 12vh 8vw; font: 17px/2 "Helvetica Neue", Arial, sans-serif; letter-spacing: 0.06em; color: #dee6e0; }
        noscript a { color: inherit; }
      </style>
      <h1>XAOS</h1>
      <p>${escape(CREDIT.by.join(', '))}. ${CREDIT.date}</p>
      <p>${link(watchUrl(LINKS.video), 'Pari, the official video')}</p>
      <ol>${TRACKS.map((t) => `<li>${link(trackUrl(t), spoken(t))}</li>`).join('')}</ol>
      <p>${link(LINKS.youtube, 'YouTube')}, ${link(LINKS.spotify, 'Spotify')}, ${link(LINKS.appleMusic, 'Apple Music')}</p>`;
  tags.push({ tag: 'noscript', children: plain, injectTo: 'body' });

  return {
    name: 'xaos-head',
    transformIndexHtml: (html) => ({ html: html.replace('<title>XAOS</title>', `<title>${escape(TITLE)}</title>`), tags }),
  };
}
