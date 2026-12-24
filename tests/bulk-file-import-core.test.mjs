import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateSellingPrice, parseDelimitedTable, parseImageList, parseStructuredText, prepareFileProducts, saveFileProductToDatabase, suggestColumnMapping, summarizeFileProducts } from '../bulk-file-import-core.mjs';

test('maps Arabic, English and Chinese headers to SANAD fields', () => {
  const headers = ['اسم المنتج', 'Selling Price', '主图链接', '商品链接', 'SKU', '库存', '价格', 'goodsId'];
  const { mapping } = suggestColumnMapping(headers);
  assert.deepEqual(mapping, { name: 0, sellingPriceCNY: 1, image: 2, url: 3, sku: 4, stock: 5, sourcePriceCNY: 6, sourceProductId: 7 });
  assert.deepEqual(suggestColumnMapping(['priceCNY']).mapping, { sellingPriceCNY: 0 });
});

test('parses quoted CSV and keeps Arabic and Chinese text intact', () => {
  const parsed = parseStructuredText('اسم المنتج,الوصف,رابط الصورة\n"حقيبة، كبيرة","女式手提包, 真皮",https://img.example/a.jpg', 'csv');
  assert.equal(parsed.rows[0]['اسم المنتج'], 'حقيبة، كبيرة');
  assert.equal(parsed.rows[0]['الوصف'], '女式手提包, 真皮');
  assert.equal(parsed.rows[0]['رابط الصورة'], 'https://img.example/a.jpg');
  assert.deepEqual(parseDelimitedTable('a\tb\n1\t2')[1], ['1', '2']);
});

test('accepts JSON product arrays and JSONL text, rejects unstructured TXT', () => {
  assert.equal(parseStructuredText('[{"name":"鞋子"}]', 'json').rows[0].name, '鞋子');
  assert.equal(parseStructuredText('{"name":"A"}\n{"name":"B"}', 'txt').rows.length, 2);
  assert.throws(() => parseStructuredText('just a pasted product URL', 'txt'), /TXT/);
});

test('separates products, excludes marked template sample, keeps original image URLs and flags invalid URLs', () => {
  const headers = ['row_type','name','sellingPriceCNY','image','images','url','sku','stock'];
  const rows = [
    { row_type:'EXAMPLE', name:'EXAMPLE — DO NOT IMPORT', sellingPriceCNY:'1', image:'https://example.com/image.jpg' },
    { row_type:'PRODUCT', name:'حقيبة', sellingPriceCNY:'20', image:'https://img.example/main.jpg', images:'https://img.example/a.jpg\nhttps://img.example/b.jpg', url:'https://detail.1688.com/offer/123456.html', sku:'SKU-1', stock:'4' },
    { row_type:'PRODUCT', name:'鞋子', sellingPriceCNY:'30', image:'javascript:alert(1)', images:'https://img.example/shoe.jpg', sku:'SKU-2' }
  ];
  const mapping = suggestColumnMapping(headers).mapping;
  const prepared = prepareFileProducts({ headers, rows, mapping });
  assert.equal(prepared.length, 2);
  assert.equal(prepared[0].images.length, 3);
  assert.equal(prepared[0].stock, 4);
  assert.equal(prepared[1].image, 'https://img.example/shoe.jpg');
  assert.equal(prepared[1].status, 'ready');
});

test('detects duplicate URL, SKU and name within file and existing products', () => {
  const headers = ['name','sellingPriceCNY','image','url','sku'];
  const rows = [
    { name:'Bag', sellingPriceCNY:10, image:'https://img.example/a.jpg', url:'https://detail.1688.com/offer/100.html', sku:'A' },
    { name:'Bag', sellingPriceCNY:11, image:'https://img.example/b.jpg', url:'https://detail.1688.com/offer/101.html', sku:'B' },
    { name:'Other', sellingPriceCNY:9, image:'https://img.example/c.jpg', url:'https://detail.1688.com/offer/102.html', sku:'A' }
  ];
  const products = prepareFileProducts({ headers, rows, mapping:suggestColumnMapping(headers).mapping, existingProducts:[{ name:'Existing', url:'https://detail.1688.com/offer/103.html', sku:'C' }] });
  assert.deepEqual(products.map(p=>p.status), ['ready','duplicate','duplicate']);
});

test('detects duplicate source product IDs from goodsId against existing products', () => {
  const headers = ['name','sellingPriceCNY','image','goodsId'];
  const rows = [{ name:'Shoes', sellingPriceCNY:20, image:'https://img.example/shoe.jpg', goodsId:'912881481803' }];
  const products = prepareFileProducts({ headers, rows, mapping:suggestColumnMapping(headers).mapping, existingProducts:[{ name:'Old shoes', sourceProductId:'912881481803' }] });
  assert.equal(products[0].status, 'duplicate');
  assert.equal(products[0].sourceProductId, '912881481803');
});

test('calculates final CNY from SANAD exchange rates and margin, fixed profit, expenses, or LYD target', () => {
  const rates = { rateCNY: 7, rateLYD: 5 };
  assert.equal(calculateSellingPrice({ costPriceCNY:70, ...rates, mode:'margin', marginPercent:20, expensesLYD:5 }).priceLYD, 65);
  assert.equal(calculateSellingPrice({ costPriceCNY:70, ...rates, mode:'fixed', fixedProfitLYD:12, expensesLYD:3 }).priceCNY, 91);
  assert.equal(calculateSellingPrice({ costPriceCNY:70, ...rates, mode:'final', finalPriceLYD:80 }).priceCNY, 112);
  assert.equal(calculateSellingPrice({ costPriceCNY:0, ...rates }).priceCNY, null);
});

test('applies row-specific final price, fixed profit and expenses using SANAD FX rates', () => {
  const headers = ['name','costPriceCNY','image','سعر البيع النهائي بالدينار','الربح الثابت بالدينار','مصروفات إضافية بالدينار','profitMargin','سعر الجملة باليوان'];
  const rows = [
    { name:'Final', costPriceCNY:70, image:'https://img.example/a.jpg', 'سعر البيع النهائي بالدينار':80 },
    { name:'Fixed', costPriceCNY:70, image:'https://img.example/b.jpg', 'الربح الثابت بالدينار':12, 'مصروفات إضافية بالدينار':3 },
    { name:'Margin', costPriceCNY:70, image:'https://img.example/c.jpg', profitMargin:20 }
  ];
  const mapping=suggestColumnMapping(headers).mapping;
  const products=prepareFileProducts({headers,rows,mapping,rates:{rateCNY:7,rateLYD:5},pricing:{mode:'none'}});
  assert.equal(products[0].priceCNY,112);
  assert.equal(products[1].priceCNY,91);
  assert.equal(products[2].priceCNY,84);
  assert.equal(products[0].costPriceCNY,70);
  assert.equal(products[0].wholesalePriceCNY,null);
});

test('only reports explicitly available data and unique image URLs', () => {
  assert.deepEqual(parseImageList('https://img.example/a.jpg, https://img.example/b.jpg\nhttps://img.example/a.jpg'), ['https://img.example/a.jpg','https://img.example/b.jpg']);
  assert.deepEqual(summarizeFileProducts([{ status:'ready' }, { status:'incomplete' }, { status:'duplicate' }, { status:'imported' }, { status:'failed' }]), { total:5, valid:4, missing:1, duplicate:1, ready:1, imported:1, failed:1 });
});

test('Firebase persistence uses injected mocks, a fresh key and the existing products path only', async () => {
  const calls=[];const database={mock:true};
  const ref=(db,path)=>{assert.equal(db,database);return {path}};
  const push=collection=>{calls.push(['push',collection.path]);return {key:'mock-new-key'}};
  const set=async (reference,value)=>calls.push(['set',reference.path,value]);
  const product={name:'حقيبة',priceCNY:12,image:'https://img.example/bag.jpg',sourceProductId:'SKU-CN-1'};
  const key=await saveFileProductToDatabase(product,{database,ref,push,set});
  assert.equal(key,'mock-new-key');
  assert.deepEqual(calls,[['push','products'],['set','products/mock-new-key',product]]);
  await assert.rejects(saveFileProductToDatabase({...product,image:'javascript:alert(1)'},{database,ref,push,set}),/رابط صورة صالح/);
});
