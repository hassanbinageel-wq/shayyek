import type { ConnectWhy } from "../../shared/connectback";
import { Alert } from "./ui";

const PERSONAL = <>أكثر سبب شائع: حساب إنستقرام <b>شخصي</b> — حوّله إلى «احترافي» (الإعدادات ← نوع الحساب والأدوات ← التبديل إلى حساب احترافي) ثم أعد المحاولة.</>;

/** Why the last attempt didn't finish. With an account already connected it isn't a failure to fix: it still works. */
export function ConnectFailed({ why, account, username }: { why: ConnectWhy | null; /** The one they tried to connect. */ account: string | null; username: string | null }) {
  const reason =
    why === "owned" && account ? (
      <>
        حساب <b dir="ltr">@{account}</b> مربوط الحين بحساب ثاني في شيّك. إذا كان لك: ادخل حساب شيّك الثاني واضغط «فصل» من «الربط»، ثم ارجع اربطه هنا.
        <br />
        وإذا كنت تقصد حساب إنستقرام غيره: اطلع من <b dir="ltr">@{account}</b> في إنستقرام، وادخل بالحساب الصحيح ثم اضغط «ربط».
      </>
    )
    : why === "owned" ? <>هذا الحساب مربوط الحين بحساب ثاني في شيّك. إذا كان حسابك: ادخله واضغط «فصل» من «الربط»، ثم ارجع اربطه هنا. وإذا ما تقدر، راسل الدعم.</>
    : why === "locked" ? <>اشتراكك مربوط بحساب إنستقرام ثاني. أرسلنا طلب التغيير للإدارة، وبنبلغك أول ما يتوافق عليه.</>
    : why === "expired" ? <>رابط الربط انتهى أو انفتح مرتين — اضغط «ربط» وجرّب من جديد.</>
    : why === "canceled" ? <>انلغى الربط أو ما انعطت الصلاحيات. لو ما ألغيته بنفسك: {PERSONAL}</>
    : why === "meta" ? PERSONAL
    : <>جرّب مرة ثانية، وإذا تكرر راسل الدعم.</>;
  // The others are about another account, or not about Instagram: always said.
  if (username && (why === "expired" || why === "canceled" || why === "meta"))
    return <Alert tone="good">حسابك <b dir="ltr">@{username}</b> متصل ✅ آخر محاولة ربط ما اكتملت، بس ما أثرت عليه.</Alert>;
  return <Alert tone="bad">لم يكتمل الربط. {reason}</Alert>;
}
