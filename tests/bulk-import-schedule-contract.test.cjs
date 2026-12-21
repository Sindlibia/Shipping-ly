'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const functionsSource = fs.readFileSync(path.join(root, 'functions/index.js'), 'utf8');
const rules = JSON.parse(fs.readFileSync(path.join(root, 'database.rules.json'), 'utf8')).rules;
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

test('scheduled link importer has its own scheduled function, callable and database paths', () => {
  assert.match(functionsSource, /exports\.scheduledBulkImportLinks\s*=\s*onSchedule/);
  assert.match(functionsSource, /exports\.adminManageBulkImportSchedule\s*=\s*onCall/);
  assert.match(functionsSource, /schedule:\s*'every 60 minutes'/);
  assert.match(functionsSource, /BULK_IMPORT_JOBS_PATH\s*=\s*'bulk_import_schedule_jobs'/);
  assert.match(functionsSource, /exports\.syncProductsHourly\s*=\s*onSchedule/);
  assert.match(functionsSource, /previousResult\?\.contentFingerprint/);
  assert.match(functionsSource, /currentRun:/);
  assert.match(functionsSource, /retryMinutes = \[60, 180, 360\]/);
  assert.match(functionsSource, /slice\(0, batchSize\)/);
  assert.match(functionsSource, /UAD/);
  assert.doesNotMatch(functionsSource.slice(functionsSource.indexOf('async function processScheduledBulkImports'), functionsSource.indexOf('exports.adminManageBulkImportSchedule')), /uad|adminProductSync|db\.ref\(['"`]products/iu);
});

test('RTDB blocks direct client access to every scheduler record path', () => {
  for (const pathName of ['bulk_import_schedule_jobs', 'bulk_import_schedule_settings', 'bulk_import_schedule_lock', 'bulk_import_schedule_logs']) {
    assert.equal(rules[pathName]?.['.read'], false, `${pathName} read should be closed`);
    assert.equal(rules[pathName]?.['.write'], false, `${pathName} write should be closed`);
  }
});

test('the UI explicitly says drafts are for review and exposes run, pause and deactivation controls', () => {
  assert.match(html, /حفظ الروابط والإعداد/);
  assert.match(html, /فحص الآن/);
  assert.match(html, /إيقاف الجدولة/);
  assert.match(html, /لا تغيّر منتجات المتجر المنشورة/);
  assert.match(html, /copyScheduledImportToReview/);
  assert.match(html, /deactivateBulkImportScheduleJob/);
});
