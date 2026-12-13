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
// Un petit fichier par poème (txt/b/<id>.json) : ouvrir un poème ne télécharge que son texte.
// Et le nombre de vers de chaque poème (TXN dans index.html) pour les listes, sans tout télécharger.
const PD = JSON.parse(fs.readFileSync(path.join(ROOT, 'txt/poemes.json'), 'utf8')), BD = path.join(ROOT, 'txt/b');
const bfiles = {}, txn = {};
for (const id of Object.keys(PD)) { bfiles[id] = JSON.stringify(PD[id]); if (Array.isArray(PD[id].bayts)) txn[id] = PD[id].bayts.length; }
for (const id of Object.keys(bfiles)) { const f = path.join(BD, id + '.json'); if (!fs.existsSync(f) || fs.readFileSync(f, 'utf8') !== bfiles[id]) changed++; }
const extra = fs.existsSync(BD) ? fs.readdirSync(BD).filter(f => !bfiles[f.replace(/\.json$/, '')]) : [];
changed += extra.length;
const tn = /var TXN=(\{.*?\});/.exec(ix), txnS = JSON.stringify(txn);
if (!tn) throw new Error('TXN introuvable dans index.html');
if (tn[1] !== txnS) changed++;
if (require.main === module) {
  let ix2 = ix.replace(pm[0], 'txt/poemes.json?v=' + ph).replace(tn[0], 'var TXN=' + txnS + ';');
  if (ix2 !== ix) fs.writeFileSync(IX, ix2);
  fs.mkdirSync(BD, { recursive: true });
  for (const id of Object.keys(bfiles)) { const f = path.join(BD, id + '.json'); if (!fs.existsSync(f) || fs.readFileSync(f, 'utf8') !== bfiles[id]) fs.writeFileSync(f, bfiles[id]); }
  extra.forEach(f => fs.unlinkSync(path.join(BD, f)));
  if (changed) {
    const s2 = s.replace(m[0], 'const OFF=' + JSON.stringify(out) + ';');
    if (s2 !== s) fs.writeFileSync(F, s2);
  }
  console.log(changed ? changed + ' empreinte(s) mise(s) à jour dans sw.js' : 'Empreintes déjà à jour');
}
module.exports = { changed };
