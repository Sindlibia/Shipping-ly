import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');

test('bulk-import UI is file-only and presents the five-step RTL workflow', () => {
  for (const fragment of ['bulk-file-drop','bulk-file-map-panel','prepareBulkFileProducts()','publishBulkProducts(\'selected\')','downloadBulkImportReport()','SANAD_bulk_import_template.xlsx','SANAD_bulk_import_guide_ar.md','رفع الملف','مطابقة الأعمدة','مراجعة المنتجات']) assert.ok(html.includes(fragment), `missing file importer fragment: ${fragment}`);
  assert.doesNotMatch(html, /id="bulk-import-single-url"|id="bulk-import-urls"|id="bulk-import-scheduler"/);
  assert.match(html, /accept="\.xlsx,\.csv,\.json,\.txt"/);
});

test('file reading maps multilingual headers, limits size and requires administrator access', () => {
  assert.match(html, /parseStructuredText\(await file\.text\(\),ext\)/);
  assert.match(html, /suggestColumnMapping\(parsed\.headers\)/);
  assert.match(html, /file\.size>10\*1024\*1024/);
  assert.match(html, /window\.loadBulkImportFile=async function\(input\)\{if\(!requireAdmin\(\)\)/);
  assert.match(html, /\['xlsx','csv','json','txt'\]/);
});

test('Firebase import keeps the existing products schema and generates a new key without overwriting', () => {
  for (const key of ['name:String(p.name||p.nameAr||p.originalName)','priceCNY:Number(p.priceCNY)','costPriceCNY:','image:String(p.image)','url:p.url||p.sourceUrl||null','sourceProductId:p.sourceProductId||null','store:[\'1688\',\'taobao\']','category:p.category||\'\'','stock:p.stock===null||p.stock===undefined?null:Number(p.stock)','images:']) assert.ok(html.includes(key), `missing schema field ${key}`);
  assert.match(html, /\['sourceProductId','معرّف المنتج بالمصدر'\]/);
  assert.match(html, /saveFileProductToDatabase\(product,\{database:db,ref,push,set\}\)/);
  assert.match(html, /saveFileProductToDatabase/);
  assert.match(html, /تطابق مع منتج موجود في Firebase؛ لم يتم استبداله/);
});

test('drop upload, manual column selection, report and pause/resume actions are wired', () => {
  assert.match(html, /bulkDrop\.addEventListener\('drop'/);
  assert.match(html, /data-bulk-map/);
  for (const action of ['window.pauseBulkImport=function','window.resumeBulkImport=function','window.retryFailedBulkImport=function','window.downloadBulkImportReport=function']) assert.ok(html.includes(action));
});

test('bulk edits are available and review input does not re-render on every keystroke', () => {
  assert.match(html, /bulkApplyFileEdits\(\)/);
  assert.match(html, /bulk-edit-margin/);
  assert.match(html, /bulk-edit-category/);
  assert.match(html, /data-file-edit.*?updateBulkImportStats\(\)\}\)\);list\.querySelectorAll\('\[data-file-edit\]'\)\.forEach\(input=>input\.addEventListener\('change'/s);
});
