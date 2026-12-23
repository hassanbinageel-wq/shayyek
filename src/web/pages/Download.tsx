import { api } from "../api";
import { APP_VERSION, isNative, openExternal } from "../platform";
import { Alert, Card, PageHeader, Spinner, useAsync } from "../components/ui";
import { me } from "../lib/me";

export function DownloadPage() {
  const { data, loading } = useAsync(() => api("/api/app/version"), []);
  if (loading || !data) return <Spinner />;
  const newer = isNative && data.version && data.version !== APP_VERSION;
  return (
    <div className="space-y-4">
      <PageHeader title="تنزيل التطبيق" subtitle="تطبيق أندرويد، أو نسخة الويب على الشاشة الرئيسية" />
      {isNative ? (
        newer ? (
          <Card>
            <div className="space-y-3 text-center">
              <div className="text-4xl" aria-hidden>🆕</div>
              <div className="font-display text-lg font-extrabold">فيه نسخة جديدة من شيّك</div>
              <p className="muted text-sm">نسختك {APP_VERSION} ← الجديدة {data.version}. تنثبت فوق القديمة وما تخسر شي من إعداداتك.</p>
              {data.apk_url && <button className="btn btn-primary w-full" onClick={() => openExternal(data.apk_url)}>⬇️ حدّث التطبيق الحين</button>}
            </div>
          </Card>
        ) : (
          <Alert tone="good">✅ تطبيقك على آخر نسخة ({APP_VERSION}).</Alert>
        )
      ) : (
        <Alert tone="good">✅ أنت تستخدم الموقع — دايم على آخر نسخة تلقائيًا، ما يحتاج تنزّل شي.</Alert>
      )}
      <Card title={`أحدث إصدار: ${data.version}`}>
        <div className="space-y-3 text-sm">
          {data.apk_url ? (
            <button className="btn btn-primary w-full" onClick={() => openExternal(data.apk_url)}>⬇️ تنزيل تطبيق أندرويد</button>
          ) : null}
          <ol className="list-inside list-decimal space-y-1">
            <li>اضغط الزر ونزّل الملف.</li>
            <li>إذا سألك الجوال، اسمح بتثبيت التطبيقات من هذا المصدر.</li>
            <li>التحديث ينثبت فوق النسخة الحالية وما تخسر شي من إعداداتك.</li>
          </ol>
          {/* Release details are for the service owner (the repository is private). */}
          {me.is_owner && (
            <div className="space-y-2 border-t border-[var(--border)] pt-3">
              {data.releases_url ? (
                <button className="btn btn-ghost w-full" onClick={() => openExternal(data.releases_url)}>صفحة الإصدارات على GitHub (SHA-256 وملاحظات التغييرات)</button>
              ) : (
                <Alert tone="warn">لم يُضبط رابط الإصدارات على الخادم (RELEASES_URL).</Alert>
              )}
              <p className="muted text-xs">للمالك فقط: المستودع خاص، وتنزيل ملف الإصدار من GitHub يتطلب حساب GitHub مخوّل. لا نضع أي Token داخل الرابط.</p>
            </div>
          )}
        </div>
      </Card>
      <Card title="تثبيت نسخة الويب (PWA)">
        <p className="text-sm">افتح لوحة التحكم في Chrome أو Safari ثم اختر «إضافة إلى الشاشة الرئيسية» / «تثبيت التطبيق».</p>
      </Card>
      <p className="muted text-xs">نسخة iOS غير متاحة للتثبيت العام ضمن التوزيع المجاني؛ استخدم PWA على iPhone.</p>
    </div>
  );
}
