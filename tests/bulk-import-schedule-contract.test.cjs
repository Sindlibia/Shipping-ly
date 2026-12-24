'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const functionsSource = fs.readFileSync(path.join(root, 'functions/index.js'), 'utf8');
const rules = JSON.parse(fs.readFileSync(path.join(root, 'database.rules.json'), 'utf8')).rules;
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

test('legacy scheduled importer is an inert no-op and no longer contains source fetching or translation', () => {
  const start = functionsSource.indexOf('async function processScheduledBulkImports');
  const end = functionsSource.indexOf('exports.adminManageBulkImportSchedule', start);
  const body = functionsSource.slice(start, end);
  assert.match(body, /skipped: 'file_import_only'/);
  assert.doesNotMatch(body, /fetch\(|r\.jina\.ai|translate\.googleapis|extractScheduledProduct/iu);
  assert.match(functionsSource, /exports\.scheduledBulkImportLinks\s*=\s*onSchedule/);
});

test('legacy scheduler callable rejects all mutations and database remains unchanged', () => {
  const start = functionsSource.indexOf('exports.adminManageBulkImportSchedule');
  const callable = functionsSource.slice(start, functionsSource.indexOf('exports.scheduledBulkImportLinks', start));
  assert.match(callable, /action !== 'get'/);
  assert.match(callable, /failed-precondition/);
  for (const pathName of ['bulk_import_schedule_jobs', 'bulk_import_schedule_settings', 'bulk_import_schedule_lock', 'bulk_import_schedule_logs']) {
    assert.equal(rules[pathName]?.['.read'], false, `${pathName} read should be closed`);
    assert.equal(rules[pathName]?.['.write'], false, `${pathName} write should be closed`);
  }
});

test('file-based product imports replace the scheduled-link controls in the interface', () => {
  assert.match(html, /استيراد الملفات فقط/);
  assert.match(html, /رفع الملف/);
  assert.doesNotMatch(html, /id="bulk-import-scheduler"|حفظ الروابط والإعداد|فحص الآن/);
});
