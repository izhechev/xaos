/**
 * One skeleton alphabet for the whole place: the stencils on the pillars, the
 * spray paint, the bay numbers and the entrance control are all drawn from it.
 * Single-stroke paths in a 100-unit cap height, y down, modelled on the
 * engineering lettering used on Eastern Bloc plant signage.
 */
export interface Glyph {
  readonly w: number;
  readonly d: string;
}

const g = (w: number, d: string): Glyph => ({ w, d });

export const GLYPHS: Readonly<Record<string, Glyph>> = {
  А: g(60, 'M0 100L30 0L60 100M11 66H49'),
  Б: g(58, 'M54 0H4V100H34Q58 100 58 72Q58 45 34 45H4'),
  В: g(58, 'M4 0V100H32Q58 100 58 73Q58 48 32 48H4M32 48Q53 48 53 24Q53 0 30 0H4'),
  Г: g(52, 'M4 100V0H52'),
  Д: g(68, 'M2 116V98H66V116M10 98Q20 62 20 0H55V98'),
  Е: g(52, 'M52 0H4V100H52M4 48H44'),
  Ж: g(80, 'M40 0V100M0 0L31 48L0 100M80 0L49 48L80 100M31 48H49'),
  З: g(56, 'M2 14Q10 0 28 0Q52 0 52 24Q52 47 26 47Q56 47 56 73Q56 100 28 100Q8 100 0 84'),
  И: g(60, 'M4 0V100L56 0V100'),
  Й: g(60, 'M4 0V100L56 0V100M18 -20Q30 -9 42 -20'),
  К: g(58, 'M4 0V100M54 0L6 54M19 41L58 100'),
  Л: g(58, 'M0 100Q16 88 17 0H54V100'),
  М: g(72, 'M4 100V0L36 60L68 0V100'),
  Н: g(60, 'M4 0V100M56 0V100M4 48H56'),
  О: g(60, 'M30 0Q58 0 58 50Q58 100 30 100Q2 100 2 50Q2 0 30 0Z'),
  П: g(60, 'M4 100V0H56V100'),
  Р: g(56, 'M4 100V0H30Q56 0 56 28Q56 56 30 56H4'),
  С: g(58, 'M56 24Q52 0 30 0Q2 0 2 50Q2 100 30 100Q52 100 56 76'),
  Т: g(58, 'M0 0H58M29 0V100'),
  У: g(58, 'M0 0L30 62M58 0L30 68Q20 100 2 98'),
  Х: g(60, 'M2 0L58 100M58 0L2 100'),
  Щ: g(88, 'M4 0V98H88V116M41 0V98M78 0V98'),
  Ъ: g(64, 'M0 0H16V100H40Q64 100 64 74Q64 48 40 48H16'),
  Я: g(58, 'M54 100V0H28Q2 0 2 27Q2 54 28 54H54M30 54L2 100'),
  B: g(58, 'M4 0V100H32Q58 100 58 73Q58 48 32 48H4M32 48Q53 48 53 24Q53 0 30 0H4'),
  C: g(58, 'M56 24Q52 0 30 0Q2 0 2 50Q2 100 30 100Q52 100 56 76'),
  D: g(60, 'M4 0V100H26Q58 100 58 50Q58 0 26 0H4'),
  E: g(50, 'M50 0H4V100H50M4 48H42'),
  F: g(50, 'M50 0H4V100M4 48H42'),
  G: g(58, 'M56 24Q52 0 30 0Q2 0 2 50Q2 100 30 100Q56 100 56 68V54H34'),
  H: g(60, 'M4 0V100M56 0V100M4 48H56'),
  I: g(8, 'M4 0V100'),
  J: g(48, 'M44 0V72Q44 100 22 100Q2 100 0 78'),
  K: g(58, 'M4 0V100M54 0L6 54M19 41L58 100'),
  L: g(50, 'M4 0V100H50'),
  M: g(72, 'M4 100V0L36 60L68 0V100'),
  P: g(56, 'M4 100V0H30Q56 0 56 28Q56 56 30 56H4'),
  Q: g(62, 'M30 0Q58 0 58 50Q58 100 30 100Q2 100 2 50Q2 0 30 0ZM38 76L61 106'),
  U: g(60, 'M4 0V62Q4 100 30 100Q56 100 56 62V0'),
  V: g(60, 'M0 0L30 100L60 0'),
  W: g(82, 'M0 0L20 100L41 32L62 100L82 0'),
  Y: g(60, 'M0 0L30 52L60 0M30 52V100'),
  Z: g(58, 'M2 0H54L2 100H56'),
  $: g(56, 'M53 20Q48 0 28 0Q4 0 4 24Q4 46 28 50Q55 54 55 77Q55 100 28 100Q6 100 1 79M28 -16V116'),
  N: g(62, 'M4 100V0L58 100V0'),
  T: g(58, 'M0 0H58M29 0V100'),
  R: g(58, 'M4 100V0H30Q55 0 55 27Q55 53 30 53H4M29 53L57 100'),
  X: g(60, 'M2 0L58 100M58 0L2 100'),
  A: g(62, 'M0 100L31 0L62 100M11 66H51'),
  O: g(60, 'M30 0Q58 0 58 50Q58 100 30 100Q2 100 2 50Q2 0 30 0Z'),
  S: g(56, 'M53 20Q48 0 28 0Q4 0 4 24Q4 46 28 50Q55 54 55 77Q55 100 28 100Q6 100 1 79'),
  '[': g(20, 'M20 -14H2V114H20'),
  ']': g(20, 'M0 -14H18V114H0'),
  '0': g(56, 'M28 0Q54 0 54 50Q54 100 28 100Q2 100 2 50Q2 0 28 0Z'),
  '1': g(30, 'M2 22L24 0V100'),
  '2': g(54, 'M2 24Q6 0 27 0Q52 0 52 27Q52 44 32 64L2 100H54'),
  '3': g(54, 'M2 14Q10 0 27 0Q50 0 50 24Q50 47 25 47Q54 47 54 73Q54 100 27 100Q8 100 0 84'),
  '4': g(58, 'M42 100V0L2 70H58'),
  '5': g(54, 'M50 0H8L4 46Q14 38 27 38Q53 38 53 69Q53 100 26 100Q8 100 0 86'),
  '6': g(56, 'M46 4Q4 20 3 68Q3 100 28 100Q53 100 53 71Q53 43 29 43Q8 43 3 68'),
  '7': g(52, 'M0 0H52L18 100'),
  '8': g(56, 'M28 0Q50 0 50 24Q50 47 28 47Q6 47 6 24Q6 0 28 0ZM28 47Q54 47 54 74Q54 100 28 100Q2 100 2 74Q2 47 28 47Z'),
  '9': g(56, 'M10 96Q52 80 53 32Q53 0 28 0Q3 0 3 29Q3 57 27 57Q48 57 53 32'),
  '-': g(40, 'M4 50H36'),
  '.': g(10, 'M5 90V100'),
  ',': g(12, 'M8 90L4 112'),
  '(': g(26, 'M24 -12Q2 16 2 50Q2 84 24 112'),
  ')': g(26, 'M2 -12Q24 16 24 50Q24 84 2 112'),
  // Small letters, only the ones somebody insisted on.
  e: g(46, 'M4 68H44Q44 38 24 38Q3 38 3 69Q3 100 25 100Q40 100 44 87'),
  i: g(8, 'M4 38V100M4 12V22'),
  m: g(76, 'M4 100V38M4 60Q8 38 24 38Q38 38 38 60V100M38 60Q42 38 57 38Q72 38 72 60V100'),
  r: g(34, 'M4 100V38M4 64Q9 38 32 39'),
  s: g(44, 'M41 50Q36 38 22 38Q4 38 4 53Q4 66 22 69Q42 72 42 85Q42 100 22 100Q5 100 1 88'),
  y: g(48, 'M2 38L24 96M46 38L24 96Q16 120 2 120'),
  '→': g(110, 'M0 50H106M74 18L108 50L74 82'),
  ' ': g(34, ''),
};

export interface SetLine {
  width: number;
  glyphs: { x: number; d: string }[];
}

/** Sets a line of text; tracking in units of 1/100 cap height. */
export function setLine(text: string, tracking = 26): SetLine {
  const glyphs: SetLine['glyphs'] = [];
  let x = 0;
  for (const ch of text) {
    const q = GLYPHS[ch];
    if (!q) throw new Error(`No glyph for "${ch}"`);
    if (q.d) glyphs.push({ x, d: q.d });
    x += q.w + tracking;
  }
  return { width: x - tracking, glyphs };
}
