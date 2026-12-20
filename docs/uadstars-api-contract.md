# عقد تكامل UAD Stars API v2

هذه المذكرة تسجّل ما تؤكده وثائق UAD Stars الرسمية التي راجعتها لتكامل SANAD. لا تعتبر أمثلة الوثائق بيانات حية من حساب SANAD.

## القنوات ونقاط API

- `POST https://services.uadstars.com/api/v2/search`: بحث بالكلمات. القناة `1` لـ1688 و`2` لتاوباو. البحث يقبل `keyword` و`channel` و`page` (1–100) و`pageSize` (1–60). كل صفحة منفصلة تستهلك 3 وحدات حسب الوثائق. Tmall غير مذكور كقناة بحث مستقلة.
- `POST https://services.uadstars.com/api/v2/item`: تفاصيل منتج، 1 وحدة. يقبل رابطاً من `1688.com` أو `taobao.com` أو `tmall.com` أو `weidian.com`، أو `goodsId` مع `channel`. `goodsId` في نتائج Taobao قد يكون opaque ويجب تمريره كما هو مع القناة 2. Tmall مدعوم هنا لتفاصيل الرابط فقط.
- `POST https://services.uadstars.com/api/v2/search/image`: البحث بالصورة، 5 وحدات لكل صفحة حسب الوثائق. في أول طلب تُرسل الصورة Base64 (ويُقبل data URI) إلى حقل `image`؛ الرد يعطي `imageId`. للصفحات التالية يرسل `imageId` بدل إعادة الصورة. لا يوجد مسار رفع منفصل موثق.
- التوثيق يعرض `X-API-Key` و`application/x-www-form-urlencoded`. سر UAD يبقى في Cloudflare Worker ولا يصل للمتصفح.
- البيانات غير متاحة لـNowBuy/Naowbao: لا يظهر لها اسم أو channel في وثائق v2 التي راجعناها؛ لا يجري اختراع رقم قناة أو الادعاء بدعمها.

## الاستجابات والحقول المهمة

- البحث يعيد envelope يحتوي `requestId`, `platform`, `channel`, `page`، `usage`، و`data.records`. السجل قد يتضمن `goodsId`, `title`, `image`, `price`, `priceCurrency`, `inventory`, `monthSold`, `discountPrice` و`goodsLabelType`.
- `/item` يعيد `sourceUrl` وعناصر `data` مثل `title`, `titleEn`, `images`, `detailUrl`, `price`, `minBuyCount`, `stock`, `properties`, `propertiesVOList`, `skuList`, `shopName` و`shopId`. توفر الحقول يختلف بحسب المنتج والمنصة.
- الصورة موثق لها حد تقريبي ~6 MB، وكل `imageId` خاص بقناة واحدة.

## مصادر رسمية

- التوثيق: https://services.uadstars.com/docs/
- مثال استجابة البحث: https://services.uadstars.com/docs/examples/search-response.json
- مثال طلب الصورة: https://services.uadstars.com/docs/examples/image-search-request.json
- مثال استجابة الصورة: https://services.uadstars.com/docs/examples/image-search-response.json
- مثال استجابة المنتج: https://services.uadstars.com/docs/examples/item-response.json

## ملاحظة الاستخدام

الوثائق تنص على وحدات الاستهلاك المذكورة؛ قد يكون الاستهلاك ضمن حصة الاشتراك، وقد تخضع الطلبات خارج الحصة للتسعير حسب حالة الحساب. يجب عرض الاستخدام/الحدود التي يردها مزود الخدمة وعدم وصف نتائج التوثيق بأنها اختبار حي.
