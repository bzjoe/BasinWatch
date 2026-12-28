import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const distDir = path.join(root, 'dist');
const portalDir = path.join(root, 'portal');
const portalAssetsDir = path.join(portalDir, 'assets');
const portalAistudioDir = path.join(portalAssetsDir, 'aistudio');

execSync('npx vite build', { stdio: 'inherit', cwd: root });

fs.rmSync(portalDir, { recursive: true, force: true });
fs.mkdirSync(portalAistudioDir, { recursive: true });

fs.copyFileSync(path.join(distDir, 'index.html'), path.join(portalDir, 'index.html'));

const distAssetsDir = path.join(distDir, 'assets');
const assetFiles = fs.readdirSync(distAssetsDir, { withFileTypes: true });
const referencedAistudio = new Set();

for (const entry of assetFiles) {
  if (!entry.isFile()) continue;
  const srcPath = path.join(distAssetsDir, entry.name);
  fs.copyFileSync(srcPath, path.join(portalAssetsDir, entry.name));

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
for (const name of referencedAistudio) {
  const from = path.join(srcAistudioDir, name);
  if (fs.existsSync(from)) {
    fs.copyFileSync(from, path.join(portalAistudioDir, name));
  }
}

fs.writeFileSync(path.join(portalDir, '.nojekyll'), '');

console.log(`Built standalone portal/ (${referencedAistudio.size} referenced media assets copied).`);
