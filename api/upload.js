// Envoi de photos et d'audios par l'administrateur.
//  - Sur le serveur Node (Hostinger) : le fichier est envoyé par morceaux et gardé sur le disque du
//    serveur (dossier media/), sans Vercel :
//      POST /api/upload?a=dbegin  { kind, mime, name, size } → { id, chunk, n }
//      POST /api/upload?a=dchunk  { id, i, data }            (base64, 700 Ko max par morceau)
//      POST /api/upload?a=dfinish { id }                     → { url: "media/<kind>/<nom>" }
//    (Authorization: Bearer <jeton du compte administrateur> ; sans disque : 503 no_disk)
//  - Sur Vercel : le navigateur demande ici un jeton d'envoi vers Vercel Blob ; seul l'administrateur l'obtient.
const crypto = require('crypto'), fs = require('fs'), path = require('path');
const { cfg, blobToken, readBody, adminFromToken, mediaDir } = require('./_lib');

const CHUNK = 700 * 1024;
const KINDS = {   // dossier → types acceptés et taille maximale
  guides: { max: 60 * 1024 * 1024, ext: { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/webm': 'webm' } },
  maqama: { max: 150 * 1024 * 1024, ext: { 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/webm': 'webm' } },
};
const BY_NAME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', wav: 'audio/wav', webm: 'audio/webm' };

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  const send = (code, obj) => { res.statusCode = code; res.end(JSON.stringify(obj)); };
  const q = req.query || Object.fromEntries(new URL(req.url, 'http://x').searchParams);
  const a = String(q.a || '');
  const c = cfg();

  if (a === 'dbegin' || a === 'dchunk' || a === 'dfinish') {
    if (req.method !== 'POST') return send(405, { error: 'method' });
    const md = mediaDir();
    if (!md) return send(503, { error: 'no_disk' });
    if (!c) return send(503, { error: 'not_configured' });
    const hm = /^Bearer\s+([A-Za-z0-9_-]{20,100})$/.exec(req.headers.authorization || '');
    const admin = hm ? await adminFromToken(c, hm[1]).catch(() => null) : null;
    if (!admin) return send(403, { error: 'not_admin' });
    const b = await readBody(req, 1200000);
    if (!b) return send(400, { error: 'bad_request' });
    const td = path.join(md, 'tmp');
    if (a === 'dbegin') {
      const K = KINDS[b.kind];
      if (!K) return send(400, { error: 'bad_kind' });
      const size = Math.round(+b.size);
      if (!(size > 0 && size <= K.max)) return send(413, { error: 'too_large' });
      let mime = String(b.mime || '').split(';')[0].trim().toLowerCase().replace('audio/mp3', 'audio/mpeg');
      if (!K.ext[mime]) mime = BY_NAME[String(b.name || '').toLowerCase().split('.').pop()] || '';
      const ext = K.ext[mime];
      if (!ext) return send(400, { error: 'bad_type' });
      try { const now = Date.now(); for (const f of fs.readdirSync(td)) { const fp = path.join(td, f); if (now - fs.statSync(fp).mtimeMs > 86400000) fs.unlinkSync(fp); } } catch (e) {}
      const id = crypto.randomBytes(15).toString('base64url');
      const meta = { id, kind: b.kind, ext, size, n: Math.ceil(size / CHUNK), got: [], t: Date.now() };
      fs.writeFileSync(path.join(td, 'u' + id + '.part'), Buffer.alloc(0));
      fs.writeFileSync(path.join(td, 'u' + id + '.json'), JSON.stringify(meta));
      return send(200, { id, chunk: CHUNK, n: meta.n });
    }
    const id = String(b.id || '');
    if (!/^[A-Za-z0-9_-]{16,40}$/.test(id)) return send(400, { error: 'bad_id' });
    let m = null; try { m = JSON.parse(fs.readFileSync(path.join(td, 'u' + id + '.json'), 'utf8')); } catch (e) {}
    if (!m) return send(404, { error: 'not_found' });
    const part = path.join(td, 'u' + id + '.part');
    if (a === 'dchunk') {
      const i = +b.i, d = String(b.data || '');
      if (!(Number.isInteger(i) && i >= 0 && i < m.n)) return send(400, { error: 'bad_chunk' });
      if (!/^[A-Za-z0-9+/=]+$/.test(d) || d.length > Math.ceil(CHUNK / 3) * 4) return send(400, { error: 'bad_chunk' });
      const buf = Buffer.from(d, 'base64');
      if (buf.length !== (i < m.n - 1 ? CHUNK : m.size - i * CHUNK)) return send(400, { error: 'bad_chunk' });
      const fd = fs.openSync(part, 'r+'); try { fs.writeSync(fd, buf, 0, buf.length, i * CHUNK); } finally { fs.closeSync(fd); }
      if (m.got.indexOf(i) < 0) m.got.push(i);
      fs.writeFileSync(path.join(td, 'u' + id + '.json'), JSON.stringify(m));
      return send(200, { ok: true });
    }
    if (m.got.length !== m.n) return send(400, { error: 'missing_chunks' });
    let st = null; try { st = fs.statSync(part); } catch (e) {}
    if (!st || st.size !== m.size) return send(400, { error: 'bad_size' });
    const name = id + '.' + m.ext;
    fs.renameSync(part, path.join(md, m.kind, name));
    try { fs.unlinkSync(path.join(td, 'u' + id + '.json')); } catch (e) {}
    return send(200, { url: 'media/' + m.kind + '/' + name, size: m.size });
  }

  // ---- Vercel Blob (jeton d'envoi) ----
  const token = blobToken();
  if (!c || !token) return send(503, { error: 'not_configured' });
  if (req.method !== 'POST') return send(405, { error: 'method' });
  const { handleUpload } = require('@vercel/blob/client');
  const body = await readBody(req);
  if (!body) return send(400, { error: 'bad_request' });
  try {
    const json = await handleUpload({
      body, request: req, token,
      onBeforeGenerateToken: async (pathname, clientPayload) => {
        const admin = await adminFromToken(c, clientPayload);
        if (!admin) throw new Error('not_admin');
        const mq = /^(maqama|audios)\/[A-Za-z0-9._-]{1,120}$/.test(pathname);
        if (!mq && !/^guides\/[A-Za-z0-9._-]{1,120}$/.test(pathname)) throw new Error('bad_path');
        return {
          allowedContentTypes: ['image/jpeg', 'image/png', 'image/webp', 'audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/ogg', 'audio/wav', 'audio/x-m4a', 'audio/webm'],
          maximumSizeInBytes: (mq ? 150 : 60) * 1024 * 1024,
          addRandomSuffix: true,
        };
      },
    });
    return send(200, json);
  } catch (err) {
    return send(err.message === 'not_admin' ? 403 : 400, { error: err.message === 'not_admin' ? 'not_admin' : 'upload_refused' });
  }
};
