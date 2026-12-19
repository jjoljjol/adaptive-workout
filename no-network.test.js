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

test('index.html: English only, no form, only the app script is external, SEO tags and JSON-LD', () => {
  const html = read('index.html');
  assert.match(html, /<html lang="en">/);
  assert.equal(/data-i18n|hreflang|lang="ko"|[\uac00-\ud7af]/.test(html), false, 'EN only: no Korean text or multi-language hooks');
  assert.equal(/<form\b/i.test(html), false);
  assert.equal(/action\s*=\s*["']https?:/i.test(html), false);
  const externalScripts = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(externalScripts, ['./app.js?v=0.2.2']);
  assert.equal(/googlesyndication|adsbygoogle|google-adsense|ca-pub-/.test(html), false, 'AdSense script and meta must be removed');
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

test('app UI exposes the required controls and exercise intensity guidance (no diagnosis/treatment wording)', () => {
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
  assert.match(html, /Exercise intensity guidance/);
  assert.equal(/diagnosis|treatment|medical advice/i.test(html), false, 'no medical advice, diagnosis or treatment wording');
  assert.match(html, /Adjust the intensity to how you feel today/);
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
  assert.equal(/googlesyndication|adsbygoogle|google-adsense/.test(html), false, 'no ad scripts or meta');
  const css = read('styles.css');
  assert.match(css, /\.ad-slot\{display:none\}/);
  const privacy = read('privacy.html');
  assert.match(privacy, /loads no advertising scripts and shows no ads/i);
  assert.equal(/may use Google AdSense|googlesyndication|adsbygoogle/i.test(privacy), false, 'privacy text must match the no-ad behavior');
});

test('service worker is network-first with an offline cache fallback and caches the whole shell', () => {
  const sw = read('sw.js');
  assert.match(sw, /aiorsi-adaptive-workout-v0\.2\.2/);
  assert.match(sw, /req\.method !== 'GET'/);
  assert.match(sw, /new URL\(req\.url\)\.origin !== self\.location\.origin/);
  assert.equal(/XMLHttpRequest|sendBeacon|WebSocket/.test(sw), false);
  assert.match(sw, /caches\.keys\(\)/);
  // Network-first: fetch() runs before caches.match(), and the cache is only the fallback.
  assert.match(sw, /event\.respondWith\(\s*fetch\(req\)/);
  assert.ok(sw.indexOf('fetch(req)') < sw.indexOf('caches.match(req)'), 'network must be tried before the cache');
  assert.match(sw, /\.catch\(async \(\) => \{\s*const cached = await caches\.match\(req\)/);
  assert.match(sw, /req\.mode === 'navigate'/);
  assert.match(sw, /caches\.match\('\.\/index\.html'\)/);
  assert.equal(/caches\.match\(req\)\.then\(\(hit\) => hit \|\| fetch\(req\)/.test(sw), false, 'must not be cache-first');
  for (const asset of [
    './', './index.html', './styles.css?v=0.2.2', './app.js?v=0.2.2', './app-core.js',
    './session-core.js', './tracker-core.js', './data/exercises.json',
    './manifest.webmanifest', './icon.svg', './icon-192.png', './icon-512.png', './privacy.html', './terms.html',
  ]) {
    assert.ok(sw.includes(`'${asset}'`), `sw shell should include ${asset}`);
  }
  const html = read('index.html');
  assert.match(html, /styles\.css\?v=0\.2\.2/);
  assert.match(html, /app\.js\?v=0\.2\.2/);
  for (const page of ['privacy.html', 'terms.html']) {
    assert.match(read(page), /styles\.css\?v=0\.2\.2/);
  }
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

test('builder chips rebuild the session immediately and show unit-aware prescriptions and sore notes', () => {
  const app = read('app.js');
  assert.match(app, /function applyBuilderChange\(\) \{[\s\S]*?saveState\(\);\s*syncBuilder\(\);\s*if \(db\.length\) build\(\);/);
  for (const target of [
    "$('gear-chips').addEventListener('click'",
    "$('minute-chips').addEventListener('click'",
    "$('minutes-custom').addEventListener('change'",
    "$('condition-chips').addEventListener('click'",
    "$('split-chips').addEventListener('click'",
    "$('pain-chips').addEventListener('change'",
  ]) {
    const start = app.indexOf(target);
    assert.ok(start >= 0, `missing handler ${target}`);
    const end = app.indexOf('\n});', start);
    const block = app.slice(start, end);
    assert.match(block, /applyBuilderChange\(\);/, `${target} must rebuild after a chip change`);
    assert.equal(/saveState\(\);/.test(block), false, `${target} must not save without rebuilding`);
  }
  assert.match(app, /'sore-set-growth-capped': '[^']+'/);
  assert.match(app, /entry\.unit === 'sec'/);
  assert.match(app, /entry\.reps \* entry\.spr} sec/);
  assert.match(app, /function volumeText\(reps, sec\)/);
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
  const terms = read('terms.html');
  assert.match(terms, /Exercise intensity guidance/);
  assert.equal(/diagnosis|treatment|medical advice/i.test(terms), false, 'terms must not use diagnosis/treatment/medical advice wording');
  assert.equal(/diagnosis|treatment|medical advice/i.test(read('privacy.html')), false, 'privacy must not use diagnosis/treatment/medical advice wording');
  const readme = read('README.md');
  assert.equal(/Phase 0|Phase 2|App features are built in/.test(readme), false, 'README must not claim the app is still a scaffold');
  assert.match(readme, /node --test/);
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.name, 'adaptive-workout');
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.scripts.test, 'node --test');
  assert.equal(pkg.version, '0.2.2');
  assert.equal(JSON.parse(read('manifest.webmanifest')).name.includes('0.2.2'), false);
  assert.match(read('sw.js'), /v0\.2\.2/);
  assert.equal(/0\.2\.[01]/.test(read('index.html') + read('sw.js') + read('package.json') + read('privacy.html') + read('terms.html') + read('no-network.test.js')), false, 'version references must all be 0.2.2');
  const html = read('index.html');
  assert.equal(/Phase 0|Scaffold|Coming next/.test(html), false, 'index.html must not show scaffold text');
});

test('sore mode manual set buttons are guarded in the session UI', () => {
  const app = read('app.js');
  const html = read('index.html');
  assert.match(app, /canAddSet\s*,/);
  assert.match(app, /plus\.disabled = !canAddSet\(tracker, idx\)/);
  assert.match(app, /if \(!canAddSet\(tracker, idx\)\) \{ renderSession\(\); return; \}/);
  assert.match(app, /'sore-set-cap-reached'/);
  assert.match(app, /capNote\.hidden = !capReached/);
  assert.match(html, /<p id="set-cap-note"[^>]*hidden><\/p>/);
  assert.match(html, /2 per exercise and 8 in total/);
  assert.match(app, /syncBuilder\(\);\s*if \(db\.length\) build\(\);/);
  assert.equal(/addSet\(tracker, idx\)(?!\))/.test(app), true);
});
