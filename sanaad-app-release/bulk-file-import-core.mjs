const FIELD_ALIASES = {
  name: ['name','productname','title','producttitle','اسم','اسم المنتج','اسم السلعة','عنوان المنتج','商品名称','产品名称','商品标题','标题'],
  nameAr: ['namear','arabicname','arabicproductname','الاسم العربي','اسم عربي','اسم المنتج بالعربي','阿拉伯语名称'],
  originalName: ['originalname','originalchinesename','chinesename','الاسم الأصلي','الاسم الصيني','الاسم بالصيني','原始名称','中文名称','商品原名'],
  description: ['description','productdescription','desc','الوصف','وصف المنتج','产品描述','商品描述'],
  url: ['url','producturl','link','productlink','الرابط','رابط المنتج','رابط السلعة','商品链接','产品链接','链接'],
  store: ['store','platform','marketplace','sourceplatform','المنصة','المتجر','منصة المصدر','平台','来源平台'],
  sourceProductId: ['sourceproductid','productid','goodsid','itemid','معرف المنتج','معرّف المنتج','رقم المنتج','معرف السلعة','goods id','商品ID','产品ID','商品编号'],
  sourcePriceCNY: ['sourcepricecny','productpricecny','originalpricecny','سعر المنتج cny','سعر المنتج باليوان','السعر الأصلي','价格','商品价格','原价'],
  wholesalePriceCNY: ['wholesalepricecny','wholesaleprice','bulkprice','سعر الجملة','سعر الجملة cny','سعر المورد','批发价','批发价格'],
  discountPriceCNY: ['discountpricecny','discountprice','salepricebeforemarkup','سعر الخصم','السعر المخفض','优惠价','折扣价'],
  sellingPriceCNY: ['sellingpricecny','sellingprice','finalprice','retailprice','sanadprice','pricecny','سعر البيع','سعر البيع cny','سعر البيع الأساسي','السعر النهائي','售价','销售价'],
  costPriceCNY: ['costpricecny','costprice','purchasecost','تكلفة الشراء','سعر التكلفة','التكلفة cny','采购成本'],
  image: ['image','mainimage','imageurl','mainimageurl','الصورة','الصورة الرئيسية','رابط الصورة','رابط الصورة الرئيسية','主图','主图链接','图片链接'],
  images: ['images','imageurls','gallery','additionalimages','صور','روابط الصور','معرض الصور','图片','商品图片','附加图片'],
  category: ['category','categoryname','الفئة','التصنيف','القسم','分类'],
  sku: ['sku','productsku','itemsku','رمز sku','رمز المنتج','رمز السلعة','sku المنتج','货号','商品编码','产品编码'],
  colors: ['colors','color','الألوان','اللون','الألوان المتاحة','颜色','色'],
  sizes: ['sizes','size','المقاسات','المقاس','الأحجام','尺寸','尺码'],
  stock: ['stock','inventory','quantity','availablestock','المخزون','الكمية المتاحة','الكمية','الكمية بالمخزون','库存','可用库存'],
  weight: ['weight','الوزن','重量'],
  dimensions: ['dimensions','dimension','الأبعاد','المقاسات الخارجية','尺寸规格'],
  specifications: ['specifications','specs','specification','المواصفات','مواصفات المنتج','规格','产品参数'],
  seller: ['seller','supplier','suppliername','البائع','المورد','اسم المورد','供应商','店铺名称'],
  brand: ['brand','العلامة التجارية','الماركة','品牌'],
  tags: ['tags','tag','الوسوم','الكلمات المفتاحية','标签','关键词'],
  moq: ['moq','minimumorderquantity','minimumquantity','الحد الأدنى للطلب','الحد الادنى للطلب','أقل كمية للطلب','起订量','最小起订量'],
  profitMargin: ['profitmargin','margin','نسبة الربح','هامش الربح','هامش ربح','利润率'],
  fixedProfitLYD: ['fixedprofitlyd','fixedprofit','الربح الثابت بالدينار','ربح ثابت بالدينار','ربح ثابت','固定利润'],
  expensesLYD: ['expenseslyd','additionalexpenseslyd','المصروفات الإضافية بالدينار','مصروفات إضافية بالدينار','مصروفات إضافية','额外费用'],
  finalPriceLYD: ['sellingpricelyd','finalsellingpricelyd','finalpricelyd','السعر النهائي بالدينار','سعر البيع النهائي بالدينار','selling price lyd'],
  priceMinCNY: ['pricemincny','priceminimumcny','minpricecny','minimumpricecny','أقل سعر باليوان','الحد الأدنى للسعر cny','最低价'],
  priceMaxCNY: ['pricemaxcny','pricemaximumcny','maxpricecny','maximumpricecny','أعلى سعر باليوان','الحد الأعلى للسعر cny','最高价'],
  materials: ['materials','material','الخامات','المواد','材质'],
  rowType: ['rowtype','recordtype','نوع الصف','نوع السجل','行类型']
};

const ALIASES = new Map();
for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
  for (const alias of [field, ...aliases]) ALIASES.set(normalizeHeader(alias), field);
}

export function normalizeHeader(value) {
  return String(value ?? '').normalize('NFKC').trim().toLocaleLowerCase().replace(/[\s\p{P}\p{S}_]+/gu, '');
}

export function parseDelimitedTable(text, delimiter = null) {
  const source = String(text ?? '').replace(/^\uFEFF/, '');
  const sep = delimiter || (source.split(/\r?\n/, 1)[0]?.includes('\t') ? '\t' : ',');
  const rows = [];
  let row = [], value = '', quoted = false;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"' && source[i + 1] === '"') { value += '"'; i++; }
      else if (ch === '"') quoted = false;
      else value += ch;
    } else if (ch === '"' && value === '') quoted = true;
    else if (ch === sep) { row.push(value); value = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && source[i + 1] === '\n') i++;
      row.push(value); value = '';
      if (row.some(cell => String(cell).trim() !== '')) rows.push(row);
      row = [];
    } else value += ch;
  }
  row.push(value);
  if (row.some(cell => String(cell).trim() !== '')) rows.push(row);
  return rows;
}

function payloadRows(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  for (const key of ['products', 'items', 'data', 'rows']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return [];
}

export function parseStructuredText(text, extension = 'txt') {
  const source = String(text ?? '').replace(/^\uFEFF/, '').trim();
  if (!source) return { headers: [], rows: [], format: 'empty' };
  if (extension.toLowerCase() === 'json' || /^[\[{]/.test(source)) {
    try {
      const parsed = JSON.parse(source);
      const records = payloadRows(parsed);
      if (!records.length || !records.every(item => item && typeof item === 'object' && !Array.isArray(item))) throw new Error('JSON لازم يكون مصفوفة منتجات أو كائن يحتوي products/items/data/rows.');
      const headers = [...new Set(records.flatMap(record => Object.keys(record)))];
      return { headers, rows: records, format: 'json' };
    } catch (error) {
      if (extension.toLowerCase() === 'json' || /JSON لازم/.test(error.message)) throw error;
    }
  }
  const lines = source.split(/\r?\n/).filter(line => line.trim());
  if (lines.length && lines.every(line => /^\s*\{/.test(line))) {
    try {
      const records = lines.map(line => JSON.parse(line));
      if (records.every(record => record && typeof record === 'object' && !Array.isArray(record))) {
        return { headers: [...new Set(records.flatMap(record => Object.keys(record)))], rows: records, format: 'jsonl' };
      }
    } catch (_) { /* try a delimited structured text file below */ }
  }
  const table = parseDelimitedTable(source);
  if (table.length < 2) throw new Error('ملف TXT لازم يكون CSV/TSV برؤوس أعمدة، أو JSON منظم.');
  const headers = table[0].map(value => String(value ?? '').trim());
  return { headers, rows: table.slice(1).map(row => Object.fromEntries(headers.map((header, index) => [header, row[index] ?? '']))), format: source.includes('\t') ? 'tsv' : 'csv' };
}

export function suggestColumnMapping(headers) {
  const mapping = {};
  const confidence = {};
  for (const [index, header] of headers.entries()) {
    const field = ALIASES.get(normalizeHeader(header));
    if (!field) continue;
    if (mapping[field] !== undefined) continue;
    mapping[field] = index;
    confidence[field] = 'high';
  }
  return { mapping, confidence };
}

function numeric(value) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const result = Number(String(value).replace(/[\s,，]/g, '').replace(/[¥￥]/g, ''));
  return Number.isFinite(result) ? result : null;
}

function asString(value) {
  if (Array.isArray(value)) return value.map(asString).filter(Boolean).join('\n');
  if (value && typeof value === 'object') return JSON.stringify(value);
  return String(value ?? '').trim();
}

export function parseImageList(value) {
  const values = Array.isArray(value) ? value.flatMap(parseImageList) : String(value ?? '').split(/\r?\n|[|;]/).flatMap(part => part.split(/,\s*(?=(?:https?:)?\/\/)/i));
  return [...new Set(values.map(item => String(item ?? '').trim()).filter(Boolean))];
}

function imageUrl(value) {
  try { const url = new URL(String(value ?? '').trim()); return ['https:', 'http:'].includes(url.protocol) ? url.href : ''; }
  catch (_) { return ''; }
}

function normalIdentity(value) { return String(value ?? '').normalize('NFKC').trim().toLocaleLowerCase().replace(/\s+/g, ' '); }

function rowValue(row, header) {
  if (Array.isArray(row)) return row[header] ?? '';
  return row?.[header] ?? '';
}

export function calculateSellingPrice({ costPriceCNY, rateCNY, rateLYD, mode = 'margin', marginPercent = 0, fixedProfitLYD = 0, expensesLYD = 0, finalPriceLYD = 0 } = {}) {
  const cny = Number(costPriceCNY), cnyRate = Number(rateCNY), lydRate = Number(rateLYD);
  if (!(cny > 0) || !(cnyRate > 0) || !(lydRate > 0)) return { priceCNY: null, priceLYD: null, error: 'يلزم إدخال تكلفة CNY ومعدلي الصرف المضبوطين في SANAD.' };
  const costLYD = cny / cnyRate * lydRate;
  const expenses = Number(expensesLYD) || 0;
  let priceLYD;
  if (mode === 'final') priceLYD = Number(finalPriceLYD);
  else if (mode === 'fixed') priceLYD = costLYD + expenses + Number(fixedProfitLYD || 0);
  else if (mode === 'margin') priceLYD = costLYD + expenses + costLYD * (Number(marginPercent) || 0) / 100;
  else return { priceCNY: null, priceLYD: null, error: 'طريقة التسعير غير معروفة.' };
  if (!(priceLYD > 0) || !Number.isFinite(priceLYD)) return { priceCNY: null, priceLYD: null, error: 'السعر النهائي لازم يكون أكبر من صفر.' };
  return { priceCNY: priceLYD * cnyRate / lydRate, priceLYD, costLYD, expensesLYD: expenses, profitLYD: priceLYD - costLYD - expenses };
}

export function prepareFileProducts({ headers, rows, mapping, rates = {}, pricing = {}, existingProducts = [] } = {}) {
  const seen = { url: new Set(), sku: new Set(), id: new Set(), name: new Set() };
  const prepared = [];
  const sourceHeaders = headers || [];
  for (const product of existingProducts) {
    const url = normalIdentity(product.sourceUrl || product.url);
    if (url) seen.url.add(url);
    const sku = normalIdentity(product.sku || product.SKU); if (sku) seen.sku.add(sku);
    const id = normalIdentity(product.sourceProductId || product.goodsId); if (id) seen.id.add(id);
    const name = normalIdentity(product.name); if (name) seen.name.add(name);
  }
  const rowsArray = Array.isArray(rows) ? rows : [];
  rowsArray.forEach((row, index) => {
    const get = field => {
      const column = mapping?.[field];
      if (column === undefined || column === null || column === '') return '';
      const header = typeof column === 'number' ? sourceHeaders[column] : column;
      return rowValue(row, header);
    };
    const rowType = asString(get('rowType')).toUpperCase();
    if (['EXAMPLE', 'SAMPLE', 'DEMO'].includes(rowType)) return;
    const data = {
      name: asString(get('name')),
      nameAr: asString(get('nameAr')),
      originalName: asString(get('originalName')),
      description: asString(get('description')),
      url: asString(get('url')),
      store: asString(get('store')).toLowerCase(),
      sourceProductId: asString(get('sourceProductId')),
      sourcePriceCNY: numeric(get('sourcePriceCNY')),
      wholesalePriceCNY: numeric(get('wholesalePriceCNY')),
      discountPriceCNY: numeric(get('discountPriceCNY')),
      costPriceCNY: numeric(get('costPriceCNY')),
      priceCNY: numeric(get('sellingPriceCNY')),
      priceMinCNY: numeric(get('priceMinCNY')),
      priceMaxCNY: numeric(get('priceMaxCNY')),
      finalPriceLYD: numeric(get('finalPriceLYD')),
      image: asString(get('image')),
      images: [...parseImageList(get('image')), ...parseImageList(get('images'))],
      category: asString(get('category')),
      sku: asString(get('sku')),
      colors: asString(get('colors')),
      sizes: asString(get('sizes')),
      stock: numeric(get('stock')),
      weight: asString(get('weight')),
      dimensions: asString(get('dimensions')),
      specifications: asString(get('specifications')),
      materials: asString(get('materials')),
      seller: asString(get('seller')),
      brand: asString(get('brand')),
      tags: asString(get('tags')),
      moq: numeric(get('moq')),
      profitMargin: numeric(get('profitMargin')),
      fixedProfitLYD: numeric(get('fixedProfitLYD')),
      expensesLYD: numeric(get('expensesLYD')),
      sourceRow: index + 2,
      warnings: [],
      duplicateKeys: []
    };
    data.images = [...new Set(data.images)];
    const resolvedImage = imageUrl(data.image) || data.images.map(imageUrl).find(Boolean) || '';
    if ((!data.image || !imageUrl(data.image)) && resolvedImage) data.image = resolvedImage;
    const invalidImages = data.images.filter(url => !imageUrl(url));
    data.images = data.images.filter(url => imageUrl(url));
    if (data.image && !imageUrl(data.image)) { data.warnings.push('رابط الصورة الرئيسية غير صالح؛ تم الاحتفاظ بالنص للمراجعة فقط.'); data.image = ''; }
    if (invalidImages.length) data.warnings.push(`تجاهل ${invalidImages.length} رابط صورة غير صالح.`);
    const rowPricing = data.finalPriceLYD !== null ? { mode: 'final', finalPriceLYD: data.finalPriceLYD }
      : data.fixedProfitLYD !== null ? { mode: 'fixed', fixedProfitLYD: data.fixedProfitLYD }
      : data.profitMargin !== null ? { mode: 'margin', marginPercent: data.profitMargin }
      : pricing;
    const calculationMode = rowPricing.mode || 'none';
    if (!data.priceCNY && calculationMode !== 'none' && data.costPriceCNY !== null) {
      const calculation = calculateSellingPrice({ costPriceCNY: data.costPriceCNY, ...rates, ...pricing, ...rowPricing, expensesLYD: data.expensesLYD ?? pricing.expensesLYD ?? 0 });
      if (calculation.priceCNY) { data.priceCNY = calculation.priceCNY; data.calculatedPrice = calculation; }
      else data.warnings.push(calculation.error);
    }
    const missing = [];
    if (!data.name && !data.nameAr && !data.originalName) missing.push('اسم المنتج');
    if (!(data.priceCNY > 0)) missing.push('سعر البيع الأساسي');
    if (!data.image) missing.push('رابط الصورة الرئيسية');
    if (data.stock === null) data.warnings.push('المخزون غير محدد؛ لن يُخمن.');
    if (!data.url) data.warnings.push('رابط المصدر غير موجود.');
    if (!data.store) data.warnings.push('المنصة غير محددة.');
    data.missing = missing;
    const keys = [];
    const urlKey = normalIdentity(data.url); if (urlKey) keys.push(['url', urlKey]);
    const skuKey = normalIdentity(data.sku); if (skuKey) keys.push(['sku', skuKey]);
    const idKey = normalIdentity(data.sourceProductId || (data.url.match(/(?:offer\/|[?&]id=)(\d+)/i) || [])[1]); if (idKey) keys.push(['id', idKey]);
    const nameKey = normalIdentity(data.name || data.nameAr || data.originalName); if (nameKey) keys.push(['name', nameKey]);
    for (const [kind, key] of keys) if (seen[kind].has(key)) data.duplicateKeys.push(kind);
    data.isDuplicate = data.duplicateKeys.length > 0;
    if (!data.isDuplicate) for (const [kind, key] of keys) seen[kind].add(key);
    data.status = data.isDuplicate ? 'duplicate' : missing.length ? 'incomplete' : 'ready';
    data.importable = data.status === 'ready';
    prepared.push(data);
  });
  return prepared;
}

export function summarizeFileProducts(products = []) {
  const total = products.length;
  const ready = products.filter(item => item.status === 'ready' || item.status === 'imported').length;
  const missing = products.filter(item => item.status === 'incomplete').length;
  const duplicates = products.filter(item => item.status === 'duplicate').length;
  const imported = products.filter(item => item.status === 'imported').length;
  const failed = products.filter(item => item.status === 'failed').length;
  return { total, valid: total - missing, missing, duplicate: duplicates, ready: ready - imported, imported, failed };
}

export async function saveFileProductToDatabase(product, { database, ref, push, set } = {}) {
  if (!database || typeof ref !== 'function' || typeof push !== 'function' || typeof set !== 'function') {
    throw new Error('محول Firebase غير مكتمل.');
  }
  if (!product || typeof product !== 'object' || !String(product.name || '').trim() || !(Number(product.priceCNY) > 0) || !/^https?:\/\//i.test(String(product.image || ''))) {
    throw new Error('المنتج يحتاج اسماً وسعر بيع موجباً ورابط صورة صالحاً.');
  }
  const collection = ref(database, 'products');
  const key = push(collection)?.key;
  if (!key) throw new Error('تعذر إنشاء معرّف آمن للمنتج.');
  await set(ref(database, `products/${key}`), product);
  return key;
}
