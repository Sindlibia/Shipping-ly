import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { isAdminRecord } = require('../functions/admin-permissions.js');
const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const styles = await readFile(new URL('../assets/sanad-design-system.css', import.meta.url), 'utf8');
const worker = await readFile(new URL('../cloudflare/worker.js', import.meta.url), 'utf8');
const rules = JSON.parse(await readFile(new URL('../database.rules.json', import.meta.url), 'utf8'));

const durationSource = html.match(/function bannerDurationSeconds\(banner\)\{[^}]*\}/)?.[0];
assert.ok(durationSource, 'banner duration normalizer must exist in the app');
const bannerDurationSeconds = new Function(`${durationSource}; return bannerDurationSeconds;`)();

function collectRuleStrings(value, result = []) {
  if (typeof value === 'string') result.push(value);
  else if (value && typeof value === 'object') Object.values(value).forEach(child => collectRuleStrings(child, result));
  return result;
}

test('only explicit admin registry values grant admin access; unknown roles remain denied', () => {
  for (const record of [true, 'admin', 'administrator', 'manager', 'superadmin', 'مدير', 'مدير النظام', { role: 'manager' }, { isAdmin: true }, { admin: true }, { permissions: { admin: true } }]) {
    assert.equal(isAdminRecord(record), true, `expected explicit record to grant admin: ${JSON.stringify(record)}`);
  }
  for (const record of [false, null, undefined, 'true', 'customer', { role: 'customer' }, { role: 'employee' }, { permissions: { editProducts: true } }, ['admin']]) {
    assert.equal(isAdminRecord(record), false, `expected non-admin record to be denied: ${JSON.stringify(record)}`);
  }
});

test('client, Functions, Worker, and Realtime Database rules use explicit compatible admin formats', async () => {
  const functions = await readFile(new URL('../functions/index.js', import.meta.url), 'utf8');
  const accounting = await readFile(new URL('../functions/accounting-functions.js', import.meta.url), 'utf8');
  assert.match(html, /state\.isAdmin=adminSnap\.exists\(\)&&isAdminRecord\(adminSnap\.val\(\)\)/);
  assert.match(functions, /isAdminRecord\(snapshot\.val\(\)\)/);
  assert.match(functions, /isAdminRecord\(adminFlag\.val\(\)\)/);
  assert.match(accounting, /isAdminRecord\(admin\.val\(\)\)/);
  assert.match(worker, /return isAdminRecord\(await response\.json\(\)\)/);
  const ruleStrings = collectRuleStrings(rules.rules);
  const adminGates = ruleStrings.filter(value => value.includes("root.child('admins').child(auth.uid)"));
  assert.ok(adminGates.length >= 90, 'expected protected admin checks to remain across the rules tree');
  assert.ok(adminGates.every(value => value.includes("child('role').val() === 'admin'") && value.includes("child('permissions').child('admin').val() === true")));
  assert.ok(!adminGates.some(value => value.trim() === "root.child('admins').child(auth.uid).val() === true"));
});

test('banner dwell times have a 20-second floor, a safe legacy default, and retain longer configured times', () => {
  assert.equal(bannerDurationSeconds({}), 20);
  assert.equal(bannerDurationSeconds({ durationSeconds: 5 }), 20);
  assert.equal(bannerDurationSeconds({ durationSeconds: 20 }), 20);
  assert.equal(bannerDurationSeconds({ durationSeconds: 45 }), 45);
  assert.equal(bannerDurationSeconds({ durationSeconds: 90000 }), 86400);
  assert.match(html, /id="banner-form-duration"[^>]*min="20"/);
  assert.match(html, /durationSeconds:bannerDurationSeconds\(\{durationSeconds:durationInput\}\)/);
  assert.match(html, /bannerDurationSeconds\(banners\[index\]\)\*1000/);
  assert.doesNotMatch(html, /setInterval\(\(\)\s*=>\s*\{const c = \$\('featured-carousel'\).*?5000\)/s);
});

test('admin can save video-only banners and the homepage suppresses all text, icons, buttons, and overlays', () => {
  assert.match(html, /id="banner-form-media-only"/);
  assert.match(html, /\$\('banner-form-media-only'\)\.checked = b\.mediaOnly === true/);
  assert.match(html, /mediaOnly:\$\('banner-form-media-only'\)\.checked/);
  assert.match(html, /data\.mediaOnly && !data\.videoUrl/);
  assert.match(html, /const mediaOnly = b\.mediaOnly === true/);
  assert.match(html, /if\(!mediaOnly\)\{\s*content = document\.createElement\('div'\)/);
  assert.match(html, /if\(!mediaOnly\)\{\s*const icon = document\.createElement\('i'\)/);
  assert.match(html, /const overlay = mediaOnly \? null : document\.createElement\('div'\)/);
  assert.match(html, /featured-slide-media-only/);
});

test('homepage carousel is visible while flash-sale remains intentionally hidden', () => {
  const latestStyleLine = html.split('\n').find(line => line.includes('#screen-home .flash-sale')) || '';
  assert.match(latestStyleLine, /#screen-home \.flash-sale\{display:none!important\}/);
  assert.doesNotMatch(latestStyleLine, /#screen-home \.featured-carousel|#screen-home \.carousel-dots/);
});

test('homepage banners bleed to the app edges on mobile and desktop, with full-width slides and correct carousel steps', () => {
  assert.match(styles, /--home-banner-gutter: calc\(clamp\(24px, 4vw, 64px\) \+ clamp\(10px, 1\.8vw, 26px\)\)/);
  assert.match(styles, /width: calc\(100% \+ var\(--home-banner-gutter\) \+ var\(--home-banner-gutter\)\)/);
  assert.match(styles, /margin-inline: calc\(0px - var\(--home-banner-gutter\)\)/);
  assert.match(styles, /#screen-home \{ --home-banner-gutter: 14px; \}/);
  assert.match(styles, /flex: 0 0 100%;\s*min-width: 100%;\s*border-radius: 0;/);
  assert.match(html, /function carouselStep\(carousel\)\{[^}]*getComputedStyle\(carousel\)[^}]*\}/);
  assert.match(html, /const width=carouselStep\(carousel\)/);
  assert.match(html, /const step=carouselStep\(c\)/);
});

test('uploaded banner video is never cropped and its slide adopts the exact intrinsic video aspect ratio', () => {
  const aspectSource = html.match(/^function applyBannerVideoAspect\(video,slide\)\{[\s\S]*?^\}/m)?.[0];
  assert.ok(aspectSource, 'video aspect-ratio helper must exist');
  const applyBannerVideoAspect = new Function(`${aspectSource}; return applyBannerVideoAspect;`)();
  const slide = { style: {} };
  assert.equal(applyBannerVideoAspect({ videoWidth: 1920, videoHeight: 1080 }, slide), true);
  assert.equal(slide.style.aspectRatio, '1920 / 1080');
  assert.equal(slide.style.height, 'auto');
  assert.equal(applyBannerVideoAspect({ videoWidth: 0, videoHeight: 1080 }, { style: {} }), false);
  assert.match(styles, /#screen-home \.featured-slide-video\s*\{[^}]*object-fit:\s*contain/);
  assert.match(html, /href="\.\/assets\/sanad-design-system\.css\?v=16"/);
  assert.match(html, /slide\.style\.aspectRatio='16 \/ 9';slide\.style\.height='auto';/);
  assert.match(html, /video\.addEventListener\('loadedmetadata',\(\)=>applyBannerVideoAspect\(video,slide\),\{once:true\}\)/);
  assert.match(html, /service-worker\.js\?v=39/);
  assert.match(html, /addEventListener\('controllerchange',\s*\(\)\s*=>\s*\{/);
  assert.match(html, /nextController\.scriptURL\s*===\s*priorWorkerController\.scriptURL/);
  assert.match(html, /window\.location\.reload\(\)/);
});

test('cached or fallback banners render before Firebase returns, and matching banner updates do not blank or restart them', () => {
  assert.match(html, /const BANNER_CACHE_KEY = 'sanad_public_banners_v1'/);
  assert.match(html, /function readCachedBanners\(\)/);
  assert.match(html, /function cacheBanners\(\)/);
  assert.match(html, /const cachedBanners = readCachedBanners\(\)/);
  assert.match(html, /products: cachedProducts, banners: cachedBanners \|\| \{\}/);
  const renderAll = html.match(/function renderAll\(\)\{[\s\S]*?\n\}/)?.[0] || '';
  assert.ok(renderAll, 'renderAll must exist for synchronous first paint');
  assert.ok(renderAll.indexOf('state.banners=DEMO_BANNERS') < renderAll.indexOf('renderBanners()'), 'fallback banners must be present before the first banner render');
  const bannerLoader = html.match(/async function loadBannersFromFirebase\(\)\{[^\n]*\}/)?.[0] || '';
  assert.match(bannerLoader, /get\(ref\(db,'banners'\)\)/);
  assert.match(bannerLoader, /cacheBanners\(\);renderBanners\(\)/);
  const firebaseLoader = html.match(/async function loadFromFirebase\(\)\{[\s\S]*?\n\}/)?.[0] || '';
  assert.ok(firebaseLoader, 'bulk Firebase loader must exist');
  assert.doesNotMatch(firebaseLoader, /ref\(db,'banners'\)/, 'banner retrieval must not wait for bulk product/settings reads');
  assert.match(html, /hideSplash\(\);\s*loadBannersFromFirebase\(\);\s*const productLoadPromise=/);
  assert.match(html, /onValue\(ref\(db,'banners'\), snap => \{state\.banners=snap\.exists\(\)\?snap\.val\(\):DEMO_BANNERS;cacheBanners\(\);renderBanners\(\)\}\)/);
  assert.match(html, /if\(carousel\.dataset\.bannerSignature===signature\)\{scheduleBannerAutoplay\(\);return\}/);
  assert.match(html, /renderAll\(\);\s*console\.log\('\[SANAD\] Loaded/);
});
