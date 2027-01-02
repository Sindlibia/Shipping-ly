// فواتير طلبات المتجر: دوال خالصة بدون Firebase أو DOM.
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = value => (Number(value) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const EXCLUDED = new Set(['cancelled', 'rejected_prohibited']);

export const orderNumber = order => String(order?.orderId || order?.fbKey || '').toUpperCase();
export const isPaid = order => order?.invoice?.paymentStatus === 'paid';

export function orderLines(order) {
  const rateCNY = Number(order?.exchangeRates?.rateCNY) || 0, rateLYD = Number(order?.exchangeRates?.rateLYD) || 0;
  return Object.values(order?.items || {}).map(item => {
    const qty = Number(item.qty) || 0;
    const unit = rateCNY > 0 ? (Number(item.priceCNY) || 0) / rateCNY * rateLYD : 0;
    return { name: item.name || 'منتج', options: [item.color, item.size].filter(v => v && v !== '—').join(' / '), qty, unit, total: unit * qty };
  });
}

export function orderTotalLYD(order) {
  const stored = Number(order?.total?.rawLyd);
  return Number.isFinite(stored) && stored > 0 ? stored : orderLines(order).reduce((sum, line) => sum + line.total, 0);
}

export function summarizeOrderInvoices(orders) {
  return (orders || []).filter(o => !EXCLUDED.has(o.status)).reduce((s, o) => {
    const total = orderTotalLYD(o);
    s.count += 1; s.total += total; s[isPaid(o) ? 'paid' : 'unpaid'] += total;
    return s;
  }, { count: 0, total: 0, paid: 0, unpaid: 0 });
}

export function whatsappUrl(phone, text) {
  let digits = String(phone || '').replace(/\D/g, '').replace(/^00/, '');
  if (/^0\d{9}$/.test(digits)) digits = '218' + digits.slice(1);
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

export function orderInvoiceText(order) {
  const lines = orderLines(order).map((l, i) => `${i + 1}. ${l.name}${l.options ? ` (${l.options})` : ''} × ${l.qty} = ${money(l.total)} د.ل`);
  return [`فاتورة سند للشحن رقم ${orderNumber(order)}`, ...lines, `الإجمالي: ${money(orderTotalLYD(order))} د.ل`,
    `الدفع: ${isPaid(order) ? 'مدفوعة' : 'غير مدفوعة'}`, 'تكلفة الشحن تُحسب في فاتورة شحن منفصلة.'].join('\n');
}

export function orderInvoiceHtml(order, { logoUrl = '', phone = '' } = {}) {
  const c = order?.customer || {};
  const rows = orderLines(order).map((l, i) => `<tr><td>${i + 1}</td><td>${esc(l.name)}${l.options ? `<small>${esc(l.options)}</small>` : ''}</td><td>${l.qty}</td><td>${money(l.unit)}</td><td>${money(l.total)}</td></tr>`).join('');
  const date = order?.createdAt ? new Date(order.createdAt).toLocaleDateString('en-GB') : '—';
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>فاتورة ${esc(orderNumber(order))}</title><style>*{box-sizing:border-box}body{margin:0;padding:12px;background:#f4f6f8;color:#172033;font-family:Tahoma,Arial,sans-serif;font-size:13px}.sheet{max-width:760px;margin:auto;background:#fff;padding:22px;border-radius:14px}header{display:flex;justify-content:space-between;gap:12px;border-bottom:3px solid #c8102e;padding-bottom:14px}h1{margin:0;color:#c8102e;font-size:22px}header img{height:54px}.meta{line-height:2;margin:14px 0}table{width:100%;border-collapse:collapse}th,td{padding:9px 5px;border-bottom:1px solid #e2e8f0;text-align:right;vertical-align:top}th{background:#f8fafc}small{display:block;color:#64748b}.total{display:flex;justify-content:space-between;margin-top:16px;font-size:18px;font-weight:bold;color:#c8102e}.badge{display:inline-block;padding:3px 10px;border-radius:99px;background:${isPaid(order) ? '#dcfce7;color:#166534' : '#fef3c7;color:#92400e'}}.actions{display:flex;gap:8px;margin-top:18px}.actions>*{flex:1;text-align:center;padding:12px;border:0;border-radius:9px;color:#fff;background:#c8102e;font:bold 14px Tahoma;text-decoration:none}.actions a{background:#128c4b}@media print{body{background:#fff;padding:0}.actions{display:none}}</style></head><body><div class="sheet"><header><div><h1>سند للشحن</h1><div>فاتورة طلب</div></div>${logoUrl ? `<img src="${esc(logoUrl)}" alt="">` : ''}</header><div class="meta">رقم الفاتورة: <b dir="ltr">${esc(orderNumber(order))}</b><br>التاريخ: ${date}<br>الزبون: ${esc(c.name || '—')} — <span dir="ltr">${esc(c.phone || order?.customerPhone || '')}</span><br>العنوان: ${esc([c.city, c.address].filter(Boolean).join('، ') || '—')}<br>الدفع: <span class="badge">${isPaid(order) ? 'مدفوعة' : 'غير مدفوعة'}</span></div><table><thead><tr><th>#</th><th>المنتج</th><th>الكمية</th><th>سعر القطعة (د.ل)</th><th>الإجمالي (د.ل)</th></tr></thead><tbody>${rows}</tbody></table><div class="total"><span>الإجمالي</span><span>${money(orderTotalLYD(order))} د.ل</span></div><p>تكلفة الشحن الدولي تُحسب في فاتورة شحن منفصلة بعد وزن الشحنة.</p><div class="actions"><button onclick="window.print()">طباعة / حفظ PDF</button><a href="${esc(whatsappUrl(phone, orderInvoiceText(order)))}" target="_blank" rel="noopener">إرسال واتساب</a></div></div></body></html>`;
}
