// 网易云听歌 · SillyTavern 服务器插件
// 放在 SillyTavern/plugins/netease/ ，config.yaml 里 enableServerPlugins: true ，重启酒馆。
// 网页不能直接连网易云（跨域 + 加密），这个插件在酒馆服务器上帮忙转一下。
// 登录信息只存在本机这个文件夹里的 cookie.json。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const qrcode = require('./qrcode.cjs');
const DIR = path.dirname(fileURLToPath(import.meta.url));
const CK = path.join(DIR, 'cookie.json');
const VERSION = '1.0.0';

export const info = { id: 'netease', name: '网易云听歌', description: '网易云扫码登录、歌单、喜欢、搜索和播放的中转。' };

// ---------- weapi 加密 ----------
const PRESET = '0CoJUm6Qyw8W8jud', IV = '0102030405060708';
const MOD = BigInt('0x00e0b509f6259df8642dbc35662901477df22677ec152b5ff68ace615bb7b725152b3ab17a876aea8a5aa76d2e417629ec4ee341f56135fccf695280104e0312ecbda92557c93870114af6c9d05c4f7f0c3685b7a46bee255932575cce10b424d813cfe4875d3e82047b97ddef52741d546b8e289dc6935b3ece0462db0a22b8e7');
const EXP = 65537n;
const B62 = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
function aes(text, key) { const c = crypto.createCipheriv('aes-128-cbc', Buffer.from(key), Buffer.from(IV)); return Buffer.concat([c.update(Buffer.from(text)), c.final()]).toString('base64'); }
function modPow(b, e, m) { let r = 1n; b %= m; while (e > 0n) { if (e & 1n) r = r * b % m; e >>= 1n; b = b * b % m; } return r; }
function rsa(text) { const hex = Buffer.from(text.split('').reverse().join('')).toString('hex'); return modPow(BigInt('0x' + hex), EXP, MOD).toString(16).padStart(256, '0'); }
function weapi(obj) {
  const sk = Array.from(crypto.randomBytes(16), b => B62[b % 62]).join('');
  return { params: aes(aes(JSON.stringify(obj), PRESET), sk), encSecKey: rsa(sk) };
}

// ---------- cookie ----------
let jar = {};
try { jar = JSON.parse(fs.readFileSync(CK, 'utf8')) || {}; } catch { jar = {}; }
function saveJar() { try { fs.writeFileSync(CK, JSON.stringify(jar)); } catch (e) { console.warn('[netease] 保存登录失败', e.message); } }
function takeCookies(res) {
  const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : (res.headers.get('set-cookie') || '').split(/,(?=\s*[A-Za-z0-9_]+=)/);
  let changed = false;
  for (const c of list) { const m = /^\s*([^=;\s]+)=([^;]*)/.exec(c || ''); if (!m) continue; if (/expires=Thu, 01 Jan 1970/i.test(c) || m[2] === '') { if (jar[m[1]]) { delete jar[m[1]]; changed = true; } } else { jar[m[1]] = m[2]; changed = true; } }
  if (changed) saveJar();
}
function cookieStr() {
  const base = { os: 'pc', appver: '2.10.13', __remember_me: 'true' };
  if (!jar.NMTID) base.NMTID = crypto.randomBytes(16).toString('hex');
  if (!jar._ntes_nuid) base._ntes_nuid = crypto.randomBytes(16).toString('hex');
  return Object.entries(Object.assign(base, jar)).map(([k, v]) => `${k}=${v}`).join('; ');
}
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

async function call(uri, data = {}) {
  data = Object.assign({}, data, { csrf_token: jar.__csrf || '' });
  const body = new URLSearchParams(weapi(data)).toString();
  const url = 'https://music.163.com/weapi/' + uri.replace(/^\/+/, '') + (uri.includes('?') ? '&' : '?') + 'csrf_token=' + (jar.__csrf || '');
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 15000);
  try {
    const res = await fetch(url, { method: 'POST', body, signal: ctl.signal, headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA, Referer: 'https://music.163.com/', Origin: 'https://music.163.com', Cookie: cookieStr() } });
    takeCookies(res);
    const txt = await res.text();
    try { return JSON.parse(txt); } catch { return { code: res.status, msg: txt.slice(0, 200) }; }
  } finally { clearTimeout(t); }
}

const https = u => (u || '').replace(/^http:\/\//, 'https://');
const song = s => s && ({ id: s.id, name: s.name, ar: (s.ar || s.artists || []).map(a => a.name).join(' / '), al: (s.al || s.album || {}).name || '', pic: https((s.al || s.album || {}).picUrl || ''), dt: s.dt || s.duration || 0, fee: s.fee });

async function songDetails(ids) {
  const out = [];
  for (let i = 0; i < ids.length; i += 400) {
    const part = ids.slice(i, i + 400);
    const r = await call('v3/song/detail', { c: JSON.stringify(part.map(id => ({ id }))) });
    const map = new Map((r.songs || []).map(s => [s.id, s]));
    part.forEach(id => { const s = map.get(id); if (s) out.push(song(s)); });
  }
  return out;
}
async function me() {
  const r = await call('w/nuser/account/get');
  const p = r && r.profile; return p ? { uid: p.userId, name: p.nickname, avatar: https(p.avatarUrl) } : null;
}

const H = {
  async ping() { return { ok: true, version: VERSION }; },
  async qr() {
    const r = await call('login/qrcode/unikey', { type: 1 });
    if (!r.unikey) return { error: '拿不到二维码', raw: r };
    const url = 'https://music.163.com/login?codekey=' + r.unikey;
    const q = qrcode(0, 'M'); q.addData(url); q.make();
    return { key: r.unikey, url, svg: q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }) };
  },
  async qrcheck(q) {
    const r = await call('login/qrcode/client/login', { key: q.key, type: 1 });
    // 800 过期 801 等待扫码 802 已扫码待确认 803 成功
    const out = { code: r.code, msg: r.message || '' };
    if (r.code === 803) { out.user = await me(); }
    return out;
  },
  async status() { const u = await me(); return { login: !!u, user: u }; },
  async logout() { try { await call('logout'); } catch { } jar = {}; saveJar(); return { ok: true }; },
  async playlists() {
    const u = await me(); if (!u) return { error: 'login' };
    const r = await call('user/playlist', { uid: u.uid, limit: 1000, offset: 0, includeVideo: true });
    return { uid: u.uid, list: (r.playlist || []).map(p => ({ id: p.id, name: p.name, cover: https(p.coverImgUrl), count: p.trackCount, mine: p.creator && p.creator.userId === u.uid, special: p.specialType === 5 })) };
  },
  async playlist(q) {
    const r = await call('v6/playlist/detail', { id: q.id, n: 100000, s: 8 });
    const pl = r.playlist; if (!pl) return { error: '歌单打不开', raw: r.code };
    const ids = (pl.trackIds || []).map(t => t.id);
    return { id: pl.id, name: pl.name, cover: https(pl.coverImgUrl), songs: await songDetails(ids) };
  },
  async likelist() {
    const u = await me(); if (!u) return { error: 'login' };
    const r = await call('song/like/get', { uid: u.uid }); return { ids: r.ids || [] };
  },
  async like(q) {
    const like = q.like !== 'false';
    const r = await call(`radio/like?alg=itembased&trackId=${q.id}&like=${like}&time=3`, { alg: 'itembased', trackId: q.id, like, time: '3' });
    return { code: r.code, msg: r.message || r.msg || '' };
  },
  async add(q) {
    const r = await call('playlist/manipulate/tracks', { op: q.op === 'del' ? 'del' : 'add', pid: q.pid, trackIds: JSON.stringify([q.id]), imme: 'true' });
    return { code: r.code || r.body && r.body.code, msg: r.message || (r.body && r.body.message) || '' };
  },
  async create(q) { const r = await call('playlist/create', { name: q.name, privacy: 0, type: 'NORMAL' }); return { code: r.code, id: r.id || (r.playlist && r.playlist.id) }; },
  async subscribe(q) { const r = await call(`playlist/${q.t === '2' ? 'unsubscribe' : 'subscribe'}`, { id: q.id }); return { code: r.code, msg: r.message || '' }; },
  async search(q) {
    const r = await call('cloudsearch/pc', { s: q.s || '', type: q.type === 'pl' ? 1000 : 1, limit: 30, offset: +(q.offset || 0), total: true });
    const res = r.result || {};
    if (q.type === 'pl') return { list: (res.playlists || []).map(p => ({ id: p.id, name: p.name, cover: https(p.coverImgUrl), count: p.trackCount })) };
    return { songs: (res.songs || []).map(song) };
  },
  async url(q) {
    let r = await call('song/enhance/player/url/v1', { ids: `[${q.id}]`, level: q.level || 'exhigh', encodeType: 'mp3' });
    let d = (r.data || [])[0];
    if (!d || !d.url) { r = await call('song/enhance/player/url', { ids: `[${q.id}]`, br: 320000 }); d = (r.data || [])[0]; }
    return { url: d && d.url ? https(d.url) : '', free: d ? d.freeTrialInfo : null, code: d ? d.code : r.code };
  },
  async lyric(q) { const r = await call('song/lyric', { id: q.id, lv: -1, kv: -1, tv: -1 }); return { lrc: (r.lrc || {}).lyric || '', tlrc: (r.tlyric || {}).lyric || '' }; },
};


export async function init(router) {
  router.get('/:act', async (req, res) => {
    const fn = H[req.params.act];
    if (!fn) return res.status(404).json({ error: 'unknown' });
    try { res.json(await fn(req.query || {})); }
    catch (e) { console.warn('[netease]', req.params.act, e.message); res.status(500).json({ error: e.name === 'AbortError' ? '连网易云超时' : e.message }); }
  });
  console.log('[netease] 网易云听歌插件已加载 v' + VERSION);
}
export async function exit() { }
