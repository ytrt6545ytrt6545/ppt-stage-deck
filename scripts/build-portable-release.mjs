import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const version = pkg.version || '1.0.0';
const distDir = path.join(ROOT, 'dist');
const bundleName = `ppt-stage-deck-v${version}-portable`;
const stageDir = path.join(distDir, bundleName);
const zipPath = path.join(distDir, `${bundleName}.zip`);

console.log(`📦 開始打包綠色免安裝版：${bundleName}`);

if (fs.existsSync(stageDir)) fs.rmSync(stageDir, { recursive: true, force: true });
if (fs.existsSync(zipPath)) fs.rmSync(zipPath, { force: true });
fs.mkdirSync(stageDir, { recursive: true });

const copyItems = [
  'server.mjs',
  'package.json',
  'package-lock.json',
  'start-ppt-deck.bat',
  'README.md',
  'src',
  'public',
  'scripts',
  'node_modules'
];

for (const item of copyItems) {
  const srcPath = path.join(ROOT, item);
  if (fs.existsSync(srcPath)) {
    // 疊加字型不打包，安裝後由程式內按鈕下載
    fs.cpSync(srcPath, path.join(stageDir, item), {
      recursive: true,
      filter: (from) => !/[\\/]public[\\/]fonts[\\/].*\.(ttf|otf|part)$/i.test(from)
    });
  }
}

// 建立乾淨的 assets 目錄結構（不含個人媒體檔）
const assetsDir = path.join(ROOT, 'assets');
if (fs.existsSync(assetsDir)) {
  for (const entry of fs.readdirSync(assetsDir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      const targetSub = path.join(stageDir, 'assets', entry.name);
      fs.mkdirSync(targetSub, { recursive: true });
      const gitkeep = path.join(assetsDir, entry.name, '.gitkeep');
      if (fs.existsSync(gitkeep)) {
        fs.copyFileSync(gitkeep, path.join(targetSub, '.gitkeep'));
      }
    }
  }
}

// 嵌入目前執行的 node.exe 至 runtime/node.exe
const runtimeDir = path.join(stageDir, 'runtime');
fs.mkdirSync(runtimeDir, { recursive: true });
fs.copyFileSync(process.execPath, path.join(runtimeDir, 'node.exe'));

console.log('🗜️ 正在壓縮為 ZIP...');
execFileSync(
  'powershell',
  [
    '-NoProfile',
    '-Command',
    `Compress-Archive -Path "${stageDir}\\*" -DestinationPath "${zipPath}" -Force`
  ],
  { stdio: 'inherit' }
);

fs.rmSync(stageDir, { recursive: true, force: true });
const sizeMB = (fs.statSync(zipPath).size / (1024 * 1024)).toFixed(2);
console.log(`✅ 打包完成：${zipPath} (${sizeMB} MB)`);
