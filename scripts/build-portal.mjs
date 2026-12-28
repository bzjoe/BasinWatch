import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const distDir = path.join(root, 'dist');
const portalDir = path.join(root, 'portal');

execSync('npx vite build', { stdio: 'inherit', cwd: root });

const distAssetsDir = path.join(distDir, 'assets');
const assetFiles = fs.readdirSync(distAssetsDir, { withFileTypes: true });
const referencedAistudio = new Set();

for (const entry of assetFiles) {
  if (!entry.isFile()) continue;
  const srcPath = path.join(distAssetsDir, entry.name);
  if (/\.(js|mjs|css|html)$/i.test(entry.name)) {
    const content = fs.readFileSync(srcPath, 'utf8');
    const matches = content.matchAll(/assets\/aistudio\/([A-Za-z0-9._-]+)/g);
    for (const m of matches) {
      referencedAistudio.add(m[1]);
    }
  }
}

const distHtml = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
for (const m of distHtml.matchAll(/assets\/aistudio\/([A-Za-z0-9._-]+)/g)) {
  referencedAistudio.add(m[1]);
}

const srcAistudioDir = path.join(distDir, 'assets', 'aistudio');

function writeStaticBundle(targetDir, writeNoJekyll = true) {
  const targetAssetsDir = path.join(targetDir, 'assets');
  const targetAistudioDir = path.join(targetAssetsDir, 'aistudio');

  fs.rmSync(targetAssetsDir, { recursive: true, force: true });
  fs.mkdirSync(targetAistudioDir, { recursive: true });

  fs.copyFileSync(path.join(distDir, 'index.html'), path.join(targetDir, 'index.html'));

  for (const entry of assetFiles) {
    if (!entry.isFile()) continue;
    fs.copyFileSync(
      path.join(distAssetsDir, entry.name),
      path.join(targetAssetsDir, entry.name),
    );
  }

  for (const name of referencedAistudio) {
    const from = path.join(srcAistudioDir, name);
    if (fs.existsSync(from)) {
      fs.copyFileSync(from, path.join(targetAistudioDir, name));
    }
  }

  if (writeNoJekyll) {
    fs.writeFileSync(path.join(targetDir, '.nojekyll'), '');
  }
}

// 1. Standalone portal/ bundle (used by launch_basinwatch.bat & serve_local.ps1)
fs.rmSync(portalDir, { recursive: true, force: true });
writeStaticBundle(portalDir, true);

// 2. Root index.html + assets/ + .nojekyll (works directly on GitHub Pages main/root)
writeStaticBundle(root, true);

console.log(
  `Built runnable root index.html + assets/ and portal/ (${referencedAistudio.size} referenced media assets copied).`,
);
