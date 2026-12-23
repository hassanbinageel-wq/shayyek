import { api } from "../api";
import { APP_VERSION, isNative, openExternal } from "../platform";
import { Alert, Card, PageHeader, Spinner, useAsync } from "../components/ui";

/** Where a customer gets the Android app, or learns they are already on the latest. */
export function DownloadPage() {
  const { data, loading } = useAsync(() => api("/api/app/version"), []);
  if (loading || !data) return <Spinner />;
  const newer = isNative && data.version && data.version !== APP_VERSION;
  return (
    <div className="space-y-4">
      <PageHeader title="تنزيل التطبيق" subtitle="تطبيق شيّك لأندرويد" />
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
      {data.apk_url && !newer && (
        <Card title={`أحدث إصدار: ${data.version}`}>
          <button className="btn btn-primary w-full" onClick={() => openExternal(data.apk_url)}>⬇️ تنزيل تطبيق أندرويد</button>
        </Card>
      )}
    </div>
  );
}
