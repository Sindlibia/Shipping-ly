const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const MAX_FILE_BYTES = 3 * 1024 * 1024;

export async function uploadChinaRequestImage(file, { storage, ref, uploadBytes, getDownloadURL, customerUid, requestId, productIndex } = {}) {
  if (!file || !storage || typeof ref !== 'function' || typeof uploadBytes !== 'function' || typeof getDownloadURL !== 'function') throw new Error('رفع الصورة غير متاح حالياً.');
  if (!String(customerUid || '').trim() || !String(requestId || '').trim() || !Number.isInteger(productIndex) || productIndex < 0) throw new Error('مسار رفع الصورة غير صالح.');
  if (!ALLOWED_TYPES.has(file.type) || Number(file.size) > MAX_FILE_BYTES || Number(file.size) <= 0) throw new Error('الصورة لازم تكون JPG أو PNG أو WEBP أو GIF وحجمها 3MB أو أقل.');
  const objectRef = ref(storage, `customer-product-requests/${customerUid}/${requestId}/product-${productIndex + 1}-${Date.now()}.${file.type.split('/')[1]}`);
  const uploaded = await uploadBytes(objectRef, file, { contentType: file.type });
  const url = await getDownloadURL(uploaded?.ref || objectRef);
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:') throw new Error('رابط الصورة المستلمة غير آمن.');
  return parsed.href;
}
