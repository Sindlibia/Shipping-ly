// Live answers for SANAD BOT, computed from the signed-in customer's own data and current settings.
import { normalizeArabic } from './sanad-bot-core.mjs';

export const ORDER_STATUS_LABELS=Object.freeze({pending_admin:'بانتظار تأكيد الإدارة',processing:'قيد التجهيز',arrived_china:'وصل لمخزن الصين',shipped:'في طريقها الى ليبيا',arrived_company:'وصلت مقر الشركة',delivered:'تم التوصيل',return_requested:'حالة تاريخية',return_approved:'حالة تاريخية',returned:'حالة تاريخية',cancelled:'ملغي',rejected_prohibited:'مرفوض بسبب مواد محظورة'});

const latinDigits=value=>String(value??'').replace(/[٠-٩]/g,d=>'٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g,d=>'۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).replace(/(\d)[٫,](\d)/g,'$1.$2');
const NUMBER='(\\d+(?:\\.\\d+)?)';

export function parseAmount(question,unit){
  const text=latinDigits(question).toLowerCase();
  const match=text.match(new RegExp(`${NUMBER}\\s*(?:${unit})`))||text.match(new RegExp(`(?:${unit})\\s*${NUMBER}`));
  return match?Number(match[1]):null;
}
export const parseWeightKg=q=>parseAmount(q,'كيلوغرام|كيلوجرام|كيلو|كغ|كجم|kg');
export const parseCbm=q=>parseAmount(q,'cbm|متر مكعب|م3|مكعب');
export const parseYuan=q=>parseAmount(q,'يوان|¥|cny|rmb');

const money=value=>Number(value||0).toFixed(2);

function orderLine(order){
  const note=order.status==='rejected_prohibited'&&order.rejectionNote?` — السبب: ${order.rejectionNote}`:'';
  const paid=order.invoice?.paymentStatus==='paid'?' — الفاتورة مدفوعة':'';
  return `• ${order.orderId||order.fbKey||'طلب'}: ${ORDER_STATUS_LABELS[order.status]||order.status||'غير محددة'}${paid}${note}`;
}

function shippingQuote(question,data){
  const q=normalizeArabic(question), weight=parseWeightKg(question), cbm=parseCbm(question);
  const method=cbm!=null||/بحر/.test(q)?'sea':'air';
  const amount=method==='air'?weight:cbm;
  if(amount==null||!(amount>0))return null;
  if(!data.shippingEnabled)return {text:'حاسبة الشحن غير متاحة حالياً. تواصل مع الإدارة للتأكد من السعر.',handoff:true};
  const lines=(data.estimate?.(method,amount)||[]).filter(item=>item&&!item.error).map(item=>`• ${item.name}: ${money(item.totalUSD)} $${Number.isFinite(item.totalLYD)?` (${money(item.totalLYD)} د.ل)`:''}`);
  if(!lines.length)return {text:'ما قدرتش نحسب السعر لهذي الكمية. جرّب حاسبة «احسبها» أو تواصل مع الإدارة.',actions:[{label:'افتح احسبها',screen:'calculators'}],handoff:true};
  const unit=method==='air'?'كجم جوي':'CBM بحري';
  return {text:`التكلفة التقديرية لـ ${amount} ${unit}:\n${lines.join('\n')}\n\nالسعر النهائي يعتمده فريق سند بعد الوزن والقياس.`,actions:[{label:'افتح احسبها',screen:'calculators'}]};
}

function transferQuote(question,data){
  const q=normalizeArabic(question), yuan=parseYuan(question);
  if(yuan==null||!(yuan>0)||!/حوال|حول|تحويل|قداش|كم|يساوي|صرف/.test(q))return null;
  const quote=data.transfer?.(yuan);
  if(!quote||!quote.lines?.length)return {text:quote?.error||'حاسبة الحوالات غير متاحة حالياً.',handoff:true};
  return {text:`${yuan} يوان تساوي تقريباً:\n${quote.lines.map(line=>`• ${line}`).join('\n')}`,actions:[{label:'افتح احسبها',screen:'calculators'}]};
}

// Returns {text, actions?, handoff?} or null when the knowledge base should answer.
export function liveAnswer(question,data={}){
  const q=normalizeArabic(question);
  if(!q)return null;
  const orders=data.orders||[], tracking=data.tracking||[];
  const reference=latinDigits(question).toUpperCase().match(/[A-Z]{1,6}[-_]?\d[A-Z0-9_-]{2,}/)?.[0];
  if(reference){
    const order=orders.find(item=>String(item.orderId||item.fbKey||'').toUpperCase()===reference);
    if(order)return {text:`حالة طلبك:\n${orderLine(order)}`,actions:[{label:'افتح طلباتي',screen:'orders'}]};
  }
  const quote=transferQuote(question,data)||shippingQuote(question,data);
  if(quote)return quote;
  if(/(رقم العميل|رقمي كعميل|كود العميل|كودي|كود الشحن|رقم عضويتي)/.test(q))
    return data.customerId?{text:`رقم العميل متاعك: ${data.customerId}`}:{text:'رقم العميل ما ظهرش لحسابك بعد. افتح «حسابي» أو تواصل مع الإدارة.',actions:[{label:'افتح حسابي',screen:'account'}],handoff:true};
  if(/تتبع|شحنتي|شحناتي/.test(q)){
    if(!tracking.length)return {text:'لا توجد أرقام تتبع مسجلة على حسابك حالياً. لما تضيف الإدارة رقم التتبع يظهر هنا تلقائياً.',handoff:true};
    return {text:tracking.slice(0,8).map(item=>`• ${item.trackingNumber||'بدون رقم'}: ${item.status||'بدون حالة'}${item.supplierName?` — المورد: ${item.supplierName}`:''}`).join('\n'),actions:[{label:'افتح طلباتي',screen:'orders'}]};
  }
  // Only the customer's own orders ("طلبي", "طلباتي"), not how-to questions such as "كيف نطلب".
  if(/(^|\s)(و?ال)?(طلبي|طلباتي|اوردري|فاتورتي|فواتيري)(\s|$)|حاله الطلب|حالة الطلب/.test(q)){
    if(!orders.length)return {text:'لا توجد طلبات محفوظة على حسابك حالياً.',actions:[{label:'تصفح المتاجر',screen:'stores'}]};
    return {text:`آخر طلباتك:\n${orders.slice(0,5).map(orderLine).join('\n')}`,actions:[{label:'افتح طلباتي',screen:'orders'}]};
  }
  return null;
}

// Questions to offer as tappable chips when the bot is not sure.
export function suggestQuestions(result,limit=3){
  return (result?.ranked||[]).filter(entry=>entry.confidence>=0.15&&entry.question).slice(0,limit).map(entry=>entry.question);
}
