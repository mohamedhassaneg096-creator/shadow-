import { Monitor } from 'lucide-react';

export function BrowserNotice() {
  return (
    <div className="max-w-3xl mx-auto mt-12">
      <div className="rounded-xl border border-slate-800 bg-[#111827] p-8 text-center space-y-4">
        <div className="w-12 h-12 rounded-xl bg-slate-800/80 border border-slate-700/70 flex items-center justify-center mx-auto text-blue-400">
          <Monitor className="w-6 h-6" />
        </div>
        <h2 className="text-xl font-semibold text-slate-100">
          الفحص يعمل داخل البرنامج المثبت فقط
        </h2>
        <p className="text-sm text-slate-400 leading-relaxed max-w-xl mx-auto">
          أنت تعرض حالياً واجهة المعاينة عبر المتصفح. للوصول إلى مسارات النظام، فحص الأدوات
          المثبتة، قراءة مواصفات المعالج والذاكرة وبطاقة الرسوميات، وحفظ الإعدادات محلياً،
          يرجى تشغيل نسخة سطح المكتب المثبتة من VideoStudio على نظام Windows.
        </p>
      </div>
    </div>
  );
}
