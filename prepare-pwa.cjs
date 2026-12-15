'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
function prepare() {
  const root = __dirname;
  const assets = directory => fs.readdirSync(path.join(root, directory), { withFileTypes: true }).flatMap(entry => {
    const relative = `${directory}/${entry.name}`;
    if (entry.isDirectory()) return assets(relative);
    if (/\.jpe?g$/i.test(entry.name) && fs.existsSync(path.join(root, relative.replace(/\.jpe?g$/i, '.webp')))) return [];
    return /\.(jpg|jpeg|png|svg|webp|ico)$/i.test(entry.name) ? [relative] : [];
  });
  const scripts = directory => fs.readdirSync(path.join(root, directory), { withFileTypes: true }).flatMap(entry => {
    const relative = `${directory}/${entry.name}`;
    return entry.isDirectory() ? scripts(relative) : /\.js$/i.test(entry.name) ? [relative] : [];
  });
  const files = ['index.html', 'styles.css', 'screens.css', 'app.js', 'card-motion.js', 'game-audio.js', 'pwa.js', 'manifest.webmanifest', ...scripts('src'), ...assets('assets')].sort();
  const hash = crypto.createHash('sha256');
  for (const file of [...files, 'sw.js']) hash.update(file).update(fs.readFileSync(path.join(root, file)));
  const version = hash.digest('hex').slice(0, 16);
  const output = `// Generado por prepare-pwa.cjs.\nself.AETHELGATE_VERSION = ${JSON.stringify(version)};\nself.AETHELGATE_ASSETS = ${JSON.stringify(['./', ...files.map(file => './' + file)], null, 2)};\n`;
  const target = path.join(root, 'precache-manifest.js');
  if (!fs.existsSync(target) || fs.readFileSync(target, 'utf8') !== output) fs.writeFileSync(target, output);
  return { version, files: files.length + 1 };
}
module.exports = prepare;
if (require.main === module) console.log('PWA preparada:', prepare());
