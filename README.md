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

## الروابط المتوفرة
- `/` — صفحة الترحيب وزر التثبيت
- `/health` — فحص حالة الإضافة
- `/manifest.json` — ملف التعريف متاع Stremio
- `/catalog/:type/:id.json` — الكتالوج (مع دعم `?search=` و `?skip=`)
- `/meta/:type/:id.json` — تفاصيل الفيلم/المسلسل والحلقات
- `/stream/:type/:id.json` — روابط التشغيل
