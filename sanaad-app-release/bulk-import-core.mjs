const NUMBER = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?`;
const IMAGE_CDN_HOSTS = [
  'alicdn.com', 'tbcdn.cn', 'taobaocdn.com', 'img.1688.com'
];
const CNY_CURRENCIES = new Set(['CNY', 'RMB', 'CN¥', '¥', '元', '人民币']);

export function hasChineseText(value) {
  return /[\u3400-\u9fff]/.test(String(value ?? ''));
}

const BULK_URL_HEADERS = new Set(['url', 'link', 'producturl', 'sourceurl', '商品链接', '产品链接', '链接', 'رابط', 'رابطالمنتج']);

export function normalizeBulkSourceUrl(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return { url: '', valid: false, reason: 'رابط فارغ' };
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
  const platform = host === '1688.com' || host.endsWith('.1688.com') ? '1688'
      : host === 'taobao.com' || host.endsWith('.taobao.com') ? 'taobao' : '';
    if (parsed.protocol !== 'https:') return { url: raw, valid: false, reason: 'الرابط يجب أن يستخدم HTTPS' };
    if (!platform) return { url: raw, valid: false, reason: 'المنصة غير مدعومة' };
    if (parsed.username || parsed.password || (parsed.port && parsed.port !== '443')) return { url: raw, valid: false, reason: 'الرابط يحتوي بيانات اعتماد أو منفذاً غير مسموح' };
    const is1688Product = platform === '1688' && /^\/offer\/\d+\.html$/i.test(parsed.pathname);
    const isTaobaoProductPath = platform === 'taobao' && /^\/(?:item\.htm|item\/\d+\.htm|awp\/core\/detail\.htm)$/i.test(parsed.pathname);
    const productId = platform === '1688'
      ? parsed.pathname.match(/^\/offer\/(\d+)\.html$/i)?.[1]
      : (parsed.searchParams.get('id') || parsed.pathname.match(/^\/item\/(\d+)\.htm$/i)?.[1] || '');
    if (!is1688Product && !isTaobaoProductPath) return { url: raw, valid: false, reason: 'الرابط ليس صفحة منتج مباشرة؛ روابط البحث والمتاجر والأقسام غير مقبولة' };
    if (!productId || !/^\d+$/.test(productId)) return { url: raw, valid: false, reason: 'معرّف المنتج غير موجود في الرابط المباشر' };
    parsed.hash = '';
    for (const key of [...parsed.searchParams.keys()]) {
      if (/^utm_/i.test(key) || /^(?:spm|scm|track|tracking_id)$/i.test(key)) parsed.searchParams.delete(key);
    }
    parsed.searchParams.sort();
    return { url: parsed.href, valid: true, platform };
  } catch (_) {
    return { url: raw, valid: false, reason: 'رابط غير صالح' };
  }
}

export function extractBulkProductIdentity(value) {
  const normalized = normalizeBulkSourceUrl(value);
  if (!normalized.valid) return '';
  const parsed = new URL(normalized.url);
  const id = normalized.platform === '1688'
    ? parsed.pathname.match(/^\/offer\/(\d+)\.html$/i)?.[1]
    : (parsed.searchParams.get('id') || parsed.pathname.match(/^\/item\/(\d+)\.htm$/i)?.[1] || '');
  return id ? `${normalized.platform}:${id}` : '';
}

function detectDelimitedRows(source) {
  const text = String(source ?? '').replace(/^\uFEFF/, '');
  const firstLine = text.split(/\r?\n/, 1)[0] || '';
  const candidates = [',', '\t', ';'];
  const counts = candidates.map(delimiter => {
    let quoted = false, count = 0;
    for (let index = 0; index < firstLine.length; index++) {
      if (firstLine[index] === '"' && firstLine[index + 1] === '"' && quoted) index++;
      else if (firstLine[index] === '"') quoted = !quoted;
      else if (firstLine[index] === delimiter && !quoted) count++;
    }
    return count;
  });
  return { text, delimiter: candidates[counts.indexOf(Math.max(...counts))] };
}

export function parseBulkImportDelimitedText(source) {
  const { text, delimiter } = detectDelimitedRows(source);
  const rows = [];
  let row = [], cell = '', quoted = false, rowNumber = 1;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === '"' && quoted && text[index + 1] === '"') { cell += '"'; index++; }
    else if (char === '"') quoted = !quoted;
    else if (char === delimiter && !quoted) { row.push(cell); cell = ''; }
    else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && text[index + 1] === '\n') index++;
      row.push(cell); rows.push({ cells: row, rowNumber }); row = []; cell = ''; rowNumber++;
    } else cell += char;
  }
  if (cell || row.length || text.endsWith(delimiter)) { row.push(cell); rows.push({ cells: row, rowNumber }); }
  return rows;
}

export function extractBulkImportUrlsFromRows(inputRows) {
  const rows = (Array.isArray(inputRows) ? inputRows : []).map((entry, index) => ({
    cells: Array.isArray(entry?.cells) ? entry.cells : Array.isArray(entry) ? entry : [entry],
    rowNumber: Number(entry?.rowNumber) || index + 1
  }));
  const firstNonEmpty = rows.findIndex(row => row.cells.some(cell => String(cell ?? '').trim()));
  if (firstNonEmpty < 0) return [];
  const headerIndex = rows.findIndex(row => row.cells.some(cell => BULK_URL_HEADERS.has(String(cell ?? '').toLowerCase().replace(/[\s_-]+/g, ''))));
  const urlColumn = headerIndex >= 0 ? rows[headerIndex].cells.findIndex(cell => BULK_URL_HEADERS.has(String(cell ?? '').toLowerCase().replace(/[\s_-]+/g, ''))) : -1;
  const result = [];
  for (let index = firstNonEmpty; index < rows.length; index++) {
    if (index === headerIndex) continue;
    const row = rows[index];
    const values = urlColumn >= 0 ? [row.cells[urlColumn]] : row.cells.length === 1 ? row.cells : row.cells.filter(cell => /^https?:\/\//i.test(String(cell ?? '').trim()));
    for (const candidate of values) {
      const value = String(candidate ?? '').trim();
      if (value) result.push({ url: value, rowNumber: row.rowNumber });
    }
  }
  return result;
}

export function parseBulkImportDelimitedUrls(source) {
  return extractBulkImportUrlsFromRows(parseBulkImportDelimitedText(source));
}

function decodeEntities(value) {
  return String(value ?? '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&yen;/gi, '¥')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, code) => {
      const point = Number(code);
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : _;
    })
    .replace(/&#x([\da-f]+);/gi, (_, code) => {
      const point = Number.parseInt(code, 16);
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : _;
    })
    .replace(/\\\//g, '/');
}

export function normalizeBulkImageUrl(value) {
  let candidate = decodeEntities(value).trim();
  if (!candidate.includes('?')) candidate = candidate.replace(/[\])},;]+$/g, '');
  if (candidate.startsWith('//')) candidate = `https:${candidate}`;
  try {
    const parsed = new URL(candidate);
    if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password) return '';
    if (parsed.protocol === 'http:') parsed.protocol = 'https:';
    return parsed.href;
  } catch (_) {
    return '';
  }
}

function isKnownCdn(hostname) {
  const host = String(hostname ?? '').toLowerCase();
  return IMAGE_CDN_HOSTS.some(domain => host === domain || host.endsWith(`.${domain}`));
}

function parseHtmlAttributes(tag) {
  const attributes = {};
  for (const match of String(tag).matchAll(/\s([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
    const key = match[1].toLowerCase();
    attributes[key] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return attributes;
}

function extractMetaValues(text) {
  const values = new Map();
  for (const match of String(text).matchAll(/<meta\b[^>]*>/gi)) {
    const attributes = parseHtmlAttributes(match[0]);
    const key = String(attributes.property || attributes.name || attributes.itemprop || '').toLowerCase();
    const value = String(attributes.content || '').trim();
    if (key && value && !values.has(key)) values.set(key, value);
  }
  return values;
}

function extractImageCandidates(text) {
  const candidates = new Map();
  const add = (raw, source, bonus = 0) => {
    const url = normalizeBulkImageUrl(raw);
    if (!url) return;
    let parsed;
    try { parsed = new URL(url); } catch (_) { return; }
    const haystack = `${parsed.hostname}${parsed.pathname}`.toLowerCase();
    if (/\b(?:logo|avatar|seller|shop[-_]?icon|qrcode|qr[-_]?code|sprite|placeholder)\b/.test(haystack)) return;
    const likelyCdn = isKnownCdn(parsed.hostname);
    const hasImageExtension = /\.(?:jpe?g|png|webp|avif|gif|bmp)(?:$|\/)/i.test(parsed.pathname);
    if (!likelyCdn && !hasImageExtension && !/\b(?:image|img|photo|picture)\b/i.test(source)) return;
    const thumbPenalty = /(?:\b(?:thumb|thumbnail|small|tiny|icon)\b|_\d{1,3}x\d{1,3})(?:[._/-]|$)/i.test(haystack) ? 12 : 0;
    const score = bonus + (likelyCdn ? 50 : 0) + (hasImageExtension ? 8 : 0) - thumbPenalty;
    const prior = candidates.get(url);
    if (!prior || score > prior.score) candidates.set(url, { url, score });
  };

  for (const match of text.matchAll(/!\[[^\]]*\]\((https?:\/\/[^\s)]+|\/\/[^\s)]+)[^)]*\)/gi)) add(match[1], 'markdown image', 24);
  for (const match of text.matchAll(/<(?:img|source)\b[^>]*>/gi)) {
    const tag = match[0];
    for (const attr of tag.matchAll(/\b(?:src|data-src|data-original|data-ks-lazyload|data-zoom-image|srcset)\s*=\s*["']([^"']+)["']/gi)) {
      const first = attr[1].split(',')[0].trim().split(/\s+/)[0];
      add(first, 'html image attribute', 30);
    }
  }
  for (const match of text.matchAll(/(?:"|')?(?:image|images|imageUrl|picUrl|主图|图片)(?:"|')?\s*[:=]\s*(?:"|')([^"'\s<>]+)(?:"|')/gi)) add(match[1], 'structured image data', 35);
  for (const match of text.matchAll(/(?:https?:)?\/\/[^\s<>"'`()]+/gi)) {
    const raw = match[0];
    add(raw.includes('?') ? raw : raw.replace(/[.,!?;:]+$/g, ''), 'page URL', 0);
  }

  return [...candidates.values()].sort((a, b) => b.score - a.score).map(entry => entry.url).slice(0, 12);
}

function structuredImageUrls(image) {
  const values = Array.isArray(image) ? image : [image];
  return [...new Set(values.map(value => {
    if (typeof value === 'string') return normalizeBulkImageUrl(value);
    if (value && typeof value === 'object') return normalizeBulkImageUrl(value.url || value.contentUrl || value['@id']);
    return '';
  }).filter(Boolean))].slice(0, 12);
}

function extractJsonLdProducts(text) {
  const products = [];
  const visited = new Set();
  const walk = (value, depth = 0) => {
    if (!value || typeof value !== 'object' || depth > 10 || visited.has(value)) return;
    visited.add(value);
    if (Array.isArray(value)) {
      value.forEach(item => walk(item, depth + 1));
      return;
    }
    const types = Array.isArray(value['@type']) ? value['@type'] : [value['@type']];
    if (types.some(type => ['product', 'productgroup'].includes(String(type || '').toLowerCase()))) products.push(value);
    for (const child of Object.values(value)) if (child && typeof child === 'object') walk(child, depth + 1);
  };

  for (const match of String(text).matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { walk(JSON.parse(decodeEntities(match[1]).trim())); } catch (_) { /* invalid or partial JSON-LD is ignored */ }
  }
  return products;
}

function productOfferPrice(offers) {
  const list = Array.isArray(offers) ? offers : offers ? [offers] : [];
  const amounts = [];
  for (const offer of list) {
    if (!offer || typeof offer !== 'object') continue;
    const currency = String(offer.priceCurrency || offer.priceCurrencyCode || '').trim().toUpperCase();
    if (!CNY_CURRENCIES.has(currency)) continue;
    const specification = offer.priceSpecification && typeof offer.priceSpecification === 'object' ? offer.priceSpecification : {};
    const low = Number(offer.lowPrice ?? specification.minPrice);
    const high = Number(offer.highPrice ?? specification.maxPrice);
    if (Number.isFinite(low) && low > 0 && Number.isFinite(high) && high > 0 && high !== low) {
      amounts.push(low, high);
      continue;
    }
    const price = Number(offer.price ?? specification.price);
    if (Number.isFinite(price) && price > 0) amounts.push(price);
  }
  const unique = [...new Set(amounts)].sort((a, b) => a - b);
  if (!unique.length) return { priceCNY: null, priceMinCNY: null, priceMaxCNY: null, priceStatus: 'missing' };
  if (unique.length > 1) return { priceCNY: null, priceMinCNY: unique[0], priceMaxCNY: unique[unique.length - 1], priceStatus: 'range' };
  return { priceCNY: unique[0], priceMinCNY: unique[0], priceMaxCNY: unique[0], priceStatus: 'single' };
}

function quantityText(value) {
  if (value && typeof value === 'object') {
    const amount = value.value ?? value.minValue ?? '';
    const unit = value.unitText || value.unitCode || '';
    return amount === '' ? '' : `${amount}${unit ? ` ${unit}` : ''}`;
  }
  return String(value ?? '').trim();
}

function extractStructuredPriceTiers(offers) {
  const tiers = [];
  for (const offer of (Array.isArray(offers) ? offers : offers ? [offers] : [])) {
    if (!offer || typeof offer !== 'object') continue;
    const currency = String(offer.priceCurrency || '').toUpperCase();
    const specifications = Array.isArray(offer.priceSpecification) ? offer.priceSpecification : offer.priceSpecification ? [offer.priceSpecification] : [];
    for (const specification of specifications) {
      if (!specification || typeof specification !== 'object' || !CNY_CURRENCIES.has(currency)) continue;
      const price = Number(specification.price ?? offer.price);
      const quantity = specification.eligibleQuantity || specification.referenceQuantity || {};
      const minQuantity = Number(quantity.minValue ?? quantity.value ?? specification.minQuantity);
      const maxQuantity = Number(quantity.maxValue ?? specification.maxQuantity);
      if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(minQuantity) || minQuantity <= 0) continue;
      tiers.push({ minQuantity, maxQuantity: Number.isFinite(maxQuantity) && maxQuantity >= minQuantity ? maxQuantity : null, priceCNY: price, currency: 'CNY' });
    }
  }
  return tiers;
}

function extractStructuredProduct(text) {
  const products = extractJsonLdProducts(text);
  const product = products.find(entry => entry.name || entry.image || entry.offers) || products[0] || {};
  const variants = Array.isArray(product.hasVariant) ? product.hasVariant : product.hasVariant ? [product.hasVariant] : [];
  const relatedVariants = variants.filter(entry => entry && typeof entry === 'object');
  const productAndVariants = [product, ...relatedVariants];
  const imageUrls = [...new Set(productAndVariants.flatMap(entry => structuredImageUrls(entry.image)))].slice(0, 12);
  const offers = productAndVariants.flatMap(entry => Array.isArray(entry.offers) ? entry.offers : entry.offers ? [entry.offers] : []);
  const offerData = productOfferPrice(offers);
  const additional = productAndVariants.flatMap(entry => Array.isArray(entry.additionalProperty) ? entry.additionalProperty : []);
  const extraSpecifications = additional
    .filter(entry => entry && typeof entry === 'object' && (entry.name || entry.value))
    .map(entry => `${String(entry.name || 'معلومة')}: ${String(entry.value ?? '')}`)
    .filter(value => !/:\s*$/.test(value))
    .slice(0, 20)
    .join('\n');
  const variantDetails = relatedVariants.map(variant => {
    const variantOffers = Array.isArray(variant.offers) ? variant.offers : variant.offers ? [variant.offers] : [];
    const price = productOfferPrice(variantOffers);
    const inventory = variant.inventoryLevel?.value ?? variant.inventoryLevel ?? variant.stock ?? null;
    const stock = Number(inventory);
    return {
      sku: String(variant.sku || variant.mpn || '').trim(),
      name: String(variant.name || '').trim(),
      color: String(variant.color || '').trim(),
      size: String(variant.size || '').trim(),
      material: String(variant.material || '').trim(),
      priceCNY: price.priceStatus === 'single' ? price.priceCNY : null,
      priceMinCNY: price.priceMinCNY,
      priceMaxCNY: price.priceMaxCNY,
      priceStatus: price.priceStatus,
      stock: Number.isFinite(stock) && stock >= 0 ? stock : null,
      image: structuredImageUrls(variant.image)[0] || ''
    };
  }).filter(variant => Object.values(variant).some(value => value !== '' && value !== null));
  const brandValue = productAndVariants.map(entry => typeof entry.brand === 'string' ? entry.brand : entry.brand?.name).find(Boolean);
  const mainOffer = Array.isArray(product.offers) ? product.offers[0] : product.offers || {};
  const sellerValue = product.seller || mainOffer.seller || '';
  const seller = typeof sellerValue === 'string' ? sellerValue : String(sellerValue?.name || sellerValue?.legalName || '').trim();
  const inventory = mainOffer.inventoryLevel?.value ?? mainOffer.inventoryLevel ?? product.inventoryLevel?.value ?? product.inventoryLevel ?? product.stock ?? null;
  const stock = Number(inventory);
  const weight = quantityText(product.weight);
  const dimensions = Object.fromEntries(['length', 'width', 'height', 'depth'].map(key => [key, quantityText(product[key])]).filter(([, value]) => value));
  const priceTiers = extractStructuredPriceTiers(product.offers);
  const fieldValues = key => [...new Set(productAndVariants.map(entry => String(entry[key] || '').trim()).filter(Boolean))].slice(0, 30).join('، ');
  const brand = brandValue;
  return {
    name: String(product.name || '').trim(),
    description: String(product.description || '').trim(),
    images: imageUrls,
    price: offerData,
    colors: fieldValues('color'),
    sizes: fieldValues('size'),
    materials: fieldValues('material'),
    category: String(product.category || '').trim(),
    specifications: [brand ? `العلامة التجارية: ${brand}` : '', product.model ? `الموديل: ${product.model}` : '', product.sku ? `SKU: ${product.sku}` : '', extraSpecifications].filter(Boolean).join('\n'),
    variants: variantDetails,
    seller,
    stock: Number.isFinite(stock) && stock >= 0 ? stock : null,
    weight,
    dimensions,
    priceTiers
  };
}

export function parseBulkPrice(text) {
  const source = decodeEntities(text).replace(/[，]/g, ',').replace(/[－—–～]/g, '-');
  const candidates = [];
  const collect = (regex, valueGroup, rangeGroup) => {
    for (const match of source.matchAll(regex)) {
      const first = Number(String(match[valueGroup] ?? '').replace(/,/g, ''));
      const second = rangeGroup ? Number(String(match[rangeGroup] ?? '').replace(/,/g, '')) : NaN;
      if (!Number.isFinite(first) || first <= 0) continue;
      candidates.push({ min: first, max: Number.isFinite(second) && second > 0 ? second : first, isRange: Number.isFinite(second) && second > 0 && second !== first });
    }
  };
  const currencyPattern = new RegExp(String.raw`(?:¥|￥|RMB\b|CNY\b|人民币)\s*(${NUMBER})(?:\s*(?:-|~|至|到)\s*(?:¥|￥|RMB\b|CNY\b|人民币)?\s*(${NUMBER}))?`, 'giu');
  const suffixPattern = new RegExp(String.raw`(${NUMBER})\s*(?:元|人民币)`, 'giu');
  const labelPattern = new RegExp(String.raw`(?:价格|售价|活动价|起批价|price)\s*[:：]?\s*(?:¥|￥|RMB\b|CNY\b|人民币)?\s*(${NUMBER})(?:\s*(?:-|~|至|到)\s*(?:¥|￥|RMB\b|CNY\b|人民币)?\s*(${NUMBER}))?`, 'giu');
  collect(currencyPattern, 1, 2);
  collect(suffixPattern, 1, null);
  collect(labelPattern, 1, 2);
  const unique = new Map();
  for (const candidate of candidates) unique.set(`${candidate.min}:${candidate.max}`, candidate);
  const values = [...unique.values()];
  if (!values.length) return { priceCNY: null, priceMinCNY: null, priceMaxCNY: null, priceStatus: 'missing' };
  if (values.length > 1) {
    const min = Math.min(...values.map(value => value.min));
    const max = Math.max(...values.map(value => value.max));
    return { priceCNY: null, priceMinCNY: min, priceMaxCNY: max, priceStatus: 'ambiguous' };
  }
  const value = values[0];
  if (value.isRange) return { priceCNY: null, priceMinCNY: Math.min(value.min, value.max), priceMaxCNY: Math.max(value.min, value.max), priceStatus: 'range' };
  return { priceCNY: value.min, priceMinCNY: value.min, priceMaxCNY: value.max, priceStatus: 'single' };
}

function firstLineValue(text, patterns) {
  for (const pattern of patterns) {
    const match = String(text ?? '').match(pattern);
    if (match?.[1]) return decodeEntities(match[1]).replace(/\s+/g, ' ').trim().slice(0, 1200);
  }
  return '';
}

function isUsableProductTitle(value) {
  const title = String(value ?? '').trim();
  if (!title || /^\[?\s*\]?\s*\(/.test(title) || /\]\s*\(/.test(title)) return false;
  if (/(?:淘宝网|登录|注册|首页|请插入插件|robot check|captcha|verify you are human)/i.test(title)) return false;
  return title.length >= 2;
}

function extractSpecifications(text) {
  const lines = String(text ?? '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const keys = /^(?:品牌|型号|货号|材质|材料|面料|成分|风格|功能|特点|产品参数|商品参数|规格参数|规格|重量|尺寸|适用|工艺|品牌名称|model|material|features?|specifications?)\s*[:：]/i;
  return [...new Set(lines.filter(line => keys.test(line)).map(line => line.replace(/^[-*#>\s]+/, '').slice(0, 240)))].slice(0, 30).join('\n');
}

function mergePriceData(left, right) {
  if (!left || left.priceStatus === 'missing') return right;
  if (!right || right.priceStatus === 'missing') return left;
  const same = left.priceStatus === right.priceStatus && left.priceMinCNY === right.priceMinCNY && left.priceMaxCNY === right.priceMaxCNY;
  if (same) return left;
  const bounds = [left, right].flatMap(value => [Number(value.priceMinCNY), Number(value.priceMaxCNY)]).filter(value => Number.isFinite(value) && value > 0);
  if (!bounds.length) return { priceCNY: null, priceMinCNY: null, priceMaxCNY: null, priceStatus: 'ambiguous' };
  return { priceCNY: null, priceMinCNY: Math.min(...bounds), priceMaxCNY: Math.max(...bounds), priceStatus: 'ambiguous' };
}

function extractMetaPrice(meta) {
  const currency = String(meta.get('product:price:currency') || meta.get('og:price:currency') || '').trim().toUpperCase();
  if (!CNY_CURRENCIES.has(currency)) return { priceCNY: null, priceMinCNY: null, priceMaxCNY: null, priceStatus: 'missing' };
  const low = Number(meta.get('product:price:amount') || meta.get('og:price:amount') || meta.get('price'));
  const min = Number(meta.get('product:price:min') || meta.get('og:price:min'));
  const max = Number(meta.get('product:price:max') || meta.get('og:price:max'));
  if (Number.isFinite(min) && min > 0 && Number.isFinite(max) && max > 0 && min !== max) return { priceCNY: null, priceMinCNY: Math.min(min, max), priceMaxCNY: Math.max(min, max), priceStatus: 'range' };
  if (Number.isFinite(low) && low > 0) return { priceCNY: low, priceMinCNY: low, priceMaxCNY: low, priceStatus: 'single' };
  return { priceCNY: null, priceMinCNY: null, priceMaxCNY: null, priceStatus: 'missing' };
}

export function extractBulkProductData(markdown, item = {}) {
  const text = decodeEntities(markdown);
  const meta = extractMetaValues(text);
  const structured = extractStructuredProduct(text);
  const textTitle = [
    /^\s*#\s+(.+)$/m,
    /^\s*Title:\s*(.+)$/im,
    /^\s*(?:商品名称|产品名称|标题)\s*[:：]\s*(.+)$/im,
    /<title[^>]*>([^<]+)<\/title>/i,
    /"(?:title|name|subject|subjectTrans)"\s*:\s*"([^"\n]{2,200})"/i
  ].map(pattern => firstLineValue(text, [pattern])).find(isUsableProductTitle) || '';
  const title = [structured.name, meta.get('og:title'), meta.get('twitter:title'), meta.get('title'), textTitle].find(isUsableProductTitle) || '';
  const images = [...new Set([
    ...structured.images,
    normalizeBulkImageUrl(meta.get('og:image') || meta.get('twitter:image') || ''),
    ...extractImageCandidates(text)
  ].filter(Boolean))].slice(0, 12);
  const textualPrice = parseBulkPrice(text);
  const prices = mergePriceData(mergePriceData(structured.price, extractMetaPrice(meta)), textualPrice);
  const paragraphs = text.split(/\n\s*\n/).map(value => value.replace(/[#*_>`]/g, '').trim()).filter(value => value.length > 35 && !/^https?:\/\//i.test(value) && !/^title[:：]/i.test(value));
  const description = [structured.description, meta.get('og:description'), meta.get('description'), paragraphs.find(value => /[\u3400-\u9fff]/.test(value)), paragraphs[0]].find(value => String(value || '').trim())?.slice(0, 1800) || '';
  const colors = structured.colors || firstLineValue(text, [/(?:颜色|色系|颜色分类|color(?:s)?)\s*[:：]\s*([^\n]+)/i]);
  const sizes = structured.sizes || firstLineValue(text, [/(?:尺码|尺寸|size(?:s)?)\s*[:：]\s*([^\n]+)/i]);
  const materials = structured.materials || firstLineValue(text, [/(?:材质|材料|面料|成分|material)\s*[:：]\s*([^\n]+)/i]);
  const features = firstLineValue(text, [/(?:特点|卖点|特征|功能|features?)\s*[:：]\s*([^\n]+)/i]);
  const category = structured.category || firstLineValue(text, [/(?:类目|分类|category)\s*[:：]\s*([^\n]+)/i]);
  const specifications = [...new Set([extractSpecifications(text), structured.specifications].filter(Boolean))].join('\n').slice(0, 6000);
  const moq = firstLineValue(text, [/(?:起订量|起批量|最小起订量|MOQ)\s*[:：]?\s*([^\n]{1,80})/i]);
  const originalProduct = {
    name: title,
    description,
    colors,
    sizes,
    materials,
    features,
    specifications,
    category,
    priceCNY: prices.priceCNY,
    priceMinCNY: prices.priceMinCNY,
    priceMaxCNY: prices.priceMaxCNY,
    priceStatus: prices.priceStatus,
    variants: structured.variants,
    seller: structured.seller,
    stock: structured.stock,
    weight: structured.weight,
    dimensions: structured.dimensions,
    moq,
    priceTiers: structured.priceTiers,
    currency: 'CNY',
    image: images[0] || '',
    images,
    url: item.url || '',
    store: item.platform || ''
  };
  return {
    id: Date.now() + Math.floor(Math.random() * 1000),
    ...originalProduct,
    currency: 'CNY',
    images,
    url: item.url || '',
    sourceUrl: item.url || '',
    store: item.platform || '',
    stock: structured.stock,
    originalProduct
  };
}

export function isBulkProductReady(data = {}) {
  return Boolean(
    String(data.name ?? '').trim() &&
    Number.isFinite(Number(data.priceCNY)) && Number(data.priceCNY) > 0 &&
    data.priceStatus && ['single', 'manual'].includes(data.priceStatus) &&
    String(data.image ?? '').trim() &&
    data.imageValidated === true
  );
}
