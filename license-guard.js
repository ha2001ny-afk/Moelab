/* license-guard.js — التحقق من توقيع رخصة الاشتراك (RSA-SHA256).
   الخادم (Google Apps Script) يوقّع الرخصة بمفتاح خاص لا يغادره، والمنصة تتحقق منها هنا بالمفتاح العام.
   أي تعديل يدوي على الرخصة المحفوظة في الجهاز يُبطل التوقيع فتُحذف الرخصة.
   متوافق مع المشتركين الحاليين: الرخص القديمة غير الموقّعة تبقى تعمل حتى تاريخ REQUIRE_SIGNED_FROM
   (أو دائماً إذا كان 0)، وتتحول تلقائياً إلى رخصة موقّعة عند أول اتصال بالإنترنت. */
(function () {
  'use strict';

  var PUBLIC_KEY_B64 = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAvVxUxIItvLiVC58dDWWvI4IQf6G9mKldhHcRecQPWQ8obDAnENpuY7DyYLi/gOCztCZsCWvhwQymYsjo8jSneUDRl+Fa77evOfms26nnutWTt8GS1h0tAzleH3Pl+Gb/2AAG4mSffJzMunpsKukArHsEwfmCeDCPa5DAdDqKMxylnl0l9RbcbutgIzo61VegdDuhBUwfrmezBHaJS674Y4VN2f5ITXSHdeAPKI0zfnVwJuB5lyCfYVOB0NWJzEG2zC7oRFuxydCO65kygwudrqOat7kK6H1MrLgjQYnZBKCBchOlc09rd060BcdIUNXkcG8WRHLGLdlNR+vSBWhRBwIDAQAB';

  // 0 = الرخص غير الموقّعة مقبولة (مرحلة انتقالية). بعد نشر Apps Script الجديد ومرور 30 يوماً
  // ضع هنا تاريخاً بالميلي ثانية، مثلاً Date.UTC(2027, 0, 15)، لتُرفض أي رخصة غير موقّعة بعده.
  var REQUIRE_SIGNED_FROM = 0;

  // بصمات SHA-256 لأكواد لا يُسمح بحفظها على الجهاز للعمل بدون إنترنت (حسابات الإدارة)
  var NO_OFFLINE_HASHES = ['64e48f3bf07307f751c02213b95e0b5e1e8351597dfbe12bce5cbf115591ce3f'];

  var LIC = 'moe_offline_license', DEV = 'moe_device_id';
  var subtle = (window.crypto && window.crypto.subtle) || null;
  var pubKeyPromise = null;

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) {} }

  function b64ToBytes(b64) {
    b64 = String(b64).replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    var bin = atob(b64), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function utf8(bytes) { return new TextDecoder().decode(bytes); }
  function hex(buf) { return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); }
  function sha256(text) { return subtle.digest('SHA-256', new TextEncoder().encode(text)).then(hex); }

  function required() { return REQUIRE_SIGNED_FROM > 0 && Date.now() >= REQUIRE_SIGNED_FROM; }

  function deviceId() {
    var d = lsGet(DEV);
    if (!d || !/^[a-f0-9]{32}$/.test(d)) {
      var a = new Uint8Array(16);
      try { crypto.getRandomValues(a); } catch (e) { for (var i = 0; i < 16; i++) a[i] = Math.floor(Math.random() * 256); }
      d = hex(a.buffer);
      lsSet(DEV, d);
    }
    return d;
  }

  function pubKey() {
    if (!pubKeyPromise) {
      pubKeyPromise = subtle.importKey('spki', b64ToBytes(PUBLIC_KEY_B64),
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    }
    return pubKeyPromise;
  }

  // يرجع محتوى الرخصة إذا كان التوقيع صحيحاً ومطابقاً للكود والجهاز، وإلا null
  function verifyToken(token, key) {
    if (!subtle || !token || typeof token !== 'string') return Promise.resolve(null);
    var parts = token.split('.');
    if (parts.length !== 2) return Promise.resolve(null);
    var payload;
    try { payload = JSON.parse(utf8(b64ToBytes(parts[0]))); } catch (e) { return Promise.resolve(null); }
    return pubKey()
      .then(function (pk) {
        return subtle.verify('RSASSA-PKCS1-v1_5', pk, b64ToBytes(parts[1]), new TextEncoder().encode(parts[0]));
      })
      .then(function (ok) {
        if (!ok) return null;
        return sha256(String(key || '').trim().toLowerCase()).then(function (h) {
          if (payload.k !== h) return null;
          if (payload.d && payload.d !== deviceId()) return null;
          return payload;
        });
      })
      .catch(function () { return null; });
  }

  // يطبق قيم الرخصة الموقّعة على كائن الرخصة المحلي (القيم الموقّعة هي المرجع دائماً)
  function applyPayload(lic, p) {
    lic.permissions = String(p.p || '');
    lic.teacher = String(p.t || '');
    lic.officialExpiry = p.oe || null;
    lic.offlineExpiry = p.fe;
    lic.lastVerified = Math.max(lic.lastVerified || 0, p.iat || 0);
    return lic;
  }

  var lastVerified = null; // { token, payload } آخر رخصة تم التحقق منها في هذه الجلسة

  // تُستدعى قبل فحص الاشتراك عند فتح الصفحة: تتحقق من الرخصة المحفوظة وتصلحها أو تحذفها
  function prepare() {
    var raw = lsGet(LIC);
    if (!raw) return Promise.resolve();
    var lic;
    try { lic = JSON.parse(raw); } catch (e) { lsDel(LIC); return Promise.resolve(); }
    if (!lic || !lic.key) { lsDel(LIC); return Promise.resolve(); }
    if (!subtle) return Promise.resolve(); // متصفح قديم جداً: نترك السلوك السابق كما هو

    return sha256(String(lic.key).trim().toUpperCase()).then(function (h) {
      if (NO_OFFLINE_HASHES.indexOf(h) !== -1) { lsDel(LIC); return; }
      if (!lic.token) {
        if (required()) lsDel(LIC);
        return;
      }
      return verifyToken(lic.token, lic.key).then(function (p) {
        if (!p) { lsDel(LIC); return; }
        lastVerified = { token: lic.token, payload: p };
        lsSet(LIC, JSON.stringify(applyPayload(lic, p)));
      });
    }).catch(function () {});
  }

  // يتحقق من رد الخادم قبل اعتماده. يرجع Promise<boolean>
  function checkApi(res, key) {
    if (!res || !res.found || res.status !== 'active') return Promise.resolve(true);
    if (!res.token) return Promise.resolve(!required());
    if (!subtle) return Promise.resolve(!required());
    return verifyToken(res.token, key).then(function (p) {
      if (!p) return false;
      if (String(p.p || '') !== String(res.permissions || '').toLowerCase()) return false;
      lastVerified = { token: res.token, payload: p };
      return true;
    });
  }

  // تُستدعى بعد إنشاء الرخصة المحلية مباشرة: تربطها بالتوقيع وقيمه
  var tokenWaiters = [];
  function onToken(cb) { tokenWaiters.push(cb); }

  function harden(lic) {
    if (lastVerified && lic && lastVerified.token === lic.token) {
      applyPayload(lic, lastVerified.payload);
      // بعد حفظ الرخصة الموقّعة: نكمل أي عملية كانت تنتظرها (مثل حفظ التجارب للعمل بدون نت)
      var w = tokenWaiters; tokenWaiters = [];
      setTimeout(function () { w.forEach(function (cb) { try { cb(); } catch (e) {} }); }, 800);
    } else if (lic) delete lic.token;
    return lic;
  }

  // التوقيع المحفوظ يُرفق مع طلب ملفات التجارب، حتى تعطيها البوابة للمشترك فقط
  function token() {
    try { var l = JSON.parse(lsGet(LIC) || 'null'); return (l && l.token) || ''; } catch (e) { return ''; }
  }
  function withToken(url) {
    var t = token();
    return t ? url + (url.indexOf('?') === -1 ? '?' : '&') + 't=' + encodeURIComponent(t) : url;
  }
  function waitToken(ms) {
    return new Promise(function (resolve) {
      var t0 = Date.now();
      (function poll() {
        var t = token();
        if (t || Date.now() - t0 > ms) resolve(t); else setTimeout(poll, 300);
      })();
    });
  }

  window.MoeGuard = {
    withToken: withToken,
    onToken: onToken,
    waitToken: waitToken,
    prepare: prepare,
    checkApi: checkApi,
    harden: harden,
    deviceId: deviceId,
    verifyToken: verifyToken
  };
})();
