import { Suspense, lazy, useEffect, useState, type ReactNode } from "react";
import { api } from "../api";
import { API_BASE } from "../platform";
import { BrandLogo } from "../components/Brand";
import { Spinner } from "../components/ui";
import type { Catalog } from "../components/PlansShowcase";
import "./landing.css";

const PlansShowcase = lazy(() => import("../components/PlansShowcase").then((m) => ({ default: m.PlansShowcase })));
const base = import.meta.env.BASE_URL;

/**
 * The public front page on the web: hero, features, how it works, prices and contact. «تسجيل الدخول» opens the
 * real sign-in form (passed in by the login page) in a box over the page — a sheet from the bottom on phones.
 */
export function Landing({ loginForm, loginOpen, setLoginOpen }: { loginForm: ReactNode; loginOpen: boolean; setLoginOpen: (open: boolean) => void }) {
  const [menu, setMenu] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [plans, setPlans] = useState<Catalog | null>(null);
  const [plansError, setPlansError] = useState<string | null>(null);

  useEffect(() => {
    api<Catalog>("/api/public/plans").then(setPlans, (e) => setPlansError(e.message));
    const onScroll = () => setScrolled(window.scrollY > 8);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  useEffect(() => {
    if (!loginOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setLoginOpen(false);
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [loginOpen, setLoginOpen]);

  const freePlan = plans?.plans.find((p) => p.free) ?? null;
  const startHref = freePlan ? `#/register?plan=${encodeURIComponent(freePlan.id)}` : "#/plans";
  // Section links scroll without touching the hash (the app's routes live there).
  const go = (id: string) => {
    setMenu(false);
    // After the phone menu has closed (it changes the page height), land on the section's start, just under the bar.
    setTimeout(() => {
      if (id === "top") return window.scrollTo({ top: 0, behavior: "smooth" });
      const el = document.getElementById(id);
      if (!el) return;
      const bar = (document.querySelector(".lp-nav .wrap") as HTMLElement | null)?.offsetHeight ?? 0;
      window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - bar + 1, behavior: "smooth" });
    }, 60);
  };
  const openLogin = () => {
    setMenu(false);
    setLoginOpen(true);
  };
  const faq: Array<{ q: string; a: ReactNode }> = [
    { q: "تطلبون كلمة مرور إنستقرام؟", a: "لا أبدًا. الربط من صفحة Meta الرسمية، وتقدر تفصل الحساب متى ما تبغى." },
    { q: "أحتاج بطاقة عشان أبدأ؟", a: `لا. الباقة المجانية تبدأ بدون دفع وبدون بطاقة${freePlan?.limits.monthly_messages ? `، وفيها ${freePlan.limits.monthly_messages.toLocaleString("en-US")} رسالة شهريًا` : ""}.` },
    { q: "حسابي عادي، يشتغل؟", a: "لازم يكون الحساب احترافي (أعمال أو صانع محتوى). التحويل مجاني من إعدادات إنستقرام." },
    { q: "وش الفرق بين الباقات؟", a: <>عدد الأتمتة والرسائل، والمزايا مثل المتجر والجدولة. <a href="#prices" onClick={(e) => { e.preventDefault(); go("prices"); }}>قارن الباقات</a>، أو اضغط «ساعدني أختار» ونرشّح لك المناسبة.</> },
    { q: "ينخصم مني كل شهر تلقائيًا؟", a: "لا. ما فيه تجديد تلقائي ولا خصم متكرر من بطاقتك. إذا انتهى اشتراكك، أنت اللي تجدده." },
    { q: "أقدر أسترجع فلوسي؟", a: <>إيه، خلال 3 أيام من الدفع إذا ما أرسل شيّك أي رد تلقائي من حسابك بعد الدفع. التفاصيل في <a href={`${API_BASE || ""}/refund`} target="_blank" rel="noopener">سياسة الاسترجاع</a>.</> },
  ];
  const links: Array<[string, string]> = [["top", "الرئيسية"], ["features", "المميزات"], ["how", "كيف يعمل"], ["prices", "الأسعار"], ["contact", "الأسئلة"]];

  return (
    <div className="lp" dir="rtl">
      <div className="glow1" />
      <div className="glow2" />

      <header className={`lp-nav ${scrolled ? "scrolled" : ""}`}>
        <div className="wrap">
          <a href="#/" className="logo" onClick={(e) => { e.preventDefault(); go("top"); }} aria-label="شيّك Shayyek"><BrandLogo className="h-11" /></a>
          <nav className="links">
            {links.map(([id, label], i) => <a key={id} href={`#${id}`} className={i === 0 ? "on" : ""} onClick={(e) => { e.preventDefault(); go(id); }}>{label}</a>)}
          </nav>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div className="acts">
              <button type="button" className="lp-btn lp-btn-out" onClick={openLogin}>تسجيل الدخول</button>
              <a href={startHref} className="lp-btn lp-btn-grad">جرّب مجانًا</a>
            </div>
            <button type="button" className="lp-burger" aria-label="القائمة" aria-expanded={menu} onClick={() => setMenu((v) => !v)}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">{menu ? <path d="M6 6l12 12M18 6 6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}</svg>
            </button>
          </div>
        </div>
        <div className={`lp-menu ${menu ? "open" : ""}`}>
          {links.map(([id, label]) => <a key={id} href={`#${id}`} onClick={(e) => { e.preventDefault(); go(id); }}>{label}</a>)}
          <div className="acts-m" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 12 }}>
            <button type="button" className="lp-btn lp-btn-out" onClick={openLogin}>تسجيل الدخول</button>
            <a href={startHref} className="lp-btn lp-btn-grad">جرّب مجانًا</a>
          </div>
        </div>
      </header>

      {/* ---------- hero ---------- */}
      <MobileHero startHref={startHref} openLogin={openLogin} />
      <section className="wrap lp-hero">
        <div className="lp-copy">
          <span className="lp-badge"><i />ربط رسمي عبر Meta</span>
          <h1>حسابك يرد بنفسه<br />على <span className="lp-grad-text">كل تعليق</span> ورسالة</h1>
          <p className="lead">شيّك يرد على تعليقات وستوري إنستقرام تلقائيًا ويرسل الرابط في الخاص خلال ثوانٍ، ويسوي لك سحوبات عادلة، ويوريك بالأرقام وش يجيب مبيعات — بالعربي وبدون تعقيد.</p>
          <div className="lp-ctas">
            <a href={startHref} className="lp-btn lp-btn-grad">ابدأ الآن مجانًا</a>
            <button type="button" className="lp-btn lp-btn-out" onClick={openLogin}>تسجيل الدخول</button>
          </div>
          <div className="lp-feats">
            <div><i style={{ background: "#f3edff" }}>💬</i><b>ردود تلقائية</b><span>تعليقات وستوري</span></div>
            <div><i style={{ background: "#fff1f5" }}>🎉</i><b>سحوبات عادلة</b><span>فائز عشوائي بفيديو</span></div>
            <div><i style={{ background: "#fff5eb" }}>📊</i><b>تحليلات</b><span>مبيعات كل منشور</span></div>
          </div>
          <div className="lp-trust"><span>باقة مجانية</span><span>بدون كلمة مرور إنستقرام</span><span>مدى · Apple Pay</span></div>
        </div>
        <HeroPicture />
      </section>

      {/* ---------- features ---------- */}
      <section id="features" className="lp-sec alt">
        <div className="wrap">
          <div className="lp-head">
            <span className="k">المميزات</span>
            <h2>كل اللي تحتاجه عشان <span className="lp-grad-text">ما يضيع ولا عميل</span></h2>
            <p>أدوات بسيطة تشتغل عنك على مدار الساعة، وتعطيك أرقام واضحة.</p>
          </div>
          <div className="lp-grid">
            {FEATURES.map((f) => (
              <div key={f.t} className="lp-card"><i style={{ background: f.bg }}>{f.i}</i><h3>{f.t}</h3><p>{f.d}</p></div>
            ))}
          </div>
        </div>
      </section>

      {/* ---------- how it works ---------- */}
      <section id="how" className="lp-sec">
        <div className="wrap">
          <div className="lp-head">
            <span className="k">كيف يعمل</span>
            <h2>ثلاث خطوات <span className="lp-grad-text">وتبدأ</span></h2>
            <p>ما تحتاج خبرة تقنية — كل شي بالعربي ومن جوالك أو كمبيوترك.</p>
          </div>
          <div className="lp-steps">
            {STEPS.map((s, i) => (
              <div key={s.t} className="lp-step"><span className="n">{i + 1}</span><h3>{s.t}</h3><p>{s.d}</p></div>
            ))}
          </div>
        </div>
      </section>

      {/* ---------- prices ---------- */}
      <section id="prices" className="lp-sec alt">
        <div className="wrap">
          <div className="lp-head">
            <span className="k">الأسعار</span>
            <h2>اختر الباقة <span className="lp-grad-text">المناسبة لك</span></h2>
            <p>ابدأ بالباقة المجانية، ورقِّ باقتك لما يكبر تفاعلك.</p>
          </div>
          {plansError ? <p style={{ textAlign: "center", color: "#dc2626" }}>{plansError}</p> : !plans ? <Spinner /> : (
            <Suspense fallback={<Spinner />}>
              <PlansShowcase catalog={plans} startPlanId={freePlan?.id ?? null} onCardPay={(id) => { location.hash = `#/register?plan=${encodeURIComponent(id)}`; }} />
            </Suspense>
          )}
        </div>
      </section>

      {/* ---------- contact ---------- */}
      <section id="contact" className="lp-sec">
        <div className="wrap">
          <div className="lp-head">
            <span className="k">الأسئلة</span>
            <h2>عندك سؤال؟ <span className="lp-grad-text">حنا هنا</span></h2>
            <p>ردّنا سريع، وبالعربي.</p>
          </div>
          <div className="lp-faq">
            {faq.map((f, i) => (
              <details key={f.q} name="lp-faq" open={i === 0}>
                <summary>{f.q}</summary>
                <p>{f.a}</p>
              </details>
            ))}
          </div>
          <p className="lp-ask">ما لقيت جوابك؟ راسلنا: <a href="mailto:support@shayyek.sa" dir="ltr">support@shayyek.sa</a></p>
          <div className="lp-cta" style={{ marginTop: 50 }}>
            <h2>جاهز تخلي حسابك يرد بنفسه؟</h2>
            <p>ابدأ مجانًا الحين، وبدون بطاقة.</p>
            <div className="row">
              <a href={startHref} className="lp-btn">ابدأ الآن مجانًا</a>
              <button type="button" className="lp-btn ghost" onClick={openLogin}>تسجيل الدخول</button>
            </div>
          </div>
        </div>
      </section>

      <footer className="lp-foot">
        <div className="social">
          <span>تابعنا</span>
          <a href="https://instagram.com/shayyek.sa" target="_blank" rel="noopener" aria-label="إنستقرام @shayyek.sa">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"><rect x="3" y="3" width="18" height="18" rx="5" /><circle cx="12" cy="12" r="4" /><circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none" /></svg>
          </a>
          <a href="https://www.tiktok.com/@shayyek.sa" target="_blank" rel="noopener" aria-label="تيك توك @shayyek.sa">
            <svg viewBox="0 0 24 24" fill="currentColor"><path d="M16.6 3c.4 2.3 1.9 3.8 4.2 4v3.1a7.6 7.6 0 0 1-4.1-1.3v6.4A5.8 5.8 0 1 1 10.9 9.4v3.2a2.7 2.7 0 1 0 2.6 2.7V3h3.1z" /></svg>
          </a>
          <b dir="ltr">@shayyek.sa</b>
        </div>
        <a href={`${API_BASE || ""}/privacy`} target="_blank" rel="noopener">الخصوصية</a>·
        <a href={`${API_BASE || ""}/terms`} target="_blank" rel="noopener">الشروط</a>·
        <a href={`${API_BASE || ""}/refund`} target="_blank" rel="noopener">الاسترجاع</a>
        <div style={{ marginTop: 8 }}>© شيّك · shayyek.sa</div>
      </footer>

      {loginOpen && (
        <div className="lp-modal" role="dialog" aria-modal="true" aria-label="تسجيل الدخول" onClick={() => setLoginOpen(false)}>
          <div className="box" onClick={(e) => e.stopPropagation()}>
            <div className="grab" />
            <button type="button" className="x" aria-label="إغلاق" onClick={() => setLoginOpen(false)}>✕</button>
            {loginForm}
          </div>
        </div>
      )}
    </div>
  );
}

const FEATURES = [
  { i: "💬", bg: "#f3edff", t: "ردود تلقائية", d: "رد علني على التعليق، ورسالة خاصة فيها الرابط أو الكود خلال ثوانٍ — على المنشورات والستوري والمنشن." },
  { i: "🎉", bg: "#fff1f5", t: "سحوبات عادلة", d: "اختيار فائز عشوائي من التعليقات بشروطك، مع فيديو للسحب تنشره لجمهورك." },
  { i: "📊", bg: "#fff5eb", t: "تحليلات وتتبّع الروابط", d: "كم واحد ضغط الرابط، وأي منشور جاب تفاعل ومبيعات." },
  { i: "📥", bg: "#eef4ff", t: "صندوق رسائل موحّد", d: "كل محادثات الخاص في مكان واحد، ترد منها بنفسك على الحالات الخاصة." },
  { i: "🗓️", bg: "#f3edff", t: "جدولة النشر", d: "جهّز منشوراتك وستورياتك وانشرها في الوقت اللي تختاره." },
  { i: "🛍️", bg: "#fff1f5", t: "تحليل المتجر", d: "اربط متجرك واعرف بالريال أي منشور جاب طلبات." },
  { i: "🔒", bg: "#ecfdf3", t: "رسمي وآمن", d: "الربط عبر Meta الرسمي — ما نطلب كلمة مرور إنستقرام أبدًا." },
];
const STEPS = [
  { t: "سجّل واربط حسابك", d: "أنشئ حسابك في شيّك، واربط حساب إنستقرام الاحترافي بضغطة عبر Meta الرسمي." },
  { t: "جهّز أتمتتك", d: "حدد كلمة التعليق، والرد العلني، والرسالة الخاصة مع الرابط أو الكود." },
  { t: "شيّك يرد عنك", d: "كل تعليق مطابق ينرد عليه فورًا، وأنت تتابع النتائج والمبيعات من لوحة التحكم." },
];

/** The comment on the post, the automatic public reply, a moving arrow, and the private message with the link. */
function Story({ short = false }: { short?: boolean }) {
  return (
    <>
      <span className="lp-sec-pill">على المنشور</span>
      <div className="lp-c1"><span className="u">ن</span><div><b dir="ltr">noura.sa</b> بكم؟ أبي الرابط 😍{!short && <small>الحين</small>}</div></div>
      <div className="lp-c2"><div><b dir="ltr">finjan.store</b> أرسلنا لك الرابط في الخاص 💌{!short && <small>رد تلقائي</small>}</div></div>
      <div className="lp-arrow"><span className="ball">⬇</span><b>ويوصلها في الخاص</b></div>
      <div className="me">{short ? "" : "أهلين نورة 👋 "}هذا رابط المنتج وكود خصمك <b>FINJAN10</b><div className="linkbtn">🛍️ افتح الرابط</div></div>
    </>
  );
}

/** Phones: one coloured card with the title and buttons, and a phone that turns between the conversation and the analytics. */
function MobileHero({ startHref, openLogin }: { startHref: string; openLogin: () => void }) {
  return (
    <section className="lp-mhero">
      <div className="card">
        <span className="pill"><i />ربط رسمي عبر Meta</span>
        <h1>حسابك يرد بنفسه على <span>كل تعليق</span> ورسالة</h1>
        <p>ردود تلقائية بالعربي، الرابط في الخاص خلال ثوانٍ، وسحوبات عادلة.</p>
        <div className="ctas"><a href={startHref} className="a">ابدأ مجانًا</a><button type="button" className="b" onClick={openLogin}>تسجيل الدخول</button></div>
        <div className="stage" aria-hidden="true"><div className="flip">
          <div className="peek face"><div className="scr">
            <div className="island" />
            <div className="top"><div className="lp-av"><svg viewBox="0 0 24 24" fill="none" stroke="#fff6ea" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 9h12v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z" /><path d="M16 10h1.5a2.5 2.5 0 0 1 0 5H16" /><path d="M8 3c0 1.2 1 1.2 1 2.4M12 3c0 1.2 1 1.2 1 2.4" /></svg></div><div><b>فنجان</b> <small dir="ltr">@finjan.store</small></div></div>
            <div className="lp-chat"><Story short /></div>
          </div></div>
          <div className="peek face back"><div className="scr">
            <div className="island" />
            <div className="top"><div className="lp-av an">📊</div><div><b>التحليلات</b> <small>اليوم</small></div></div>
            <div className="an">
              <div className="k3"><div><b className="lp-grad-text">1,284</b><span>رد تلقائي</span></div><div><b>312</b><span>ضغطة رابط</span></div><div><b>4,350</b><span>مبيعات ر.س</span></div></div>
              <div className="bars">{[38, 55, 46, 72, 64, 88, 100].map((h, i) => <i key={i} style={{ height: `${h}%` }} />)}</div>
              <div className="best">🏆 أفضل منشور: «عرض اليوم ☕» · 128 طلب</div>
            </div>
          </div></div>
        </div></div>
      </div>
      <div className="tabs" aria-hidden="true"><span className="t1">💬 المحادثة</span><span className="t2">📊 التحليلات</span></div>
      <div className="stats">
        <div><b className="lp-grad-text">ثوانٍ</b><span>وقت الرد</span></div>
        <div><b>24/7</b><span>شغّال دايم</span></div>
        <div><b>مجاني</b><span>للبداية</span></div>
      </div>
    </section>
  );
}

/** The hero picture: the dashboard, a phone with a real-looking reply, and two small cards. Example data only. */
function HeroPicture() {
  return (
    <div className="lp-visual" aria-hidden="true">
      <div className="lp-blob" />
      <div className="lp-dash">
        <div>
          <div className="top"><b style={{ background: "#ff5f57" }} /><b style={{ background: "#febc2e" }} /><b style={{ background: "#28c840" }} /></div>
          <div className="main">
            <h4>📊 التحليلات · اليوم</h4>
            <div className="lp-kpis">
              <div className="lp-kpi"><b className="lp-grad-text">1,284</b><span>رد تلقائي</span></div>
              <div className="lp-kpi"><b>312</b><span>ضغطة رابط</span></div>
              <div className="lp-kpi"><b>4,350</b><span>مبيعات ر.س</span></div>
            </div>
            <div className="lp-chart">{[38, 55, 46, 72, 64, 88, 100].map((h, i) => <i key={i} style={{ height: `${h}%` }} />)}</div>
            <div className="lp-camp"><span>🎁 أتمتة «عرض الجمعة»</span><em>شغّالة</em></div>
          </div>
        </div>
        <div className="side"><i className="on" /><i /><i /><i /></div>
      </div>
      <div className="lp-phone"><div className="scr">
        <div className="island" />
        <div className="bar">
          <div className="lp-av"><svg viewBox="0 0 24 24" fill="none" stroke="#fff6ea" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 9h12v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z" /><path d="M16 10h1.5a2.5 2.5 0 0 1 0 5H16" /><path d="M8 3c0 1.2 1 1.2 1 2.4M12 3c0 1.2 1 1.2 1 2.4" /></svg></div>
          <div><b>فنجان</b><small><bdi dir="ltr">@finjan.store</bdi></small></div>
        </div>
        <div className="lp-chat"><Story /></div>
        <div className="input">اكتب رسالة…</div>
      </div></div>
      <div className="lp-float lp-f1"><div className="ic" style={{ background: "#ecfdf3" }}>✅</div><div><b>انرسل الرابط تلقائيًا</b><span>خلال ثوانٍ من التعليق</span></div></div>
      <div className="lp-float lp-f2"><div className="ic" style={{ background: "#fff1f5" }}>🎉</div><div><b>الفائز في السحب: <bdi dir="ltr">@noura.sa</bdi></b><span>من بين 2,140 تعليق · عشوائي وعادل</span></div></div>
      <div className="lp-tile"><img src={`${base}brand/mark.svg`} alt="" /></div>
    </div>
  );
}
