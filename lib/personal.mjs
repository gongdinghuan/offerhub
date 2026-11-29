import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const stages = ['', '待投递', '已投递', '面试中', '已获录用', '已结束'];
const sessionDays = 30;
const now = () => new Date().toISOString();
const invalid = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };

export function initPersonal(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE,
      salt TEXT NOT NULL, password_hash TEXT NOT NULL, profile TEXT NOT NULL DEFAULT '{}'
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tracks (
      user_id INTEGER NOT NULL REFERENCES users(id), job_id TEXT NOT NULL,
      saved INTEGER NOT NULL DEFAULT 0, stage TEXT NOT NULL DEFAULT '', channel TEXT NOT NULL DEFAULT '',
      applied_date TEXT NOT NULL DEFAULT '', feedback_date TEXT NOT NULL DEFAULT '',
      remind_at TEXT NOT NULL DEFAULT '', remind_kind TEXT NOT NULL DEFAULT 'custom',
      note TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL, PRIMARY KEY(user_id,job_id)
    );
    CREATE TABLE IF NOT EXISTS track_history (
      id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), job_id TEXT NOT NULL,
      stage TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS history_owner ON track_history(user_id,id DESC);
    CREATE TABLE IF NOT EXISTS notifications (
      user_id INTEGER NOT NULL REFERENCES users(id), job_id TEXT NOT NULL, event_key TEXT NOT NULL,
      body TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(user_id,job_id,event_key)
    );
    CREATE TABLE IF NOT EXISTS notification_reads (
      user_id INTEGER NOT NULL, job_id TEXT NOT NULL, event_key TEXT NOT NULL,
      PRIMARY KEY (user_id,job_id,event_key),
      FOREIGN KEY (user_id,job_id,event_key) REFERENCES notifications(user_id,job_id,event_key) ON DELETE CASCADE
    );
  `);
  // Databases created before the admin console existed gain the column in place.
  if(!db.prepare('PRAGMA table_info(users)').all().some(column=>column.name==='is_admin'))
    db.exec('ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0');
}

// Promotion is an operator action; it takes effect on the next request because the flag is read per request.
export function setAdmin(db,name,on) {
  const result=db.prepare('UPDATE users SET is_admin=? WHERE name_key=?').run(Number(Boolean(on)),name.normalize('NFKC').trim().toLowerCase());
  if(!result.changes) throw Object.assign(new Error('没有该用户'),{status:404});
  return Boolean(on);
}

function tokenHash(req) {
  const token = /(?:^|;\s*)oh_session=([0-9a-f]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
  return token ? createHash('sha256').update(token).digest('hex') : '';
}

export function currentUser(req, db) {
  const token = tokenHash(req);
  if (!token) return null;
  const row=db.prepare(`SELECT u.id,u.name,u.is_admin FROM users u JOIN sessions s ON u.id=s.user_id
    WHERE s.token_hash=? AND s.expires_at>?`).get(token, Date.now());
  // The admin flag travels with every request so that demoting an account closes the console at once.
  return row ? {id:row.id,name:row.name,admin:Boolean(row.is_admin)} : null;
}

function setCookie(req, res, token, maxAge) {
  const secure = req.socket?.encrypted || process.env.OFFERHUB_SECURE_COOKIE === '1';
  res.setHeader('Set-Cookie', 'oh_session=' + token + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + maxAge + (secure ? '; Secure' : ''));
}

function session(req, res, db, id) {
  const token = randomBytes(32).toString('hex');
  db.prepare('DELETE FROM sessions WHERE expires_at<=? OR token_hash=?').run(Date.now(),tokenHash(req));
  db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(createHash('sha256').update(token).digest('hex'),id,Date.now()+sessionDays*86400000);
  setCookie(req, res, token, sessionDays*86400);
}

function field(value, max, label) {
  if (typeof value !== 'string' || value.length > max) invalid(label + '格式或长度不正确');
  return value.trim();
}

async function authenticate(req, res, db, data, creating) {
  const name = field(data.name,40,'用户名').normalize('NFKC').trim();
  const key = name.toLowerCase();
  const password = data.password;
  if (/[\p{C}]/u.test(name) || name.length < 2 || name.length > 40) invalid('请输入 2 至 40 个字符的用户名');
  if (typeof password !== 'string' || password.length > 128 || (creating && password.length < 8)) invalid('密码需为 8 至 128 个字符');
  let account = db.prepare('SELECT * FROM users WHERE name_key=?').get(key);
  if (creating) {
    if (account) invalid('此用户名已被使用',409);
    const salt = randomBytes(16).toString('hex');
    const hash = await derive(password,salt,64);
    const result = db.prepare('INSERT INTO users(name,name_key,salt,password_hash) VALUES (?,?,?,?) ON CONFLICT(name_key) DO NOTHING').run(name,key,salt,hash.toString('hex'));
    if (!result.changes) invalid('此用户名已被使用',409);
    account = {id:Number(result.lastInsertRowid),name};
  } else {
    const hash = await derive(password, account?.salt || '19f26a3078a1cd70bb1c7e394744bbd7',64);
    if (!account || !timingSafeEqual(hash,Buffer.from(account.password_hash,'hex'))) invalid('用户名或密码不正确',401);
  }
  session(req,res,db,account.id);
  return {id:account.id,name:account.name};
}

const trackFields = `job_id AS jobId, saved, stage, channel, applied_date AS appliedDate,
  feedback_date AS feedbackDate, remind_at AS remindAt, remind_kind AS remindKind, note, updated_at AS updatedAt`;

function workspace(db, user) {
  if (!user) return {user:null,tracks:[],profile:{},notifications:[],history:[]};
  return {
    user,
    tracks: db.prepare('SELECT '+trackFields+' FROM tracks WHERE user_id=? ORDER BY updated_at DESC').all(user.id)
      .map(t => ({...t,saved:Boolean(t.saved)})),
    profile: JSON.parse(db.prepare('SELECT profile FROM users WHERE id=?').get(user.id).profile),
    notifications: db.prepare(`SELECT n.job_id AS jobId,n.event_key AS eventKey,n.body,n.created_at AS createdAt,
      r.user_id IS NOT NULL AS seen FROM notifications n LEFT JOIN notification_reads r USING(user_id,job_id,event_key)
      WHERE n.user_id=? ORDER BY n.created_at DESC`).all(user.id).map(({seen,...n})=>({...n,read:Boolean(seen)})),
    history: db.prepare('SELECT job_id AS jobId,stage,created_at AS createdAt FROM track_history WHERE user_id=? ORDER BY id DESC').all(user.id)
  };
}

function calendarDay(value, label) {
  const v = field(value,10,label);
  if (!v) return '';
  const date = new Date(v+'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0,10)!==v) invalid(label+'无效');
  return v;
}

function reminder(value) {
  const v=field(value,40,'提醒时间');
  if (!v) return '';
  if (!/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,3})?)?(Z|[+-]\d\d:\d\d)$/.test(v) || !Number.isFinite(Date.parse(v))) invalid('提醒时间需含时区');
  calendarDay(v.slice(0,10),'提醒日期');
  return new Date(v).toISOString();
}

function updateTrack(db,userId,jobId,data) {
  if (!db.prepare('SELECT 1 FROM jobs WHERE id=?').get(jobId)) invalid('岗位不存在',404);
  const previous = db.prepare('SELECT '+trackFields+' FROM tracks WHERE user_id=? AND job_id=?').get(userId,jobId);
  const next = {saved:0,stage:'',channel:'',appliedDate:'',feedbackDate:'',remindAt:'',remindKind:'custom',note:'',...previous};
  if ('saved' in data) {
    if (typeof data.saved !== 'boolean') invalid('收藏状态无效');
    next.saved = Number(data.saved);
  }
  if ('stage' in data) {
    if (!stages.includes(data.stage)) invalid('求职进度无效');
    next.stage = data.stage;
  }
  if ('channel' in data) next.channel = field(data.channel,160,'投递渠道');
  if ('note' in data) next.note = field(data.note,3000,'个人笔记');
  if ('appliedDate' in data) next.appliedDate = calendarDay(data.appliedDate,'投递日期');
  if ('feedbackDate' in data) next.feedbackDate = calendarDay(data.feedbackDate,'反馈日期');
  if ('remindAt' in data) next.remindAt = reminder(data.remindAt);
  if ('remindKind' in data) {
    if (!['custom','deadline'].includes(data.remindKind)) invalid('提醒类型无效');
    next.remindKind = data.remindKind;
  }
  const stamp = now();
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!next.saved && !next.stage && !next.channel && !next.note && !next.appliedDate && !next.feedbackDate && !next.remindAt) {
      db.prepare('DELETE FROM tracks WHERE user_id=? AND job_id=?').run(userId,jobId);
    } else {
      db.prepare(`INSERT INTO tracks(user_id,job_id,saved,stage,channel,applied_date,feedback_date,remind_at,remind_kind,note,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id,job_id) DO UPDATE SET saved=excluded.saved,stage=excluded.stage,
        channel=excluded.channel,applied_date=excluded.applied_date,feedback_date=excluded.feedback_date,
        remind_at=excluded.remind_at,remind_kind=excluded.remind_kind,note=excluded.note,updated_at=excluded.updated_at`)
        .run(userId,jobId,next.saved,next.stage,next.channel,next.appliedDate,next.feedbackDate,next.remindAt,next.remindKind,next.note,stamp);
    }
    if (next.stage && next.stage !== previous?.stage) {
      db.prepare('INSERT INTO track_history(user_id,job_id,stage,created_at) VALUES (?,?,?,?)').run(userId,jobId,next.stage,stamp);
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

export async function handlePersonal(req,res,{db,user,readJson,send}) {
  const path = new URL(req.url,'http://localhost').pathname;
  if (path === '/api/me' && req.method === 'GET') { send(res,200,workspace(db,user)); return true; }
  const auth = req.method === 'POST' && /^\/api\/auth\/(register|login|logout)$/.exec(path);
  const track = ['PATCH','DELETE'].includes(req.method) && /^\/api\/tracks\/([^/]+)$/.exec(path);
  const profile = req.method === 'PATCH' && path === '/api/profile';
  const acknowledge = req.method === 'PATCH' && path === '/api/notifications/read';
  if (!auth && !track && !profile && !acknowledge) return false;
  if (auth && auth[1] === 'logout') {
    db.prepare('DELETE FROM sessions WHERE token_hash=?').run(tokenHash(req));
    setCookie(req,res,'',0);
    send(res,200,{ok:true}); return true;
  }
  if (!auth && !user) invalid('请先登录',401);
  if (track && req.method === 'DELETE') {    // Removing a record also removes its stage history; repeating the request is harmless.
    const jobId = decodeURIComponent(track[1]);
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('DELETE FROM tracks WHERE user_id=? AND job_id=?').run(user.id, jobId);
      db.prepare('DELETE FROM track_history WHERE user_id=? AND job_id=?').run(user.id, jobId);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    send(res,200,workspace(db,user));
    return true;
  }
  const data = await readJson(req);
  if (!data || typeof data !== 'object' || Array.isArray(data)) invalid('提交内容无效');
  if (auth) {
    const creating = auth[1] === 'register';
    send(res,creating ? 201 : 200,{user:await authenticate(req,res,db,data,creating)}); return true;
  }
  if (track) updateTrack(db,user.id,decodeURIComponent(track[1]),data);
  if (acknowledge) {
    db.prepare(`INSERT OR IGNORE INTO notification_reads(user_id,job_id,event_key)
      SELECT user_id,job_id,event_key FROM notifications WHERE user_id=?`).run(user.id);
  }
  if (profile) {
    const value=JSON.parse(db.prepare('SELECT profile FROM users WHERE id=?').get(user.id).profile);
    for (const key of ['city','role','salary']) {
      if (key in data) value[key]=field(data[key],100,'求职意向');
    }
    db.prepare('UPDATE users SET profile=? WHERE id=?').run(JSON.stringify(value),user.id);
  }
  send(res,200,workspace(db,user));
  return true;
}
