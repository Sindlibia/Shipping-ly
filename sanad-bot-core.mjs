const ARABIC_DIACRITICS=/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/g;
const PUNCTUATION=/[؟?!،,:;؛.\-_/\\()[\]{}"'`~@#$%^&*+=|<>…]/g;
const ARABIC_VARIANTS=/[إأآٱ]/g;
const TATWEEL=/ـ/g;
export const NEGATION_WORDS=new Set(['مش','موش','ما','لا','لن','مافيش','مفيش','مافيش','ماه‍وش','ماهوش','مشش']);
export const LIBYAN_DIALECT_DICTIONARY=Object.freeze({
  'نبي':'اريد','نبو':'نريد','تبي':'تريد','تبو':'تريدون','يبي':'يريد',
  'توا':'الان','توه':'الان','هلبة':'كثير','هلبا':'كثير','واجد':'كثير',
  'شوي':'قليل','شوية':'قليل','مش':'مش','موش':'موش','مافيش':'مافيش','مفيش':'مفيش',
  'شن':'ماذا','شنو':'ماذا','شنه':'ماذا','منو':'من','وين':'اين','فين':'اين',
  'قداش':'كم','قديش':'كم','بكم':'كم','علاش':'لماذا','ليش':'لماذا','امتى':'متى',
  'باهي':'جيد','كويس':'جيد','يعطيك الصحة':'شكرا','مشكور':'شكرا','تسلم':'شكرا',
  'شن ندير':'ماذا افعل','كيف ندير':'كيف افعل','وريني':'ارني','فهمني':'اشرح لي','وضحلي':'وضح لي',
  'ابعتلي':'ارسل لي','عطيني':'اعطني','نقدروا':'نستطيع','خلاص':'انتهى'
});
const STOP_WORDS=new Set('شنو شنوّة شن كيف ماذا هل في من عن على إلى الي هذا هذه هذي هو هي أنا نبي نعرف ممكن لو سمحت عندكم عندكن كم وين متى علاش ليش و أو يا مع يوجد اريد نقدر نقدروا شركة سند'.split(/\s+/).filter(word=>!NEGATION_WORDS.has(word)));
const DIALECT_PATTERNS=Object.entries(LIBYAN_DIALECT_DICTIONARY).sort((a,b)=>b[0].length-a[0].length);
const INTENT_PATTERNS=[
  ['GREETING',/^(هلا|اهلا|السلام عليكم|صباح الخير|مساء الخير|شن حالك|شخبارك|يعطيك الصحه|تمام|باهي|كويس)/],
  ['THANK_YOU',/شكرا|مشكور|تسلم|يعطيك الصحه|بارك الله/],
  ['GOODBYE',/مع السلامه|سلام|نشوفك|تصبح على خير/],
  ['COMPANY_INFORMATION',/من نحن|ماذا هي سند|شن هي سند|شركة سند|عن سند|تعريف/],
  ['COMPANY_SERVICES',/خدمات سند|ماذا تقدم سند|شن تقدم سند|ماذا توفروا|شن توفروا|ماذا نقدر افعل في التطبيق|شن نقدر ندير في التطبيق/],
  ['PROHIBITED_ITEMS',/ممنوع|ممنوعات|محظور|حظر|خطره|مواد خطرة|الممنوع/],
  ['ORDER_TRACKING',/تتبع|وين.*(طلبي|شحنتي|بضاعتي)|شحنتي|شحناتي|وصل.*(طلبي|ليبيا)|طلبي.*(وين|تاخر)/],
  ['ORDER_STATUS',/حاله الطلب|حالة الطلب|تم الشحن|تحت الفحص|رقم طلبي|طلبي/],
  ['SHIPPING_DURATION',/مده|مدة|كم يوم|متى.*(تشحن|تطلع|توصل)|تستغرق|اسبوع/],
  ['SHIPPING_PRICE',/سعر|قداش|قديش|بكم|يكلف|الكيلو/],
  ['AIR_SHIPPING',/جوي|طيران|طائره|بالطائره/],
  ['SEA_SHIPPING',/بحري|بحر|سفينه|سفينة/],
  ['WAREHOUSE',/مستودع|مخزن|الصين|عنوان/],
  ['TAOBAO',/تاوباو|taobao/],
  ['PLATFORM_1688',/1688|المنصة الصينية/],
  ['PRODUCT_INSPECTION',/فحص.*(منتج|بضاعة)|تفتيش|صور.*المنتج|معاينة/],
  ['PRODUCT_CONSOLIDATION',/تجميع|تجمعوا|دمج.*(شحن|طرود)|طرود.*مع بعض/],
  ['PURCHASING',/نشتري|نشري|نطلب|بضاعه|سلعه|منتج|شراء|رابط|لينك/],
  ['ALIPAY',/علي باي|alipay/],
  ['CURRENCY_CONVERSION',/حول|تحويل|يوان|دولار|دينار/],
  ['FINANCIAL_TRANSFER',/حواله|نحول|فلوس|ندفع|تحويل للمورد/],
  ['PAYMENT',/دفع|ندفع|طريقة الدفع|وصل الدفع|إيصال/],
  ['CONTACT_INFORMATION',/تواصل|واتساب|رقم|اتصل|مشتريات|اداره/],
  ['COMPLAINT',/شكوى|زعلان|مشكله|سيئ|تأخر|ما وصلش/],
  ['HUMAN_SUPPORT',/موظف|بشر|انسان|دعم|مسؤول/]
];

export function normalizeArabic(value=''){
  let text=String(value??'').toLowerCase().normalize('NFKC').replace(ARABIC_DIACRITICS,'').replace(ARABIC_VARIANTS,'ا').replace(/ى/g,'ي').replace(TATWEEL,'').replace(/[٠-٩]/g,d=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(PUNCTUATION,' ');
  for(const [variant,canonical] of DIALECT_PATTERNS) text=text.replace(new RegExp(`(^|\\s)${variant.replace(/[.*+?^${}()|[\\]\\\\]/g,'\\\\$&')}(?=\\s|$)`,'gu'),`$1${canonical}`);
  text=text.replace(/(.)\1{2,}/gu,'$1$1').replace(/\s+/g,' ').trim();
  return text;
}

export function tokenize(value=''){
  return normalizeArabic(value).split(' ').map(token=>token.trim()).filter(token=>token.length>1&&!STOP_WORDS.has(token));
}

export function classifyIntent(value=''){
  const normalized=normalizeArabic(value);
  for(const [intent,pattern] of INTENT_PATTERNS) if(pattern.test(normalized)) return intent;
  return 'UNKNOWN';
}

export function hasNegation(value=''){
  const normalized=String(value??'').toLowerCase().replace(/[؟?!،,.]/g,' ');
  return normalized.split(/\s+/).some(token=>NEGATION_WORDS.has(token));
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
  const intentBonus=entry.intent&&entry.intent===classifyIntent(query)?0.12:0;
  const score=Math.min(1,0.55*direct+0.3*keywordScore+phraseBonus(query,entry)+intentBonus+Math.min(0.1,(Number(entry.priority)||0)/1000));
  return Number(score.toFixed(4));
}

export function matchKnowledge(question,entries=[],options={}){
  const threshold=Number(options.threshold)||0.38;
  const ranked=(entries||[]).filter(entry=>entry&&entry.active!==false).map(entry=>({...entry,confidence:scoreEntry(question,entry)})).sort((a,b)=>b.confidence-a.confidence);
  const best=ranked[0]||null, second=ranked[1]||null;
  const confidence=best?.confidence||0;
  const confidenceLevel=confidence>=0.72?'high':confidence>=threshold?'medium':'low';
  const intent=classifyIntent(question), negated=hasNegation(question);
  if(!best||confidence<threshold)return {match:null,confidence,confidenceLevel,intent,negated,ambiguous:false,ranked:ranked.slice(0,3)};
  const exactPhrase=best&&phraseBonus(normalizeArabic(question),best)>=0.35;
  const ambiguous=!exactPhrase&&second&&second.confidence>=threshold&&best.confidence-second.confidence<0.08;
  return {match:ambiguous?null:best,confidence,confidenceLevel,ambiguous:Boolean(ambiguous),intent,negated,ranked:ranked.slice(0,3)};
}

export function contextualQuestion(question,lastTopic=''){
  const normalized=normalizeArabic(question);
  if(lastTopic&&/^(وال|و|شن|كيف|كم|وين|وماذا|وهل)/.test(normalized))return `${lastTopic} ${normalized}`;
  return normalized;
}

export function createConversationContext(){return {lastTopic:'',lastIntent:'UNKNOWN',lastQuestion:'',turns:[]};}
export function updateConversationContext(context={},question='',result={}){
  const next={...createConversationContext(),...context};
  next.lastQuestion=String(question||''); next.lastIntent=result.intent||classifyIntent(question); next.lastTopic=result.match?.category||result.match?.question||next.lastTopic;
  next.turns=[...(Array.isArray(next.turns)?next.turns:[]),{question:String(question||''),intent:next.lastIntent}].slice(-8); return next;
}

export const SMART_RESPONSE_TEMPLATES=Object.freeze({
  GREETING:'وعليكم السلام ورحمة الله وبركاته، أهلاً بيك في سند. كيف نقدر نساعدك؟',
  THANK_YOU:'الله يسلمك، في خدمتك دائماً.',
  GOODBYE:'في أمان الله، وأهلاً بك في أي وقت.',
  UNKNOWN:'عذراً، ما قدرتش نحدد إجابة دقيقة. وضحلي سؤالك أو تواصل مع فريق سند.'
});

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
  {id:'ordering',category:'طريقة الطلب',question:'كيف نطلب من 1688 أو تاوباو؟',alternatives:['كيف نطلب من 1688 وتاوباو؟','طريقة الشراء من الصين','كيف نشتري من تاوباو؟','كيف نطلب منتج؟'],keywords:['1688','تاوباو','طلب','شراء','رابط','منتج'],synonyms:['التسوق'],answer:'اختر المنتج من 1688 أو تاوباو، راجع السعر والصور والخيارات، ثم أرسل الرابط أو أضف المنتج إلى السلة حسب المتاح. جهّز الكمية وطريقة الشحن وأرسل التفاصيل لقسم المشتريات للتأكيد قبل الدفع.',priority:91,active:true},
  {id:'payment',category:'الدفع',question:'كيف ندفع ونرسل وصل الحوالة؟',alternatives:['بيانات الحوالة','وين نرسل الوصل؟','كيف نثبت الدفع؟'],keywords:['دفع','حوالة','وصل','تحويل','مصرف','OnePay','LYPay'],synonyms:['إيصال'],answer:'استخدم بيانات الدفع المعروضة في التطبيق بعد تأكيد تفاصيل الطلب، ثم ارفع صورة الوصل عند إتمام الطلب وأرسلها في WhatsApp لقسم المشتريات. لا تعتبر الحوالة مؤكدة قبل مراجعة الفريق.',priority:89,active:true},
  {id:'personal-code',category:'كود العميل',question:'ما هو كود الشحن الشخصي؟',alternatives:['كيف نكتب الكود على الصندوق؟','وين نلقى كودي؟','كود سند الخاص بي'],keywords:['كود','شحن','صندوق','عميل','AIR','SEA'],synonyms:['رمز'],answer:'كود الشحن الشخصي يربط صناديقك بحسابك. يظهر للعميل المسجل في بطاقة حسابه، ويجب كتابة الكود بوضوح على جميع الصناديق. استخدم صيغة AIR أو SEA حسب طريقة الشحن ولا تستخدم كود شخص آخر.',priority:94,active:true},
  {id:'calculator',category:'الحاسبة',question:'كيف نحسب تكلفة الشحن؟',alternatives:['حاسبة الشحن','نبي نعرف السعر','كيف نحسب الحوالة؟'],keywords:['حاسبة','احسب','تكلفة','سعر','وزن','حجم','CBM'],synonyms:['حساب'],answer:'افتح قسم «احسبها»، اختر الشحن الجوي أو البحري، ثم أدخل نوع البضاعة والوزن أو الأبعاد وعدد الطرود. النتيجة تقديرية حسب إعدادات الأسعار الحالية.',priority:86,active:true},
  {id:'orders',category:'الطلبات والتتبع',question:'كيف نتابع طلبي وشحنتي؟',alternatives:['وين طلبي؟','كيف نعرف حالة الطلب؟','تتبع شحناتي'],keywords:['طلب','طلبات','تتبع','شحنتي','حالة','رقم'],synonyms:['متابعة'],answer:'افتح قسم «طلباتي» لمتابعة الطلبات المحفوظة، واستخدم قسم التتبع عندما تضيف الإدارة رقم التتبع. إذا لم تظهر البيانات، أرسل رقم الطلب إلى فريق سند.',priority:90,active:true},
  {id:'app-guide',category:'دليل استخدام التطبيق',question:'كيف نستخدم تطبيق سند؟',alternatives:['اشرحلي التطبيق','كيف نبدأ في سند؟','شن طريقة استخدام التطبيق؟','دليل التطبيق كامل'],keywords:['استخدام','تطبيق','دليل','قسم','طريقة','شرح'],synonyms:['استعمال','ابدأ'],answer:'طريقة استخدام سند: 1) من «الرئيسية» ابحث عن المنتجات وراجع عروض الشحن والمستودع. 2) من «المتاجر» اختر 1688 أو تاوباو وتصفح المنتجات. 3) افتح تفاصيل المنتج واختر الكمية وأضفه إلى السلة. 4) راجع «السلة» وحدد طريقة الشحن وأكمل بيانات الطلب وأرسل الوصل عند الحاجة. 5) استخدم «احسبها» للتقدير. 6) تابع الحالة من «طلباتي» والتتبع. 7) من «حسابي» افتح الكود والمفضلة والتواصل والإعدادات.',priority:99,active:true},
  {id:'home-section',category:'الرئيسية',question:'ما الموجود في قسم الرئيسية؟',alternatives:['شن ندير في الرئيسية؟','كيف نبحث عن منتج؟','شرح الصفحة الرئيسية'],keywords:['رئيسية','بحث','منتجات','عروض','مستودع'],synonyms:['الصفحة'],answer:'في «الرئيسية» تجد البحث عن المنتجات، المنتجات المميزة والعروض، اختصارات 1688 وتاوباو، خيارات الشحن الجوي والبحري، بطاقة مستودع الصين، حاسبات مختصرة ومعلومات مهمة. اضغط على المنتج لفتح تفاصيله.',priority:90,active:true},
  {id:'stores-section',category:'المتاجر',question:'كيف نستخدم قسم المتاجر؟',alternatives:['شرح المتاجر','كيف نبدل بين 1688 وتاوباو؟','وين نلقى المنتجات؟'],keywords:['متاجر','1688','تاوباو','تصنيف','منتج','فلترة'],synonyms:['المتجر'],answer:'من «المتاجر» بدّل بين 1688 وتاوباو من التبويبات، استخدم البحث والتصنيفات، ثم اضغط على المنتج لمشاهدة الصور والسعر والمخزون والتفاصيل وإضافته إلى السلة.',priority:92,active:true},
  {id:'product-details',category:'تفاصيل المنتج',question:'كيف أفتح تفاصيل المنتج وأضيفه للسلة؟',alternatives:['كيف نضيف منتج؟','كيف نغير الكمية؟','شرح صفحة المنتج'],keywords:['تفاصيل','منتج','سلة','كمية','صور','مخزون'],synonyms:['إضافة'],answer:'اضغط على بطاقة المنتج لفتح التفاصيل، راجع الصور والسعر والمتجر والمخزون، اختر الكمية ثم اضغط «أضف إلى السلة». يمكنك حفظ المنتج في المفضلة من رمز القلب.',priority:91,active:true},
  {id:'cart-section',category:'السلة',question:'كيف نستخدم سلة المشتريات؟',alternatives:['شرح السلة','كيف نكمل الطلب؟','كيف نحذف منتج من السلة؟'],keywords:['سلة','مشتريات','كمية','إتمام','طلب','حذف'],synonyms:['السلة'],answer:'افتح «السلة» لمراجعة المنتجات وتعديل الكميات أو حذف أي منتج. راجع الإجمالي وطريقة الشحن، ثم اضغط إتمام الطلب وأدخل بياناتك. عند الدفع بالحوالة ارفع صورة الوصل وأرسل التفاصيل في WhatsApp.',priority:94,active:true},
  {id:'calculators-section',category:'احسبها',question:'كيف نستخدم قسم احسبها؟',alternatives:['شرح حاسبة الشحن','كيف نحسب الجوي والبحري؟','كيف نحسب الحوالة؟'],keywords:['احسبها','حاسبة','وزن','أبعاد','حجم','حوالة','CBM'],synonyms:['حساب'],answer:'من «احسبها» اختر حاسبة الشحن أو الحوالة. للشحن أدخل الطريقة والفئة والوزن أو الأبعاد وعدد الطرود. للحوالة أدخل العملة والمبلغ وطريقة الدفع المتاحة. النتائج تقديرية حسب إعدادات الإدارة الحالية.',priority:96,active:true},
  {id:'orders-section',category:'طلباتي',question:'ماذا يوجد في قسم طلباتي؟',alternatives:['شرح طلباتي','كيف نعرف حالة الأوردر؟','وين سجل طلباتي؟'],keywords:['طلباتي','سجل','أوردر','حالة','إلغاء','استرجاع'],synonyms:['الطلبات'],answer:'في «طلباتي» تشاهد الطلبات المحفوظة وحالتها وتفاصيلها. قد تظهر حالات مثل بانتظار التأكيد أو قيد المعالجة أو تم الشحن أو تم التوصيل. إذا كان الطلب مؤهلاً قد يظهر خيار طلب الاسترجاع حسب حالته.',priority:93,active:true},
  {id:'account-section',category:'حسابي',question:'ما فائدة قسم حسابي؟',alternatives:['شرح حسابي','وين نلقى بياناتي؟','شن موجود في الحساب؟'],keywords:['حسابي','ملف','كود','مفضلة','إعدادات','تواصل'],synonyms:['الحساب'],answer:'من «حسابي» راجع اسمك وبيانات التواصل وكود الشحن الشخصي، وافتح المفضلة، معلومات الشركة، الإشعارات، سياسة الخصوصية والتواصل مع سند. لا تشارك كودك مع عميل آخر.',priority:92,active:true},
  {id:'wishlist-section',category:'المفضلة',question:'كيف نستخدم المفضلة؟',alternatives:['كيف نحفظ منتج؟','وين المنتجات المحفوظة؟','شرح القلب والمفضلة'],keywords:['مفضلة','قلب','حفظ','منتج'],synonyms:['محفوظة'],answer:'اضغط رمز القلب في بطاقة المنتج أو صفحة التفاصيل لحفظه. ستجد المنتجات المحفوظة من «حسابي» ثم «المفضلة»، ويمكنك فتحها وإضافتها إلى السلة.',priority:84,active:true},
  {id:'search-section',category:'البحث',question:'كيف نبحث عن منتج داخل التطبيق؟',alternatives:['كيف نستخدم البحث؟','نبي نلقى منتج','البحث بالصورة'],keywords:['بحث','ابحث','منتج','رابط','صورة','كاميرا'],synonyms:['فتش'],answer:'استخدم مربع البحث في «الرئيسية» أو «المتاجر» واكتب اسم المنتج. يمكنك أيضًا استخدام البحث بالصورة إذا كان الخيار متاحًا، ثم راجع النتائج قبل الإضافة للسلة.',priority:88,active:true},
  {id:'install-section',category:'تثبيت التطبيق',question:'كيف نثبت تطبيق سند على الهاتف؟',alternatives:['كيف نضيف سند للشاشة؟','تثبيت التطبيق','هل يوجد تطبيق؟'],keywords:['تثبيت','هاتف','شاشة','PWA','متصفح'],synonyms:['تنزيل'],answer:'سند يعمل كتطبيق ويب على الهاتف. افتح الموقع من المتصفح واختر «إضافة إلى الشاشة الرئيسية» أو «تثبيت التطبيق» من قائمة المتصفح. لا تدخل بياناتك في أي رابط غير رابط سند الرسمي.',priority:82,active:true}
];
