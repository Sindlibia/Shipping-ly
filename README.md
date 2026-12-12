# سند | SANAD



تطبيق سند للتسوق من الصين والشحن الجوي والبحري إلى ليبيا. الموقع منشور عبر GitHub Pages ويستخدم Firebase للمصادقة والبيانات.



## تطبيق ويب تقدمي (PWA)



يدعم الموقع التثبيت على الهاتف وسطح المكتب من المتصفح. من داخل الموقع افتح **حسابي ← تثبيت تطبيق سند**؛ وإذا لم يظهر طلب التثبيت، استخدم خيار المتصفح **إضافة إلى الشاشة الرئيسية**. على iPhone/iPad يُستخدم خيار **Add to Home Screen** من قائمة المشاركة في Safari.



يشغّل `service-worker.js` صفحة إرشادية عند فتح التطبيق دون اتصال، ويخزّن ملفات الأيقونات والـmanifest فقط. تسجيل الدخول والطلبات والأسعار والبيانات الحية تحتاج إلى اتصال؛ لا تُخزّن استجابات Firebase أو بيانات المستخدم في الذاكرة المؤقتة. يستخدم عامل الخدمة نفسه أيضًا لاستقبال إشعارات Firebase، بمسارات نسبية متوافقة مع مسار GitHub Pages `/Shipping-note/`.



## النشر



يؤدي الدفع إلى فرع `main` إلى تشغيل سير عمل GitHub Actions الموجود في `.github/workflows/static.yml` لنشر الملفات على GitHub Pages. نشر الموقع ثابت ومستقل عن Firebase.



## قواعد أمان Realtime Database



ملف `database.rules.json` هو مصدر القواعد المتوافق مع مسارات هذا التطبيق، ويشير إليه `firebase.json`. سير العمل `.github/workflows/deploy-firebase-rules.yml` ينشر **قواعد Realtime Database فقط** عند وصول تغيير ذي صلة إلى `main`، أو عند تشغيله يدوياً من GitHub Actions. لا ينشر هذا السير العمل الموقع ولا بيانات القاعدة.



قبل أن ينجح النشر، يجب إعداد Google Cloud Workload Identity Federation (WIF) وإنشاء حساب خدمة مخصص للنشر، ثم إضافة متغيري Actions التاليين من إعدادات المستودع → **Secrets and variables → Actions → Variables**: `GCP_WORKLOAD_IDENTITY_PROVIDER`، وقيمته مسار المزوّد الكامل مثل `projects/PROJECT_NUMBER/locations/global/workloadIdentityPools/github-actions/providers/github`؛ و`GCP_SERVICE_ACCOUNT`، وقيمته بريد حساب الخدمة مثل `firebase-rtdb-deployer@air-and-sea-freight-bill.iam.gserviceaccount.com`. يجب تقييد مزوّد OIDC إلى المستودع `Sindlibia/Shipping-note` (رقم المستودع `1492637368`، ورقم المالك `367829601`) وإلى الفرع `refs/heads/main` فقط. امنح حساب الخدمة دور **Firebase Realtime Database Admin** (`roles/firebasedatabase.admin`) على المشروع؛ هذا الدور يتضمن صلاحية قراءة/كتابة قاعدة RTDB وإدارة قواعدها، لذا ينبغي ألا يُمنح إلا لحساب النشر المقيّد. لا تضع مفتاح حساب خدمة أو `FIREBASE_TOKEN` في المستودع.



إذا لم تُهيأ WIF أو المتغيرات، فسيفشل سير النشر بأمان ولا يغيّر قواعد الإنتاج. قبل أول نشر عبر CLI، خذ نسخة احتياطية من القواعد الحالية وقارنها بـ`database.rules.json`، لأن نشر الملف يستبدل القواعد المنشورة بالكامل. اختبر القواعد على نسخة تجريبية/المحاكي أولاً متى أمكن، وابقِ تعديلات القواعد في المستودع حتى لا تُستبدل بتحديث لاحق. المراجع: [Firebase Realtime Database Security Rules](https://firebase.google.com/docs/database/security)، [إدارة ونشر Security Rules](https://firebase.google.com/docs/rules/manage-deploy)، [Firebase IAM permissions](https://firebase.google.com/docs/projects/iam/permissions)، و[Workload Identity Federation مع GitHub Actions](https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines).



تقصر القواعد الطلبات على صاحب الحساب عند القراءة باستعلام `uid`، وتسمح للإدارة بقراءة الطلبات كلها وتغيير حالتها، وتمنع العميل من تعديل طلب محفوظ بعد إنشائه. لهذا السبب يستخدم الموقع استعلام Firebase بحسب UID؛ لا تستبدل هذا الاستعلام بقراءة `/orders` كاملة من حساب العميل. صلاحية المدير تُمنح يدوياً بإضافة Boolean `true` إلى `/admins/{UID}` من وحدة Firebase أو عبر بيئة موثوقة؛ لا تسمح القواعد بتعديل `/admins` من المتصفح.



تنبيه: قواعد الأمان تتحقق من الصلاحية وأنواع/حدود الحقول، لكنها لا تعيد حساب الأسعار والعمولة والشحن من مصدر موثوق. إجمالي الطلب المحفوظ يأتي من المتصفح، لذلك لا تعتبره مبلغاً محصلاً أو نهائياً قبل مراجعة الإدارة؛ إذا أصبح هناك دفع إلكتروني فعلي فيلزم حساب الخادم والتحقق الموثوق من الأسعار.



## المصادقة وصلاحيات الإدارة



يدعم التطبيق تسجيل البريد الإلكتروني بكلمة مرور، أو رقم الهاتف برمز SMS لمرة واحدة مع reCAPTCHA. قبل إتاحة دخول الهاتف، فعّل مزوّد **Phone** في Firebase Authentication، واسمح بإرسال SMS إلى ليبيا في سياسة مناطق SMS، وأضف `sindlibia.github.io` إلى النطاقات المصرّح بها. قد تخضع رسائل SMS للحصص والرسوم وشروط خطة Firebase. مرجع Firebase: [تسجيل الدخول برقم الهاتف على الويب](https://firebase.google.com/docs/auth/web/phone-auth).



لا يوجد رمز مدير داخل الواجهة. لمنح حساب صلاحية الإدارة، أنشئ/تحقق من الحساب في Firebase Authentication، انسخ UID الخاص به، ثم أضف قيمة Boolean `true` في Realtime Database عند `/admins/{UID}`. يجب أن تفرض **Realtime Database Rules** الصلاحيات أيضاً؛ فإخفاء لوحة الإدارة في المتصفح وحده ليس حماية لعمليات الكتابة. نشر الموقع إلى GitHub Pages لا ينشر قواعد Firebase؛ قواعد Firebase لها سير Actions منفصل كما سبق.



إذا كان لديك حساب قديم دخل برقم الهاتف دون SMS، اربطه أولاً من «حسابي» ببريد وكلمة مرور أو برقم موثّق كي تبقى طلباته مرتبطة بالحساب نفسه قبل تسجيل الخروج. إذا كان رقم الهاتف مرتبطاً مسبقاً بحساب Firebase آخر، يلزم تسجيل الدخول بذلك الحساب بدلاً من إنشاء حساب مكرر.



## إشعار الطلبات عبر WhatsApp



عند تأكيد العميل للطلب يحفظ الموقع أولاً بيانات الطلب في `/orders` بحالة `pending_admin` (بانتظار تأكيد الإدارة). بعد نجاح الحفظ فقط يفتح محادثة `wa.me` برسالة عربية تتضمن رقم الطلب وبيانات العميل والمنتجات وروابطها وصورها إن توفرت واختيارات اللون/المقاس/الكمية والأسعار والشحن والإجمالي. تبقى السلة كما هي إذا فشل الحفظ. الرابط لا يرسل الرسالة بنفسه؛ يجب على العميل مراجعتها والضغط على «إرسال» داخل WhatsApp. لا يستخدم هذا المسار WhatsApp
