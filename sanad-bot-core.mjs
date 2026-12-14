const ARABIC_DIACRITICS=/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/g;
const PUNCTUATION=/[؟?!،,:;؛.\-_/\\()[\]{}"'`~@#$%^&*+=|<>…]/g;
const ARABIC_VARIANTS=/[إأآٱ]/g;
const TATWEEL=/ـ/g;
const STOP_WORDS=new Set('شنو شنوّة شن كيف ماذا ما هل في من عن على إلى الي هذا هذه هذي هو هي أنا نبي نبي نعرف ممكن لو سمحت عندكم عندكن كم وين متى علاش ليش و أو يا مع هل يوجد يوجد اريد أريد نقدر تقدر نقدروا شركة سند'.split(/\s+/));

export function normalizeArabic(value=''){
  return String(value??'').toLowerCase().normalize('NFKC').replace(ARABIC_DIACRITICS,'').replace(ARABIC_VARIANTS,'ا').replace(/ى/g,'ي').replace(/ة/g,'ه').replace(TATWEEL,'').replace(PUNCTUATION,' ').replace(/\s+/g,' ').trim();
}

export function tokenize(value=''){
  return normalizeArabic(value).split(' ').map(token=>token.trim()).filter(token=>token.length>1&&!STOP_WORDS.has(token));
}

function textFields(entry){return [entry.question,entry.answer,...(entry.alternatives||[]),...(entry.keywords||[]),...(entry.synonyms||[])].filter(Boolean).join(' ')}
function overlap(queryTokens,entryTokens){if(!queryTokens.length||!entryTokens.length)return 0;const set=new Set(entryTokens);return queryTokens.filter(token=>set.has(token)).length/queryTokens.length}
function phraseBonus(query,entry){const candidates=[entry.question,...(entry.alternatives||[])].filter(Boolean).map(normalizeArabic);return candidates.some(text=>text&&query.includes(text))?0.35:0}

export function scoreEntry(question,entry={}){
  if(entry.active===false)return 0;
  const query=normalizeArabic(question), queryTokens=tokenize(query), fields=textFields(entry), entryTokens=tokenize(fields);
  const direct=overlap(queryTokens,entryTokens);
  const keywordTokens=tokenize([...(entry.keywords||[]),...(entry.synonyms||[])].join(' '));
  const keywordScore=overlap(queryTokens,keywordTokens);
  const score=Math.min(1,0.55*direct+0.3*keywordScore+phraseBonus(query,entry)+Math.min(0.1,(Number(entry.priority)||0)/1000));
  return Number(score.toFixed(4));
}

export function matchKnowledge(question,entries=[],options={}){
  const threshold=Number(options.threshold)||0.38;
  const ranked=(entries||[]).filter(entry=>entry&&entry.active!==false).map(entry=>({...entry,confidence:scoreEntry(question,entry)})).sort((a,b)=>b.confidence-a.confidence);
  const best=ranked[0]||null, second=ranked[1]||null;
  if(!best||best.confidence<threshold)return {match:null,confidence:best?.confidence||0,ambiguous:false,ranked:ranked.slice(0,3)};
  const exactPhrase=best&&phraseBonus(normalizeArabic(question),best)>=0.35;
  const ambiguous=!exactPhrase&&second&&second.confidence>=threshold&&best.confidence-second.confidence<0.08;
  return {match:ambiguous?null:best,confidence:best.confidence,ambiguous:Boolean(ambiguous),ranked:ranked.slice(0,3)};
}

export function contextualQuestion(question,lastTopic=''){
  const normalized=normalizeArabic(question);
  if(lastTopic&&/^(وال|و|شن|كيف|كم|وين|وماذا|وهل)/.test(normalized))return `${lastTopic} ${normalized}`;
  return normalized;
}

export const DEFAULT_KNOWLEDGE_BASE=[
  {id:'shipping-air',category:'الشحن الجوي',question:'كم سعر الشحن الجوي؟',alternatives:['سعر الطيران','بكم الجوي','نبي نعرف سعر الشحن الجوي'],keywords:['جوي','طيران','سعر','شحن'],synonyms:['جويه','جوية'],answer:'أسعار الشحن الجوي الحالية تظهر في حاسبة «احسبها» حسب نوع البضاعة والوزن. افتح الحاسبة للحصول على السعر المحدث.',priority:90,active:true},
  {id:'shipping-sea',category:'الشحن البحري',question:'كم سعر الشحن البحري؟',alternatives:['بكم البحري','سعر البحر','شن سعر الشحن في البحر'],keywords:['بحري','بحر','سعر','شحن'],synonyms:['سفينة'],answer:'أسعار الشحن البحري الحالية تظهر في حاسبة «احسبها» حسب نوع البضاعة والحجم. افتح الحاسبة للحصول على السعر المحدث.',priority:90,active:true},
  {id:'prohibited',category:'الممنوعات',question:'ما هي المواد الممنوعة في الشحن؟',alternatives:['شن المواد الممنوعة؟','شنو ممنوع نشحن؟','هل في حاجات ما تقبلوش تشحنوها؟'],keywords:['ممنوع','ممنوعات','شحن','مواد'],synonyms:['محظور','مرفوض'],answer:'المواد الممنوعة تختلف حسب طريقة الشحن واللوائح. أرسل وصف المادة لفريق سند قبل الشراء للتأكد، ولا ترسل أي مادة خطرة أو غير معروفة دون موافقة.',priority:100,active:true},
  {id:'tracking',category:'التتبع',question:'كيف نتابع شحنتي؟',alternatives:['وين شحنتي؟','نبي رقم التتبع','تتبع الشحنة'],keywords:['تتبع','شحنتي','رقم'],synonyms:['تراكينغ','tracking'],answer:'افتح قسم «تتبع شحناتي» من حسابك. تظهر أرقام التتبع الخاصة بك وحالتها فور تحديثها من الإدارة.',priority:95,active:true},
  {id:'contact',category:'التواصل',question:'كيف نتواصل مع سند؟',alternatives:['نبي رقم سند','واتساب سند','رقم المشتريات'],keywords:['تواصل','واتساب','رقم','مشتريات'],synonyms:['اتصال'],answer:'يمكنك التواصل مع قسم المشتريات على 0914114181 أو الإدارة على 0928573343.',priority:80,active:true},
  {id:'about',category:'من نحن',question:'من نحن في شركة سند؟',alternatives:['شن هي سند؟','عرفني بشركة سند','نبذة عن سند'],keywords:['من نحن','شركة','سند','تعريف'],synonyms:['خدمات'],answer:'سند شركة تساعدك في التسوق من الصين وترتيب الشحن إلى ليبيا جواً وبحراً، مع أدوات للشراء والحاسبة ومستودع في الصين ومتابعة الطلبات والتواصل مع فريق المشتريات.',priority:88,active:true},
  {id:'services',category:'الخدمات',question:'ما هي خدمات سند؟',alternatives:['شنو خدمات سند؟','شن تقدم سند؟','شن توفروا؟','شن نقدر ندير في التطبيق؟'],keywords:['خدمات','شراء','شحن','حاسبة','طلبات','تتبع'],synonyms:['مساعدة'],answer:'تشمل خدمات سند التسوق من 1688 وتاوباو، الشحن الجوي والبحري، حاسبة الشحن والحوالات، مستودع الصين، أكواد الشحن الشخصية، متابعة الطلبات والشحنات والتواصل عبر WhatsApp.',priority:87,active:true},
  {id:'shipping-time',category:'مدد الشحن',question:'ما مدة الشحن الجوي والبحري؟',alternatives:['كم ياخذ الشحن؟','متى توصل الشحنة؟','مدة الجوي والبحري'],keywords:['مدة','وقت','يوم','جوي','بحري','وصول'],synonyms:['اسبوع','تستغرق'],answer:'المدة الظاهرة في التطبيق تقديرية: الشحن الجوي 7–15 يوماً من تاريخ الإقلاع، والشحن البحري 45–55 يوماً من تاريخ الإبحار. قد تتأثر المدة بالإجراءات وموعد الإقلاع أو الإبحار.',priority:92,active:true},
  {id:'warehouse',category:'مستودع الصين',question:'ما عنوان مستودع سند في الصين؟',alternatives:['وين مخزنكم في الصين؟','عنوان مستودع الصين','كيف نتواصل مع المخزن؟'],keywords:['مستودع','الصين','عنوان','مخزن'],synonyms:['佛山'],answer:'عنوان مستودع سند في الصين هو: 佛山市南海区里水镇里和路得胜段99号 B1号仓库. أرقام التواصل: +8617620978040 و +8613268383710. استخدم بطاقة المستودع لنسخ البيانات.',priority:94,active:true},
  {id:'ordering',category:'طريقة الطلب',question:'كيف نطلب من 1688 أو تاوباو؟',alternatives:['طريقة الشراء من الصين','كيف نشتري من تاوباو؟','كيف نطلب منتج؟'],keywords:['1688','تاوباو','طلب','شراء','رابط','منتج'],synonyms:['التسوق'],answer:'اختر المنتج من 1688 أو تاوباو، راجع السعر والصور والخيارات، ثم أرسل الرابط أو أضف المنتج إلى السلة حسب المتاح. جهّز الكمية وطريقة الشحن وأرسل التفاصيل لقسم المشتريات للتأكيد قبل الدفع.',priority:91,active:true},
  {id:'payment',category:'الدفع',question:'كيف ندفع ونرسل وصل الحوالة؟',alternatives:['بيانات الحوالة','وين نرسل الوصل؟','كيف نثبت الدفع؟'],keywords:['دفع','حوالة','وصل','تحويل','مصرف','OnePay','LYPay'],synonyms:['إيصال'],answer:'استخدم بيانات الدفع المعروضة في التطبيق بعد تأكيد تفاصيل الطلب، ثم ارفع صورة الوصل عند إتمام الطلب وأرسلها في WhatsApp لقسم المشتريات. لا تعتبر الحوالة مؤكدة قبل مراجعة الفريق.',priority:89,active:true},
  {id:'personal-code',category:'كود العميل',question:'ما هو كود الشحن الشخصي؟',alternatives:['كيف نكتب الكود على الصندوق؟','وين نلقى كودي؟','كود سند الخاص بي'],keywords:['كود','شحن','صندوق','عميل','AIR','SEA'],synonyms:['رمز'],answer:'كود الشحن الشخصي يربط صناديقك بحسابك. يظهر للعميل المسجل في بطاقة حسابه، ويجب كتابة الكود بوضوح على جميع الصناديق. استخدم صيغة AIR أو SEA حسب طريقة الشحن ولا تستخدم كود شخص آخر.',priority:94,active:true},
  {id:'calculator',category:'الحاسبة',question:'كيف نحسب تكلفة الشحن؟',alternatives:['حاسبة الشحن','نبي نعرف السعر','كيف نحسب الحوالة؟'],keywords:['حاسبة','احسب','تكلفة','سعر','وزن','حجم','CBM'],synonyms:['حساب'],answer:'افتح قسم «احسبها»، اختر الشحن الجوي أو البحري، ثم أدخل نوع البضاعة والوزن أو الأبعاد وعدد الطرود. النتيجة تقديرية حسب إعدادات الأسعار الحالية.',priority:86,active:true},
  {id:'orders',category:'الطلبات والتتبع',question:'كيف نتابع طلبي وشحنتي؟',alternatives:['وين طلبي؟','كيف نعرف حالة الطلب؟','تتبع شحناتي'],keywords:['طلب','طلبات','تتبع','شحنتي','حالة','رقم'],synonyms:['متابعة'],answer:'افتح قسم «طلباتي» لمتابعة الطلبات المحفوظة، واستخدم قسم التتبع عندما تضيف الإدارة رقم التتبع. إذا لم تظهر البيانات، أرسل رقم الطلب إلى فريق سند.',priority:90,active:true}
];
