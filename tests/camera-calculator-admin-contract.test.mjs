import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const rules = JSON.parse(await readFile(new URL('../database.rules.json', import.meta.url), 'utf8')).rules;

test('image search lets the user choose the camera or gallery', () => {
  assert.match(html, /id="image-search-source-modal"[^>]*role="dialog"/);
  assert.match(html, /onclick="selectImageSearchSource\('camera'\)"/);
  assert.match(html, /onclick="selectImageSearchSource\('gallery'\)"/);
  assert.match(html, /picker\.setAttribute\('capture','environment'\)/);
  assert.match(html, /picker\.removeAttribute\('capture'\)/);
  assert.match(html, /id="image-search-input"[^>]*accept="image\/jpeg,image\/png,image\/webp" onchange=/);
  assert.doesNotMatch(html, /id="image-search-input"[^>]*capture=/);
  assert.doesNotMatch(html, /بحث الصور عبر UAD متاح على Taobao فقط/);
});

test('calculator reads shipping and legacy transfer while saving shipping and remittance independently', () => {
  assert.match(html, /ref\(db,'calculators\/shipping'\)/);
  assert.match(html, /ref\(db,'calculators\/transfer'\)/);
  assert.match(html, /ref\(db,'calculators\/remittance'\)/);
  assert.match(html, /set\(ref\(db,'calculators\/shipping'\),cfg\)/);
  assert.match(html, /set\(ref\(db,'calculators\/remittance'\),cfg\)/);
  assert.doesNotMatch(html, /set\(ref\(db,'calculators\/transfer'/);
  assert.doesNotMatch(html, /set\(ref\(db,'calculators'\),cfg\)/);
  assert.doesNotMatch(html, /onValue\(ref\(db,'calculators'\)/);
});

test('calculator pricing remains administrator-write-only without a parent read grant', () => {
  assert.equal(rules.calculators['.read'], undefined, 'do not expose all calculator history through a parent read rule');
  assert.equal(rules.calculators['.write'], undefined, 'avoid widening writes at the parent node');
  for (const path of ['shipping', 'transfer', 'remittance']) {
    assert.equal(rules.calculators[path]['.read'], 'auth != null');
    assert.equal(rules.calculators[path]['.write'], "auth != null && root.child('admins').child(auth.uid).val() === true");
  }
  assert.equal(rules.settings.store1688['.write'], "auth != null && root.child('admins').child(auth.uid).val() === true");
  assert.match(rules.settings.store1688['.validate'], /commissionPercent/);
});
