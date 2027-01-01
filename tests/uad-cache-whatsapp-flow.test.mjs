import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { extractTaobaoShortUrlFromText, normalizeTaobaoShortUrl } from '../taobao-short-link-core.mjs';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');

function section(startMarker, endMarker) {
  const start = html.indexOf(startMarker);
  const end = html.indexOf(endMarker, start);
  assert.notEqual(start, -1, `missing start marker: ${startMarker}`);
  assert.notEqual(end, -1, `missing end marker: ${endMarker}`);
  return html.slice(start, end);
}

test('UAD success cache is bounded, expires, and reports local-only cache hits', () => {
  assert.match(html, /UAD_SEARCH_CACHE_TTL_MS=6\*60\*60\*1000/);
  assert.match(html, /UAD_ITEM_CACHE_TTL_MS=24\*60\*60\*1000/);
  assert.match(html, /UAD_CACHE_MAX_ENTRY_CHARS=220000/);
  assert.match(html, /UAD_CACHE_MAX_TOTAL_CHARS=1200000/);
  assert.match(html, /sanad_uad_success_v1:/);
  assert.match(html, /نتائج محفوظة في التطبيق/);
  assert.match(html, /button\.textContent='تحديث النتائج'/);
  assert.doesNotMatch(html, /تحديث حي من UAD \(قد يستهلك وحدات\)/);
});

test('keyword and image searches cache only complete successful responses, never caught errors', () => {
  const keywordSearch = section('window.search1688Store=async function(page=1,forceFresh=false)', 'window.changeStoreSearchPage=');
  const imageSearch = section('window.searchStoreByImage=async function(event,page=1,forceFresh=false)', '// ============ PRODUCT DETAILS ============');
  assert.match(keywordSearch, /if\(!Array\.isArray\(data\.records\)\)throw/);
  assert.match(keywordSearch, /writeUadResultCache\(cacheKey,data,UAD_SEARCH_CACHE_TTL_MS\)/);
  assert.match(imageSearch, /if\(!Array\.isArray\(data\.records\)\)throw/);
  assert.match(imageSearch, /writeUadResultCache\(cacheKey,data,UAD_SEARCH_CACHE_TTL_MS\)/);
  assert.match(imageSearch, /file\?null:remoteSearchPage\.imageId/);
  assert.match(imageSearch, /'SHA-256'/);
  assert.match(keywordSearch, /catch\(error\)/);
  assert.match(imageSearch, /catch\(error\)/);
});

test('same UAD 502 query is held for five minutes and manual retry does not reveal unit usage', () => {
  assert.match(html, /UAD_FAILURE_COOLDOWN_MS=5\*60\*1000/);
  assert.match(html, /function isUad502\(error\)/);
  assert.match(html, /function uadFailureCooldownUntil\(key\)/);
  assert.match(html, /أوقفنا المحاولات التلقائية لمدة \$\{remaining\} دقيقة؛ اضغط للمحاولة مرة ثانية/);
  assert.match(html, /تبي تعاود المحاولة توا؟/);
  const customerCooldown = section('function showUad502Cooldown', 'function uadCacheExpiryLabel');
  assert.doesNotMatch(customerCooldown, /إعادة المحاولة سترسل طلباً جديداً إلى UAD|قد يستهلك وحدة|UAD/);
  const keywordSearch = section('window.search1688Store=async function(page=1,forceFresh=false)', 'window.changeStoreSearchPage=');
  const imageSearch = section('window.searchStoreByImage=async function(event,page=1,forceFresh=false)', '// ============ PRODUCT DETAILS ============');
  assert.match(keywordSearch, /uadFailureCooldownUntil\(cacheKey\)/);
  assert.match(keywordSearch, /if\(isUad502\(error\)\)/);
  assert.match(imageSearch, /uadFailureCooldownUntil\(cacheKey\)/);
  assert.match(imageSearch, /if\(isUad502\(error\)&&failureCacheKey\)/);
  const productLookup = section('window.searchProductByUrl=async function(forceFresh=false,overrideUrl=', 'const uadItemDetailsInFlight=new Map();');
  assert.match(productLookup, /uadFailureCooldownUntil\(cacheKey\)/);
  assert.match(productLookup, /if\(isUad502\(error\)\)/);
  assert.match(productLookup, /taobao_short_resolution_failed/);
  assert.match(productLookup, /taobao_product_not_found/);
  assert.match(productLookup, /window\.searchProductByUrl\(true,url,source\)/);
  const linkFailure = section('function showUadItemLinkFailure', 'window.searchProductByUrl=');
  assert.match(linkFailure, /taobao_short_resolution_failed/);
  assert.match(linkFailure, /تعذر حل رابط Taobao المختصر/);
});

test('opening a source tab does not trigger a paid search and remote results are not locally filtered', () => {
  const switchStore = section('window.switchStore=function(s)', "const UAD_CLIENT_CACHE_PREFIX=");
  const filter = section('window.filterStoreProducts = function()', 'window.filterStoreCategory =');
  const search = section('window.search1688Store=async function(page=1,forceFresh=false)', 'window.changeStoreSearchPage=');
  assert.doesNotMatch(switchStore, /search1688Store\(/);
  assert.match(search, /const request=\+\+storeSearchRequestSequence,keyword=String\(\$\('store-search'\)\?\.value\|\|''\)\.trim\(\)/);
  assert.match(search, /keyword\.length<2/);
  assert.match(filter, /remote1688Products\.filter\(p=>p\.store===currentStore/);
  assert.doesNotMatch(filter, /remote1688Products\.filter\(p=>p\.store===currentStore&&String\(p\.name/);
});

test('guest sessions can look up product links and search by image without accessing admin-only actions', () => {
  const workerCall = section('const adminManageUadStarsCallable = async', 'const adminProductSyncFunction =');
  const keywordSearch = section('window.search1688Store=async function(page=1,forceFresh=false)', 'window.changeStoreSearchPage=');
  const productLookup = section('window.searchProductByUrl=async function(forceFresh=false,overrideUrl=', 'window.searchStoreByImage=async function(event,page=1,forceFresh=false)');
  const imageSearch = section('window.searchStoreByImage=async function(event,page=1,forceFresh=false)', '// ============ PRODUCT DETAILS ============');

  assert.match(html, /signInAnonymously\(auth\)/);
  assert.match(workerCall, /if \(!user\) throw/);
  assert.doesNotMatch(workerCall, /isAnonymous/);
  assert.doesNotMatch(keywordSearch, /isAnonymous/);
  assert.match(productLookup, /action:'item'/);
  assert.doesNotMatch(productLookup, /isAnonymous/);
  assert.match(imageSearch, /action:'imageSearch'/);
  assert.doesNotMatch(imageSearch, /isAnonymous/);
});

test('direct product links render only the matched product card and defer details until the customer taps it', () => {
  const lookup = section('window.searchProductByUrl=async function(forceFresh=false,overrideUrl=', 'const uadItemDetailsInFlight=new Map();');
  assert.match(lookup, /remoteUrlProducts=\[product\]/);
  assert.match(lookup, /renderProducts\(\[product\],'home-search-results'\)/);
  assert.match(lookup, /renderProducts\(\[product\],'store-products'\)/);
  assert.doesNotMatch(lookup, /openProduct\(product\)/);
  assert.match(html, /اضغط على بطاقته لاختيار اللون أو المواصفة/);
});

test('receipt-bearing confirmation opens the fixed purchases chat after saving and warns about manual attachment', () => {
  const confirmOrder = section('window.confirmOrder = async function(){', '// ============ ORDERS ============');
  assert.match(confirmOrder, /reserveWhatsAppWindow\(\)/);
  assert.ok(confirmOrder.indexOf("await set(newRef,orderData)") < confirmOrder.indexOf('showWhatsAppFallback('));
  assert.match(confirmOrder, /const receiptForWhatsApp=paymentMethod==='bank_transfer'\?receiptFile:null/);
  assert.match(confirmOrder, /أرفق صورة الوصل يدويًا قبل إرسال الرسالة/);
  assert.match(section('function reserveWhatsAppWindow()', 'function launchWhatsAppUrl'), /window\.open\('about:blank','_blank'\)/);
});

test('receipt fallback opens the fixed purchases chat and clearly explains manual receipt attachment', () => {
  const shareOrder = section('async function shareOrderToWhatsApp(', 'function showWhatsAppFallback');
  const fallback = section('window.openWhatsAppFallback = async function(){', 'window.copyWhatsAppFallbackMessage');
  assert.match(shareOrder, /launchWhatsAppUrl\(buildWhatsAppUrl\(order\),targetWindow\)/);
  assert.doesNotMatch(shareOrder, /navigator\.share/);
  assert.match(fallback, /launchWhatsAppUrl\(buildWhatsAppUrl\(pendingWhatsAppOrder\)\)/);
  assert.match(html, /واتساب العادي لا يرسل صورة الوصل تلقائياً/);
  assert.match(html, /أرفق صورة الوصل يدوياً من زر \(\+\) أو المشبك/);
  assert.match(html, /قسم المشتريات 0914114181/);
  assert.match(html, /downloadWhatsAppReceipt\(\)/);
  assert.match(section('window.confirmOrder = async function(){', '// ============ ORDERS ============'), /if\(receiptForWhatsApp\)/);
});

test('admin UAD status reports KV health and uncapped daily usage without claiming a live UAD test', () => {
  assert.match(html, /KV مربوط ويستجيب للقراءة والكتابة/);
  assert.match(html, /بدون حد يومي من Worker/);
  assert.match(html, /فحص الإعدادات لا يرسل طلباً إلى UAD ولا يستهلك وحدات/);
});

test('UAD search and direct-link results persist as Firebase drafts and can be reloaded', () => {
  assert.match(html, /uad_saved_products/);
  assert.match(html, /window\.loadUadSavedProducts=async function/);
  assert.match(html, /await set\(ref\(db,`uad_saved_products\/\$\{draftKey\}`\),draft\)/);
  assert.match(html, /window\.fetchUadStarsByUrl=async function/);
  assert.match(html, /adminManageUadStarsCallable\(\{action:'item',url,channel\}\)/);
  assert.match(html, /window\.searchUadStarsProducts=async function/);
  assert.match(html, /await saveUadStarsSearchRows\(uadStarsSearchRows,keyword\)/);
});

test('primary home search accepts keywords, product links, and images in one search surface', () => {
  const homeSearch=section('window.searchHomeCatalog=async function(forceFresh=false)', 'window.openImageSearchPicker =');
  const imageHandler=section('window.handleImageSearchChange = function(event)', 'window.clearImageSearch =');
  assert.match(html,/id="home-search" placeholder="اسم المنتج أو رابط 1688 \/ Taobao"/);
  assert.match(html,/id="home-search-market-1688"/);
  assert.match(html,/id="home-search-market-taobao"/);
  assert.match(html,/id="home-search-status"/);
  assert.match(html,/id="home-main-search-title"/);
  assert.match(homeSearch,/normalizeUadProductUrl\(query\)/);
  assert.match(homeSearch,/looksLikeUadProductUrl\(query\)/);
  assert.match(homeSearch,/window\.searchProductByUrl\(forceFresh,parsed\.url,'home'\)/);
  assert.match(homeSearch,/window\.search1688Store\(1,forceFresh\)/);
  assert.match(homeSearch,/window\.searchStoreByImage\(\{target:\{files:\[file\]\}\},1,forceFresh\)/);
  assert.match(imageHandler,/void window\.searchHomeCatalog\(\)/);
  assert.doesNotMatch(html,/class="search-suggestions|class="suggestion-item|id="search-history/);
  assert.doesNotMatch(homeSearch,/normalizeBulkSourceUrl|bulkImport/);
  assert.doesNotMatch(html,/#screen-home \.search-container,#screen-home \.flash-sale/);
  assert.doesNotMatch(html, /Visual Search API here/);
});

test('home UAD searches render in place, discard stale requests, and translate titles asynchronously', () => {
  const keywordSearch = section('window.search1688Store=async function(page=1,forceFresh=false)', 'window.changeStoreSearchPage=');
  const imageSearch = section('window.searchStoreByImage=async function(event,page=1,forceFresh=false)', '// ============ PRODUCT DETAILS ============');
  assert.match(html, /id="home-search-results"/);
  assert.match(html, /id="home-search-pagination"/);
  assert.match(html, /renderProducts\(f,shouldRenderHomeSearchResults\(\)\?'home-search-results':'store-products'\)/);
  assert.match(keywordSearch, /request!==storeSearchRequestSequence/);
  assert.match(keywordSearch, /fetchUadSearchOnce\(cacheKey/);
  assert.match(imageSearch, /const request=\+\+storeSearchRequestSequence/);
  assert.doesNotMatch(section('window.searchHomeCatalog=async function(forceFresh=false)', 'window.openImageSearchPicker ='), /showScreen\(/);
  assert.match(html, /setArabicDisplayText\(titleElement/);
  assert.doesNotMatch(section('function renderProducts(list, cid)', 'window.retryProductLoad='), /entry\.product\.name=/);
  assert.match(html, /adminManageUadStarsCallable\(\{action:'translate',texts:/);
  assert.match(html, /translateUadHtmlDetails\(htmlBox\)/);
});

test('UAD cards use alternate images and never render zero as a price', () => {
  assert.match(html, /referrerpolicy="no-referrer"/);
  assert.match(html, /image\.dataset\.fallbackCandidates=JSON\.stringify\(imageCandidates\)/);
  assert.match(html, /function positiveProductPrice\(\.\.\.values\)/);
  assert.match(html, /p\.priceMinCNY\),rangeMax=positiveProductPrice\(p\.priceMaxCNY\)/);
  assert.match(html, /السعر غير متاح في نتيجة البحث/);
});

test('variable SKU ranges never inherit a guessed search price and require manager price selection before publishing', () => {
  assert.match(html, /product\.uadDetailsLoaded\?product\.priceCNY/);
  assert.match(html, /نطاق المواصفات:/);
  assert.match(html, /اختر سعر المواصفة المناسبة \(CNY\)/);
  const publish = section('window.publishUadStarsSaved=async function', 'window.productSyncLogCache=[];');
  assert.match(publish, /uad-price-\$\{index\}/);
  assert.match(publish, /price<=0/);
  assert.match(publish, /product\.sourcePriceCNY===null\|\|product\.sourcePriceCNY===undefined\)product\.sourcePriceCNY=price/);
  assert.match(publish, /product\.priceReviewedByAdmin=true/);
});

test('1688 QR short links and copied share suffixes are accepted as product URLs', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /qr\\\.1688\\\.com/);
  assert.ok(html.includes('raw=extractUadProductUrl(value)'));
  assert.match(html, /action:'item',url,channel/);
});

test('pasting a full Chinese 1688 share payload extracts its QR URL and starts one home search', () => {
  const payload = '【极速退款、七天无理由退货...\n我在阿里巴巴发现了一个不错的商品，赶快来看看吧～】复制￥zNpK0s7800Aan￥，打开【手机阿里】或【支付宝-点首页进行搜索】查看：https://qr.1688.com/s/dOGXwqFp CZ6569';
  const start = html.indexOf('function extractUadProductUrl(value)');
  const end = html.indexOf('window.searchHomeCatalog=', start);
  const helpers = new Function('extractTaobaoShortUrlFromText', 'normalizeTaobaoShortUrl', `${html.slice(start, end)}; return { extractUadProductUrl, normalizeUadProductUrl }`)(extractTaobaoShortUrlFromText, normalizeTaobaoShortUrl);
  assert.equal(helpers.extractUadProductUrl(payload), 'https://qr.1688.com/s/dOGXwqFp');
  assert.equal(helpers.normalizeUadProductUrl(payload).url, 'https://qr.1688.com/s/dOGXwqFp');
  assert.equal(helpers.normalizeUadProductUrl('https://detail.1688.com/offer/123456.html)').url, 'https://detail.1688.com/offer/123456.html');
  assert.equal(helpers.normalizeUadProductUrl('item.taobao.com/item.htm?id=778899&spm=share').url, 'https://item.taobao.com/item.htm?id=778899');
  assert.equal(helpers.normalizeUadProductUrl('https://detail.tmall.com/item.htm?id=991122').platform, 'tmall');
  assert.match(payload, /zNpK0s7800Aan/);
  assert.match(payload, /CZ6569/);
  assert.ok(html.includes('function extractUadProductUrl(value)'));
  assert.ok(html.includes('onpaste="handleHomeSearchPaste(event)"'));
  assert.ok(html.includes("setTimeout(()=>{const input=$('home-search')"));
  assert.ok(html.includes("window.searchProductByUrl(forceFresh,parsed.url,'home')"));
  assert.ok(html.includes('raw=extractUadProductUrl(value)'));
});

test('mobile marketplace links auto-route to their detected store and clearing search invalidates in-flight results', () => {
  const start = html.indexOf('function extractUad1688ShareCode(value)');
  const end = html.indexOf('window.searchHomeCatalog=', start);
  const helpers = new Function('extractTaobaoShortUrlFromText', 'normalizeTaobaoShortUrl', `${html.slice(start, end)}; return { normalizeUadProductUrl }`)(extractTaobaoShortUrlFromText, normalizeTaobaoShortUrl);
  assert.equal(helpers.normalizeUadProductUrl('https://m.1688.com/offer/1102001089888.html?share_token=PnSy').channel, 1);
  assert.equal(helpers.normalizeUadProductUrl('https://item.taobao.com/item.htm?id=778899').channel, 2);
  const homeSearch = section('window.searchHomeCatalog=async function(forceFresh=false)', 'window.openImageSearchPicker =');
  assert.match(homeSearch, /parsed\.platform==='1688'\?'1688':'taobao'/);
  assert.match(homeSearch, /window\.setHomeSearchStore\(detectedStore\)/);
  assert.match(homeSearch, /currentStore=detectedStore/);
  const clear = section('window.onSearchInput = function()', 'window.setHomeSearchStore=');
  assert.match(clear, /homeProductUrlRequestSequence\+\+/);
  assert.match(clear, /storeSearchRequestSequence\+\+/);
  assert.match(clear, /home-search-status/);
  const lookup = section('window.searchProductByUrl=async function(forceFresh=false,overrideUrl=', 'const uadItemDetailsInFlight=new Map();');
  assert.match(lookup, /homeRequest!==homeProductUrlRequestSequence/);
  assert.match(lookup, /qr_access_blocked/);
  assert.match(html, /id="home-search-mobile-containment"/);
  assert.match(html, /overflow-x:hidden/);
  assert.match(html, /min-width:0/);
  assert.match(html, /overflow-wrap:anywhere/);
});

test('full Taobao e.tb.cn share messages normalize to Taobao and automatically select channel 2', () => {
  const start = html.indexOf('function extractUad1688ShareCode(value)');
  const end = html.indexOf('window.searchHomeCatalog=', start);
  const helpers = new Function('extractTaobaoShortUrlFromText', 'normalizeTaobaoShortUrl', `${html.slice(start, end)}; return { extractUadProductUrl, normalizeUadProductUrl }`)(extractTaobaoShortUrlFromText, normalizeTaobaoShortUrl);
  const payload = '【淘宝】7天无理由退货 https://e.tb.cn/h.QZFrS6Bo0xaKeAP?tk=M2mm6tRGJQN HU006 「男女防水男士棉拖鞋冬季棉鞋男新款加绒加厚包跟厚底防滑保暖外穿」 点击链接直接打开 或者 淘宝搜索直接打开';
  assert.equal(helpers.extractUadProductUrl(payload), 'https://e.tb.cn/h.QZFrS6Bo0xaKeAP?tk=M2mm6tRGJQN');
  assert.deepEqual(helpers.normalizeUadProductUrl(payload), { valid: true, url: 'https://e.tb.cn/h.QZFrS6Bo0xaKeAP?tk=M2mm6tRGJQN', platform: 'taobao', channel: 2 });
  const homeSearch = section('window.searchHomeCatalog=async function(forceFresh=false)', 'window.openImageSearchPicker =');
  assert.match(homeSearch, /const detectedStore=parsed\.platform==='1688'\?'1688':'taobao'/);
  assert.match(homeSearch, /window\.searchProductByUrl\(forceFresh,parsed\.url,'home'\)/);
});

test('1688 copy codes alone show app-verification guidance and never fall through to keyword search', async () => {
  const start = html.indexOf('function extractUad1688ShareCode(value)');
  const end = html.indexOf('window.openImageSearchPicker =', start);
  const source = html.slice(start, end);
  const status = { textContent: '' };
  const env = new Function('extractTaobaoShortUrlFromText', 'normalizeTaobaoShortUrl', 'query', 'status', `
    const homeInput = { value: query };
    const window = { imageSearchFile: null };
    let keywordSearches = 0;
    const $ = id => id === 'home-search' ? homeInput : id === 'home-search-status' ? status : null;
    const showToast = message => message;
    ${source}
    window.search1688Store = () => { keywordSearches++; };
    return { window, extractUad1688ShareCode, keywordSearches: () => keywordSearches };
  `)(extractTaobaoShortUrlFromText, normalizeTaobaoShortUrl, '复制￥FYXKthZ00l9af￥', status);
  assert.equal(env.extractUad1688ShareCode('复制￥FYXKthZ00l9af￥'), 'FYXKthZ00l9af');
  assert.equal(await env.window.searchHomeCatalog(), status.textContent);
  assert.match(status.textContent, /يحتاج التحقق داخل تطبيق 1688/);
  assert.equal(env.keywordSearches(), 0);
});

test('full mobile-share text with emoji and brackets extracts only the verified QR link', () => {
  const start = html.indexOf('function extractUad1688ShareCode(value)');
  const end = html.indexOf('window.searchHomeCatalog=', start);
  const helpers = new Function('extractTaobaoShortUrlFromText', 'normalizeTaobaoShortUrl', `${html.slice(start, end)}; return { extractUad1688ShareCode, extractUadProductUrl, normalizeUadProductUrl }`)(extractTaobaoShortUrlFromText, normalizeTaobaoShortUrl);
  const payload = '【极速退款、七天无理由退货…】复制￥FYXKthZ00l9af￥，打开【手机阿里】查看：（📦 https://qr.1688.com/s/ia7DjytP）✨ CZ0817';
  assert.equal(helpers.extractUad1688ShareCode(payload), 'FYXKthZ00l9af');
  assert.equal(helpers.extractUadProductUrl(payload), 'https://qr.1688.com/s/ia7DjytP');
  assert.deepEqual(helpers.normalizeUadProductUrl(payload), { valid: true, url: 'https://qr.1688.com/s/ia7DjytP', platform: '1688', channel: 1 });
  assert.equal(helpers.extractUad1688ShareCode('￥99￥'), '', 'a plain price must not be mistaken for a share code');
  assert.equal(helpers.extractUadProductUrl('https://detail.1688.com/offer/1109075459003.html📦'), 'https://detail.1688.com/offer/1109075459003.html');
  assert.equal(helpers.normalizeUadProductUrl('￥FYXKthZ00l9af￥').valid, false, 'a copy code must never be converted into a URL');
});

test('product cards provide a separate safe source link and image results scroll into view', () => {
  const cards = section('function renderProducts(list, cid)', 'window.retryProductLoad=');
  const imageSearch = section('window.searchStoreByImage=async function(event,page=1,forceFresh=false)', '// ============ PRODUCT DETAILS ============');
  assert.match(cards, /className='btn-outline product-source-link'/);
  assert.ok(cards.includes('sourceLink.onclick=event=>event.stopPropagation()'));
  assert.ok(cards.includes('normalizeUadProductUrl(p.sourceUrl||p.url||'));
  assert.ok(imageSearch.includes("visibleResults?.scrollIntoView({behavior:'smooth',block:'start'})"));
});

test('product description images render as accessible thumbnails and open in the zoom viewer', () => {
  assert.match(html, /#detail-description-images img\{width:78px!important;height:78px!important/);
  assert.match(html, /img\.setAttribute\('role','button'\)/);
  assert.match(html, /img\.setAttribute\('aria-label','تكبير صورة المنتج'\)/);
  assert.match(html, /img\.onclick=\(\)=>openZoom\(img\.currentSrc\|\|img\.src\)/);
  assert.match(html, /img\.onkeydown=event=>\{if\(event\.key==='Enter'\|\|event\.key===' '\)/);
});

test('UAD detail labels, SKU choices, description and specifications receive best-effort Arabic translation', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /function translateUadDetailNode/);
  assert.match(html, /setArabicDisplayText\(description,descriptionSource,12000\)/);
  assert.match(html, /sanitize1688Description\(htmlDescriptionSource\)/);
  assert.match(html, /translateUadHtmlDetails\(htmlBox\)/);
  assert.match(html, /setArabicDisplayText\(detailTitle,p\.originalProduct\?\.title/);
  assert.match(html, /setArabicDisplayText\(val,text,1000\)/);
  assert.match(html, /batch\.length<30/);
  assert.doesNotMatch(html, /16500-elapsed/);
  assert.match(html, /uadTranslationQueueFlushing/);
  assert.match(html, /p\.uadDetailsLoading=true;showToast/);
  assert.match(html, /جاري تحميل بقية تفاصيل المنتج/);
  assert.match(html, /const separator='ZXQKEEPHTMLSEP123ZXQ'/);
  assert.match(html, /groupChars\+nextLength>600/);
  assert.match(html, /chars\+next\.source\.length>11000/);
  assert.match(html, /setArabicDisplayText\(specifications,p\.specifications/);
  assert.match(html, /arabicUadAttribute/);
  assert.match(html, /arabicUadOption/);
});


test('home image picker floats above the app and mixed Arabic-Chinese details remain translatable', () => {
  assert.match(html, /class="modal-overlay image-search-source-modal" id="image-search-source-modal"/);
  assert.match(html, /\.image-search-source-modal\{z-index:11000/);
  assert.match(html, /modal\.querySelector\('button'\)\?\.focus\(\)/);
  assert.match(html, /enterkeyhint="search"/);
  assert.match(html, /function needsUadArabicTranslation\(text\)/);
  assert.doesNotMatch(section('function translateUadDetailNode', 'const UAD_ARABIC_LABELS='), /\[\\u0600-\\u06FF\]\.test\(text\)/);
  assert.match(html, /item\.resolve\(ok\?value:null\)/);
  assert.match(html, /translateUadHtmlDetails\(container\)/);
});


test('Arabic display translation covers stored products, selectable values, cart labels and preserves source objects', () => {
  assert.match(html, /setArabicDisplayText\(titleElement/);
  assert.match(html, /setArabicDisplayText\(label,label\.textContent,250\)/);
  assert.match(html, /setArabicDisplayText\(button,value,300\)/);
  assert.match(html, /setArabicDisplayText\(el\.querySelector\(\'.cart-item-title\'\),item\.originalProduct\?\.title/);
  assert.match(html, /setArabicDisplayText\(el\.querySelector\(\'.cart-item-variant\'\)/);
  assert.match(html, /button\.dataset\.sourceValue=value/);
  assert.match(html, /button\?\.dataset\.sourceValue\|\|button\?\.textContent/);
  assert.match(html, /تعذر عرض الترجمة حالياً/);
  assert.match(html, /sanad_ar_translation_v1/);
  assert.doesNotMatch(section('function renderProducts(list, cid)', 'window.retryProductLoad='), /entry\.product\.name=/);
  assert.match(section('function renderUadSourceDetails(product)', 'function renderProductVariantOptions(product)'), /\['اسم المنتج',product\.name/);
  assert.doesNotMatch(section('function renderUadSourceDetails(product)', 'function renderProductVariantOptions(product)'), /\['الاسم الأصلي بالمصدر'/);
});

test('HTML product descriptions bypass plain-text translation and preserve sanitized image content', () => {
  const details = section('const copy=$', 'updateDetailWishlistBtn();');
  assert.match(html, /function isUadDescriptionHtml\(value\)/);
  assert.ok(details.includes("htmlDescriptionSource=String(p.descriptionHtml||'').trim()||(descriptionIsHtml?descriptionSource:'')"));
  assert.match(details, /description\.hidden=true/);
  assert.doesNotMatch(details, /setArabicDisplayText\(description,p\.description/);
  assert.match(details, /sanitize1688Description\(htmlDescriptionSource\)/);
  assert.match(details, /translateUadHtmlDetails\(htmlBox\)/);
  assert.match(html, /createTreeWalker\(container,NodeFilter\.SHOW_TEXT\)/);
});

test('search-result product details open immediately while full UAD details load in the background', () => {
  const open = section('window.openProduct = function(p){', 'window.openOriginalUrl = function()');
  assert.ok(open.indexOf("showScreen('screen-product-details')") < open.indexOf('loadUadSearchResultDetails(p)'));
  assert.match(open, /Object\.assign\(p,full\)/);
  assert.match(open, /p\.uadDetailsLoading=false/);
});

test('customer search statuses hide image-provider limits and usage counts', () => {
  const imageSearch = section('window.searchStoreByImage=async function(event,page=1,forceFresh=false)', '// ============ PRODUCT DETAILS ============');
  assert.match(imageSearch, /const request=\+\+storeSearchRequestSequence,store='taobao',channel=2/);
  assert.match(imageSearch, /جاري البحث بالصورة…/);
  assert.match(imageSearch, /عُثر على \$\{data\.records\.length\} نتيجة بالصورة/);
  assert.doesNotMatch(imageSearch, /بحث الصور في UAD يعمل على Taobao|نتائج البحث بالصورة في Taobao/);
  assert.doesNotMatch(imageSearch, /data\.usage\?\.units/);
  assert.doesNotMatch(html, /بحث الصور عبر UAD متاح على Taobao فقط/);
  assert.doesNotMatch(html, /بحث الصور بالصورة عبر UAD متاح على Taobao فقط/);
  const customerStatus = section('function showUadStatus(status,message,refresh)', 'function uadFailureCooldownUntil(key)');
  assert.doesNotMatch(customerStatus, /وحدات|وحدة/);
  const productPreview = section('function refreshChinaProductPreview(index)', 'async function translateChinaProductLabel');
  assert.doesNotMatch(productPreview, /وحدة|وحدات|الاستخدام المبلّغ عنه|قد يستهلك/);
  assert.doesNotMatch(imageSearch, /imageSearch[^\n]{0,300}1688/);
  const keywordSearch = section('window.search1688Store=async function(page=1,forceFresh=false)', 'window.changeStoreSearchPage=');
  assert.doesNotMatch(keywordSearch, /data\.usage\?\.units/);
  const productLookup = section('window.searchProductByUrl=async function(forceFresh=false,overrideUrl=', 'const uadItemDetailsInFlight=new Map();');
  assert.doesNotMatch(productLookup, /data\.usage\?\.units/);
  const itemDetails = section('async function loadUadSearchResultDetails(searchRow,forceFresh=false)', 'async function prepareUadImage(file)');
  assert.doesNotMatch(itemDetails, /data\.usage\?\.units/);
});

test('common color and size variants translate locally while numeric dimensions and XL stay unchanged', () => {
  const start=html.indexOf('const UAD_ARABIC_LABELS=');
  const end=html.indexOf('function renderUadSourceDetails(product)',start);
  const labels=new Function(`${html.slice(start,end)};return {arabicUadAttribute,arabicUadOption,translateKnownUadTerms}`)();
  assert.equal(labels.arabicUadAttribute('Color'),'اللون');
  assert.equal(labels.arabicUadOption('Black'),'أسود');
  assert.equal(labels.arabicUadOption('红色'),'أحمر');
  assert.equal(labels.arabicUadOption('XL'),'XL');
  assert.equal(labels.arabicUadOption('大码'),'مقاس كبير');
  assert.equal(labels.translateKnownUadTerms('Color: Red / Black XL'),'اللون: أحمر / أسود XL');
  const helperStart=html.indexOf('function hasArabicTitle(text)');
  const helperEnd=html.indexOf('function uadTranslationStorageKey(source)',helperStart);
  const helpers=new Function(`${html.slice(helperStart,helperEnd)};return {needsUadArabicTranslation,protectUadImmutableValues,restoreUadImmutableValues}`)();
  assert.equal(helpers.needsUadArabicTranslation('XL 12 x 20 cm'),false);
  assert.equal(helpers.needsUadArabicTranslation('Black XL 12 x 20 cm'),true);
  const validationStart=html.indexOf('function stripUadImmutableValues(text)');
  const validationEnd=html.indexOf('function uadTranslationStorageKey(source)',validationStart);
  const validation=new Function(`${html.slice(html.indexOf('const UAD_TRANSLATION_CODE_OR_VALUE='),validationEnd)};return {hasUntranslatedProductText}`)();
  assert.equal(validation.hasUntranslatedProductText('أحمر Adidas Superstar XL'),false,'Arabic output may preserve a brand/model');
  assert.equal(validation.hasUntranslatedProductText('أحمر 红色'),true,'Chinese left in output must still be rejected');
  assert.equal(validation.hasUntranslatedProductText('This product is made from premium materials'),true,'a wholly English result must still be rejected');
  const protectedValue=helpers.protectUadImmutableValues('Black XL 12 x 20 cm SKU1234');
  assert.ok(!protectedValue.masked.includes('12 x 20 cm'));
  assert.equal(helpers.restoreUadImmutableValues(protectedValue.masked,protectedValue.tokens),'Black XL 12 x 20 cm SKU1234');
});

test('product detail price uses available source prices and displays variable SKU ranges', () => {
  const start=html.indexOf('function get1688BasePrice('),end=html.indexOf('function get1688FinalPrice(',start);
  const priceCode=html.slice(start,end);
  const numberOrNull=value=>value==null||value===''?null:Number.isFinite(Number(value))?Number(value):null;
  const positiveProductPrice=(...values)=>values.map(numberOrNull).find(value=>value!==null&&value>0)??null;
  const prices=new Function('numberOrNull','positiveProductPrice',`${priceCode};return {resolveUadDetailPrice}`)(numberOrNull,positiveProductPrice);
  assert.deepEqual(prices.resolveUadDetailPrice({priceCNY:null,sourcePriceCNY:12}),{kind:'single',minCNY:12,maxCNY:12},'use a valid source price when priceCNY is null');
  assert.deepEqual(prices.resolveUadDetailPrice({priceCNY:null,priceMinCNY:12,priceMaxCNY:28}),{kind:'range',minCNY:12,maxCNY:28},'show the source SKU range rather than claiming the price needs confirmation');
  assert.deepEqual(prices.resolveUadDetailPrice({priceCNY:null,priceMinCNY:18,priceMaxCNY:18}),{kind:'single',minCNY:18,maxCNY:18},'collapse an identical min/max to a single available price');
  assert.deepEqual(prices.resolveUadDetailPrice({priceCNY:null,sourceListedPriceCNY:9}),{kind:'listed',minCNY:9,maxCNY:9},'retain the search-result price without treating it as a SKU-confirmed cart price');
  assert.deepEqual(prices.resolveUadDetailPrice({priceCNY:null,priceMinCNY:12,priceMaxCNY:28},1,{price:22}),{kind:'single',minCNY:22,maxCNY:22},'a selected priced variant wins over the product range');
  assert.equal(prices.resolveUadDetailPrice({priceCNY:19,priceMinCNY:12,priceMaxCNY:28},1,{skuId:'no-sku-price'}).kind,'range','a matched SKU without its own price must not inherit the product-level price');
  const updater=section('function updateDetailPrice(){','window.updateGalleryDots =');
  assert.ok(updater.includes('resolveUadDetailPrice'),'the detail view must use the shared price resolver');
  assert.doesNotMatch(updater,/السعر يحتاج تأكيد الإدارة/,'do not replace an available source price with the admin-confirmation message');
  assert.match(updater,/skuSelectionUnmatched/,'an unmatched option must not be shown with a generic product price range');
  assert.match(updater,/formatPriceRange/,'range values must use the bidi-safe range formatter');
  assert.match(html,/sourceListedPriceCNY:priceCNY/,'the search card price must survive the full-details merge as a separate source-listed value');
});

test('selected color and size resolve only to one explicit priced SKU and never guess on ambiguous or missing matches', () => {
  const start=html.indexOf('function get1688VariantAxes('),end=html.indexOf('function get1688BasePrice(',start);
  const matcher=new Function(`${html.slice(start,end)};return {get1688VariantForSelection,get1688SkuVariants}`)();
  const red39={skuId:'red-39',price:31,variantSpecs:{Color:'Red',Size:'39'}},red40={skuId:'red-40',price:33,variantSpecs:{Color:'Red',Size:'40'}},blue39={skuId:'blue-39',price:29,variantSpecs:{Color:'Blue',Size:'39'}};
  const product={skuDetails:{variants:[red39,red40,blue39]}};
  assert.equal(matcher.get1688VariantForSelection(product,' Red ','39'),red39,'normalized exact color and size select the source SKU');
  assert.equal(matcher.get1688VariantForSelection(product,'Red','41'),null,'a size not present in the SKU table is not guessed');
  assert.equal(matcher.get1688VariantForSelection(product,'','39'),null,'multiple SKUs sharing a size are ambiguous');
  assert.equal(matcher.get1688VariantForSelection({skuDetails:{variants:[red39,red39]}},'Red','39'),null,'duplicate matching records are not treated as a unique SKU');
  const workerProduct={variantAxes:[{skuId:'combined-39',price:37,variantSpecs:{Color:'Black and White velvet-White',Size:'39'}},{skuId:'combined-40',price:39,variantSpecs:{Color:'Black and White velvet-White',Size:'40'}}]};
  assert.equal(matcher.get1688VariantForSelection(workerProduct,'Black and White velvet-White','39'),workerProduct.variantAxes[0],'the Worker app payload exposes normalized SKU records as variantAxes');
  assert.equal(matcher.get1688VariantForSelection({originalProduct:{skuList:[red39]}},'Red','39'),red39,'raw original SKU records remain a valid fallback when explicit');
  const nonstandardBlack={skuId:'black-special',price:396,variantSpecs:{Color:'Black','型号':'Special price button elderly machine'}},nonstandardBlackAlt={skuId:'black-standard',price:1436,variantSpecs:{Color:'Black','型号':'Standard'}},nonstandardProduct={skuList:[nonstandardBlack,nonstandardBlackAlt]};
  assert.equal(matcher.get1688VariantForSelection(nonstandardProduct,'Black','Special price button elderly machine'),nonstandardBlack,'a selected source option with a nonstandard axis name resolves its exact priced SKU');
  assert.equal(matcher.get1688VariantForSelection(nonstandardProduct,'Black','Unknown option'),null,'unknown or ambiguous option values never inherit a different SKU price');
  const rangeStart=html.indexOf('function formatPriceRange('),rangeEnd=html.indexOf('function get1688BasePrice(',rangeStart),formatRange=new Function(`${html.slice(rangeStart,rangeEnd)};return formatPriceRange`)();
  assert.equal(formatRange('396.00','1436.00'),'\u2066396.00\u2069\u00a0–\u00a0\u20661436.00\u2069','the range separator remains attached and isolated instead of looking like a minus sign');
  const updater=section('function updateDetailPrice(){','window.updateGalleryDots =');
  const cart=html.slice(html.indexOf('window.addToCartFromDetail = function(){'),html.indexOf('// ============ WISHLIST',html.indexOf('window.addToCartFromDetail = function(){')));
  assert.match(updater,/get1688VariantForSelection/);
  assert.match(updater,/skuSelectionUnmatched/);
  assert.match(cart,/needsSkuMatch\?null:get1688BasePrice/,'a missing explicit SKU match cannot fall back to a product-level price');
  assert.match(cart,/skuVariant:selectedVariant\|\|null/,'the matched SKU is retained in the cart');
  assert.match(html,/updateDetailPrice\(\)\}\}\);/,'changing either selectable option refreshes the displayed price');
});
