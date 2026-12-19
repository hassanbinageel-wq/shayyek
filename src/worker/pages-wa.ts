import { esc } from "./pages";

/**
 * The page that runs Meta's Embedded Signup for WhatsApp. It is a page of its own (not the app) so that only this page
 * loads Facebook's JavaScript SDK, under a CSP made for it (a nonce for our one script, Facebook for the SDK and popup).
 * The one-time `state` ties the result to the customer who opened it; the code is sent straight to our server, which
 * finishes the connection with Meta (server to server).
 */
export function waSignupCsp(nonce: string): string {
  return [
    "default-src 'none'",
    `script-src 'nonce-${nonce}' https://connect.facebook.net`,
    "connect-src 'self' https://*.facebook.com https://connect.facebook.net",
    "frame-src https://*.facebook.com",
    "img-src 'self' data: https:",
    "style-src 'unsafe-inline'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export function waSignupPage(o: { nonce: string; state: string; appId: string; configId: string; apiVersion: string; back: string }): string {
  const cfg = JSON.stringify({ state: o.state, appId: o.appId, configId: o.configId, v: o.apiVersion, back: o.back }).replace(/</g, "\\u003c");
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>ربط واتساب — شيّك</title>
<style>
*{box-sizing:border-box}
body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif;background:#f6f5fb;color:#17132b;display:grid;place-items:center;min-height:100vh;padding:16px;box-sizing:border-box}
.card{background:#fff;border:1px solid #e7e5ef;border-radius:22px;padding:28px;max-width:460px;width:100%;text-align:center;box-shadow:0 10px 30px rgba(23,19,43,.06)}
h1{font-size:1.35rem;margin:12px 0 6px}p{color:#5f5b73;line-height:1.7;margin:6px 0}
.btn{display:inline-flex;gap:8px;align-items:center;justify-content:center;border:0;border-radius:14px;padding:13px 22px;font-weight:800;font-size:1rem;background:#25D366;color:#fff;cursor:pointer;margin-top:14px;text-decoration:none}
.btn[disabled]{opacity:.6;cursor:wait}.ghost{background:#fff;color:#17132b;border:1.5px solid #e7e5ef}
.ok{color:#047857}.bad{color:#b91c1c}ul{text-align:right;color:#5f5b73;line-height:1.9;padding-inline-start:18px;margin:10px 0}
@media (prefers-color-scheme:dark){body{background:#0f0d18;color:#f3f1fa}.card{background:#17142a;border-color:#2b2740}p,ul{color:#b9b4cc}.ghost{background:#17142a;color:#f3f1fa;border-color:#2b2740}}
</style></head><body><main class="card">
<svg width="56" height="56" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="#25D366"/><path fill="#fff" d="M17.47 14.38c-.3-.15-1.75-.86-2.02-.96-.27-.1-.47-.15-.67.15-.2.3-.77.96-.94 1.16-.17.2-.35.22-.64.07-.3-.15-1.25-.46-2.38-1.47-.88-.79-1.47-1.76-1.65-2.05-.17-.3-.02-.46.13-.6.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.07-.15-.67-1.6-.92-2.2-.24-.58-.49-.5-.67-.5h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48s1.06 2.88 1.21 3.08c.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.7.63.71.23 1.36.2 1.87.12.57-.09 1.75-.72 2-1.41.25-.69.25-1.28.17-1.41-.07-.12-.27-.2-.57-.35M12.05 21.5h-.01a9.4 9.4 0 0 1-4.79-1.31l-.34-.2-3.56.93.95-3.47-.22-.36a9.4 9.4 0 0 1-1.44-5.02c0-5.2 4.23-9.43 9.44-9.43 2.52 0 4.89.98 6.67 2.77a9.37 9.37 0 0 1 2.76 6.67c0 5.2-4.24 9.43-9.44 9.43"/></svg>
<h1 id="t">ربط واتساب للأعمال</h1>
<div id="body">
<p>تسجّل دخول فيسبوك، وتختار (أو تنشئ) حساب واتساب للأعمال، وتضيف رقمك وتأكّده برسالة. الربط رسمي من Meta.</p>
<ul><li>الرقم لازم ما يكون مستخدم في تطبيق واتساب العادي أو تطبيق واتساب للأعمال.</li><li>تقدر تفصل الرقم أي وقت من «الربط».</li></ul>
<button id="go" class="btn" disabled>جارٍ التحميل…</button>
</div>
<p id="msg" role="status"></p>
<p><a class="btn ghost" href="${esc(o.back)}">العودة إلى شيّك</a></p>
</main>
<script nonce="${o.nonce}">
(function(){
var C=${cfg};var info=null,code=null,sent=false;
var go=document.getElementById('go'),msg=document.getElementById('msg'),t=document.getElementById('t'),body=document.getElementById('body');
function say(s,cls){msg.textContent=s;msg.className=cls||'';}
function finish(){
  if(sent||!code)return;
  if(!info){setTimeout(function(){if(!sent&&code){finishNow();}},4000);return;}
  finishNow();
}
function finishNow(){
  if(sent)return;sent=true;say('جارٍ إكمال الربط مع Meta…');
  fetch('/wa/signup/complete',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({state:C.state,code:code,waba_id:info&&info.waba_id||'',phone_number_id:info&&info.phone_number_id||'',business_id:info&&info.business_id||null,event:info&&info.event||''})})
  .then(function(r){return r.json().then(function(j){return{ok:r.ok,j:j};});})
  .then(function(x){if(x.ok){t.textContent='✅ تم ربط واتساب';body.innerHTML='';say('تم ربط الرقم '+(x.j.display_phone||'')+' بنجاح. ارجع لشيّك وأنشئ أول أتمتة واتساب.','ok');}else{sent=false;say((x.j&&x.j.error&&x.j.error.message)||'تعذّر إكمال الربط — حاول مرة ثانية.','bad');}})
  .catch(function(){sent=false;say('تعذّر الاتصال بالخادم — حاول مرة ثانية.','bad');});
}
window.addEventListener('message',function(e){
  if(!/(^|\\.)facebook\\.com$/.test(new URL(e.origin).hostname))return;
  var d;try{d=typeof e.data==='string'?JSON.parse(e.data):e.data;}catch(_){return;}
  if(!d||d.type!=='WA_EMBEDDED_SIGNUP')return;
  if(d.event==='CANCEL'){say('ما كمّلت الخطوات في نافذة Meta. تقدر تبدأ من جديد.','bad');return;}
  if(d.event==='ERROR'){say('Meta أظهرت خطأ: '+((d.data&&d.data.error_message)||'')+'','bad');return;}
  if(d.data&&d.data.phone_number_id&&d.data.waba_id){info={waba_id:String(d.data.waba_id),phone_number_id:String(d.data.phone_number_id),business_id:d.data.business_id?String(d.data.business_id):null,event:String(d.event||'')};finish();}
});
window.fbAsyncInit=function(){
  FB.init({appId:C.appId,autoLogAppEvents:true,xfbml:false,version:C.v});
  go.disabled=false;go.textContent='ابدأ ربط واتساب';
  go.onclick=function(){
    say('');
    FB.login(function(r){
      if(r&&r.authResponse&&r.authResponse.code){code=r.authResponse.code;finish();}
      else if(!info){say('تم إلغاء الربط.','bad');}
    },{config_id:C.configId,response_type:'code',override_default_response_type:true,extras:{setup:{}}});
  };
};
var s=document.createElement('script');s.async=true;s.defer=true;s.crossOrigin='anonymous';s.src='https://connect.facebook.net/ar_AR/sdk.js';
s.onerror=function(){go.textContent='تعذّر تحميل نافذة Meta';say('افتح الصفحة في متصفح عادي (مو داخل تطبيق) وجرّب مرة ثانية.','bad');};
document.head.appendChild(s);
})();
</script></body></html>`;
}
