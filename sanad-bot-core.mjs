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
  const ambiguous=second&&second.confidence>=threshold&&best.confidence-second.confidence<0.08;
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
  {id:'contact',category:'التواصل',question:'كيف نتواصل مع سند؟',alternatives:['نبي رقم سند','واتساب سند','رقم المشتريات'],keywords:['تواصل','واتساب','رقم','مشتريات'],synonyms:['اتصال'],answer:'يمكنك التواصل مع قسم المشتريات على 0914114181 أو الإدارة على 0928573343.',priority:80,active:true}
];
