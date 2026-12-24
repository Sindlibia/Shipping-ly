const CAPTCHA_OR_BLOCK = /captcha|robot check|verify you are human|access denied|安全验证|验证码|rgv587_flag|(?:bixi|punish)\.alicdn\.com\/punish|"action"\s*:\s*"deny"|login_jump|login\.taobao\.com\/member\/login|login\.m\.taobao\.com\/login\.htm/i;
const MAX_READER_BODY = 1_500_000;

function priceBounds(data) {
  return [Number(data?.priceMinCNY), Number(data?.priceMaxCNY), Number(data?.priceCNY)]
    .filter(value => Number.isFinite(value) && value > 0);
}

function priceFields(data = {}) {
  return { priceCNY: data.priceCNY ?? null, priceMinCNY: data.priceMinCNY ?? null, priceMaxCNY: data.priceMaxCNY ?? null, priceStatus: data.priceStatus || 'missing' };
}

function mergeConflictingPrices(left = {}, right = {}) {
  const leftStatus = left.priceStatus || 'missing';
  const rightStatus = right.priceStatus || 'missing';
  if (leftStatus === 'missing') return priceFields(right);
  if (rightStatus === 'missing') return priceFields(left);
  const same = leftStatus === rightStatus && Number(left.priceMinCNY) === Number(right.priceMinCNY)
    && Number(left.priceMaxCNY) === Number(right.priceMaxCNY)
    && Number(left.priceCNY) === Number(right.priceCNY);
  if (same) return priceFields(left);
  const bounds = [...priceBounds(left), ...priceBounds(right)];
  if (!bounds.length) return { priceCNY: null, priceMinCNY: null, priceMaxCNY: null, priceStatus: 'ambiguous' };
  return { priceCNY: null, priceMinCNY: Math.min(...bounds), priceMaxCNY: Math.max(...bounds), priceStatus: 'ambiguous' };
}

function completeness(data = {}) {
  return (data.name ? 4 : 0) + (data.images?.length ? 3 : 0)
    + (data.priceStatus && data.priceStatus !== 'missing' ? 3 : 0)
    + (data.description ? 1 : 0) + (data.specifications ? 1 : 0);
}

function mergeReaderResults(first = {}, second = {}) {
  const preferred = completeness(second) > completeness(first) ? second : first;
  const other = preferred === first ? second : first;
  const price = mergeConflictingPrices(first, second);
  const images = [...new Set([...(preferred.images || []), ...(other.images || [])])].slice(0, 12);
  const merged = { ...other, ...preferred, ...price, images, image: preferred.image || images[0] || other.image || '' };
  const original = { ...(other.originalProduct || {}), ...(preferred.originalProduct || {}) };
  Object.assign(original, {
    name: merged.name || original.name || '',
    description: merged.description || original.description || '',
    images,
    image: merged.image,
    priceCNY: merged.priceCNY,
    priceMinCNY: merged.priceMinCNY,
    priceMaxCNY: merged.priceMaxCNY,
    priceStatus: merged.priceStatus
  });
  merged.originalProduct = original;
  return merged;
}

function isCompleteEnough(data = {}) {
  return Boolean(data.name && data.images?.length && data.priceStatus && data.priceStatus !== 'missing');
}

function makeReaderError(message, status) {
  const error = new Error(message);
  if (status) error.status = status;
  return error;
}

async function readWithEngine({ url, item, engine, fetchImpl, signal, timeoutMs }) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  try {
    const response = await fetchImpl(`https://r.jina.ai/${url}`, {
      headers: { 'X-Return-Format': 'html', 'X-Engine': engine },
      cache: 'no-store',
      signal: controller.signal
    });
    if (!response.ok) {
      const status = response.status;
      const message = status === 401 || status === 403 || status === 429
        ? `قارئ الصفحة رفض الطلب (${status})؛ أوقفنا المحاولة احتراماً لقيود المصدر.`
        : `تعذر قراءة الصفحة (${status})`;
      throw makeReaderError(message, status);
    }
    const body = (await response.text()).slice(0, MAX_READER_BODY);
    if (CAPTCHA_OR_BLOCK.test(body.slice(0, 12_000))) {
      throw makeReaderError('منصة المصدر منعت القراءة الآلية أو طلبت CAPTCHA؛ راجع الرابط يدوياً.', 403);
    }
    const data = await item.extract(body, item);
    return { data, engine };
  } catch (error) {
    if (signal?.aborted) throw new DOMException('تم الإيقاف', 'AbortError');
    if (timedOut) throw makeReaderError(`انتهت مهلة قراءة الصفحة بمحرك ${engine === 'browser' ? 'العرض' : 'المباشر'}.`);
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

export async function readBulkProductSource({ url, item = {}, extract, fetchImpl = globalThis.fetch, signal, timeoutMs = 25_000, allowBrowserRendering = false }) {
  if (typeof extract !== 'function') throw new TypeError('extract must be a function');
  let direct;
  let directError;
  try {
    direct = await readWithEngine({ url, item: { ...item, extract }, engine: 'direct', fetchImpl, signal, timeoutMs });
    if (isCompleteEnough(direct.data)) return { ...direct.data, extractionReaderEngine: direct.engine };
  } catch (error) {
    if (signal?.aborted || error?.name === 'AbortError' || [401, 403, 429].includes(error?.status)) throw error;
    directError = error;
  }

  if (!allowBrowserRendering) {
    if (!direct) throw directError || new Error('تعذر قراءة صفحة المنتج.');
    direct.data.extractionReaderEngine = 'direct';
    direct.data.extractionWarning = direct.data.extractionWarning
      || 'بقيت بيانات ناقصة بعد قراءة HTML المباشرة. العرض الديناميكي من Jina يحتاج مفتاح API خلف وسيط آمن، وهو غير مهيأ في هذا المشروع.';
    return direct.data;
  }

  let rendered;
  try {
    rendered = await readWithEngine({ url, item: { ...item, extract }, engine: 'browser', fetchImpl, signal, timeoutMs });
  } catch (error) {
    if (signal?.aborted || error?.name === 'AbortError' || !direct) throw error;
    rendered = null;
    direct.data.extractionWarning = error?.message || 'تعذر إكمال القراءة بمحرك العرض.';
  }

  if (!direct && !rendered) throw directError || new Error('تعذر قراءة صفحة المنتج.');
  const data = direct && rendered ? mergeReaderResults(direct.data, rendered.data) : (rendered?.data || direct.data);
  data.extractionReaderEngine = rendered && completeness(rendered.data) > completeness(direct?.data) ? 'browser' : (direct ? 'direct' : 'browser');
  if (!isCompleteEnough(data)) {
    data.extractionWarning = data.extractionWarning || 'بقي الاسم أو السعر أو الصورة ناقصاً بعد المحاولة بمحرك العرض؛ راجع الصفحة يدوياً.';
  }
  return data;
}
