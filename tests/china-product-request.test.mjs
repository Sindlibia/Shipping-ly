import test from 'node:test';
import assert from 'node:assert/strict';
import { buildChinaProductRequest, buildChinaRequestWhatsAppMessage, normalizeChinaProductUrl, saveChinaProductRequest } from '../china-product-request-core.mjs';
import { uploadChinaRequestImage } from '../china-product-request-storage.mjs';
import { readFile } from 'node:fs/promises';

const valid = { customerUid:'uid-customer-1', customerName:'محمد سالم', customerPhone:'+218 91 234 5678', products:[{url:'https://detail.1688.com/offer/123456.html',quantity:2,color:'أحمر',sizeModel:'XL'}], now:1700000000000 };

test('accepts HTTPS 1688 and Taobao URLs only; Tmall is excluded until explicitly supported', () => {
  assert.equal(normalizeChinaProductUrl('https://detail.1688.com/offer/123456.html#top'),'https://detail.1688.com/offer/123456.html');
  assert.equal(normalizeChinaProductUrl('https://item.taobao.com/item.htm?id=123'),'https://item.taobao.com/item.htm?id=123');
  for (const url of ['http://1688.com/item','https://1688.com:8443/item','https://tmall.com/item','https://evil1688.com/','https://1688.com.evil.test/','javascript:alert(1)','https://user:pass@1688.com/x']) assert.equal(normalizeChinaProductUrl(url),'',url);
});

test('builds a request with multiple product details without inventing price or image', () => {
  const request=buildChinaProductRequest({...valid,requestId:'-mock-req',products:[...valid.products,{url:'https://item.taobao.com/item.htm?id=7',quantity:1,estimatedPriceCNY:'',imageUrl:''}]});
  assert.equal(request.requestId,'-mock-req');
  assert.equal(request.status,'new_request');
  assert.equal(request.shippingMethod,'air');
  assert.equal(request.paymentMethod,'bank_transfer');
  assert.equal(request.termsAcceptedAt,null);
  assert.equal(request.prohibitedGoodsAcknowledged,false);
  assert.equal(request.products.length,2);
  assert.equal(request.products[0].estimatedPriceCNY,null);
  assert.equal(request.products[0].imageUrl,null);
  assert.equal(request.products[0].marketplace,'1688');
  assert.equal(request.products[1].marketplace,'taobao');
  assert.equal(request.products[1].priceStatus,'missing');
  assert.equal(request.products[1].estimatedPriceCNY,null);
  assert.equal(request.adminNotes,'');
  assert.deepEqual(request.statusHistory,[{status:'new_request',at:valid.now}]);
  const delivery=buildChinaProductRequest({...valid,requestId:'delivery-req',products:[{...valid.products[0],domesticDeliveryCNY:'0',extractionWarning:'السعر يحتاج مراجعة'}]});
  assert.equal(delivery.products[0].domesticDeliveryCNY,0);
  assert.equal(delivery.products[0].extractionWarning,'السعر يحتاج مراجعة');
  assert.throws(()=>buildChinaProductRequest({...valid,requestId:'bad-delivery',products:[{...valid.products[0],domesticDeliveryCNY:-1}]}),/التوصيل المحلي/);
});

test('allows a URL-only customer request with account-derived fallback identity and no phone', () => {
  const request=buildChinaProductRequest({requestId:'url-only',customerUid:'uid-customer-1',products:[{url:'https://item.taobao.com/item.htm?id=123',quantity:1}],now:1700000000000});
  assert.equal(request.customerName,'عميل سند');
  assert.equal(request.customerPhone,'');
  assert.equal(request.products[0].name,'');
  assert.equal(request.products[0].imageUrl,null);
  assert.equal(request.products[0].estimatedPriceCNY,null);
  assert.equal(request.products[0].quantity,1);
});

test('rejects invalid phone, unsupported host, bad quantity, nonpositive price, and too many products', () => {
  assert.throws(()=>buildChinaProductRequest({...valid,requestId:'x',customerPhone:'12'}),/رقم الهاتف/);
  assert.throws(()=>buildChinaProductRequest({...valid,requestId:'x',products:[{url:'https://tmall.com/a',quantity:1}]}),/رابط المنتج/);
  assert.throws(()=>buildChinaProductRequest({...valid,requestId:'x',products:[{url:valid.products[0].url,quantity:0}]}),/كمية/);
  assert.throws(()=>buildChinaProductRequest({...valid,requestId:'x',products:[{...valid.products[0],estimatedPriceCNY:-2}]}),/السعر (التقديري|الظاهر)/);
  assert.throws(()=>buildChinaProductRequest({...valid,requestId:'x',products:Array(9).fill(valid.products[0])}),/8 منتجات/);
});

test('preserves extracted ranges as ranges and distinguishes manual estimate from final confirmation', () => {
  const request=buildChinaProductRequest({...valid,requestId:'range-req',products:[{url:valid.products[0].url,quantity:1,priceStatus:'range',priceMinCNY:'12',priceMaxCNY:'19',estimatedPriceCNY:15}]});
  assert.equal(request.products[0].priceStatus,'range');
  assert.equal(request.products[0].priceMinCNY,12);
  assert.equal(request.products[0].priceMaxCNY,19);
  assert.equal(request.products[0].estimatedPriceCNY,null,'a range must never be collapsed to a single unconfirmed price');
  assert.equal(request.products[0].estimatedPriceLYD,null);
  assert.throws(()=>buildChinaProductRequest({...valid,requestId:'bad-range',products:[{url:valid.products[0].url,quantity:1,priceMinCNY:'20',priceMaxCNY:'10'}]}),/نطاق السعر/);
});

test('stores an extracted source snapshot, choices, image, translation, and source price without turning a range into one price', () => {
  const request=buildChinaProductRequest({...valid,requestId:'snapshot-req',products:[{url:valid.products[0].url,quantity:1,extractionStatus:'ready',extractedAt:1700000000000,extractedData:{name:'女式外套',translatedName:'معطف نسائي',image:'https://img.example.test/item.jpg',colors:'黑色،红色',translatedColors:'أسود، أحمر',sizes:'M،L',translatedSizes:'M،L',description:'原始描述',specifications:'材料：棉',priceStatus:'range',priceCNY:null,priceMinCNY:25,priceMaxCNY:42,variants:[{sku:'black-m',name:'黑色 M码',color:'黑色',size:'M',priceStatus:'single',priceCNY:29,stock:4,image:'https://img.example.test/black.jpg'}]}}]});
  const product=request.products[0];
  assert.equal(product.name,'女式外套');
  assert.equal(product.translatedName,'معطف نسائي');
  assert.equal(product.imageUrl,'https://img.example.test/item.jpg');
  assert.equal(product.translatedColors,'أسود، أحمر');
  assert.equal(product.description,'原始描述');
  assert.equal(product.priceStatus,'range');
  assert.equal(product.priceMinCNY,25);
  assert.equal(product.priceMaxCNY,42);
  assert.equal(product.estimatedPriceCNY,null,'the request must not pick a variant price as the product price');
  assert.equal(product.sourceVariants[0].color,'黑色');
  assert.equal(product.sourceVariants[0].priceCNY,29);
  assert.equal(product.extractionStatus,'ready');
  assert.equal(product.extractedAt,1700000000000);
});

test('a blocked or partial extraction keeps the customer URL and warning so the request can still be submitted', () => {
  const request=buildChinaProductRequest({...valid,requestId:'blocked-source',products:[{url:valid.products[0].url,quantity:1,extractionStatus:'failed',extractionWarning:'المصدر منع القراءة أو طلب تحقق CAPTCHA.'}]});
  assert.equal(request.products[0].url,valid.products[0].url);
  assert.equal(request.products[0].extractionStatus,'failed');
  assert.match(request.products[0].extractionWarning,/CAPTCHA/);
  assert.equal(request.products[0].name,'');
  assert.equal(request.products[0].estimatedPriceCNY,null);
});

test('saves a new request to its own Firebase path through injected mocks', async () => {
  const calls=[],database={mock:true};
  const ref=(db,path)=>{assert.equal(db,database);return {path}};
  const push=collection=>{calls.push(['push',collection.path]);return {key:'mock-request-id',path:`${collection.path}/mock-request-id`}};
  const set=async (target,value)=>calls.push(['set',target.path,value]);
  const request=await saveChinaProductRequest(valid,{database,ref,push,set});
  assert.equal(request.requestId,'mock-request-id');
  assert.deepEqual(calls.map(c=>c.slice(0,2)),[['push','china_product_requests'],['set','china_product_requests/mock-request-id']]);
  assert.equal(calls[1][2].customerUid,'uid-customer-1');
});

test('uploads only small allowed image files into the authenticated customer request path', async () => {
  const calls=[],storage={mock:true},file={type:'image/jpeg',size:1200,name:'source.jpg'};
  const ref=(bucket,path)=>{assert.equal(bucket,storage);calls.push(['ref',path]);return {path}};
  const uploadBytes=async (target,data,metadata)=>{calls.push(['upload',target.path,metadata,data]);return {ref:target}};
  const getDownloadURL=async target=>`https://firebasestorage.googleapis.com/v0/b/sanad/o/${encodeURIComponent(target.path)}?alt=media&token=mock`;
  const url=await uploadChinaRequestImage(file,{storage,ref,uploadBytes,getDownloadURL,customerUid:'uid-customer-1',requestId:'mock-request-id',productIndex:0});
  assert.match(url,/^https:\/\//);
  assert.match(calls[0][1],/^customer-product-requests\/uid-customer-1\/mock-request-id\/product-1-/);
  assert.equal(calls[1][2].contentType,'image/jpeg');
  await assert.rejects(uploadChinaRequestImage({...file,type:'application/octet-stream'},{storage,ref,uploadBytes,getDownloadURL,customerUid:'uid-customer-1',requestId:'x',productIndex:0}),/JPG أو PNG/);
  await assert.rejects(uploadChinaRequestImage({...file,size:4*1024*1024},{storage,ref,uploadBytes,getDownloadURL,customerUid:'uid-customer-1',requestId:'x',productIndex:0}),/3MB/);
});

test('WhatsApp message sends the source title, options, range and direct URL without inventing a price', () => {
  const request=buildChinaProductRequest({...valid,requestId:'R-12',shippingMethod:'sea',paymentMethod:'office_payment',termsAcceptedAt:1700000000000,prohibitedGoodsAcknowledged:true,shippingCity:'طرابلس',shippingAddress:'شارع example',shippingNotes:'اتصال قبل الوصول',products:[{url:valid.products[0].url,quantity:1,extractedData:{name:'女式外套',translatedName:'معطف نسائي',colors:'黑色',translatedColors:'أسود',priceStatus:'range',priceMinCNY:25,priceMaxCNY:42}}]});
  const message=buildChinaRequestWhatsAppMessage(request);
  for(const text of ['R-12','محمد سالم','+218 91 234 5678','الشحن المطلوبة: بحري','الدفع المفضلة: الدفع في مقر الشركة','مدينة التسليم: طرابلس','عنوان التسليم: شارع example','ملاحظات التسليم: اتصال قبل الوصول','https://detail.1688.com/offer/123456.html','معطف نسائي','أسود','الكمية المطلوبة: 1','25–42 CNY']) assert.ok(message.includes(text),text);
  assert.doesNotMatch(message,/السعر الظاهر في الصفحة: 25 CNY/);
  assert.doesNotMatch(message,/السعر المؤكد من المورد/);
});

test('WhatsApp link message includes available product snapshot, variant stock, payment receipt, and customer acknowledgements', () => {
  const request=buildChinaProductRequest({...valid,requestId:'FULL-9',paymentMethod:'bank_transfer',paymentReceiptName:'transfer.jpg',termsAcceptedAt:1700000000000,prohibitedGoodsAcknowledged:true,notes:'يرجى الاتصال قبل الشراء',products:[{url:valid.products[0].url,quantity:3,extractedData:{name:'原始名称',translatedName:'اسم مترجم',description:'وصف المورد كامل',specifications:'المادة: قطن',priceStatus:'single',priceCNY:31,variants:[{sku:'sku-red-m',name:'أحمر M',color:'أحمر',size:'M',material:'قطن',stock:7,priceStatus:'single',priceCNY:31}]}}]});
  const message=buildChinaRequestWhatsAppMessage(request);
  for(const text of ['FULL-9','transfer.jpg','الموافقة على الشروط: نعم','الإقرار بالمواد المحظورة: نعم','ملاحظات الطلب: يرجى الاتصال قبل الشراء','اسم المنتج الأصلي: 原始名称','الاسم بالعربية: اسم مترجم','الكمية المطلوبة: 3','وصف المورد كامل','المواصفات الأصلية: المادة: قطن','SKU sku-red-m','المخزون 7','31 CNY']) assert.ok(message.includes(text),text);
});

test('interface adds the service inside existing calculators, without a main navigation item, and wires admin request management', async () => {
  const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
  assert.match(html,/openChinaOrderService\(\)/);
  assert.match(html,/id="china-order-modal"/);
  assert.match(html,/data-admin-tab="china-product-requests"/);
  assert.match(html,/id="admin-panel-china-product-requests"/);
  assert.match(html,/id="admin-order-link-requests-list"/);
  assert.match(html,/loadChinaProductRequests\(\)/);
  assert.match(html,/updateChinaRequestStatusFromOrders/);
  assert.match(html,/china_product_requests/);
  assert.match(html,/saveChinaProductRequest/);
  assert.match(html,/buildWhatsAppContactUrl/);
  assert.match(html,/loadCustomerChinaProductRequests/);
  assert.match(html,/loadChinaProductDetails/);
  assert.match(html,/retryChinaProductExtraction/);
  assert.match(html,/sourceVariants/);
  assert.match(html,/selectChinaConfirmedVariant/);
  assert.match(html,/confirmedColor/);
  assert.match(html,/finalEstimateLYD/);
  assert.match(html,/statusHistory/);
  assert.match(html,/applyChinaPricingSettings/);
  assert.match(html,/chinaShopping:config\.chinaShopping/);
  assert.match(html,/china-product-quantity-/);
  assert.match(html,/id="china-shipping-method"/);
  assert.match(html,/id="china-payment-method"/);
  assert.match(html,/id="china-policy-consent"/);
  assert.match(html,/deleteChinaProductRequest/);
  assert.match(html,/deleteCustomerChinaProductRequest/);
  assert.match(html,/حذف الطلب نهائياً/);
  assert.match(html,/void loadCustomerChinaProductRequests\(\)/);
  assert.match(html,/prohibitedGoodsAcknowledged:true/);
  assert.match(html,/id="home-order-link-cta"[^>]*onclick="openChinaOrderService\(\)"/);
  assert.match(html,/id="nav-stores" onclick="showScreen\('screen-stores'\)"/);
  assert.match(html,/تصفح المنتجات حسب المتجر/);
  assert.match(html,/class="product-grid" id="home-products"/);
  assert.match(html,/class="product-grid" id="store-products"/);
  assert.match(html,/store-order-cta/);
  const modal=html.slice(html.indexOf('id="china-order-modal"'),html.indexOf('id="china-order-modal"')+2200);
  assert.match(modal,/id="china-product-entries"/);
  assert.match(html,/فتح المنتج في/);
  const customerFlow=html.slice(html.indexOf('function newChinaProductDraft'),html.indexOf('function prefillChinaCheckoutFields'));
  assert.match(html,/setTimeout\(\(\)=>void loadChinaProductDetails\(i\),650\)/);
  assert.match(customerFlow,/return window\.fetchChinaProductFromUad\(index,force\)/);
  assert.match(html,/جلب تلقائي عبر UAD API v2/);
  assert.doesNotMatch(customerFlow,/استخراج مباشر عبر UAD API|إعادة قراءة الصفحة/);
  assert.match(html,/saveChinaProductRequest/);
  assert.doesNotMatch(html,/<button[^>]*class="nav-item[^>]*اطلب منتجك من الصين/);
});

test('database and storage rules isolate customer uploads and requests while allowing admin management', async () => {
  const rules=JSON.parse(await readFile(new URL('../database.rules.json',import.meta.url),'utf8'));
  const requestRules=rules.rules.china_product_requests;
  assert.ok(requestRules);
  assert.doesNotMatch(JSON.stringify(requestRules),/numChildren/);
  assert.match(requestRules['$requestId']['.validate'],/child\('0'\)\.exists\(\)/);
  assert.match(requestRules['$requestId']['.validate'],/customerPhone/);
  assert.match(requestRules['$requestId']['.validate'],/length >= 7/);
  for(const field of ['shippingMethod','paymentMethod','termsAcceptedAt','prohibitedGoodsAcknowledged','shippingCity','shippingAddress']) assert.match(requestRules['$requestId']['.validate'],new RegExp(field));
  assert.match(requestRules['$requestId'].products.$productIndex['.validate'],/\$productIndex\.matches\(\/\^\[0-7\]\$\//);
  assert.match(requestRules['.read'],/admins/);
  assert.match(requestRules['.read'],/customerUid/);
  assert.match(requestRules['$requestId']['.write'],/admins/);
  assert.match(requestRules['$requestId']['.write'],/customerUid/);
  assert.match(requestRules['$requestId']['.write'],/newData\.exists\(\)/);
  assert.match(requestRules['$requestId']['.write'],/data\.exists\(\) && !newData\.exists\(\) && data\.child\('customerUid'\)\.val\(\) === auth\.uid/);
  assert.match(requestRules['$requestId'].statusHistory['.validate'],/new_request/);
  assert.match(requestRules['$requestId'].statusHistory['.validate'],/admins/);
  const storage=await readFile(new URL('../storage.rules',import.meta.url),'utf8');
  assert.match(storage,/customer-product-requests/);
  assert.match(storage,/request\.auth\.uid == uid/);
  assert.match(storage,/request\.resource\.size/);
});
