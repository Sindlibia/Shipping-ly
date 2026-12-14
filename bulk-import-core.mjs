const NUMBER = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?`;
const IMAGE_CDN_HOSTS = [
  'alicdn.com', 'tbcdn.cn', 'taobaocdn.com', 'img.1688.com'
];

export function hasChineseText(value) {
  return /[\u3400-\u9fff]/.test(String(value ?? ''));
}

function decodeEntities(value) {
  return String(value ?? '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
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
  for (const match of text.matchAll(/<meta\b[^>]*(?:property|name)\s*=\s*["'](?:og:image|twitter:image)["'][^>]*content\s*=\s*["']([^"']+)["'][^>]*>/gi)) add(match[1], 'meta image', 4);
  for (const match of text.matchAll(/(?:"|')?(?:image|images|imageUrl|picUrl|主图|图片)(?:"|')?\s*[:=]\s*(?:"|')([^"'\s<>]+)(?:"|')/gi)) add(match[1], 'structured image data', 35);
  for (const match of text.matchAll(/(?:https?:)?\/\/[^\s<>"'`()]+/gi)) {
    const raw = match[0];
    add(raw.includes('?') ? raw : raw.replace(/[.,!?;:]+$/g, ''), 'page URL', 0);
  }

  return [...candidates.values()].sort((a, b) => b.score - a.score).map(entry => entry.url).slice(0, 12);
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
  const labelPattern = new RegExp(String.raw`(?:价格|售价|活动价|起批价|price)\s*[:：]?\s*(?:¥|￥|RMB\b|CNY\b)?\s*(${NUMBER})(?:\s*(?:-|~|至|到)\s*(?:¥|￥|RMB\b|CNY\b)?\s*(${NUMBER}))?`, 'giu');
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
  return { priceCNY: value.min, priceMinCNY: value.min, priceMaxCNY: value.min, priceStatus: 'single' };
}

function firstLineValue(text, patterns) {
  for (const pattern of patterns) {
    const match = String(text ?? '').match(pattern);
    if (match?.[1]) return match[1].replace(/\s+/g, ' ').trim().slice(0, 1200);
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

export function extractBulkProductData(markdown, item = {}) {
  const text = decodeEntities(markdown);
  const title = [
    /^\s*#\s+(.+)$/m,
    /^\s*Title:\s*(.+)$/im,
    /^\s*(?:商品名称|产品名称|标题)\s*[:：]\s*(.+)$/im,
    /<title[^>]*>([^<]+)<\/title>/i,
    /"(?:title|name|subject|subjectTrans)"\s*:\s*"([^"\n]{2,200})"/i
  ].map(pattern => firstLineValue(text, [pattern])).find(isUsableProductTitle) || '';
  const images = extractImageCandidates(text);
  const prices = parseBulkPrice(text);
  const paragraphs = text.split(/\n\s*\n/).map(value => value.replace(/[#*_>`]/g, '').trim()).filter(value => value.length > 35 && !/^https?:\/\//i.test(value) && !/^title[:：]/i.test(value));
  const description = (paragraphs.find(value => /[\u3400-\u9fff]/.test(value)) || paragraphs[0] || '').slice(0, 1800);
  const colors = firstLineValue(text, [/(?:颜色|色系|颜色分类|color(?:s)?)\s*[:：]\s*([^\n]+)/i]);
  const sizes = firstLineValue(text, [/(?:尺码|尺寸|size(?:s)?)\s*[:：]\s*([^\n]+)/i]);
  const materials = firstLineValue(text, [/(?:材质|材料|面料|成分|material)\s*[:：]\s*([^\n]+)/i]);
  const features = firstLineValue(text, [/(?:特点|卖点|特征|功能|features?)\s*[:：]\s*([^\n]+)/i]);
  const category = firstLineValue(text, [/(?:类目|分类|category)\s*[:：]\s*([^\n]+)/i]);
  const specifications = extractSpecifications(text);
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
    stock: null,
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
