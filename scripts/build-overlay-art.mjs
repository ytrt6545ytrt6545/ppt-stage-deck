// 產生內建背景與邊框 (public/overlay-art/*.png)。改圖後執行：node scripts/build-overlay-art.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'overlay-art');
const edge = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe']
  .find((p) => fs.existsSync(p));
if (!edge) throw new Error('找不到 Microsoft Edge');

// 固定種子，重跑得到同一張圖
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

const stars = (n, color) => Array.from({ length: n }, () =>
  `<circle cx="${(rnd() * 1920).toFixed(0)}" cy="${(rnd() * 760).toFixed(0)}" r="${(rnd() * 1.8 + 0.4).toFixed(1)}" fill="${color}" opacity="${(rnd() * 0.6 + 0.15).toFixed(2)}"/>`).join('');

// 蓮花：左右對稱的花瓣
const lotus = (x, y, s, color, opacity) => {
  const petal = 'M0 0 C -26 -38 -22 -84 0 -112 C 22 -84 26 -38 0 0 Z';
  const petals = [-72, -48, -24, 0, 24, 48, 72].map((a) => `<path d="${petal}" transform="rotate(${a})"/>`).join('');
  return `<g transform="translate(${x} ${y}) scale(${s})" fill="none" stroke="${color}" stroke-width="${(2 / s).toFixed(2)}" opacity="${opacity}">${petals}<path d="M-150 8 Q0 34 150 8"/><path d="M-100 26 Q0 46 100 26"/></g>`;
};

const cloud = (x, y, s, color, opacity) =>
  `<path transform="translate(${x} ${y}) scale(${s})" d="M0 0 h220 a34 34 0 0 0 0-68 a48 48 0 0 0-82-34 a62 62 0 0 0-112 24 a40 40 0 0 0-26 78 Z M40-34 a20 20 0 1 1 20 20 M150-40 a24 24 0 1 1 24 24" fill="none" stroke="${color}" stroke-width="${(2.4 / s).toFixed(2)}" opacity="${opacity}"/>`;

const svg = (w, h, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
const grad = (id, stops, attrs = 'x1="0" y1="0" x2="0" y2="1"') =>
  `<linearGradient id="${id}" ${attrs}>${stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('')}</linearGradient>`;

const corners = (w, h, color) => [[46, 46, 0], [w - 46, 46, 90], [w - 46, h - 46, 180], [46, h - 46, 270]]
  .map(([x, y, a]) => `<path transform="translate(${x} ${y}) rotate(${a})" d="M0 54 V14 Q0 0 14 0 H54 M14 40 V24 Q14 14 24 14 H40" fill="none" stroke="${color}" stroke-width="3"/>`).join('');

const ART = {
  night: [1920, 1080, svg(1920, 1080, `<defs>${grad('g', [[0, '#050a1c'], [0.6, '#13244a'], [1, '#2b4470']])}</defs>
    <rect width="1920" height="1080" fill="url(#g)"/>${stars(230, '#dbe8ff')}
    <circle cx="1600" cy="190" r="74" fill="#f4ecd0" opacity="0.92"/><circle cx="1570" cy="172" r="70" fill="#0c1738"/>
    <path d="M0 880 C 340 780 620 960 980 880 S 1600 760 1920 860 V1080 H0 Z" fill="#0b1530" opacity="0.75"/>
    <path d="M0 960 C 420 880 760 1040 1180 960 S 1700 900 1920 950 V1080 H0 Z" fill="#070e22"/>`)],
  lotus: [1920, 1080, svg(1920, 1080, `<defs><radialGradient id="r" cx="0.5" cy="0.45" r="0.75"><stop offset="0" stop-color="#2a2012"/><stop offset="1" stop-color="#0a0805"/></radialGradient></defs>
    <rect width="1920" height="1080" fill="url(#r)"/>
    <rect x="36" y="36" width="1848" height="1008" fill="none" stroke="#c9a24b" stroke-width="3"/>
    <rect x="52" y="52" width="1816" height="976" fill="none" stroke="#c9a24b" stroke-width="1" opacity="0.6"/>
    ${lotus(960, 990, 1.45, '#d9b45c', 0.95)}${lotus(330, 1000, 0.8, '#c9a24b', 0.55)}${lotus(1590, 1000, 0.8, '#c9a24b', 0.55)}
    ${lotus(960, 170, 0.55, '#c9a24b', 0.75)}`)],
  paper: [1920, 1080, svg(1920, 1080, `<defs>${grad('g', [[0, '#fbf6ea'], [1, '#efe3c8']])}</defs>
    <rect width="1920" height="1080" fill="url(#g)"/>
    ${cloud(120, 230, 1.3, '#b08a4a', 0.5)}${cloud(1450, 170, 1.1, '#b08a4a', 0.4)}${cloud(1520, 960, 1.5, '#b08a4a', 0.5)}${cloud(150, 990, 1.1, '#b08a4a', 0.4)}
    <rect x="40" y="40" width="1840" height="1000" rx="12" fill="none" stroke="#a9813f" stroke-width="2" opacity="0.55"/>`)],
  'frame-gold': [1520, 680, svg(1520, 680, `<defs>${grad('g', [[0, '#241c10'], [1, '#100c07']])}${grad('au', [[0, '#f3dc98'], [0.5, '#b8903d'], [1, '#ead08a']], 'x1="0" y1="0" x2="1" y2="1"')}</defs>
    <rect x="6" y="6" width="1508" height="668" rx="30" fill="url(#g)" fill-opacity="0.95" stroke="url(#au)" stroke-width="8"/>
    <rect x="26" y="26" width="1468" height="628" rx="18" fill="none" stroke="url(#au)" stroke-width="2"/>
    ${corners(1520, 680, '#d9b45c')}${lotus(190, 626, 0.62, '#d9b45c', 0.7)}${lotus(1330, 626, 0.62, '#d9b45c', 0.7)}`)],
  'frame-paper': [1520, 680, svg(1520, 680, `<defs>${grad('g', [[0, '#fffdf7'], [1, '#f4ead4']])}</defs>
    <rect x="4" y="4" width="1512" height="672" rx="44" fill="url(#g)" fill-opacity="0.97" stroke="#c7ab78" stroke-width="5"/>
    <rect x="30" y="30" width="1460" height="620" rx="28" fill="none" stroke="#c7ab78" stroke-width="2" stroke-dasharray="3 9"/>
    ${cloud(70, 618, 0.8, '#b08a4a', 0.55)}${cloud(1270, 618, 0.8, '#b08a4a', 0.55)}`)]
};

fs.mkdirSync(out, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ovl-art-'));
for (const [name, [w, h, markup]] of Object.entries(ART)) {
  const src = path.join(tmp, `${name}.svg`);
  fs.writeFileSync(src, markup);
  execFileSync(edge, ['--headless=new', '--disable-gpu', `--user-data-dir=${path.join(tmp, 'profile')}`,
    '--default-background-color=00000000', '--force-device-scale-factor=1', `--window-size=${w},${h}`,
    `--screenshot=${path.join(out, `${name}.png`)}`, pathToFileURL(src).href], { stdio: 'ignore', timeout: 60000 });
  console.log(name, fs.statSync(path.join(out, `${name}.png`)).size);
}
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { }
