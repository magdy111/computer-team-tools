#!/usr/bin/env node
/* بوابة المرآة — بتفشل لو downloads/web مش متولّد من نفس بناء الجذر.
   الاستخدام: node ci/gate-mirror.mjs [root]   (الافتراضي: جذر المستودع) */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const root = process.argv[2] || process.cwd();
const j = (p) => JSON.parse(fs.readFileSync(path.join(root, p), 'utf8'));
const fails = [];
const ok = [];

const app = j('app-version.json');
const lat = j('downloads/web/latest.json');
const web = j('downloads/web/web-version.json');
const mirrorApp = j('downloads/web/app-version.json');
const zipBuf = fs.readFileSync(path.join(root, 'downloads/web/latest.zip'));
const sha = crypto.createHash('sha256').update(zipBuf).digest('hex');

if (zipBuf.length !== Number(lat.size)) fails.push(`latest.zip size ${zipBuf.length} != latest.json size ${lat.size}`);
else ok.push(`zip size ${zipBuf.length}`);
if (sha !== lat.sha256) fails.push(`latest.zip sha ${sha.slice(0,16)} != latest.json sha ${String(lat.sha256).slice(0,16)}`);
else ok.push(`zip sha ${sha.slice(0,16)}`);
if (lat.version !== app.version) fails.push(`latest.json version ${lat.version} != app-version ${app.version}`);
else ok.push(`latest.json version ${lat.version}`);
if (web.version !== app.version) fails.push(`web-version.json version ${web.version} != app-version ${app.version}`);
else ok.push(`web-version.json version ${web.version}`);
if (String(lat.build).slice(0,8) !== String(app.build).slice(0,8)) fails.push(`latest.json build ${String(lat.build).slice(0,8)} != ${String(app.build).slice(0,8)}`);
else ok.push(`build ${String(lat.build).slice(0,8)}`);
if (String(web.build).slice(0,8) !== String(app.build).slice(0,8)) fails.push(`web-version.json build ${String(web.build).slice(0,8)} != ${String(app.build).slice(0,8)}`);
if (mirrorApp.version !== app.version) fails.push(`downloads/web/app-version.json ${mirrorApp.version} != ${app.version}`);
else ok.push(`mirror app-version ${mirrorApp.version}`);
if (Number(lat.count) !== Number(lat.files?.length)) fails.push(`latest.json count ${lat.count} != files ${lat.files?.length}`);

console.log(JSON.stringify({ gate: fails.length ? 'FAIL' : 'PASS', ok, fails }, null, 1));
process.exit(fails.length ? 1 : 0);
