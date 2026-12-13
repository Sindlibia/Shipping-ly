import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');

test('bulk-import dashboard controls point to implemented queue actions', () => {
  for (const control of [
    'validateBulkImportUrls()', 'startBulkImport()', 'pauseBulkImport()',
    'resumeBulkImport()', 'stopBulkImport()', 'retryFailedBulkImport()',
    'clearBulkImport()', 'validateBulkImportProducts()',
    "publishBulkProducts('selected')", "publishBulkProducts('all')"
  ]) assert.ok(html.includes(control), `missing UI action: ${control}`);
  for (const handler of [
    'window.validateBulkImportUrls=function()', 'window.startBulkImport=function()',
    'window.pauseBulkImport=function()', 'window.resumeBulkImport=function()',
    'window.stopBulkImport=function()', 'window.retryFailedBulkImport=function()',
    'window.clearBulkImport=function()', 'window.validateBulkImportProducts=async function()',
    'window.publishBulkProducts=async function('
  ]) assert.ok(html.includes(handler), `missing handler: ${handler}`);
});

test('all queue-mutating and publishing operations retain administrator checks', () => {
  for (const fragment of [
    'window.validateBulkImportUrls=function(){\nif(!requireAdmin())return',
    'window.startBulkImport=function(){if(!requireAdmin())return',
    'window.pauseBulkImport=function(){if(!requireAdmin())return',
    'window.resumeBulkImport=function(){if(!requireAdmin())return',
    'window.stopBulkImport=function(){if(!requireAdmin())return',
    'window.retryFailedBulkImport=function(){if(!requireAdmin())return',
    'window.clearBulkImport=function(){if(!requireAdmin())return',
    'window.validateBulkImportProducts=async function(){\nif(!requireAdmin())return',
    'window.publishBulkProducts=async function(mode=\'selected\'){\nif(!requireAdmin())return'
  ]) assert.ok(html.includes(fragment), `missing administrator check: ${fragment}`);
});

test('interrupted rows recover to the queue and publication requires verified data', () => {
  assert.match(html, /if\(item\.status==='processing'\)\{item\.status='queued'/);
  assert.match(html, /item\.status==='success'\s*&&\s*\(mode==='all'\|\|item\.selected!==false\)/);
  assert.match(html, /!isBulkProductReady\(data\)\|\|!bulkTranslationComplete\(data\)/);
  assert.match(html, /bulkProductDbKey\(sourceUrl\)/);
  assert.ok(html.includes('if(bulkImportRunning){if(bulkImportPaused){bulkImportPaused=false;persistBulkImport();updateBulkImportStats()'));
});
