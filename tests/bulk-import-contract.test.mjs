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
  assert.match(html, /window\.loadBulkImportFile=async function\(input\)\{\s*if\(!requireAdmin\(\)\)/);
});

test('manual importer accepts a single URL and spreadsheet uploads without auto-publishing', () => {
  assert.match(html, /id="bulk-import-single-url"/);
  assert.match(html, /id="bulk-import-file"[^>]*accept="\.csv,\.tsv,\.txt,\.xlsx,\.xls"/);
  assert.match(html, /bulkImportFileRows=extracted/);
  assert.match(html, /window\.publishBulkProducts=async function\(mode='selected'\)/);
  assert.match(html, /await adminManageBulkImportScheduleCallable/);
  assert.match(html, /data\.translation\?\.variantsOmitted!==true/);
});

test('translation retry reuses extraction results and never publishes partial variant translation', () => {
  assert.match(html, /item\.status==='review'&&!bulkTranslationComplete\(item\.data\|\|\{\}\)/);
  assert.match(html, /item\.data\?\.extractionVersion===2\?item\.data:await extractBulkProduct/);
  assert.match(html, /bulkTranslationComplete\(data\)/);
});

test('interrupted rows recover to the queue and publication requires verified data', () => {
  assert.match(html, /if\(item\.status==='processing'\)\{item\.status='queued'/);
  assert.match(html, /item\.status==='success'\s*&&\s*\(mode==='all'\|\|item\.selected!==false\)/);
  assert.match(html, /!isBulkProductReady\(data\)\|\|!bulkTranslationComplete\(data\)/);
  assert.match(html, /bulkProductDbKey\(sourceUrl\)/);
  assert.ok(html.includes('if(bulkImportRunning){if(bulkImportPaused){bulkImportPaused=false;persistBulkImport();updateBulkImportStats()'));
});

test('published product payload preserves optional source fields and unknown stock', () => {
  for (const field of ['product.seller=', 'product.weight=', 'product.dimensions=', 'product.moq=', 'product.priceTiers=', 'product.priceMinCNY=', 'product.priceMaxCNY=']) assert.ok(html.includes(field), `missing published source field: ${field}`);
  assert.ok(html.includes('if(data.stock===null||data.stock===undefined)product.stock=null'));
  assert.ok(html.includes('bulkImportFileRows=[]'));
  assert.ok(html.includes("$('bulk-import-single-url').value=''"));
});

test('queue and publishing deduplicate by platform product identity and explain missing extraction fields', () => {
  assert.match(html, /const seenUrls=new Set\(\),seenIds=new Set\(\)/);
  assert.match(html, /extractBulkProductIdentity\(normalized\.url\)/);
  assert.match(html, /const existingUrls=new Set\(\),existingIds=new Set\(\)/);
  assert.match(html, /sourceProductId:identity/);
  assert.match(html, /بيانات ناقصة:/);
  assert.match(html, /طريقة القراءة:/);
});
