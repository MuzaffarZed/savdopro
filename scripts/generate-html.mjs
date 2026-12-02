import server from '../dist/server/server.js';
import fs from 'node:fs';
import path from 'node:path';

async function main() {
  const basePath = process.env.VITE_BASE_PATH || '/';
  const normalizedBase = basePath.endsWith('/') ? basePath : `${basePath}/`;
  const req = new Request(`http://localhost${normalizedBase}`);
  const res = await server.fetch(req);
  const html = await res.text();

  const clientDir = path.resolve('dist/client');
  if (!fs.existsSync(clientDir)) {
    fs.mkdirSync(clientDir, { recursive: true });
  }

  const indexPath = path.join(clientDir, 'index.html');
  const fallbackPath = path.join(clientDir, '404.html');

  fs.writeFileSync(indexPath, html, 'utf-8');

  // 404.html bounces deep links on static hosts back to root preserving route cleanly
  const fallbackHtml = `<!DOCTYPE html><html lang="uz"><head><meta charset="utf-8"><title>SavdoPro</title><script>(function(){try{var p=location.pathname;if(p.indexOf('/savdopro/')===0||p==='/savdopro'){location.replace('/savdopro/?_sp_r='+encodeURIComponent(p+location.search+location.hash));}else{location.replace('/?_sp_r='+encodeURIComponent(p+location.search+location.hash));}}catch(e){location.replace('/');}})();</script></head><body></body></html>`;
  fs.writeFileSync(fallbackPath, fallbackHtml, 'utf-8');

  // Make manifest.json subpath-aware (/savdopro/ on GitHub Pages) so PWA Install works natively
  const publicManifestPath = path.resolve('public/manifest.json');
  if (fs.existsSync(publicManifestPath)) {
    const rawManifest = JSON.parse(fs.readFileSync(publicManifestPath, 'utf-8'));
    rawManifest.start_url = normalizedBase;
    rawManifest.id = normalizedBase;
    rawManifest.scope = normalizedBase;
    if (Array.isArray(rawManifest.icons)) {
      rawManifest.icons = rawManifest.icons.map((ic) => ({
        ...ic,
        src: `${normalizedBase}${String(ic.src || '').replace(/^\/+/, '')}`,
      }));
    }
    fs.writeFileSync(path.join(clientDir, 'manifest.json'), JSON.stringify(rawManifest, null, 2), 'utf-8');
  }

  console.log(`✅ Successfully generated dist/client/index.html & SPA 404.html (base: ${normalizedBase})`);
}

main().catch((err) => {
  console.error('❌ Failed to generate HTML:', err);
  process.exit(1);
});
