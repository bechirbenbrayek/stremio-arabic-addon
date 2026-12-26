# إضافة Stremio للأفلام والمسلسلات العربية

إضافة Stremio بسيطة وسريعة مخدومة بـ Node.js + Express ومنشورة على Vercel.

## كيفاش تركّب الإضافة في Stremio
1. افتح الرابط المباشر متاع الإضافة (من Vercel) وانقر على زر **Install in Stremio**.
2. وإلا افتح **Stremio** ← **Addons** ← ألصق رابط `https://<your-app>.vercel.app/manifest.json` في خانة البحث.
3. انقر على **Install**.

## كيفاش تزيد موقع جديد بعدين
عندك طريقتين:

### الطريقة 1: تعدّل `config/sources.json` في GitHub
زيد عنصر جديد داخل `sources`:
```json
{
  "sources": [
    {
      "name": "Site Name",
      "baseUrl": "https://example.com",
      "moviesPath": "/movies",
      "seriesPath": "/series",
      "searchPatterns": ["/?s={q}", "/search?q={q}"],
      "movieSelector": "",
      "seriesSelector": ""
    }
  ]
}
```
بعد ما تعمل `commit` و `push` على GitHub، Vercel يعاود يعمل Deploy أوتوماتيكياً.

### الطريقة 2: من لوحة Vercel مباشرة (`SOURCES_JSON`)
ادخل لـ Vercel ← مشروعك ← **Settings** ← **Environment Variables** ← زيد متغير اسمو `SOURCES_JSON` وحط فيه نفس JSON متاع `config/sources.json`، بعدين اعمل **Redeploy**.
إذا `SOURCES_JSON` موجود، هو ياخذ الأولوية على الملف `config/sources.json`.

### إضافة Eishq (مسلسلات تركية مدبلجة)
الإضافة توفر كتالوج واحد من Eishq: `eishq_series_dubbed` (مسلسلات تركية مدبلجة فقط — بدون مترجم). الأهلية محكومة بـ `config/eishq-dubbed-allowlist.json` (103 منشورات مُتحقق منها حسب تصنيف «مسلسلات تركية مدبلجة»، مجمعة في 85 سلسلة). لتحديث القائمة: أعد التحقق من تصنيف كل صفحة مسلسل بنفس الطريقة الموثقة في الملف، ولا تضف أي Slug بالاعتماد على عنوان الصفحة أو وسم الموسم وحده. التشغيل (streams) مؤجل عمداً لهذه المرحلة: الكتالوج والبيانات فقط. موسم كل منشور يُحسم من الـ allowlist (`season`)؛ تبويبات AJAX ذات ترقيم مخالف تُتخطى مع تحذير تشخيصي منظم (`[eishq] mismatched dubbed tab skipped` ويتضمن slug والموسم المعتمد ووسم التبويب والترقيم المكتشف) بدل إسناد حلقاتها لموسم آخر.

## الروابط المتوفرة
- `/` — صفحة الترحيب وزر التثبيت
- `/health` — فحص حالة الإضافة
- `/manifest.json` — ملف التعريف متاع Stremio
- `/catalog/:type/:id.json` — الكتالوج (مع دعم `?search=` و `?skip=`)
- `/meta/:type/:id.json` — تفاصيل الفيلم/المسلسل والحلقات
- `/stream/:type/:id.json` — روابط التشغيل

## الكتالوجات

- `src0_movies` / `src0_series` — أفلام/مسلسلات تونسية (TunFlix، فلتر تونسي صارم + استثناءات موثقة)
- `arabic_movies` / `arabic_series` — أفلام/مسلسلات عربية أصلية من نفس خلاصة TunFlix (بدون المحتوى التونسي)
- `eishq_series_dubbed` — مسلسلات تركية مدبلجة بالعربية (Eishq، بيانات وصفية فقط — بدون تشغيل حالياً)
- `krmzi_series_subtitled` — مسلسلات تركية مترجمة بالعربية (Krmzi، بيانات وصفية فقط — بدون تشغيل حالياً)
