// Met à jour les empreintes des textes des livres dans sw.js.
// À lancer après avoir modifié un fichier de txt/ ou maq/ :  node tests/sw-hash.js
// (sinon les téléphones gardent l'ancienne version du texte).
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const ROOT = path.join(__dirname, '..'), F = path.join(ROOT, 'sw.js');
let s = fs.readFileSync(F, 'utf8');
const m = /const OFF=(\{.*?\});/.exec(s);
if (!m) throw new Error('OFF introuvable dans sw.js');
const off = JSON.parse(m[1]), out = {};
let changed = 0;
for (const u of Object.keys(off)) {
  const h = crypto.createHash('sha1').update(fs.readFileSync(path.join(ROOT, u.slice(2)))).digest('hex').slice(0, 10);
  if (h !== off[u]) changed++;
  out[u] = h;
}
// Textes des poèmes chargés à part (txt/poemes.json) : l'empreinte est dans l'adresse utilisée par index.html.
const IX = path.join(ROOT, 'index.html');
let ix = fs.readFileSync(IX, 'utf8');
const ph = crypto.createHash('sha1').update(fs.readFileSync(path.join(ROOT, 'txt/poemes.json'))).digest('hex').slice(0, 10);
const pm = /txt\/poemes\.json\?v=([0-9a-f]{10})/.exec(ix);
if (!pm) throw new Error('adresse txt/poemes.json introuvable dans index.html');
if (pm[1] !== ph) changed++;
if (require.main === module) {
  if (pm[1] !== ph) fs.writeFileSync(IX, ix.replace(pm[0], 'txt/poemes.json?v=' + ph));
  if (changed) {
    s = s.replace(m[0], 'const OFF=' + JSON.stringify(out) + ';');
    fs.writeFileSync(F, s);
  }
  console.log(changed ? changed + ' empreinte(s) mise(s) à jour dans sw.js' : 'Empreintes déjà à jour');
}
module.exports = { changed };
