/* بوابة Cloudflare Pages: لا تُعطى ملفات التجارب إلا لمشترك يحمل رخصة موقّعة صالحة.
   الرخصة (token) يوقّعها خادم Apps Script بمفتاح خاص، ونتحقق منها هنا بالمفتاح العام نفسه
   المستخدم في license-guard.js. الصفحات الرئيسية والأيقونات والتطبيقات تبقى عامة. */

const PUBLIC_KEY_B64 = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAvVxUxIItvLiVC58dDWWvI4IQf6G9mKldhHcRecQPWQ8obDAnENpuY7DyYLi/gOCztCZsCWvhwQymYsjo8jSneUDRl+Fa77evOfms26nnutWTt8GS1h0tAzleH3Pl+Gb/2AAG4mSffJzMunpsKukArHsEwfmCeDCPa5DAdDqKMxylnl0l9RbcbutgIzo61VegdDuhBUwfrmezBHaJS674Y4VN2f5ITXSHdeAPKI0zfnVwJuB5lyCfYVOB0NWJzEG2zC7oRFuxydCO65kygwudrqOat7kK6H1MrLgjQYnZBKCBchOlc09rd060BcdIUNXkcG8WRHLGLdlNR+vSBWhRBwIDAQAB';

// صفحات عامة (بدون .html): المنصات وصفحات الدخول والتحويل
const PUBLIC_PAGES = new Set([
  '', 'index', 'app', 'portal', 'portal_test', 'portal_pen', 'biology', 'biology_en',
  'portal_old', 'biology_old', 'biology_en_old'
]);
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

function denied() {
  const html = `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>للمشتركين فقط</title></head>
<body style="font-family:Tahoma,Arial,sans-serif;text-align:center;padding:30vh 16px 0;background:#fff;color:#3b1d00">
<div style="font-size:48px">🔒</div><h2>هذه التجربة متاحة للمشتركين فقط</h2>
<p>افتح التجربة من داخل المنصة بعد إدخال كود الاشتراك.</p>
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

  const payload = await verifyToken(tokenFrom(request, url));
  if (!payload) return denied();

  // لا تُخزَّن صفحات التجارب في ذاكرة Cloudflare المشتركة، فقط في جهاز المشترك
  return withHeaders(await ctx.next(), { 'Cache-Control': 'private, no-cache' });
}
