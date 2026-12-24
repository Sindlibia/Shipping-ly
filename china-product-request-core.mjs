export const CHINA_REQUEST_STATUSES = Object.freeze({
  new_request: 'طلب جديد',
  under_review: 'قيد المراجعة',
  price_confirmed: 'تم تأكيد السعر',
  awaiting_customer_approval: 'بانتظار موافقة الزبون',
  approved: 'تمت الموافقة',
  processing: 'قيد التنفيذ',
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

export function buildChinaProductRequest({ requestId, customerUid, customerName, customerPhone, products, notes = '', now = Date.now() } = {}) {
  if (!String(requestId ?? '').trim()) throw new Error('معرّف الطلب غير صالح.');
  if (!String(customerUid ?? '').trim()) throw new Error('سجّل الدخول قبل إرسال الطلب.');
  const name = cleanText(customerName, 120);
  if (name.length < 2) throw new Error('اكتب اسم العميل.');
  const phone = cleanText(customerPhone, 32);
  const phoneDigits = phone.replace(/\D/g, '');
  if (phoneDigits.length < 7 || phoneDigits.length > 15) throw new Error('اكتب رقم هاتف صحيحاً للتواصل.');
  if (!Array.isArray(products) || products.length < 1 || products.length > 8) throw new Error('أضف منتجاً واحداً على الأقل، وبحد أقصى 8 منتجات للطلب.');
  const normalizedProducts = products.map((product, index) => {
    const url = normalizeChinaProductUrl(product?.url);
    if (!url) throw new Error(`رابط المنتج رقم ${index + 1} لازم يكون HTTPS من 1688.com أو Taobao.com.`);
    const marketplace = new URL(url).hostname.toLowerCase().includes('1688.com') ? '1688' : 'taobao';
    const quantity = Number(product?.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 5000) throw new Error(`حدد كمية صحيحة للمنتج رقم ${index + 1}.`);
    const priceStatus = ['single', 'range', 'ambiguous', 'missing', 'manual'].includes(product?.priceStatus) ? product.priceStatus : 'missing';
    const priceMinCNY = optionalPositiveNumber(product?.priceMinCNY, `أقل سعر باليوان للمنتج ${index + 1}`);
    const priceMaxCNY = optionalPositiveNumber(product?.priceMaxCNY, `أعلى سعر باليوان للمنتج ${index + 1}`);
    if (priceMinCNY !== null && priceMaxCNY !== null && priceMaxCNY < priceMinCNY) throw new Error(`نطاق السعر للمنتج ${index + 1} غير صالح.`);
    let imageUrl = cleanText(product?.imageUrl, 2048);
    if (imageUrl) {
      try { const parsed = new URL(imageUrl); if (!['https:', 'http:'].includes(parsed.protocol)) throw new Error(); imageUrl = parsed.href; }
      catch (_) { throw new Error(`رابط صورة المنتج رقم ${index + 1} غير صالح.`); }
    }
    return {
      url,
      marketplace,
      name: cleanText(product?.name, 180),
      imageUrl: imageUrl || null,
      color: cleanText(product?.color, 100),
      sizeModel: cleanText(product?.sizeModel, 120),
      quantity,
      estimatedPriceCNY: optionalPositiveNumber(product?.estimatedPriceCNY, `السعر التقديري للمنتج ${index + 1}`),
      priceStatus,
      priceMinCNY,
      priceMaxCNY,
      estimatedPriceLYD: optionalPositiveNumber(product?.estimatedPriceLYD, `التقدير بالدينار للمنتج ${index + 1}`),
      quoteConfigVersion: Number.isInteger(Number(product?.quoteConfigVersion)) && Number(product?.quoteConfigVersion) >= 0 ? Number(product.quoteConfigVersion) : null,
      domesticDeliveryCNY: optionalNonnegativeNumber(product?.domesticDeliveryCNY, `التوصيل المحلي للمنتج ${index + 1}`),
      extractionWarning: cleanText(product?.extractionWarning, 500),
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
    `طلب منتجات من الصين رقم ${request.requestId}`,
    `العميل: ${request.customerName}`,
    `الهاتف: ${request.customerPhone}`
  ];
  for (const [index, product] of (request.products || []).entries()) {
    lines.push(``, `المنتج ${index + 1}: ${product.name || 'بدون اسم'}`, `الرابط: ${product.url}`, `اللون: ${product.color || 'غير محدد'}`, `المقاس/الموديل: ${product.sizeModel || 'غير محدد'}`, `الكمية: ${product.quantity}`);
    if (product.estimatedPriceCNY) lines.push(`السعر التقديري: ${product.estimatedPriceCNY} CNY`);
    if (product.priceStatus === 'range' && product.priceMinCNY !== null && product.priceMaxCNY !== null) lines.push(`نطاق السعر الظاهر: ${product.priceMinCNY}–${product.priceMaxCNY} CNY (يحتاج تحديد المواصفة)`);
    if (product.estimatedPriceLYD) lines.push(`تقدير آلي غير مؤكد: ${product.estimatedPriceLYD} LYD — يحتاج مراجعة الإدارة`);
    if (product.imageUrl) lines.push(`الصورة: ${product.imageUrl}`);
    if (product.notes) lines.push(`ملاحظة المنتج: ${product.notes}`);
  }
  if (request.notes) lines.push('', `ملاحظات إضافية: ${request.notes}`);
  return lines.join('\n');
}
