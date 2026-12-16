import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { SANAD_SOUND_CUES } from '../ui-sound-core.mjs';

const root = new URL('../', import.meta.url);
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const worker = readFileSync(new URL('../service-worker.js', import.meta.url), 'utf8');

test('account screen exposes two independent, accessible sound switches', () => {
  for (const [id, category] of [['sound-ui-toggle', 'ui'], ['sound-notifications-toggle', 'notifications']]) {
    assert.equal((html.match(new RegExp(`id="${id}"`, 'g')) || []).length, 1);
    assert.match(html, new RegExp(`id="${id}"[^>]*role="switch"`));
    assert.match(html, new RegExp(`toggleSanadSoundPreference\\('${category}'\\)`));
    assert.match(html, new RegExp(`aria-label="[^"]+"`));
  }
  assert.match(html, /sanad_sound_ui_enabled/);
  assert.match(html, /sanad_sound_notifications_enabled/);
});

test('sound cues are connected to navigation, cart, toasts, app notifications, new orders, and shipment changes', () => {
  assert.match(html, /window\.playSanadSound\?\.\('navigate'\)/);
  assert.match(html, /showToast\('أُضيف للسلة ✓','success','cart'\)/);
  assert.match(html, /showToast\('حُذف','info','cart'\)/);
  assert.match(html, /function showToast\(msg,type='default',soundCue=null\)/);
  assert.match(html, /window\.playSanadSound\?\.\('newOrder'\)/);
  assert.match(html, /window\.playSanadSound\?\.\('shipmentUpdate'\)/);
  assert.match(html, /payload\.soundCue==='shipmentUpdate'/);
  assert.match(html, /initialOrders=true/);
});

test('all cues are present, scope-relative, and precached with a bumped cache version', () => {
  assert.match(worker, /sanad-pwa-v20/);
  assert.match(worker, /new URL\('\.\/ui-sound-core\.mjs', APP_ROOT\)/);
  for (const cue of Object.values(SANAD_SOUND_CUES)) {
    const filename = cue.src.replace(/^\.\//, '');
    assert.ok(existsSync(new URL(`../${filename}`, import.meta.url)), `asset exists: ${filename}`);
    assert.ok(worker.includes(`./${filename}`), `asset is precached: ${filename}`);
  }
  assert.match(worker, /self\.skipWaiting\(\)/);
});
