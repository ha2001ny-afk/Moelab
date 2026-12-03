/* بوابة Cloudflare Pages: لا تُعطى ملفات التجارب إلا لمشترك يحمل رخصة موقّعة صالحة.
   الرخصة (token) يوقّعها خادم Apps Script بمفتاح خاص، ونتحقق منها هنا بالمفتاح العام نفسه
   المستخدم في license-guard.js. الصفحات الرئيسية والأيقونات والتطبيقات تبقى عامة. */

import EXP_MAP from './exp-map.js';

const PUBLIC_KEY_B64 = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAvVxUxIItvLiVC58dDWWvI4IQf6G9mKldhHcRecQPWQ8obDAnENpuY7DyYLi/gOCztCZsCWvhwQymYsjo8jSneUDRl+Fa77evOfms26nnutWTt8GS1h0tAzleH3Pl+Gb/2AAG4mSffJzMunpsKukArHsEwfmCeDCPa5DAdDqKMxylnl0l9RbcbutgIzo61VegdDuhBUwfrmezBHaJS674Y4VN2f5ITXSHdeAPKI0zfnVwJuB5lyCfYVOB0NWJzEG2zC7oRFuxydCO65kygwudrqOat7kK6H1MrLgjQYnZBKCBchOlc09rd060BcdIUNXkcG8WRHLGLdlNR+vSBWhRBwIDAQAB';

// صفحات عامة (بدون .html): المنصات وصفحات الدخول والتحويل
const PUBLIC_PAGES = new Set([
  '', 'index', 'app', 'portal', 'portal_test', 'portal_pen', 'biology', 'biology_en',
  'portal_old', 'biology_old', 'biology_en_old', 'portal_dev', 'app_dev'
]);

// الفصل الأول من كل مادة مجاني للجميع (نفس FREE_CHAPTERS في portal.html)
const FREE_CHAPTERS = new Set(['phy_ch1', 'chem_ch1', 'bio_ch1', 'm3_phy_ch1', 'm3_chem_ch1', 'm3_bio_ch1']);
const PUBLIC_DIRS = /^\/(bio-quiz|bio-quiz-dev)(\/|$)/i;

// ملفات الكود والإعدادات لا تُعرض أبداً
const BLOCKED = [
  /^\/(android-app|bioquiz-app|tools|functions|\.github|\.git)(\/|$)/i,
  /\.(gs|md|jks|keystore|pem|gradle|java|kt|yml|yaml|sh|py|properties|txt)$/i,
  /^\/(\.gitignore|_routes\.json)$/i
];

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow'
};

let keyPromise = null;
function publicKey() {
  if (!keyPromise) {
    keyPromise = crypto.subtle.importKey('spki', b64ToBytes(PUBLIC_KEY_B64),
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  }
  return keyPromise;
}

function b64ToBytes(b64) {
  b64 = String(b64).replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4) b64 += '=';
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function verifyToken(token, now = Date.now()) {
  if (!token || typeof token !== 'string' || token.length > 4096) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  try {
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', await publicKey(),
      b64ToBytes(parts[1]), new TextEncoder().encode(parts[0]));
    if (!ok) return null;
    const p = JSON.parse(new TextDecoder().decode(b64ToBytes(parts[0])));
    if (!p || !p.k || typeof p.fe !== 'number' || p.fe < now) return null; // انتهت مدة الرخصة
    if (p.oe && p.oe < now) return null;                                   // انتهى الاشتراك
    return p;
  } catch (e) {
    return null;
  }
}

// نفس منطق صلاحيات المنصة (isSubjectAllowed / isChapterAllowed في portal.html)
function subjOf(ch) {
  return ch.startsWith('m3_bio') ? 'm3_biology' : ch.startsWith('m3_phy') ? 'm3_physics' : ch.startsWith('m3_chem') ? 'm3_chemistry'
    : ch.startsWith('phy') ? 'physics' : ch.startsWith('chem') ? 'chemistry' : 'biology';
}
function subjectAllowed(perms, subj) {
  if (subj === 'm3_biology') return perms.includes('m3_biology') || perms.some((p) => p.startsWith('m3_bio_ch'));
  if (subj === 'm3_physics') return perms.includes('m3_physics') || perms.some((p) => p.startsWith('m3_phy_ch'));
  if (subj === 'm3_chemistry') return perms.includes('m3_chemistry') || perms.some((p) => p.startsWith('m3_chem_ch'));
  if (subj === 'physics' && (perms.includes('physics') || perms.includes('فيزياء') || perms.includes('ch1') || perms.includes('ch2'))) return true;
  if (subj === 'biology' && (perms.includes('biology') || perms.includes('احياء') || perms.includes('أحياء') || perms.includes('bio'))) return true;
  if (subj === 'chemistry' && (perms.includes('chemistry') || perms.includes('كيمياء') || perms.includes('chem'))) return true;
  if (subj === 'physics' && perms.some((p) => p.startsWith('phy_'))) return true;
  if (subj === 'biology' && perms.some((p) => p.startsWith('bio_'))) return true;
  if (subj === 'chemistry' && perms.some((p) => p.startsWith('chem_'))) return true;
  return false;
}
export function chapterAllowed(permString, ch) {
  const perms = String(permString || '').split(',').map((s) => s.trim().toLowerCase());
  if (perms.includes('all') || perms.includes('*') || perms.includes('admin')) return true;
  const subj = subjOf(ch);
  if (!subjectAllowed(perms, subj)) return false;
  const prefix = { physics: 'phy_', chemistry: 'chem_', biology: 'bio_', m3_biology: 'm3_bio_ch', m3_physics: 'm3_phy_ch', m3_chemistry: 'm3_chem_ch' }[subj];
  return perms.some((p) => p.startsWith(prefix)) ? perms.includes(ch) : true;
}

function tokenFrom(request, url) {
  const q = url.searchParams.get('t');
  if (q) return q;
  const m = (request.headers.get('Cookie') || '').match(/(?:^|;\s*)moe_t=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : '';
}

function withHeaders(res, extra) {
  const r = new Response(res.body, res);
  for (const [k, v] of Object.entries({ ...SECURITY_HEADERS, ...extra })) r.headers.set(k, v);
  return r;
}

function denied(notIncluded) {
  const html = `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>للمشتركين فقط</title></head>
<body style="font-family:Tahoma,Arial,sans-serif;text-align:center;padding:30vh 16px 0;background:#fff;color:#3b1d00">
<div style="font-size:48px">🔒</div><h2>${notIncluded ? 'هذه التجربة غير مشمولة باشتراكك' : 'هذه التجربة متاحة للمشتركين فقط'}</h2>
<p>${notIncluded ? 'للاشتراك بهذه المادة تواصل مع إدارة المنصة.' : 'افتح التجربة من داخل المنصة بعد إدخال كود الاشتراك.'}</p>
<a href="portal.html" target="_top" style="color:#EE6200;font-weight:bold">الذهاب إلى المنصة</a></body></html>`;
  return new Response(html, {
    status: 403,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY_HEADERS }
  });
}

export async function onRequest(ctx) {
  const { request } = ctx;
  const url = new URL(request.url);
  let path;
  try { path = decodeURIComponent(url.pathname); } catch (e) { return new Response('Bad request', { status: 400 }); }

  if (BLOCKED.some((r) => r.test(path))) {
    return new Response('Not found', { status: 404, headers: SECURITY_HEADERS });
  }

  const name = path.replace(/^\/+/, '').replace(/\/+$/, '').replace(/\.html?$/i, '');
  const isPage = /\.html?$/i.test(path) || !/\.[a-z0-9]{1,8}$/i.test(path);
  const isPublic = !isPage || PUBLIC_PAGES.has(name) || PUBLIC_DIRS.test(path);

  if (isPublic) return withHeaders(await ctx.next(), {});

  const freeChapters = EXP_MAP[name.toLowerCase()];
  if (freeChapters && freeChapters.some((ch) => FREE_CHAPTERS.has(ch))) {
    return withHeaders(await ctx.next(), { 'Cache-Control': 'private, no-cache' });
  }

  const payload = await verifyToken(tokenFrom(request, url));
  if (!payload) return denied(false);

  // كل مشترك يحصل على محاكيات المواد/الفصول المشمولة باشتراكه فقط
  const chapters = EXP_MAP[name.toLowerCase()];
  if (chapters && !chapters.some((ch) => chapterAllowed(payload.p, ch))) return denied(true);

  // لا تُخزَّن صفحات التجارب في ذاكرة Cloudflare المشتركة، فقط في جهاز المشترك
  return withHeaders(await ctx.next(), { 'Cache-Control': 'private, no-cache' });
}
