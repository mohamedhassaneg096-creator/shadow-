import { Monitor } from 'lucide-react';

interface BrowserNoticeProps {
  activeTab: 'tools' | 'brains' | 'settings';
}

const TAB_NOTICES: Record<BrowserNoticeProps['activeTab'], { title: string; body: string }> = {
  tools: {
    title: 'الفحص يعمل داخل البرنامج المثبت فقط',
    body: 'أنت تعرض حالياً واجهة المعاينة عبر المتصفح. للوصول إلى مسارات النظام، فحص الأدوات المثبتة، قراءة مواصفات المعالج والذاكرة وبطاقة الرسوميات، وحفظ الإعدادات محلياً، يرجى تشغيل نسخة سطح المكتب المثبتة من VideoStudio على نظام Windows.',
  },
  brains: {
    title: 'إدارة العقول وخادم MCP تعمل داخل البرنامج المثبت فقط',
    body: 'تشفير مفاتيح الـ API على الجهاز، اختبار الاتصال المباشر بالنماذج، وتشغيل خادم MCP المحلي على 127.0.0.1 متاح داخل نسخة سطح المكتب المثبتة من VideoStudio على نظام Windows.',
  },
  settings: {
    title: 'إعدادات العتاد والتحديثات تعمل داخل البرنامج المثبت فقط',
    body: 'قراءة مواصفات المعالج والذاكرة وكارت الشاشة والتحكم في حدود الاستهلاك ونظام التحديث الجزئي من GitHub تعمل داخل نسخة سطح المكتب المثبتة على Windows فقط. يمكنك استخدام تبويب «إنتاج الفيديوهات» هنا في المعاينة.',
  },
};

export function BrowserNotice({ activeTab }: BrowserNoticeProps) {
  const copy = TAB_NOTICES[activeTab];
  return (
    <div className="max-w-3xl mx-auto mt-12">
      <div className="rounded-xl border border-slate-800 bg-[#111827] p-8 text-center space-y-4">
        <div className="w-12 h-12 rounded-xl bg-slate-800/80 border border-slate-700/70 flex items-center justify-center mx-auto text-blue-400">
          <Monitor className="w-6 h-6" />
        </div>
        <h2 className="text-xl font-semibold text-slate-100">{copy.title}</h2>
        <p className="text-sm text-slate-400 leading-relaxed max-w-xl mx-auto">{copy.body}</p>
      </div>
    </div>
  );
}
