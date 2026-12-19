import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(root, f), 'utf8');

test('app code makes no network calls; only app.js fetches the static exercise DB', () => {
  const files = readdirSync(root).filter((f) => f.endsWith('.js') && !f.endsWith('.test.js') && f !== 'sw.js');
  for (const required of ['app.js', 'app-core.js', 'session-core.js', 'tracker-core.js']) {
    assert.ok(files.includes(required), `${required} should exist`);
  }
  const banned = /XMLHttpRequest|sendBeacon|new\s+WebSocket|new\s+EventSource|importScripts|navigator\.connection|navigator\.sendBeacon|\.innerHTML\s*=|outerHTML|document\.write|eval\s*\(/;
  for (const file of files) {
    const src = read(file);
    assert.equal(banned.test(src), false, `${file} must not use network APIs or HTML injection`);
    const fetches = [...src.matchAll(/\bfetch\s*\(/g)];
    if (file === 'app.js') {
      assert.equal(fetches.length, 1, 'app.js must fetch exactly one same-origin static file');
      assert.match(src, /fetch\('\.\/data\/exercises\.json'\)/);
    } else {
      assert.equal(fetches.length, 0, `${file} must not call fetch`);
    }
    assert.equal(/https?:\/\//.test(src), false, `${file} must not reference remote URLs`);
  }
});

test('deterministic cores use no random source, clock or timers', () => {
  const core = read('session-core.js');
  assert.equal(/Math\.random|Date\.now|new Date|performance\.now|setTimeout|setInterval/.test(core), false, 'session-core must be pure and deterministic');
  const tracker = read('tracker-core.js');
  assert.equal(/Math\.random|Date\.now|performance\.now|setTimeout|setInterval/.test(tracker), false, 'tracker-core must not use random or timers');
  assert.equal(/localStorage|document|window\./.test(core + tracker), false, 'cores must not touch the DOM or storage');
});

test('app.js keeps state in localStorage and renders without HTML injection', () => {
  const app = read('app.js');
  assert.match(app, /adaptive-workout:state/);
  assert.match(app, /adaptive-workout:logs/);
  assert.match(app, /localStorage/);
  assert.match(app, /\.textContent\s*=/);
  assert.match(app, /serviceWorker\.register\('\.\/sw\.js'\)/);
  assert.equal(/document\.createElement\('script'\)|document\.cookie|sessionStorage|\.submit\(/.test(app), false);
});

test('index.html: English only, no form, only AdSense is external, SEO tags and JSON-LD', () => {
  const html = read('index.html');
  assert.match(html, /<html lang="en">/);
  assert.equal(/data-i18n|hreflang|lang="ko"|[\uac00-\ud7af]/.test(html), false, 'EN only: no Korean text or multi-language hooks');
  assert.equal(/<form\b/i.test(html), false);
  assert.equal(/action\s*=\s*["']https?:/i.test(html), false);
  const externalScripts = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(externalScripts.length, 2);
  assert.ok(externalScripts.some((src) => src === 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-9123074917105769'));
  assert.ok(externalScripts.some((src) => src.startsWith('./app.js?v=')));
  assert.equal(/<script[^>]+src="https?:\/\/(?!pagead2\.googlesyndication\.com)/.test(html), false);
  assert.match(html, /name="google-adsense-account" content="ca-pub-9123074917105769"/);
  assert.match(html, /<title>[^<]*AIorSI/);
  assert.match(html, /<meta name="description" content="[^"]{60,}"/);
  assert.match(html, /rel="canonical" href="https:\/\/jjoljjol\.github\.io\/adaptive-workout\/"/);
  assert.match(html, /property="og:title"/);
  assert.match(html, /property="og:description"/);
  assert.match(html, /property="og:url" content="https:\/\/jjoljjol\.github\.io\/adaptive-workout\/"/);
  assert.match(html, /property="og:site_name" content="AIorSI"/);
  assert.match(html, /rel="manifest" href="\.\/manifest\.webmanifest"/);
  assert.match(html, /name="viewport"/);
  assert.equal(/fonts\.googleapis\.com|fonts\.gstatic\.com|@import\s+url\(/.test(html), false);
  const jsonLd = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(jsonLd, 'JSON-LD block is missing');
  const data = JSON.parse(jsonLd[1]);
  const types = data['@graph'].map((n) => n['@type']);
  assert.ok(types.includes('WebApplication') && types.includes('FAQPage') && types.includes('HowTo'), `JSON-LD types: ${types.join(', ')}`);
  assert.ok(data['@graph'].find((n) => n['@type'] === 'FAQPage').mainEntity.length >= 4);
  assert.ok(data['@graph'].find((n) => n['@type'] === 'HowTo').step.length >= 4);
  assert.equal(JSON.stringify(data).includes('jjoljjol-agent-cowork'), false);
});

test('app UI exposes the required controls and the medical disclaimer', () => {
  const html = read('index.html');
  for (const gear of ['dumbbell', 'barbell', 'bench', 'machine', 'cable', 'band', 'kettlebell', 'pullup-bar']) {
    assert.ok(html.includes(`data-gear="${gear}"`), `missing gear chip ${gear}`);
  }
  for (const m of ['20', '40', '60']) assert.ok(html.includes(`data-minutes="${m}"`), `missing minutes chip ${m}`);
  for (const c of ['fresh', 'normal', 'tired', 'sore']) assert.ok(html.includes(`data-condition="${c}"`), `missing condition chip ${c}`);
  for (const s of ['auto', 'A', 'B', 'C']) assert.ok(html.includes(`data-split="${s}"`), `missing split chip ${s}`);
  for (const p of ['chest', 'back', 'legs', 'shoulders', 'arms', 'core']) assert.ok(html.includes(`data-pain="${p}"`), `missing pain chip ${p}`);
  for (const id of ['minutes-custom', 'build-btn', 'session', 'rest-box', 'rest-time', 'progress-bar', 'exercise-list', 'finish-btn', 'weekly-summary', 'export-btn', 'import-input']) {
    assert.ok(html.includes(`id="${id}"`), `missing #${id}`);
  }
  assert.match(html, /Not medical advice/);
  assert.match(html, /not medical advice, diagnosis or treatment/i);
  assert.match(html, /href="\.\/privacy\.html"/);
  assert.match(html, /href="\.\/terms\.html"/);
});

test('ads are hidden placeholder slots only (2 slots, no live ad units)', () => {
  const html = read('index.html');
  const slots = [...html.matchAll(/data-ad-slot="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(slots, ['below-summary', 'below-content']);
  assert.equal((html.match(/data-ad-slot=/g) || []).length, 2);
  assert.equal((html.match(/<aside class="ad-slot" hidden aria-hidden="true" data-ad-slot=/g) || []).length, 2);
  assert.equal(/data-ad-client|data-ad-slot="\d+"|adsbygoogle\.push/.test(html), false, 'no live ad units');
  const css = read('styles.css');
  assert.match(css, /\.ad-slot\{display:none\}/);
});

test('service worker caches the whole shell from its own origin', () => {
  const sw = read('sw.js');
  assert.match(sw, /aiorsi-adaptive-workout-v0\.2\.0/);
  assert.match(sw, /req\.method !== 'GET'/);
  assert.match(sw, /new URL\(req\.url\)\.origin !== self\.location\.origin/);
  assert.equal(/XMLHttpRequest|sendBeacon|WebSocket/.test(sw), false);
  assert.match(sw, /caches\.keys\(\)/);
  for (const asset of [
    './', './index.html', './styles.css?v=0.2.0', './app.js?v=0.2.0', './app-core.js',
    './session-core.js', './tracker-core.js', './data/exercises.json',
    './manifest.webmanifest', './icon.svg', './icon-192.png', './icon-512.png', './privacy.html', './terms.html',
  ]) {
    assert.ok(sw.includes(`'${asset}'`), `sw shell should include ${asset}`);
  }
  const html = read('index.html');
  assert.match(html, /styles\.css\?v=0\.2\.0/);
  assert.match(html, /app\.js\?v=0\.2\.0/);
});

test('source contains no real name, personal email, phone number or remote fonts', () => {
  // COWORK.md is the shared repo-ops scaffold note, not part of the shipped site or its docs.
  const files = readdirSync(root).filter((f) => /\.(js|html|css|md|txt|xml|webmanifest|json)$/.test(f) && !f.endsWith('.test.js') && f !== 'COWORK.md');
  const allowedEmail = /AIorSI|noreply|example/;
  for (const file of files) {
    const src = read(file);
    assert.equal(/JB\s*Park|종봉|파티글|jjoljjol-agent-cowork/.test(src), false, `${file} leaks a real name or internal handle`);
    for (const m of src.matchAll(/[\w.+-]+@[\w-]+\.[\w.]+/g)) {
      assert.match(m[0], allowedEmail, `${file} contains an email address: ${m[0]}`);
    }
    assert.equal(/fonts\.googleapis\.com|fonts\.gstatic\.com|@import\s+url\(/.test(src), false, `${file} must not load remote fonts`);
  }
});

test('PWA manifest, privacy, terms, sitemap, robots and README are consistent', () => {
  const manifest = JSON.parse(read('manifest.webmanifest'));
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  assert.equal(manifest.lang, 'en');
  assert.equal(manifest.icons.length, 2);
  for (const icon of manifest.icons) assert.ok(readdirSync(root).includes(icon.src.replace('./', '')), `${icon.src} missing`);
  for (const size of ['192x192', '512x512']) assert.ok(manifest.icons.some((i) => i.sizes === size));
  const robots = read('robots.txt');
  assert.match(robots, /Sitemap: https:\/\/jjoljjol\.github\.io\/adaptive-workout\/sitemap\.xml/);
  const sitemap = read('sitemap.xml');
  assert.match(sitemap, /<loc>https:\/\/jjoljjol\.github\.io\/adaptive-workout\/<\/loc>/);
  assert.match(sitemap, /<lastmod>2026-12-19<\/lastmod>/);
  assert.match(sitemap, /privacy\.html/);
  assert.match(sitemap, /terms\.html/);
  for (const page of ['privacy.html', 'terms.html']) {
    const src = read(page);
    assert.equal(/<script/.test(src), false, `${page} should not load scripts`);
    assert.match(src, /<html lang="en">/);
    assert.match(src, /AIorSI/);
    assert.match(src, /Effective date: 2026-12-19/);
  }
  assert.match(read('terms.html'), /not medical advice/i);
  const readme = read('README.md');
  assert.equal(/Phase 0|Phase 2|App features are built in/.test(readme), false, 'README must not claim the app is still a scaffold');
  assert.match(readme, /node --test/);
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.name, 'adaptive-workout');
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.scripts.test, 'node --test');
  assert.ok(pkg.version.startsWith('0.2.'));
  const html = read('index.html');
  assert.equal(/Phase 0|Scaffold|Coming next/.test(html), false, 'index.html must not show scaffold text');
});
