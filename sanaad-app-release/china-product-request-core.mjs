export const CHINA_REQUEST_STATUSES = Object.freeze({
  new_request: 'طلب جديد',
  under_review: 'قيد المراجعة',
  price_confirmed: 'تم تأكيد السعر',
  awaiting_customer_approval: 'بانتظار موافقة الزبون',
  approved: 'تمت الموافقة',
  processing: 'قيد التنفيذ',
  arrived_china: 'وصل لمخزن الصين',
  shipped: 'في طريقها إلى ليبيا',
  arrived_company: 'وصلت مقر الشركة',
  ready_for_pickup: 'جاهز للاستلام',
  delivered: 'تم التوصيل',
  rejected_prohibited: 'مرفوض: مادة محظورة',
  completed: 'مكتمل',
  cancelled: 'ملغي'
});

export function normalizeChinaProductUrl(value) {
  const raw = String(value ?? '').trim();
  if (!raw || raw.length > 2048) return '';
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    const allowed = host === '1688.com' || host.endsWith('.1688.com') || host === 'taobao.com' || host.endsWith('.taobao.com');
    if (url.protocol !== 'https:' || !allowed || url.username || url.password || url.port) return '';
    url.hash = '';
    return url.href;
  } catch (_) { return ''; }
}

function cleanText(value, limit) { return String(value ?? '').trim().slice(0, limit); }
function optionalPositiveNumber(value, label) {
  if (value === '' || value === null || value === undefined) return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) throw new Error(`${label} لازم يكون أكبر من صفر أو تتركه فارغ.`);
  return number;
}
function optionalNonnegativeNumber(value, label) {
  if (value === '' || value === null || value === undefined) return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) throw new Error(`${label} لازم يكون صفراً أو أكثر أو تتركه فارغ.`);
  return number;
}
function safeProductImageUrl(value) {
  const raw = cleanText(value, 2048);
  if (!raw) return '';
  try { const parsed = new URL(raw); return ['https:', 'http:'].includes(parsed.protocol) && !parsed.username && !parsed.password ? parsed.href : ''; }
  catch (_) { return ''; }
}
function normalizeSourceVariants(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 60).filter(variant => variant && typeof variant === 'object').map(variant => {
    const positive = input => { const number = Number(input); return Number.isFinite(number) && number > 0 ? number : null; };
    const stock = variant.stock === null || variant.stock === undefined || variant.stock === '' ? NaN : Number(variant.stock);
    const status = ['single', 'range', 'ambiguous', 'missing'].includes(variant.priceStatus) ? variant.priceStatus : 'missing';
    return {
      sku: cleanText(variant.sku, 100), name: cleanText(variant.name, 180),
      color: cleanText(variant.color || variant.translatedColor, 120),
      size: cleanText(variant.size || variant.translatedSize, 120),
      material: cleanText(variant.material, 120),
      priceCNY: positive(variant.priceCNY), priceMinCNY: positive(variant.priceMinCNY),
      priceMaxCNY: positive(variant.priceMaxCNY), priceStatus: status,
      image: safeProductImageUrl(variant.image), stock: Number.isFinite(stock) && stock >= 0 ? stock : null
    };
  });
}

export function buildChinaProductRequest({ requestId, customerUid, customerName, customerPhone, products, notes = '', shippingMethod = 'air', paymentMethod = 'bank_transfer', termsAcceptedAt = null, prohibitedGoodsAcknowledged = false, shippingCity = '', shippingAddress = '', shippingNotes = '', paymentReceiptName = '', now = Date.now() } = {}) {
  if (!String(requestId ?? '').trim()) throw new Error('معرّف الطلب غير صالح.');
  if (!String(customerUid ?? '').trim()) throw new Error('سجّل الدخول قبل إرسال الطلب.');
  const name = cleanText(customerName, 120) || 'عميل سند';
  const phone = cleanText(customerPhone, 32);
  const phoneDigits = phone.replace(/\D/g, '');
  if (phone && (phoneDigits.length < 7 || phoneDigits.length > 15)) throw new Error('رقم الهاتف في ملف الحساب غير صالح.');
  if (!['air', 'sea'].includes(shippingMethod)) throw new Error('اختر الشحن الجوي أو البحري.');
  if (!['bank_transfer', 'office_payment'].includes(paymentMethod)) throw new Error('اختر الحوالة أو الدفع في مقر الشركة.');
  const acceptedAt = termsAcceptedAt === null || termsAcceptedAt === '' ? null : Number(termsAcceptedAt);
  if (acceptedAt !== null && (!Number.isFinite(acceptedAt) || acceptedAt <= 0)) throw new Error('وقت الموافقة على الشروط غير صالح.');
  if (!Array.isArray(products) || products.length < 1 || products.length > 8) throw new Error('أضف منتجاً واحداً على الأقل، وبحد أقصى 8 منتجات للطلب.');
  const normalizedProducts = products.map((product, index) => {
    const url = normalizeChinaProductUrl(product?.url);
    if (!url) throw new Error(`رابط المنتج رقم ${index + 1} لازم يكون HTTPS من 1688.com أو Taobao.com.`);
    const marketplace = new URL(url).hostname.toLowerCase().includes('1688.com') ? '1688' : 'taobao';
    const extracted = product?.extractedData && typeof product.extractedData === 'object' ? product.extractedData : {};
    const quantity = Number(product?.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 5000) throw new Error(`حدد كمية صحيحة للمنتج رقم ${index + 1}.`);
    const requestedPriceStatus = product?.priceStatus || extracted.priceStatus;
    const priceStatus = ['single', 'range', 'ambiguous', 'missing', 'manual'].includes(requestedPriceStatus) ? requestedPriceStatus : 'missing';
    const priceMinCNY = optionalPositiveNumber(product?.priceMinCNY ?? extracted.priceMinCNY, `أقل سعر باليوان للمنتج ${index + 1}`);
    const priceMaxCNY = optionalPositiveNumber(product?.priceMaxCNY ?? extracted.priceMaxCNY, `أعلى سعر باليوان للمنتج ${index + 1}`);
    if (priceMinCNY !== null && priceMaxCNY !== null && priceMaxCNY < priceMinCNY) throw new Error(`نطاق السعر للمنتج ${index + 1} غير صالح.`);
    const imageSource = product?.imageUrl || extracted.image || extracted.imageUrl;
    const imageUrl = safeProductImageUrl(imageSource);
    if (imageSource && !imageUrl && product?.imageUrl) throw new Error(`رابط صورة المنتج رقم ${index + 1} غير صالح.`);
    const sourceVariants = normalizeSourceVariants(product?.sourceVariants || extracted.variants);
    const extractedPrice = priceStatus === 'single' ? extracted.priceCNY : null;
    const parsedEstimate = optionalPositiveNumber(product?.estimatedPriceCNY ?? extractedPrice, `السعر الظاهر للمنتج ${index + 1}`);
    return {
      url,
      marketplace,
      name: cleanText(product?.name || extracted.name, 180),
      translatedName: cleanText(product?.translatedName || extracted.translatedName, 180),
      imageUrl: imageUrl || null,
      color: cleanText(product?.color, 100),
      sizeModel: cleanText(product?.sizeModel, 120),
      sourceColors: cleanText(product?.sourceColors || extracted.colors, 1800),
      translatedColors: cleanText(product?.translatedColors || extracted.translatedColors, 1800),
      sourceSizes: cleanText(product?.sourceSizes || extracted.sizes, 1200),
      translatedSizes: cleanText(product?.translatedSizes || extracted.translatedSizes, 1200),
      description: cleanText(product?.description || extracted.description, 4000),
      specifications: cleanText(product?.specifications || extracted.specifications, 4000),
      sourceVariants,
      quantity,
      estimatedPriceCNY: ['range', 'ambiguous'].includes(priceStatus) ? null : parsedEstimate,
      priceStatus,
      priceMinCNY,
      priceMaxCNY,
      confirmedVariantIndex: null,
      confirmedColor: '',
      confirmedSize: '',
      confirmedPriceCNY: null,
      estimatedPriceLYD: optionalPositiveNumber(product?.estimatedPriceLYD, `التقدير بالدينار للمنتج ${index + 1}`),
      quoteConfigVersion: Number.isInteger(Number(product?.quoteConfigVersion)) && Number(product?.quoteConfigVersion) >= 0 ? Number(product.quoteConfigVersion) : null,
      domesticDeliveryCNY: optionalNonnegativeNumber(product?.domesticDeliveryCNY, `التوصيل المحلي للمنتج ${index + 1}`),
      extractionStatus: cleanText(product?.extractionStatus, 30) || (Object.keys(extracted).length ? 'extracted' : 'not_attempted'),
      extractedAt: Number.isFinite(Number(product?.extractedAt || extracted.extractedAt)) ? Number(product?.extractedAt || extracted.extractedAt) : null,
      extractionWarning: cleanText(product?.extractionWarning || extracted.extractionWarning, 500),
      notes: cleanText(product?.notes, 1000)
    };
  });
  const timestamp = Number(now);
  if (!Number.isFinite(timestamp) || timestamp <= 0) throw new Error('وقت إنشاء الطلب غير صالح.');
  return {
    requestId: String(requestId),
    customerUid: String(customerUid),
    customerName: name,
    customerPhone: phone,
    shippingMethod,
    paymentMethod,
    shippingCity: cleanText(shippingCity, 120),
    shippingAddress: cleanText(shippingAddress, 500),
    shippingNotes: cleanText(shippingNotes, 500),
    paymentReceiptName: paymentMethod === 'bank_transfer' ? cleanText(paymentReceiptName, 160) : '',
    termsAcceptedAt: acceptedAt,
    prohibitedGoodsAcknowledged: prohibitedGoodsAcknowledged === true,
    products: normalizedProducts,
    notes: cleanText(notes, 1500),
    status: 'new_request',
    adminNotes: '',
    confirmedPricesCNY: null,
    additionalCostsLYD: null,
    finalEstimateLYD: null,
    statusHistory: [{ status: 'new_request', at: timestamp }],
    createdAt: timestamp,
    updatedAt: timestamp
  };
}

export async function saveChinaProductRequest(raw, { database, ref, push, set, requestRef = null, customerUid, now = Date.now() } = {}) {
  if (!database || typeof ref !== 'function' || typeof push !== 'function' || typeof set !== 'function') throw new Error('محول Firebase غير مكتمل.');
  const target = requestRef || push(ref(database, 'china_product_requests'));
  if (!target?.key) throw new Error('تعذر إنشاء رقم آمن للطلب.');
  const request = buildChinaProductRequest({ ...raw, requestId: target.key, customerUid: customerUid || raw?.customerUid, now });
  await set(target, request);
  return request;
}

export function buildChinaRequestWhatsAppMessage(request) {
  const lines = [
    '*طلب شراء بالرابط — سند*',
    `رقم الطلب: ${request.requestId}`,
    `العميل: ${request.customerName || 'عميل سند'}`,
    `حالة الطلب: ${CHINA_REQUEST_STATUSES[request.status] || request.status || CHINA_REQUEST_STATUSES.new_request}`,
    `طريقة الشحن المطلوبة: ${request.shippingMethod === 'sea' ? 'بحري' : 'جوي'}`,
    `طريقة الدفع المفضلة: ${request.paymentMethod === 'office_payment' ? 'الدفع في مقر الشركة' : 'حوالة مصرفية بعد اعتماد السعر'}`
  ];
  const add = (label, value, max = 1200) => {
    const text = String(value ?? '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').trim();
    if (text) lines.push(`${label}: ${text.slice(0, max)}${text.length > max ? '… [اختُصر النص]' : ''}`);
  };
  const createdAt = Number(request.createdAt);
  if (Number.isFinite(createdAt) && createdAt > 0) lines.push(`تاريخ إنشاء الطلب: ${new Date(createdAt).toISOString()}`);
  add('الهاتف', request.customerPhone, 40);
  add('مدينة التسليم', request.shippingCity, 120);
  add('عنوان التسليم', request.shippingAddress, 500);
  add('ملاحظات التسليم', request.shippingNotes, 500);
  add('ملاحظات الطلب', request.notes, 1000);
  if (request.termsAcceptedAt) lines.push(`الموافقة على الشروط: نعم — ${new Date(Number(request.termsAcceptedAt)).toISOString()}`);
  lines.push(`الإقرار بالمواد المحظورة: ${request.prohibitedGoodsAcknowledged === true ? 'نعم' : 'غير مسجل'}`);
  if (request.paymentReceiptName) lines.push(`اسم صورة الوصل المختارة: ${request.paymentReceiptName} — أرفق الصورة يدوياً في واتساب؛ لم تُرفع إلى Firebase.`);
  for (const [index, product] of (request.products || []).entries()) {
    lines.push('', `— المنتج ${index + 1} —`);
    add('الاسم بالعربية', product.translatedName, 180);
    add('اسم المنتج الأصلي', product.name, 180);
    add('المنصة', product.marketplace === '1688' ? '1688' : product.marketplace === 'taobao' ? 'Taobao' : product.marketplace, 40);
    add('رابط المنتج', product.url, 2048);
    add('الكمية المطلوبة', product.quantity, 20);
    add('الصورة', product.imageUrl, 2048);
    add('الألوان/المواصفات الظاهرة', product.translatedColors || product.sourceColors || product.color, 1200);
    add('المقاسات الظاهرة', product.translatedSizes || product.sourceSizes || product.sizeModel, 1000);
    if (product.confirmedColor || product.confirmedSize) add('المواصفة التي اعتمدتها الإدارة', [product.confirmedColor, product.confirmedSize].filter(Boolean).join(' • '), 240);
    if (product.priceStatus === 'single' && product.estimatedPriceCNY) lines.push(`السعر الظاهر في الصفحة: ${product.estimatedPriceCNY} CNY — غير مؤكد من الإدارة`);
    if (['range', 'ambiguous'].includes(product.priceStatus) && product.priceMinCNY !== null && product.priceMaxCNY !== null) lines.push(`نطاق/أسعار المورد: ${product.priceMinCNY}–${product.priceMaxCNY} CNY — لا يوجد سعر مفرد معتمد`);
    if (product.priceStatus === 'manual' && product.estimatedPriceCNY) lines.push(`السعر المدخل يدوياً: ${product.estimatedPriceCNY} CNY — غير معتمد بعد`);
    if (!product.priceStatus || product.priceStatus === 'missing') lines.push('السعر: لم يظهر أو لم يتوفر في بيانات المصدر؛ يحتاج مراجعة ولا يوجد سعر مفترض.');
    if (product.confirmedPriceCNY) lines.push(`السعر المؤكد للمواصفة المختارة: ${product.confirmedPriceCNY} CNY`);
    if (product.estimatedPriceLYD) lines.push(`تقدير آلي غير مؤكد: ${product.estimatedPriceLYD} LYD — يحتاج مراجعة الإدارة`);
    add('حالة جلب البيانات', product.extractionStatus, 40);
    add('الوصف الأصلي', product.description, 900);
    add('المواصفات الأصلية', product.specifications, 900);
    const variants = Array.isArray(product.sourceVariants) ? product.sourceVariants : [];
    if (variants.length) {
      lines.push(`الخيارات المستخرجة (${variants.length}):`);
      for (const [variantIndex, variant] of variants.slice(0, 8).entries()) {
        const details = [variant.name, variant.color && `اللون ${variant.color}`, variant.size && `المقاس ${variant.size}`, variant.material && `الخامة ${variant.material}`, variant.sku && `SKU ${variant.sku}`, variant.stock !== null && variant.stock !== undefined && `المخزون ${variant.stock}`, variant.priceCNY && `${variant.priceCNY} CNY`].filter(Boolean);
        lines.push(`${variantIndex + 1}) ${details.join(' — ') || 'تفاصيل الخيار غير متاحة'}`);
      }
      if (variants.length > 8) lines.push(`باقي الخيارات (${variants.length - 8}) محفوظة في سجل الطلب داخل لوحة الإدارة.`);
    }
    add('تحذير الاستخراج', product.extractionWarning, 400);
    add('ملاحظة المنتج', product.notes, 500);
  }
  if (request.finalEstimateLYD) lines.push('', `السعر النهائي الذي اعتمدته سند: ${request.finalEstimateLYD} LYD`);
  if (request.additionalCostsLYD !== null && request.additionalCostsLYD !== undefined) lines.push(`تكاليف إضافية معتمدة: ${request.additionalCostsLYD} LYD`);
  if (request.adminMessage) add('رسالة الإدارة', request.adminMessage, 1000);
  return lines.join('\n');
}
