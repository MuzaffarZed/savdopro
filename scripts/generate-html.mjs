import server from '../dist/server/server.js';
import fs from 'node:fs';
import path from 'node:path';

async function main() {
  const req = new Request('http://localhost/');
  const res = await server.fetch(req);
  let html = await res.text();

  // Keep untouched SSR HTML on dist/client/index.html so React hydrateRoot(document) matches 100% with zero #418 mismatch
  const clientDir = path.resolve('dist/client');
  if (!fs.existsSync(clientDir)) {
    fs.mkdirSync(clientDir, { recursive: true });
  }

  const indexPath = path.join(clientDir, 'index.html');
  const fallbackPath = path.join(clientDir, '404.html');

  fs.writeFileSync(indexPath, html, 'utf-8');

  // 404.html safely bounces deep links back to /savdopro/ or / preserving path without breaking ./assets/
  const fallbackHtml = `<!DOCTYPE html><html lang="uz"><head><meta charset="utf-8"><title>SavdoPro</title><script>(function(){try{var path=location.pathname;if(path.indexOf('/savdopro/')===0||path==='/savdopro'){location.replace('/savdopro/?_sp_r='+encodeURIComponent(path+location.search+location.hash));}else{location.replace('/?_sp_r='+encodeURIComponent(path+location.search+location.hash));}}catch(e){location.replace('/');}})();</script></head><body></body></html>`;
  fs.writeFileSync(fallbackPath, fallbackHtml, 'utf-8');

  console.log('✅ Successfully generated dist/client/index.html & SPA 404.html with relative assets!');
}

main().catch((err) => {
  console.error('❌ Failed to generate HTML:', err);
  process.exit(1);
});
