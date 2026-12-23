// « Mes PDF » : chaque personne connectée garde ses PDF sur le serveur (comme un petit Google Drive)
// et peut envoyer un lien (WhatsApp…) qui s'ouvre dans le lecteur de DEFTERAM.
// Les fichiers sont gardés sur le disque du serveur (DEFTERAM_MEDIA_DIR/pdfs), jamais servis directement.
// Connecté (Authorization: Bearer <token>) :
//   GET  /api/pdf?a=list                    → { files:[{ id, n, s, t, k }], used, quota, max }
//   GET  /api/pdf?a=get&id=<id>             → le PDF (Range accepté)
//   POST /api/pdf?a=begin  { n, size }      → { id, chunk, n }
//   POST /api/pdf?a=chunk  { id, i, data }  (base64, 700 Ko max par morceau)
//   POST /api/pdf?a=finish { id }           → { file }
//   POST /api/pdf?a=ren    { id, n }   ·   POST ?a=del { id }
//   POST /api/pdf?a=share  { id, on }       → { k } (lien de partage ; on=false le supprime)
//   POST /api/pdf?a=keep   { k }            → copie un PDF partagé dans « Mes PDF »
// Public (lien de partage) :
//   GET  /api/pdf?a=info&k=<k> → { n, s }   ·   GET /api/pdf?a=sget&k=<k> → le PDF (Range accepté)
const crypto = require('crypto');
const fs = require('fs'), path = require('path');
const { P, cfg, redis, sha, readBody, mediaDir } = require('./_lib');

const CHUNK = 700 * 1024;              // octets par morceau envoyé
const FMAX = 25 * 1024 * 1024;         // 25 Mo par PDF
const QUOTA = 50 * 1024 * 1024;        // 50 Mo par personne
const NMAX = 200;                      // PDF par personne au plus
const PART = 2 * 1024 * 1024;          // 2 Mo au plus par réponse
const ID = /^[A-Za-z0-9_-]{20}$/, KEY = /^[A-Za-z0-9_-]{16}$/;
const parse = s => { try { return s ? JSON.parse(s) : null; } catch (e) { return null; } };
const clean = s => String(s || '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);

function dirs() {
  const d = mediaDir(); if (!d) return null;
  try { fs.mkdirSync(path.join(d, 'pdfs'), { recursive: true }); } catch (e) { return null; }
  return { pdfs: path.join(d, 'pdfs'), tmp: path.join(d, 'tmp') };
}
function sendPdf(req, res, file, name, own) {
  let st; try { st = fs.statSync(file); } catch (e) { res.statusCode = 404; return res.end(); }
  const size = st.size; let start = 0, end = size - 1, partial = false;
  const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (r && (r[1] || r[2])) { partial = true; if (r[1] === '') start = Math.max(0, size - (+r[2] || 0)); else { start = +r[1]; if (r[2] !== '') end = Math.min(+r[2], size - 1); }
    if (start >= size || start > end) { res.statusCode = 416; res.setHeader('Content-Range', 'bytes */' + size); return res.end(); } }
  if (end - start + 1 > PART) { end = start + PART - 1; partial = true; }
  res.statusCode = partial ? 206 : 200;
  res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Accept-Ranges', 'bytes'); res.setHeader('Content-Length', end - start + 1);
  if (partial) res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + size);
  res.setHeader('Content-Disposition', 'inline; filename="' + (String(name || 'document').replace(/[^A-Za-z0-9 ._-]/g, '_').slice(0, 80) || 'document') + '.pdf"');
  res.setHeader('Cache-Control', own ? 'private, no-store' : 'private, max-age=3600'); res.setHeader('X-Robots-Tag', 'noindex');
  if (req.method === 'HEAD') return res.end();
  const buf = Buffer.alloc(end - start + 1), fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, buf, 0, buf.length, start); } finally { fs.closeSync(fd); }
  return res.end(buf);
}
async function all(c, uid) {
  const [h] = await redis(c, [['HGETALL', P + 'pdf:' + uid]]);
  const out = [];
  if (Array.isArray(h)) for (let i = 0; i < h.length; i += 2) { const v = parse(h[i + 1]); if (v) out.push(Object.assign({ id: h[i] }, v)); }
  else if (h) for (const k in h) { const v = parse(h[k]); if (v) out.push(Object.assign({ id: k }, v)); }
  return out.sort((a, b) => b.t - a.t);
}

module.exports = async (req, res) => {
  const send = (code, obj) => { res.statusCode = code; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(obj)); };
  const c = cfg();
  if (!c) return send(503, { error: 'storage' });
  const D = dirs();
  if (!D) return send(503, { error: 'no_disk' });
  const q = req.query || Object.fromEntries(new URL(req.url, 'http://x').searchParams);
  const a = q.a;
  try {
    // ---- lien de partage (public) ----
    if (a === 'info' || a === 'sget') {
      const k = String(q.k || '');
      if (!KEY.test(k)) return send(400, { error: 'bad_key' });
      const [ref] = await redis(c, [['HGET', P + 'pdfk', k]]);
      const m = /^([^:]+):([A-Za-z0-9_-]{20})$/.exec(ref || '');
      if (!m) return send(404, { error: 'not_found' });
      const [raw] = await redis(c, [['HGET', P + 'pdf:' + m[1], m[2]]]);
      const v = parse(raw);
      if (!v || v.k !== k) return send(404, { error: 'not_found' });
      if (a === 'info') return send(200, { n: v.n, s: v.s });
      return sendPdf(req, res, path.join(D.pdfs, m[2] + '.pdf'), v.n, false);
    }
    // ---- compte connecté ----
    const tm = /^Bearer\s+([A-Za-z0-9_-]{20,100})$/.exec(req.headers.authorization || '');
    if (!tm) return send(401, { error: 'login' });
    const [uid] = await redis(c, [['GET', P + 'sess:' + sha(tm[1])]]);
    if (!uid) return send(401, { error: 'login' });
    const H = P + 'pdf:' + uid;

    if (a === 'list') {
      const f = await all(c, uid);
      return send(200, { files: f.map(x => ({ id: x.id, n: x.n, s: x.s, t: x.t, k: x.k || null })), used: f.reduce((s, x) => s + (x.s || 0), 0), quota: QUOTA, max: FMAX });
    }
    if (a === 'get') {
      const id = String(q.id || '');
      if (!ID.test(id)) return send(400, { error: 'bad_id' });
      const [raw] = await redis(c, [['HGET', H, id]]);
      const v = parse(raw); if (!v) return send(404, { error: 'not_found' });
      return sendPdf(req, res, path.join(D.pdfs, id + '.pdf'), v.n, true);
    }
    if (req.method !== 'POST') return send(400, { error: 'bad_action' });
    const b = await readBody(req, 1200000);
    if (b === null) return send(413, { error: 'too_large' });

    if (a === 'begin') {
      const size = Math.round(+b.size), n = clean(b.n).replace(/\.pdf$/i, '') || 'Document';
      if (!(size > 0)) return send(400, { error: 'bad_size' });
      if (size > FMAX) return send(413, { error: 'file_too_large', max: FMAX });
      const f = await all(c, uid), used = f.reduce((s, x) => s + (x.s || 0), 0);
      if (f.length >= NMAX) return send(413, { error: 'too_many' });
      if (used + size > QUOTA) return send(413, { error: 'quota', used, quota: QUOTA });
      try { const now = Date.now(); for (const x of fs.readdirSync(D.tmp)) if (/^pdf_/.test(x)) { const fp = path.join(D.tmp, x); if (now - fs.statSync(fp).mtimeMs > 86400000) fs.unlinkSync(fp); } } catch (e) {}
      const id = crypto.randomBytes(15).toString('base64url');
      const meta = { uid, n, size, cn: Math.ceil(size / CHUNK), got: [], t: Date.now() };
      fs.writeFileSync(path.join(D.tmp, 'pdf_' + id + '.part'), Buffer.alloc(0));
      fs.writeFileSync(path.join(D.tmp, 'pdf_' + id + '.json'), JSON.stringify(meta));
      return send(200, { id, chunk: CHUNK, n: meta.cn });
    }
    if (a === 'chunk' || a === 'finish') {
      const id = String(b.id || '');
      if (!ID.test(id)) return send(400, { error: 'bad_id' });
      const mf = path.join(D.tmp, 'pdf_' + id + '.json'), part = path.join(D.tmp, 'pdf_' + id + '.part');
      let m; try { m = JSON.parse(fs.readFileSync(mf, 'utf8')); } catch (e) { return send(404, { error: 'not_found' }); }
      if (m.uid !== uid) return send(404, { error: 'not_found' });
      if (a === 'chunk') {
        const i = +b.i, d = String(b.data || '');
        if (!(Number.isInteger(i) && i >= 0 && i < m.cn)) return send(400, { error: 'bad_chunk' });
        if (!/^[A-Za-z0-9+/=]+$/.test(d) || d.length > Math.ceil(CHUNK / 3) * 4) return send(400, { error: 'bad_chunk' });
        const buf = Buffer.from(d, 'base64'), want = i < m.cn - 1 ? CHUNK : m.size - i * CHUNK;
        if (buf.length !== want) return send(400, { error: 'bad_chunk' });
        const fd = fs.openSync(part, 'r+'); try { fs.writeSync(fd, buf, 0, buf.length, i * CHUNK); } finally { fs.closeSync(fd); }
        if (m.got.indexOf(i) < 0) m.got.push(i);
        fs.writeFileSync(mf, JSON.stringify(m));
        return send(200, { ok: true });
      }
      if (m.got.length !== m.cn) return send(400, { error: 'missing_chunks' });
      let st = null; try { st = fs.statSync(part); } catch (e) {}
      if (!st || st.size !== m.size) return send(400, { error: 'bad_size' });
      const head = Buffer.alloc(5), fd = fs.openSync(part, 'r'); try { fs.readSync(fd, head, 0, 5, 0); } finally { fs.closeSync(fd); }
      if (head.toString('latin1') !== '%PDF-') { try { fs.unlinkSync(part); fs.unlinkSync(mf); } catch (e) {} return send(400, { error: 'not_pdf' }); }
      const f = await all(c, uid), used = f.reduce((s, x) => s + (x.s || 0), 0);
      if (used + m.size > QUOTA) { try { fs.unlinkSync(part); fs.unlinkSync(mf); } catch (e) {} return send(413, { error: 'quota', used, quota: QUOTA }); }
      fs.renameSync(part, path.join(D.pdfs, id + '.pdf'));
      try { fs.unlinkSync(mf); } catch (e) {}
      const v = { n: m.n, s: m.size, t: Date.now() };
      await redis(c, [['HSET', H, id, JSON.stringify(v)]]);
      return send(200, { file: Object.assign({ id, k: null }, v) });
    }
    if (a === 'keep') {
      const k = String(b.k || '');
      if (!KEY.test(k)) return send(400, { error: 'bad_key' });
      const [ref] = await redis(c, [['HGET', P + 'pdfk', k]]);
      const m = /^([^:]+):([A-Za-z0-9_-]{20})$/.exec(ref || '');
      if (!m) return send(404, { error: 'not_found' });
      const [raw] = await redis(c, [['HGET', P + 'pdf:' + m[1], m[2]]]);
      const v0 = parse(raw); if (!v0 || v0.k !== k) return send(404, { error: 'not_found' });
      const f = await all(c, uid), used = f.reduce((s, x) => s + (x.s || 0), 0);
      if (f.length >= NMAX) return send(413, { error: 'too_many' });
      if (used + v0.s > QUOTA) return send(413, { error: 'quota', used, quota: QUOTA });
      const id = crypto.randomBytes(15).toString('base64url');
      fs.copyFileSync(path.join(D.pdfs, m[2] + '.pdf'), path.join(D.pdfs, id + '.pdf'));
      const v = { n: v0.n, s: v0.s, t: Date.now() };
      await redis(c, [['HSET', H, id, JSON.stringify(v)]]);
      return send(200, { file: Object.assign({ id, k: null }, v) });
    }
    const id = String(b.id || '');
    if (!ID.test(id)) return send(400, { error: 'bad_id' });
    const [raw] = await redis(c, [['HGET', H, id]]);
    const v = parse(raw); if (!v) return send(404, { error: 'not_found' });
    if (a === 'ren') {
      const n = clean(b.n).replace(/\.pdf$/i, ''); if (!n) return send(400, { error: 'bad_name' });
      v.n = n; await redis(c, [['HSET', H, id, JSON.stringify(v)]]);
      return send(200, { ok: true });
    }
    if (a === 'share') {
      const cmds = [];
      if (v.k) cmds.push(['HDEL', P + 'pdfk', v.k]);
      if (b.on) { v.k = crypto.randomBytes(12).toString('base64url'); cmds.push(['HSET', P + 'pdfk', v.k, uid + ':' + id]); } else delete v.k;
      cmds.push(['HSET', H, id, JSON.stringify(v)]);
      await redis(c, cmds);
      return send(200, { k: v.k || null });
    }
    if (a === 'del') {
      const cmds = [['HDEL', H, id]]; if (v.k) cmds.push(['HDEL', P + 'pdfk', v.k]);
      await redis(c, cmds);
      try { fs.unlinkSync(path.join(D.pdfs, id + '.pdf')); } catch (e) {}
      return send(200, { ok: true });
    }
    return send(400, { error: 'bad_action' });
  } catch (err) {
    return send(502, { error: 'storage' });
  }
};
