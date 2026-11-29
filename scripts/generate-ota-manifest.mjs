import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/**
 * Generates dist/client/ota-manifest.json for SavdoPro's two-tier Hot Web OTA updater.
 * Allows Android APKs to delta-download only changed JS/CSS/HTML files (~1-2s)
 * without requiring full APK reinstallation.
 * Dasturchi: MuzaffarZed
 */

const clientDir = path.resolve('dist/client');
const versionFile = path.resolve('public/version.json');

function walkFiles(dir, baseDir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full, baseDir));
    } else if (entry.isFile()) {
      if (entry.name.endsWith('.apk') || entry.name === 'ota-manifest.json') continue;
      const rel = path.relative(baseDir, full).replaceAll('\\', '/');
      const buf = fs.readFileSync(full);
      const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
      out.push({ path: rel, size: buf.length, sha256 });
    }
  }
  return out;
}

function main() {
  if (!fs.existsSync(clientDir)) {
    throw new Error('dist/client topilmadi');
  }
  const versionMeta = fs.existsSync(versionFile)
    ? JSON.parse(fs.readFileSync(versionFile, 'utf-8'))
    : { versionCode: 22, versionName: '2.6.6', releaseNotes: '' };

  const files = walkFiles(clientDir, clientDir).sort((a, b) => a.path.localeCompare(b.path));
  const totalBytes = files.reduce((s, f) => s + f.size, 0);
  const digestInput = files.map((f) => `${f.path}:${f.sha256}`).join('\n');
  const buildHash = crypto.createHash('sha256').update(digestInput).digest('hex').slice(0, 8);

  const manifest = {
    versionName: versionMeta.versionName || '2.5.2',
    otaVersion: `${versionMeta.versionName || '2.5.2'}+${buildHash}`,
    nativeVersionCode: Number(versionMeta.versionCode || 15),
    minNativeVersionCode: 13,
    baseUrl: 'https://muzaffarzed.github.io/savdopro/ota/',
    releaseNotes: versionMeta.releaseNotes || '',
    totalBytes,
    fileCount: files.length,
    generatedAt: new Date().toISOString(),
    files,
  };

  fs.writeFileSync(path.join(clientDir, 'ota-manifest.json'), JSON.stringify(manifest, null, 2), 'utf-8');
  console.log(`✅ Generated ota-manifest.json (${manifest.otaVersion}, ${files.length} files, ${(totalBytes / 1024).toFixed(1)} KB)`);
}

main();
