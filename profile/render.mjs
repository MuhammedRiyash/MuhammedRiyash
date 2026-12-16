// Draws every profile card in light and dark into profile/cards/, then writes README.md and profile/preview.html.
// Cards are plain SVG with CSS keyframes only: GitHub shows README images without JavaScript.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import sharp from 'sharp';
import * as simpleIcons from 'simple-icons';
import subsetFont from 'subset-font';

const HERE = new URL('./', import.meta.url);
const ROOT = new URL('../', HERE);
const CARDS = new URL('cards/', HERE);
const require = createRequire(import.meta.url);
const config = JSON.parse(await readFile(new URL('config.json', HERE), 'utf8'));

// ---------- data ----------
const dataFile = new URL('data/github.json', HERE);
const sample = !existsSync(dataFile);
const data = sample ? sampleData() : JSON.parse(await readFile(dataFile, 'utf8'));
if (sample) console.log('No profile/data/github.json: rendering with sample data.');

function sampleData() {
  const rnd = rng('sample');
  const today = new Date();
  const end = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const calendar = [];
  for (let i = 364; i >= 0; i--) {
    const r = rnd();
    const level = r < 0.45 ? 0 : r < 0.7 ? 1 : r < 0.85 ? 2 : r < 0.95 ? 3 : 4;
    calendar.push({ date: new Date(end - i * 864e5).toISOString().slice(0, 10), count: level * 3, level });
  }
  for (let i = 200; i < 214; i++) calendar[i].level ||= 2, (calendar[i].count ||= 6);
  return {
    sample: true,
    totals: { commits: 1240, prs: 86, issues: 23, stars: 64, repos: 23 },
    contributions: {
      total: calendar.reduce((s, d) => s + d.count, 0),
      calendar,
      current: { length: 3, start: calendar[362].date, end: calendar[364].date },
      longest: { length: 14, start: calendar[200].date, end: calendar[213].date },
    },
    languages: [
      { name: 'TypeScript', size: 52, color: '#3178c6' },
      { name: 'JavaScript', size: 21, color: '#f1e05a' },
      { name: 'PHP', size: 12, color: '#4F5D95' },
      { name: 'Astro', size: 8, color: '#ff5a03' },
      { name: 'Python', size: 4, color: '#3572A5' },
      { name: 'Shell', size: 3, color: '#89e051' },
    ],
  };
}

// ---------- themes ----------
const THEMES = {
  light: {
    name: 'light',
    card: '#FBF3EC', border: '#EAD3CC', text: '#1E0B0C', muted: '#7A5E5A', tile: '#F6E7E0',
    ramp: ['#F1E2DD', '#F7C6BF', '#F08A80', '#E1141A', '#9A0B10'],
    accent: '#E1141A', glow: '#FFFFFF',
  },
  dark: {
    name: 'dark',
    card: '#140A0B', border: '#2E1A1C', text: '#FBF3EC', muted: '#A98F8B', tile: '#1D0F10',
    ramp: ['#24100F', '#5A0D12', '#9A1218', '#E1141A', '#FF5A5E'],
    accent: '#FF5A5E', glow: '#FFE3E0',
  },
};

// ---------- small helpers ----------
function rng(seed) {
  let h = 0;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 2654435761) >>> 0;
  return () => {
    h = (h + 0x6d2b79f5) >>> 0;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const r1 = (n) => Math.round(n * 10) / 10;
const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const toHex = (rgb) => '#' + rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase();
const mix = (a, b, t) => toHex(hex(a).map((v, i) => v + (hex(b)[i] - v) * t));
/** Colour at a fractional position 0..4 along the theme's five-stop square ramp. */
function rampAt(theme, pos) {
  const p = Math.max(0, Math.min(4, pos));
  const i = Math.min(3, Math.floor(p));
  return mix(theme.ramp[i], theme.ramp[i + 1], p - i);
}
function luminance(c) {
  const [r, g, b] = hex(c).map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};
const CW = 0.6; // JetBrains Mono advance width, in em
const textWidth = (s, size) => [...s].length * size * CW;
const shortHash = (s) => createHash('sha1').update(s).digest('hex').slice(0, 7);
const fmtDay = (d, year = false) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(year && { year: 'numeric' }), timeZone: 'UTC' });
function wrap(text, max) {
  const lines = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    if (line && (line + ' ' + word).length > max) lines.push(line), (line = word);
    else line = line ? line + ' ' + word : word;
  }
  if (line) lines.push(line);
  return lines;
}

// ---------- fonts ----------
const fontDir = require.resolve('@fontsource/jetbrains-mono/package.json').replace(/package\.json$/, 'files/');
const FONTS = {
  400: await readFile(fontDir + 'jetbrains-mono-latin-400-normal.woff2'),
  700: await readFile(fontDir + 'jetbrains-mono-latin-700-normal.woff2'),
};

// ---------- icons ----------
const ICONS = new Map(Object.values(simpleIcons).filter((i) => i && i.slug).map((i) => [i.slug, i]));
// Line icons (24x24) for logos simple-icons does not ship.
const LINE_ICONS = {
  playwright: { color: '#2EAD33', d: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM10 8.5v7l6-3.5z' },
  linkedin: { color: '#0A66C2', d: 'M6 3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3zM8 10.5V17M8 7.4v.2M12 17v-6.5M12 13c0-1.7 1.1-2.6 2.5-2.6S17 11.3 17 13v4' },
  globe: { color: null, d: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM3 12h18M12 3c-2.6 2.7-3.8 5.7-3.8 9s1.2 6.3 3.8 9M12 3c2.6 2.7 3.8 5.7 3.8 9s-1.2 6.3-3.8 9' },
  mail: { color: null, d: 'M4 6h16v12H4zM4 7l8 6l8-6' },
  box: { color: null, d: 'M5 5h14v14H5z' },
};
/** An icon drawn into a size x size box at (x, y). Brand colours too close to the background fall back to the text colour. */
function icon(slug, x, y, size, theme, bg) {
  const fix = (c) => (c && contrast(c, bg) >= 1.6 ? c : theme.text);
  const si = ICONS.get(slug);
  const s = r1(size / 24);
  if (si) return `<g transform="translate(${r1(x)} ${r1(y)}) scale(${s})"><path d="${si.path}" fill="${fix('#' + si.hex)}"/></g>`;
  const li = LINE_ICONS[slug] ?? LINE_ICONS.box;
  return `<g transform="translate(${r1(x)} ${r1(y)}) scale(${s})" fill="none" stroke="${fix(li.color ?? theme.accent)}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${li.d}"/></g>`;
}

// ---------- 5x7 pixel font for the header name ----------
const GLYPHS = {
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
  C: ['.###.', '#...#', '#....', '#....', '#....', '#...#', '.###.'],
  D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
  F: ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
  G: ['.###.', '#...#', '#....', '#.###', '#...#', '#...#', '.####'],
  H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  I: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '#####'],
  J: ['..###', '...#.', '...#.', '...#.', '...#.', '#..#.', '.##..'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'],
  L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'],
  N: ['#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#', '#...#'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  Q: ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
  T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  V: ['#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
  W: ['#...#', '#...#', '#...#', '#.#.#', '#.#.#', '##.##', '#...#'],
  X: ['#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#'],
  Y: ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..'],
  Z: ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
  0: ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'],
  1: ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  2: ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'],
  3: ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  4: ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'],
  5: ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  6: ['.###.', '#....', '#....', '####.', '#...#', '#...#', '.###.'],
  7: ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
  8: ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
  9: ['.###.', '#...#', '#...#', '.####', '....#', '....#', '.###.'],
  ' ': ['...', '...', '...', '...', '...', '...', '...'],
  '-': ['.....', '.....', '.....', '.###.', '.....', '.....', '.....'],
  '.': ['..', '..', '..', '..', '..', '##', '##'],
};

// ---------- card builder ----------
const EASE = 'cubic-bezier(.2,.8,.2,1)';
class Card {
  constructor(theme, { w, h, T, title }) {
    Object.assign(this, { theme, w, h, T, title });
    this.hold = T - 1.8; // everything is built and readable until here, then clears
    this.body = [];
    this.css = [];
    this.chars = new Set();
    this.delays = new Set();
  }
  add(...parts) {
    this.body.push(...parts);
    return this;
  }
  text(x, y, str, { size = 14, weight = 400, fill = this.theme.text, anchor, cls, extra = '' } = {}) {
    for (const ch of String(str)) this.chars.add(ch);
    return (
      `<text x="${r1(x)}" y="${r1(y)}" font-size="${size}"${weight !== 400 ? ` font-weight="${weight}"` : ''} fill="${fill}"` +
      `${anchor ? ` text-anchor="${anchor}"` : ''}${cls ? ` class="${cls}"` : ''}${extra}>${esc(str)}</text>`
    );
  }
  /** Class giving an element a ripple delay, quantised to 20 ms so cards stay small. */
  d(sec) {
    const k = Math.max(0, Math.round(sec * 50));
    this.delays.add(k);
    return `d${k}`;
  }
  /** Keyframes: hidden (`from`) until `start`, built (`to`) by start+dur, held until `end`, cleared by end+out. */
  life(name, { start = 0, dur = 0.4, end = this.hold, out = 0.4, from = 'opacity:0', to = 'opacity:1', ease = EASE } = {}) {
    const p = (s) => `${Math.min(100, (s / this.T) * 100).toFixed(2)}%`;
    this.css.push(
      `@keyframes ${name}{0%,${p(start)}{${from}}${p(start + dur)},${p(end)}{${to}}${p(end + out)},100%{${from}}}`,
      `.${name}{animation:${name} ${this.T}s ${ease} infinite both}`,
    );
    return name;
  }
  /** The accent square, bold title and muted command that open most cards. */
  heading(title, sub, { x = 40, y = 44 } = {}) {
    const t = this.theme;
    this.life('hd', { start: 0, dur: 0.35, from: 'opacity:0;transform:scale(0)', to: 'opacity:1;transform:none' });
    this.life('ht', { start: 0.1, dur: 0.4, from: 'opacity:0;transform:translateX(-6px)', to: 'opacity:1;transform:none' });
    return this.add(
      `<rect x="${x}" y="${y - 11}" width="11" height="11" rx="2.5" fill="${t.accent}" class="a hd"/>`,
      `<g class="a ht">${this.text(x + 21, y, title, { size: 15, weight: 700 })}${
        sub ? this.text(x + 21 + textWidth(title, 15) + 14, y, sub, { size: 13, fill: t.muted }) : ''
      }</g>`,
    );
  }
  sampleBadge() {
    if (!sample) return this;
    const t = this.theme;
    const label = 'Sample data';
    const w = textWidth(label, 11) + 20;
    return this.add(
      `<rect x="${this.w - w - 20}" y="22" width="${w}" height="22" rx="11" fill="${t.tile}" stroke="${t.border}"/>`,
      this.text(this.w - w / 2 - 20, 37, label, { size: 11, fill: t.muted, anchor: 'middle' }),
    );
  }
  async svg() {
    const t = this.theme;
    const chars = [...this.chars].join('') || ' ';
    const [regular, bold] = await Promise.all(
      [400, 700].map((wt) => subsetFont(FONTS[wt], chars, { targetFormat: 'woff2' }).then((b) => b.toString('base64'))),
    );
    const delays = [...this.delays].sort((a, b) => a - b).map((k) => `.d${k}{animation-delay:${(k / 50).toFixed(2)}s}`);
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${this.w}" height="${this.h}" viewBox="0 0 ${this.w} ${this.h}" role="img" aria-labelledby="title">` +
      `<title id="title">${esc(this.title)}</title>` +
      `<style>` +
      `@font-face{font-family:JBM;font-weight:400;src:url(data:font/woff2;base64,${regular}) format("woff2")}` +
      `@font-face{font-family:JBM;font-weight:700;src:url(data:font/woff2;base64,${bold}) format("woff2")}` +
      `text{font-family:JBM,ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre}` +
      `.a{transform-box:fill-box;transform-origin:center}` +
      this.css.join('') +
      delays.join('') +
      `@media (prefers-reduced-motion:reduce){*{animation:none!important}}` +
      `</style>` +
      `<rect x="0.5" y="0.5" width="${this.w - 1}" height="${this.h - 1}" rx="14" fill="${t.card}" stroke="${t.border}"/>` +
      this.body.join('') +
      `</svg>`
    );
  }
}

// ---------- photo ----------
/** The photo as a 40x40 grid: null for background, otherwise brightness 0..1 normalised across the face. */
async function photoGrid(N = 40) {
  const S = 4;
  const R = N * S;
  const { left, top, size } = config.photo.crop;
  const crop = () => sharp(new URL(config.photo.file, HERE).pathname).extract({ left, top, width: size, height: size }).resize(R, R);
  const raw = await crop().removeAlpha().raw().toBuffer();
  // Brightness comes from a locally contrast-enhanced copy so eyes, brows and beard survive 40x40.
  const grey = await crop().greyscale().clahe({ width: 24, height: 24, maxSlope: 4 }).raw().toBuffer();
  const at = (x, y) => (y * R + x) * 3;
  // Background colour: median of the top edge and the upper side edges.
  const edge = [];
  for (let x = 0; x < R; x++) edge.push(at(x, 0));
  for (let y = 0; y < R * 0.55; y++) edge.push(at(0, y), at(R - 1, y));
  const bg = [0, 1, 2].map((c) => edge.map((i) => raw[i + c]).sort((a, b) => a - b)[edge.length >> 1]);
  const dist = (i) => Math.hypot(raw[i] - bg[0], raw[i + 1] - bg[1], raw[i + 2] - bg[2]);
  // Flood fill the plain background in from the borders.
  const isBg = new Uint8Array(R * R);
  const queue = [];
  const seed = (x, y) => {
    const k = y * R + x;
    if (!isBg[k] && dist(k * 3) < 34) (isBg[k] = 1), queue.push(k);
  };
  for (let i = 0; i < R; i++) seed(i, 0), seed(0, i), seed(R - 1, i), seed(i, R - 1);
  while (queue.length) {
    const k = queue.pop();
    const x = k % R;
    const y = (k / R) | 0;
    if (x > 0) seed(x - 1, y);
    if (x < R - 1) seed(x + 1, y);
    if (y > 0) seed(x, y - 1);
    if (y < R - 1) seed(x, y + 1);
  }
  const cells = [];
  for (let cy = 0; cy < N; cy++)
    for (let cx = 0; cx < N; cx++) {
      let n = 0, lum = 0;
      for (let y = cy * S; y < cy * S + S; y++)
        for (let x = cx * S; x < cx * S + S; x++) {
          if (isBg[y * R + x]) continue;
          lum += grey[y * R + x];
          n++;
        }
      cells.push(n > (S * S) / 2 ? lum / n : null);
    }
  // Mostly histogram-equalised so all seven shades get used and features read, with some linear tone kept.
  const lums = cells.filter((v) => v !== null).sort((a, b) => a - b);
  const lo = lums[Math.floor(lums.length * 0.03)];
  const hi = lums[Math.floor(lums.length * 0.97)];
  const rank = (v) => {
    let a = 0, b = lums.length;
    while (a < b) {
      const m = (a + b) >> 1;
      if (lums[m] < v) a = m + 1;
      else b = m;
    }
    return a / (lums.length - 1);
  };
  return cells.map((v) => (v === null ? null : 0.7 * rank(v) + 0.3 * Math.max(0, Math.min(1, (v - lo) / (hi - lo)))));
}
const PHOTO = await photoGrid();

// ---------- cards ----------
function header(theme) {
  const t = theme;
  const c = new Card(t, { w: 1280, h: 420, T: 12, title: `${config.fullName}: ${config.role}. ${config.location}.` });
  // Photo: 40x40 squares in 7 shades; dark mode maps light pixels to bright squares, light mode the reverse.
  const N = 40, P = 8.5, Q = 7, X0 = 40, Y0 = 40;
  const shades = Array.from({ length: 7 }, (_, k) => rampAt(t, 0.9 + (k / 6) * 3.1));
  c.css.push(shades.map((s, k) => `.s${k + 1}{fill:${s}}`).join(''));
  c.life('px', { start: 0, dur: 0.3, from: 'opacity:0;transform:scale(0)', to: 'opacity:1;transform:none' });
  const photo = [];
  PHOTO.forEach((v, i) => {
    if (v === null) return;
    const col = i % N, row = (i / N) | 0;
    const level = 1 + Math.round((t.name === 'dark' ? v : 1 - v) * 6);
    photo.push(`<rect x="${r1(X0 + col * P)}" y="${r1(Y0 + row * P)}" width="${Q}" height="${Q}" rx="1.5" class="a px s${level} ${c.d((row + col) * 0.012)}"/>`);
  });
  c.add(
    `<defs><pattern id="pg" x="${X0}" y="${Y0}" width="${P}" height="${P}" patternUnits="userSpaceOnUse"><rect width="${Q}" height="${Q}" rx="1.5" fill="${t.ramp[0]}"/></pattern></defs>`,
    `<rect x="${X0}" y="${Y0}" width="${N * P}" height="${N * P}" fill="url(#pg)"/>`,
    ...photo,
  );

  // Name: a random contribution graph whose squares then spell the name.
  // Glyphs are 5 columns wide except punctuation and spaces; one empty column between glyphs.
  const glyphs = [...config.shortName.toUpperCase().slice(0, 10)].map((ch) => GLYPHS[ch] ?? GLYPHS[' ']);
  const padX = 2, padY = 2;
  const cols = glyphs.reduce((w, g) => w + g[0].length + 1, -1) + padX * 2;
  const rows = 7 + padY * 2;
  const NX = 420, avail = 820;
  const np = Math.min(22, Math.floor(avail / cols));
  const nq = Math.round(np * 0.78);
  // Centre the name, role and location block beside the 340px photo.
  const NY = Math.round(40 + Math.max(0, 340 - (rows * np + 78)) / 2);
  const on = new Set();
  let gx0 = padX;
  for (const g of glyphs) {
    g.forEach((line, gy) => [...line].forEach((px, gx) => px === '#' && on.add(`${gx0 + gx},${padY + gy}`)));
    gx0 += g[0].length + 1;
  }
  const rnd = rng(config.username);
  const lit = 1.4; // name starts lighting up here, column by column
  c.life('gr', { start: 0, dur: 0.25, end: lit, out: 0.3, from: 'opacity:0;transform:scale(.2)', to: 'opacity:1;transform:none' });
  c.life('nm', { start: lit, dur: 0.35, from: 'opacity:0;transform:scale(.3)', to: 'opacity:1;transform:none' });
  const graph = [], lettersOn = [], clip = [];
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      const px = r1(NX + x * np), py = r1(NY + y * np);
      const r = rnd();
      const level = r < 0.5 ? 0 : r < 0.72 ? 1 : r < 0.86 ? 2 : r < 0.95 ? 3 : 4;
      const rect = (fill, cls) => `<rect x="${px}" y="${py}" width="${nq}" height="${nq}" rx="2.5" fill="${fill}" class="a ${cls} ${c.d(x * 0.03)}"/>`;
      if (level) graph.push(rect(t.ramp[level], 'gr').replace('class="a', 'opacity="0" class="a'));
      if (on.has(`${x},${y}`)) {
        lettersOn.push(rect(t.ramp[4], 'nm'));
        clip.push(`<rect x="${px}" y="${py}" width="${nq}" height="${nq}" rx="2.5"/>`);
      }
    }
  const gw = cols * np, gh = rows * np;
  c.css.push(
    `@keyframes sw{0%,${((2.3 / c.T) * 100).toFixed(2)}%{transform:translateX(0);opacity:1}${((3.5 / c.T) * 100).toFixed(2)}%{transform:translateX(${r1(gw + 240)}px);opacity:1}${((3.51 / c.T) * 100).toFixed(2)}%,100%{transform:translateX(${r1(gw + 240)}px);opacity:0}}`,
    `.sw{opacity:0;animation:sw ${c.T}s ease-in-out infinite both}`,
  );
  c.add(
    `<defs><pattern id="ng" x="${NX}" y="${NY}" width="${np}" height="${np}" patternUnits="userSpaceOnUse"><rect width="${nq}" height="${nq}" rx="2.5" fill="${t.ramp[0]}"/></pattern>` +
      `<linearGradient id="lg" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="${t.glow}" stop-opacity="0"/><stop offset=".5" stop-color="${t.glow}" stop-opacity=".75"/><stop offset="1" stop-color="${t.glow}" stop-opacity="0"/></linearGradient>` +
      `<clipPath id="nc">${clip.join('')}</clipPath></defs>`,
    `<rect x="${NX}" y="${NY}" width="${gw}" height="${gh}" fill="url(#ng)"/>`,
    ...graph,
    ...lettersOn,
    `<g clip-path="url(#nc)"><rect x="${NX - 160}" y="${NY}" width="140" height="${gh}" fill="url(#lg)" class="sw"/></g>`,
  );

  // Role and location.
  const ry = NY + gh + 46;
  const rs = Math.min(22, Math.floor(avail / (config.role.length * CW)));
  c.life('rl', { start: 2.0, dur: 0.5, from: 'opacity:0;transform:translateY(8px)', to: 'opacity:1;transform:none' });
  c.life('lc', { start: 2.3, dur: 0.5, from: 'opacity:0;transform:translateY(8px)', to: 'opacity:1;transform:none' });
  c.add(
    `<g class="a rl">${c.text(NX, ry, config.role, { size: rs, weight: 700 })}</g>`,
    `<g class="a lc"><rect x="${NX}" y="${ry + 22}" width="10" height="10" rx="2" fill="${t.accent}"/>${c.text(NX + 20, ry + 32, config.location, { size: 15, fill: t.muted })}</g>`,
  );
  return c;
}

function about(theme) {
  const t = theme;
  const items = config.about;
  const RH = 38, Y0 = 92;
  const c = new Card(t, {
    w: 1280,
    h: Y0 + items.length * RH + 14,
    T: 12,
    title: `About, as a git log: ${items.map((i) => `${i.message} (${i.date})`).join('; ')}`,
  });
  c.heading('about', 'git log --graph');
  const lx = 52, step = 0.32, s0 = 0.4;
  const firstY = Y0 - 5, lastY = Y0 + (items.length - 1) * RH - 5;
  c.life('ln', { start: s0, dur: step * (items.length - 1), from: 'transform:scaleY(0)', to: 'transform:none', ease: 'linear' });
  c.css.push('.ln{transform-origin:50% 0}');
  c.add(`<rect x="${lx - 1}" y="${firstY}" width="2" height="${lastY - firstY}" fill="${t.accent}" class="a ln"/>`);
  items.forEach((it, i) => {
    const y = Y0 + i * RH;
    const cls = c.life(`r${i}`, { start: s0 + i * step, dur: 0.4, from: 'opacity:0;transform:translateX(-10px)', to: 'opacity:1;transform:none' });
    const node =
      i === 0
        ? `<rect x="${lx - 6}" y="${y - 11}" width="12" height="12" rx="3" fill="${t.card}" stroke="${t.accent}" stroke-width="2"/>`
        : `<rect x="${lx - 6}" y="${y - 11}" width="12" height="12" rx="3" fill="${t.accent}"/>`;
    const hash = shortHash(it.message + it.date);
    let x = 80;
    let row = node + c.text(x, y, hash, { size: 14, fill: t.muted });
    x += textWidth(hash, 14) + 14;
    if (i === 0) {
      const head = '(HEAD -> main)';
      row += c.text(x, y, head, { size: 14, weight: 700, fill: t.accent });
      x += textWidth(head, 14) + 12;
    }
    row += c.text(x, y, it.message, { size: 14 }) + c.text(1240, y, it.date, { size: 13, fill: t.muted, anchor: 'end' });
    c.add(`<g class="a ${cls}">${row}</g>`);
  });
  return c;
}

function stack(theme) {
  const t = theme;
  const tools = config.stack.slice(0, 16);
  const TS = 120, G = 14, PER = 8;
  const rows = Math.ceil(tools.length / PER);
  const c = new Card(t, { w: 1280, h: 76 + rows * (TS + G) + 20, T: 11, title: `Stack: ${tools.map((s) => s.name).join(', ')}` });
  c.heading('stack', `ls ~/stack | wc -l  ${tools.length}`);
  c.life('fl', { start: 0.3, dur: 0.45, from: 'opacity:0;transform:scaleX(0)', to: 'opacity:1;transform:none' });
  const x0 = (1280 - (PER * TS + (PER - 1) * G)) / 2;
  tools.forEach((tool, i) => {
    const col = i % PER, row = (i / PER) | 0;
    const x = x0 + col * (TS + G), y = 76 + row * (TS + G);
    c.add(
      `<g transform="translate(${r1(x)} ${y})"><g class="a fl ${c.d(i * 0.09)}">` +
        `<rect width="${TS}" height="${TS}" rx="14" fill="${t.tile}" stroke="${t.border}"/>` +
        icon(tool.icon, (TS - 46) / 2, 22, 46, t, t.tile) +
        c.text(TS / 2, 97, tool.name, { size: 13, anchor: 'middle' }) +
        `</g></g>`,
    );
  });
  return c;
}

function stats(theme) {
  const t = theme;
  const tot = data.totals;
  const items = [
    ['commits', tot.commits],
    ['PRs', tot.prs],
    ['issues', tot.issues],
    ['stars', tot.stars],
    ['repos', tot.repos],
  ];
  const c = new Card(t, { w: 630, h: 360, T: 12, title: `GitHub stats: ${items.map(([k, v]) => `${v} ${k}`).join(', ')}` });
  c.heading('stats', 'git shortlog -sn').sampleBadge();
  const MAX = 7, B = 20, BG = 4, BW = 3, base = 296;
  const top = Math.log10(Math.max(...items.map(([, v]) => v)) + 1) || 1;
  c.life('bk', { start: 0.2, dur: 0.45, from: 'opacity:0;transform:translateY(-70px)', to: 'opacity:1;transform:none' });
  const colW = 550 / items.length;
  items.forEach(([label, value], i) => {
    const levels = value > 0 ? Math.max(1, Math.round((Math.log10(value + 1) / top) * MAX)) : 0;
    const tw = BW * B + (BW - 1) * BG;
    const tx = 40 + i * colW + (colW - tw) / 2;
    for (let lv = 0; lv < Math.max(levels, 1); lv++)
      for (let b = 0; b < BW; b++) {
        const fill = levels ? rampAt(t, 1.6 + (lv / (MAX - 1)) * 2.4) : t.ramp[0];
        const delay = i * 0.18 + lv * 0.09 + b * 0.03;
        c.add(`<rect x="${r1(tx + b * (B + BG))}" y="${base - (lv + 1) * (B + BG) + BG}" width="${B}" height="${B}" rx="3" fill="${fill}" class="a bk ${c.d(delay)}"/>`);
      }
    const ny = base - Math.max(levels, 1) * (B + BG) - 10;
    const nc = c.life(`n${i}`, { start: 0.6 + i * 0.18 + levels * 0.09, dur: 0.35, from: 'opacity:0;transform:translateY(6px)', to: 'opacity:1;transform:none' });
    c.add(
      `<g class="a ${nc}">${c.text(tx + tw / 2, ny, value.toLocaleString('en-US'), { size: 20, weight: 700, anchor: 'middle' })}</g>`,
      c.text(tx + tw / 2, base + 26, label, { size: 13, fill: t.muted, anchor: 'middle' }),
    );
  });
  c.add(c.text(590, 340, 'log scale', { size: 11, fill: t.muted, anchor: 'end' }));
  return c;
}

function languages(theme) {
  const t = theme;
  const hide = new Set(config.hideLanguages ?? []);
  const langs = data.languages.filter((l) => !hide.has(l.name));
  const total = langs.reduce((s, l) => s + l.size, 0) || 1;
  const TOP = 5;
  let rows = langs.slice(0, TOP).map((l) => ({ name: l.name, share: (l.size / total) * 100 }));
  const rest = langs.slice(TOP).reduce((s, l) => s + l.size, 0);
  if (rest) rows.push({ name: 'Other', share: (rest / total) * 100 });
  // Largest remainder so the squares add up to exactly 100.
  rows.forEach((r) => (r.pct = Math.floor(r.share)));
  let left = 100 - rows.reduce((s, r) => s + r.pct, 0);
  [...rows].sort((a, b) => (b.share % 1) - (a.share % 1)).forEach((r) => left-- > 0 && r.pct++);
  rows = rows.filter((r) => r.pct > 0);
  const positions = [4, 3, 2.25, 1.6, 1.15];
  rows.forEach((r, i) => (r.color = r.name === 'Other' ? mix(t.muted, t.card, 0.45) : rampAt(t, positions[i])));
  const c = new Card(t, { w: 630, h: 360, T: 12, title: `Languages: ${rows.map((r) => `${r.name} ${r.pct}%`).join(', ')}` });
  c.heading('languages', '1 square = 1%').sampleBadge();
  const P = 23, Q = 19, X0 = 40, Y0 = 82, step = 0.022, s0 = 0.3;
  c.life('sq', { start: s0, dur: 0.3, from: 'opacity:0;transform:scale(0)', to: 'opacity:1;transform:none' });
  c.add(
    `<defs><pattern id="lgp" x="${X0}" y="${Y0}" width="${P}" height="${P}" patternUnits="userSpaceOnUse"><rect width="${Q}" height="${Q}" rx="3" fill="${t.ramp[0]}"/></pattern></defs>`,
    `<rect x="${X0}" y="${Y0}" width="${10 * P}" height="${10 * P}" fill="url(#lgp)"/>`,
  );
  let k = 0;
  rows.forEach((r, ri) => {
    const first = k;
    for (let n = 0; n < r.pct; n++, k++) {
      const col = k % 10, row = (k / 10) | 0;
      c.add(`<rect x="${X0 + col * P}" y="${Y0 + row * P}" width="${Q}" height="${Q}" rx="3" fill="${r.color}" class="a sq ${c.d(k * step)}"/>`);
    }
    const ly = Y0 + 14 + ri * 36;
    const cls = c.life(`lg${ri}`, { start: s0 + first * step, dur: 0.4, from: 'opacity:0;transform:translateX(-8px)', to: 'opacity:1;transform:none' });
    c.add(
      `<g class="a ${cls}"><rect x="300" y="${ly - 11}" width="13" height="13" rx="3" fill="${r.color}"/>` +
        c.text(324, ly, r.name, { size: 14 }) +
        c.text(590, ly, `${r.pct}%`, { size: 14, weight: 700, anchor: 'end' }) +
        `</g>`,
    );
  });
  return c;
}

function streak(theme) {
  const t = theme;
  const { calendar, total, current, longest } = data.contributions;
  const P = 15, Q = 12, X0 = 76, Y0 = 92;
  const offset = new Date(`${calendar[0].date}T00:00:00Z`).getUTCDay();
  const fmtRange = (s) => (s.length ? `${fmtDay(s.start)} - ${fmtDay(s.end, true)}` : 'no streak yet');
  const days = (n) => `${n} day${n === 1 ? '' : 's'}`;
  const c = new Card(t, {
    w: 1280,
    h: 262,
    T: 14,
    title: `${total} contributions in the last year. Longest streak ${days(longest.length)} (${fmtRange(longest)}). Current streak ${days(current.length)}.`,
  });
  c.heading('streak', "git log --since='1 year ago'").sampleBadge();
  c.life('cd', { start: 0.2, dur: 0.3, from: 'opacity:0;transform:scale(0)', to: 'opacity:1;transform:none' });
  // Month labels, weekday labels and the graph.
  let lastMonth = -1;
  calendar.forEach((d, i) => {
    const col = ((i + offset) / 7) | 0;
    const month = Number(d.date.slice(5, 7));
    if (month !== lastMonth && (i + offset) % 7 === 0 && col < 51) {
      c.add(c.text(X0 + col * P, Y0 - 8, new Date(`${d.date}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }), { size: 11, fill: t.muted }));
      lastMonth = month;
    }
  });
  [['Mon', 1], ['Wed', 3], ['Fri', 5]].forEach(([l, r]) => c.add(c.text(40, Y0 + r * P + 10, l, { size: 11, fill: t.muted })));
  const inStreak = (d) => longest.length && d >= longest.start && d <= longest.end;
  const sOn = 1.6;
  const per = Math.min(0.14, 3 / Math.max(1, longest.length));
  c.life('st', { start: sOn, dur: 0.35, from: 'opacity:0;transform:scale(1.8)', to: 'opacity:1;transform:none' });
  let si = 0;
  const lights = [];
  calendar.forEach((d, i) => {
    const col = ((i + offset) / 7) | 0, row = (i + offset) % 7;
    const x = X0 + col * P, y = Y0 + row * P;
    c.add(`<rect x="${x}" y="${y}" width="${Q}" height="${Q}" rx="2.5" fill="${t.ramp[d.level]}" class="a cd ${c.d(col * 0.02)}"/>`);
    if (inStreak(d.date))
      lights.push(`<rect x="${x - 1}" y="${y - 1}" width="${Q + 2}" height="${Q + 2}" rx="3" fill="${t.accent}" stroke="${t.text}" stroke-width="1.5" class="a st ${c.d(si++ * per)}"/>`);
  });
  c.add(...lights);
  // Legend.
  const ly = Y0 + 7 * P + 22;
  c.add(c.text(X0, ly, 'Less', { size: 11, fill: t.muted }));
  t.ramp.forEach((col, i) => c.add(`<rect x="${X0 + 38 + i * P}" y="${ly - 10}" width="${Q}" height="${Q}" rx="2.5" fill="${col}"/>`));
  c.add(c.text(X0 + 44 + 5 * P, ly, 'More', { size: 11, fill: t.muted }));
  c.add(`<rect x="${X0 + 100 + 5 * P}" y="${ly - 11}" width="${Q + 2}" height="${Q + 2}" rx="3" fill="${t.accent}" stroke="${t.text}" stroke-width="1.5"/>`, c.text(X0 + 122 + 5 * P, ly, 'longest streak', { size: 11, fill: t.muted }));
  // Numbers beside the graph.
  const SX = 940;
  const stat = (i, value, label, sub, start) => {
    const y = 92 + i * 54;
    const cls = c.life(`sv${i}`, { start, dur: 0.45, from: 'opacity:0;transform:translateY(8px)', to: 'opacity:1;transform:none' });
    c.add(
      `<g class="a ${cls}">` +
        `<rect x="${SX}" y="${y - 14}" width="4" height="40" rx="2" fill="${i === 1 ? t.accent : t.border}"/>` +
        c.text(SX + 18, y + 4, value, { size: 22, weight: 700 }) +
        c.text(SX + 18 + textWidth(value, 22) + 12, y + 3, label, { size: 13 }) +
        c.text(SX + 18, y + 23, sub, { size: 11, fill: t.muted }) +
        `</g>`,
    );
  };
  stat(0, total.toLocaleString('en-US'), 'contributions', `${fmtDay(calendar[0].date, true)} - ${fmtDay(calendar.at(-1).date, true)}`, 0.8);
  stat(1, days(longest.length), 'longest streak', fmtRange(longest), sOn);
  stat(2, days(current.length), 'current streak', current.length ? fmtRange(current) : 'starts with the next commit', sOn + 0.4);
  return c;
}

function projectsHeading(theme) {
  const c = new Card(theme, { w: 1280, h: 76, T: 11, title: 'Projects' });
  c.heading('projects', `ls ~/projects | head -${config.projects.length}`);
  return c;
}

const LANG_COLORS = { TypeScript: '#3178c6', JavaScript: '#f1e05a', PHP: '#4F5D95', Python: '#3572A5', Astro: '#ff5a03', Go: '#00ADD8' };
function project(theme, p, idx) {
  const t = theme;
  const c = new Card(t, { w: 630, h: 210, T: 11, title: `${p.name}: ${p.description} ${p.language}. ${p.tags.join(', ')}.` });
  // Repo mark: four squares, then the name.
  c.life('pm', { start: 0.1, dur: 0.3, from: 'opacity:0;transform:scale(0)', to: 'opacity:1;transform:none' });
  [[0, 0, 4], [9, 0, 3], [0, 9, 3], [9, 9, 2]].forEach(([dx, dy, lv], i) =>
    c.add(`<rect x="${32 + dx}" y="${32 + dy}" width="7" height="7" rx="1.5" fill="${rampAt(t, lv)}" class="a pm ${c.d(i * 0.08)}"/>`),
  );
  c.life('pn', { start: 0.3, dur: 0.4, from: 'opacity:0;transform:translateX(-8px)', to: 'opacity:1;transform:none' });
  c.add(`<g class="a pn">${c.text(60, 48, p.name, { size: 19, weight: 700 })}</g>`);
  c.add(`<path d="M582 34 L594 22 M585 22 H594 V31" fill="none" stroke="${t.muted}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`);
  wrap(p.description, 62).slice(0, 3).forEach((line, i) => {
    const cls = c.life(`pd${i}`, { start: 0.55 + i * 0.12, dur: 0.4, from: 'opacity:0;transform:translateY(6px)', to: 'opacity:1;transform:none' });
    c.add(`<g class="a ${cls}">${c.text(32, 86 + i * 22, line, { size: 14, fill: t.muted })}</g>`);
  });
  // Footer: language and tags.
  const fy = 176;
  const langColor = data.languages?.find((l) => l.name === p.language)?.color ?? LANG_COLORS[p.language] ?? t.accent;
  let x = 32;
  const foot = [`<rect x="${x}" y="${fy - 11}" width="12" height="12" rx="3" fill="${langColor}"/>`, c.text(x + 20, fy, p.language, { size: 13 })];
  x += 20 + textWidth(p.language, 13) + 20;
  for (const tag of p.tags) {
    const w = textWidth(tag, 12) + 22;
    foot.push(`<rect x="${x}" y="${fy - 17}" width="${w}" height="24" rx="12" fill="${t.tile}" stroke="${t.border}"/>`, c.text(x + w / 2, fy, tag, { size: 12, fill: t.accent, anchor: 'middle' }));
    x += w + 8;
  }
  c.life('pf', { start: 0.9, dur: 0.45, from: 'opacity:0', to: 'opacity:1' });
  c.add(`<g class="pf">${foot.join('')}</g>`);
  return c;
}

function linkButton(theme, l, idx) {
  const t = theme;
  const c = new Card(t, { w: 300, h: 84, T: 10, title: `${l.label}: ${l.url.replace(/^mailto:/, '')}` });
  c.life('li', { start: 0.15 + idx * 0.15, dur: 0.45, from: 'opacity:0;transform:scaleX(0)', to: 'opacity:1;transform:none' });
  c.life('lt', { start: 0.35 + idx * 0.15, dur: 0.45, from: 'opacity:0;transform:translateX(-8px)', to: 'opacity:1;transform:none' });
  c.add(
    `<rect x="18" y="18" width="48" height="48" rx="12" fill="${t.tile}" stroke="${t.border}" class="a li"/>`,
    `<g class="a li">${icon(l.icon, 28, 28, 28, t, t.tile)}</g>`,
    `<g class="a lt">${c.text(84, 50, l.label, { size: 20, weight: 700 })}</g>`,
    `<path d="M262 48 L274 36 M265 36 H274 V45" fill="none" stroke="${t.accent}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>`,
  );
  return c;
}

function footer(theme) {
  const t = theme;
  const c = new Card(t, { w: 1280, h: 176, T: 10, title: 'git push origin main: Everything up-to-date' });
  const cmd = 'git push origin main';
  const cw = textWidth(cmd, 16);
  const tStart = 0.3, tDur = 1.2;
  const p = (s) => `${((s / c.T) * 100).toFixed(2)}%`;
  // Typing: a card-coloured cover slides off the command one character at a time.
  c.css.push(
    `@keyframes ty{0%,${p(tStart)}{transform:translateX(0);animation-timing-function:steps(${cmd.length})}${p(tStart + tDur)},${p(c.hold + 0.4)}{transform:translateX(${r1(cw + 4)}px)}${p(c.hold + 0.41)},100%{transform:translateX(0)}}`,
    `.ty{transform:translateX(${r1(cw + 4)}px);animation:ty ${c.T}s linear infinite both}`,
    `@keyframes bl{0%,49%{opacity:1}50%,100%{opacity:0}}.bl{animation:bl 1s steps(1) infinite}`,
  );
  c.add(
    c.text(40, 54, '$', { size: 16, weight: 700, fill: t.accent }),
    c.text(62, 54, cmd, { size: 16, weight: 700 }),
    `<g class="ty"><rect x="60" y="34" width="${r1(cw + 20)}" height="28" fill="${t.card}"/><rect x="62" y="40" width="9" height="18" fill="${t.accent}" class="bl"/></g>`,
  );
  // Progress bar of squares.
  const N = 48, P = 18, Q = 14, bx = 40, by = 84;
  const b0 = tStart + tDur + 0.3, per = 1.6 / N;
  c.life('pb', { start: b0, dur: 0.2, from: 'opacity:0;transform:scale(0)', to: 'opacity:1;transform:none' });
  c.add(
    `<defs><pattern id="fp" x="${bx}" y="${by}" width="${P}" height="${P}" patternUnits="userSpaceOnUse"><rect width="${Q}" height="${Q}" rx="2.5" fill="${t.ramp[0]}"/></pattern></defs>`,
    `<rect x="${bx}" y="${by}" width="${N * P}" height="${Q}" fill="url(#fp)"/>`,
  );
  for (let i = 0; i < N; i++)
    c.add(`<rect x="${bx + i * P}" y="${by}" width="${Q}" height="${Q}" rx="2.5" fill="${rampAt(t, 2 + (i / (N - 1)) * 2)}" class="a pb ${c.d(i * per)}"/>`);
  const done = b0 + 1.6 + 0.2;
  c.life('pc', { start: done, dur: 0.3 });
  c.life('ok', { start: done + 0.3, dur: 0.5, from: 'opacity:0;transform:translateY(6px)', to: 'opacity:1;transform:none' });
  c.add(
    `<g class="pc">${c.text(bx + N * P + 14, by + 12, '100%', { size: 14, weight: 700, fill: t.accent })}</g>`,
    `<g class="a ok">${c.text(40, 140, 'Everything up-to-date', { size: 16, weight: 700, fill: t.accent })}${c.text(40 + textWidth('Everything up-to-date', 16) + 16, 140, `github.com/${config.username}`, { size: 13, fill: t.muted })}</g>`,
  );
  return c;
}

// ---------- write everything ----------
const cards = [
  ['header', header],
  ['about', about],
  ['stack', stack],
  ['stats', stats],
  ['languages', languages],
  ['streak', streak],
  ['projects', projectsHeading],
  ...config.projects.map((p, i) => [`project-${i + 1}`, (th) => project(th, p, i)]),
  ...config.links.map((l, i) => [`link-${i + 1}`, (th) => linkButton(th, l, i)]),
  ['footer', footer],
];
await rm(CARDS, { recursive: true, force: true });
await mkdir(CARDS, { recursive: true });
const alt = {};
await Promise.all(
  cards.flatMap(([name, build]) =>
    Object.values(THEMES).map(async (theme) => {
      const card = build(theme);
      alt[name] = card.title;
      await writeFile(new URL(`${name}-${theme.name}.svg`, CARDS), await card.svg());
    }),
  ),
);

const pic = (name, width, theme) => {
  const src = (th) => `profile/cards/${name}-${th}.svg`;
  if (theme) return `<img src="${src(theme)}" width="${width}" alt="${esc(alt[name])}">`;
  return `<picture><source media="(prefers-color-scheme: dark)" srcset="${src('dark')}"><img src="${src('light')}" width="${width}" alt="${esc(alt[name])}"></picture>`;
};
const linked = (url, html) => `<a href="${esc(url)}">${html}</a>`;
function readme(theme, prefix = '') {
  const p = (name, w) => pic(name, w, theme).replaceAll('src="profile/', `src="${prefix}profile/`).replaceAll('srcset="profile/', `srcset="${prefix}profile/`);
  return [
    `<p align="center">${p('header', '100%')}</p>`,
    `<p align="center">${p('about', '100%')}</p>`,
    `<p align="center">${p('stack', '100%')}</p>`,
    `<p align="center">${p('stats', '49%')} ${p('languages', '49%')}</p>`,
    `<p align="center">${p('streak', '100%')}</p>`,
    `<p align="center">${p('projects', '100%')}</p>`,
    `<p align="center">${config.projects.map((pr, i) => linked(pr.url, p(`project-${i + 1}`, '49%'))).join(' ')}</p>`,
    `<p align="center">${config.links.map((l, i) => linked(l.url, p(`link-${i + 1}`, '23%'))).join(' ')}</p>`,
    `<p align="center">${p('footer', '100%')}</p>`,
  ].join('\n\n');
}
await writeFile(
  new URL('README.md', ROOT),
  `<!-- Generated by profile/render.mjs from profile/config.json. Edit the config, not this file. -->\n\n${readme()}\n`,
);
await writeFile(
  new URL('preview.html', HERE),
  `<!doctype html><meta charset="utf-8"><title>Profile preview</title>
<style>body{margin:0;display:flex;flex-wrap:wrap;gap:24px;padding:24px;background:#888;font:14px system-ui}
section{width:830px;padding:24px;border-radius:8px;box-sizing:border-box}section.light{background:#fff}section.dark{background:#0d1117}
h2{margin:0 0 12px;font-size:14px}.light h2{color:#1f2328}.dark h2{color:#e6edf3}img{max-width:100%}p{margin:0 0 16px}</style>
<section class="light"><h2>Light</h2>${readme('light', '../')}</section>
<section class="dark"><h2>Dark</h2>${readme('dark', '../')}</section>\n`,
);
console.log(`Rendered ${cards.length * 2} cards${sample ? ' (sample data)' : ''}, README.md and profile/preview.html.`);
