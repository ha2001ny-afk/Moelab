// يبني functions/exp-map.js: لكل ملف تجربة، الفصول التي يظهر فيها داخل المنصات.
// تستخدمه بوابة Cloudflare لتعطي كل مشترك محاكيات مواده فقط.
// التشغيل: node tools/build-exp-map.mjs  (ويعمل تلقائياً عبر GitHub Actions عند تعديل المنصات)
import fs from 'fs';

const PORTALS = ['portal.html', 'portal_test.html', 'portal_pen.html', 'biology.html', 'biology_en.html'];
const map = {};
for (const p of PORTALS) {
  if (!fs.existsSync(p)) continue;
  const src = fs.readFileSync(p, 'utf8');
  for (const m of src.matchAll(/openExp\(\s*['"]([a-z0-9_]+)['"]\s*,\s*['"]([^'"]+\.html)['"]/gi)) {
    const ch = m[1].toLowerCase();
    const file = m[2].replace(/^\.\//, '').replace(/\.html$/i, '').toLowerCase();
    (map[file] ||= new Set()).add(ch);
  }
}
const out = Object.fromEntries(Object.keys(map).sort().map((k) => [k, [...map[k]].sort()]));
fs.writeFileSync('functions/exp-map.js',
  '// ملف مُولَّد تلقائياً من tools/build-exp-map.mjs — لا تعدّله يدوياً\nexport default ' +
  JSON.stringify(out, null, 0).replace(/\],/g, '],\n') + ';\n');
console.log('experiments mapped:', Object.keys(out).length);
