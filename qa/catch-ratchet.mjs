/* qa/catch-ratchet.mjs — بند ٢: الـcatch الفاضي مش يزيد. السقف الحالي مسجّل، وأي زيادة = فشل.
   الهدف النهائي صفر على مسارات البيانات (حفظ · مزامنة · صور · دخول). */
import fs from 'node:fs';
import path from 'node:path';
const root = process.argv[2] || '.';
const budget = JSON.parse(fs.readFileSync(path.join(root, 'qa', 'catch-budget.json'), 'utf8'));
const s = fs.readFileSync(path.join(root, 'js', 'app.source.js'), 'utf8');
const count = (seg) => (seg.match(/catch\s*\([^)]*\)\s*\{\s*\}/g) || []).length;
const i = s.indexOf('async function saveDeviceInner');
const now = { 'app.source.js': count(s), saveDeviceInner: count(s.slice(i, i + 40000)) };
const over = Object.keys(budget).filter((k) => (now[k] || 0) > budget[k]);
over.forEach((k) => console.log(`✗ ${k}: ${now[k]} > budget ${budget[k]}`));
console.log(over.length ? `catch-ratchet: ${over.length} region(s) over budget` : `catch-ratchet: within budget (${now['app.source.js']} total, ${now.saveDeviceInner} in saveDeviceInner)`);
process.exit(over.length ? 1 : 0);
