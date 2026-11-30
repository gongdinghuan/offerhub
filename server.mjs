import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve, extname, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { initCatalog, getCatalog, handleCatalog, catalogVersion } from './lib/catalog.mjs';
import { initPersonal, currentUser, handlePersonal } from './lib/personal.mjs';
import { handleAdmin } from './lib/admin.mjs';
import { createLimiter } from './lib/throttle.mjs';
import { refresh, feedHealth } from './lib/feeds.mjs';
import { createSchedule } from './lib/schedule.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const publicDir = resolve(root, 'public');
const contentTypes = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.svg':'image/svg+xml', '.png':'image/png', '.ico':'image/x-icon' };
const defaultLimits = {
  authAccount: { limit: 10, windowMs: 10 * 60000 }, // per network address and username
  authAddress: { limit: 40, windowMs: 10 * 60000 }, // per address: every password check costs a key derivation
  write: { limit: 30, windowMs: 10 * 60000 },       // per signed-in account: reviews and source reports
};
const accountKey = (address, name) => address + '|' + String(name ?? '').normalize('NFKC').trim().toLowerCase().slice(0, 40);

function send(res, status, body, headers) {
  res.writeHead(status, {...headers, 'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  res.end(JSON.stringify(body));
}

// Platform snapshots pasted into the console are the only large body; everything else stays small.
const bodyLimit = pathname => pathname === '/api/admin/import' ? 1048576 : 65536;

async function readJson(req, limit = 65536) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > limit) throw Object.assign(new Error('提交内容过长'), {status:413});
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

export function createApp({ database = process.env.OFFERHUB_DB || resolve(root, 'runtime/offerhub.sqlite'), limits = {}, syncAt = process.env.OFFERHUB_SYNC_AT ?? '03:30' } = {}) {
  if (database !== ':memory:') mkdirSync(dirname(database), {recursive:true});
  const db = new DatabaseSync(database);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  initPersonal(db);
  initCatalog(db);
  // Every feed the server can reach is brought in once a day. A start after a missed day catches up;
  // OFFERHUB_SYNC_AT=off leaves the timing to an external scheduler calling the CLI instead.
  const schedule = createSchedule({ at: syncAt, run: async (_reason, selected) => ({ results: await refresh(db, selected) }), log: (reason, last) => console.log('刷新', reason, JSON.stringify(last)) })
    .start(feedHealth(db));
  const limiter = createLimiter({...defaultLimits, ...limits});
  // Returns the retry delay for requests that exceed a limit, and the key to clear after a successful sign-in.
  async function limitRequest(req, user, pathname, readJson) {
    const address = req.socket?.remoteAddress || 'unknown';
    if (req.method === 'POST' && /^\/api\/auth\/(login|register)$/.test(pathname)) {
      const { name } = await readJson().catch(() => ({}));
      const account = accountKey(address, name);
      const mine = limiter.check('authAccount', account);
      const total = limiter.check('authAddress', address);
      if (mine.allowed && total.allowed) return { account };
      return { account, retryAfter: Math.max(mine.allowed ? 0 : mine.retryAfter, total.allowed ? 0 : total.retryAfter), message: '尝试次数过多，请稍后再试' };
    }
    if (user && ['POST','PATCH'].includes(req.method) && /^\/api\/(reviews(\/[\w-]+)?|reports)$/.test(pathname)) {
      const write = limiter.check('write', user.id);
      if (!write.allowed) return { retryAfter: write.retryAfter, message: '提交过于频繁，请稍后再试' };
    }
    return null;
  }
  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','strict-origin-when-cross-origin');
    res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    try {
      const pathname = new URL(req.url,'http://localhost').pathname;
      if (pathname.startsWith('/api/')) {
        if (!['GET','HEAD'].includes(req.method)) {
          const origin = req.headers.origin;
          let sameOrigin = false;
          if (origin) try { sameOrigin = new URL(origin).host === req.headers.host; } catch { sameOrigin = false; }
          if (origin && !sameOrigin) return send(res,403,{error:'请求来源无效'});
          if (!req.headers['content-type']?.startsWith('application/json')) return send(res,415,{error:'请使用 JSON 提交'});
        }
        const user = currentUser(req, db);
        // The body is read once per request so that rate limiting and handlers see the same JSON.
        let body;
        const limit = bodyLimit(pathname);
        const ctx = {db,user,send,pathname,schedule:schedule.state,readJson:() => (body ??= readJson(req, limit))};
        const limitHit = await limitRequest(req, user, pathname, ctx.readJson);
        if (limitHit?.retryAfter) return send(res,429,{error:limitHit.message},{'Retry-After':String(limitHit.retryAfter)});
        if (req.method === 'GET' && pathname === '/api/catalog/version') return send(res,200,{version:catalogVersion(db)});
        if (req.method === 'GET' && pathname === '/api/catalog') return send(res,200,getCatalog(db,true));
        if (await handlePersonal(req,res,ctx) || await handleCatalog(req,res,ctx) || await handleAdmin(req,res,ctx)) {
          if (limitHit?.account && /^\/api\/auth\/(login|register)$/.test(pathname) && res.statusCode < 300) limiter.reset('authAccount', limitHit.account);
          return;
        }
        return send(res,404,{error:'找不到该接口'});
      }
      if (!['GET','HEAD'].includes(req.method)) return send(res,405,{error:'请求方式无效'});
      const filename = resolve(publicDir,'.' + decodeURIComponent(pathname === '/' ? '/index.html' : pathname));
      if (!filename.startsWith(publicDir+sep) || !contentTypes[extname(filename)]) return send(res,404,{error:'页面不存在'});
      let data;
      try { data = readFileSync(filename); } catch { return send(res,404,{error:'页面不存在'}); }
      res.writeHead(200,{'Content-Type':contentTypes[extname(filename)]+'; charset=utf-8','Cache-Control':'no-cache'});
      res.end(req.method === 'HEAD' ? undefined : data);
    } catch (err) {
      const status = err.status || err.statusCode || (err instanceof SyntaxError || err instanceof URIError ? 400 : 500);
      if (status >= 500) console.error(err);
      if (!res.headersSent) send(res,status,{error: status >= 500 ? '暂时无法完成请求，请稍后重试' : status === 400 && err instanceof SyntaxError ? '提交内容格式错误' : err.message});
      else res.end();
    }
  });
  server.once('close',()=>{
    const pending = schedule.stop();
    if (pending) pending.then(() => db.close(), () => db.close());
    else db.close();
  });
  return {server,db};
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT || 4173);
  const {server} = createApp();
  server.listen(port,host,()=>console.log('OfferHub 已启动 http://'+host+':'+server.address().port));
}
