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
<svg width="56" height="58" viewBox="0 0 256 258" aria-hidden="true"><defs><linearGradient id="wag" x1="50%" x2="50%" y1="100%" y2="0%"><stop offset="0%" stop-color="#1FAF38"/><stop offset="100%" stop-color="#60D669"/></linearGradient><linearGradient id="waw" x1="50%" x2="50%" y1="100%" y2="0%"><stop offset="0%" stop-color="#F9F9F9"/><stop offset="100%" stop-color="#FFF"/></linearGradient></defs><path fill="url(#wag)" d="M5.463 127.456c-.006 21.677 5.658 42.843 16.428 61.499L4.433 252.697l65.232-17.104a123 123 0 0 0 58.8 14.97h.054c67.815 0 123.018-55.183 123.047-123.01c.013-32.867-12.775-63.773-36.009-87.025c-23.23-23.25-54.125-36.061-87.043-36.076c-67.823 0-123.022 55.18-123.05 123.004"/><path fill="url(#waw)" d="M1.07 127.416c-.007 22.457 5.86 44.38 17.014 63.704L0 257.147l67.571-17.717c18.618 10.151 39.58 15.503 60.91 15.511h.055c70.248 0 127.434-57.168 127.464-127.423c.012-34.048-13.236-66.065-37.3-90.15C194.633 13.286 162.633.014 128.536 0C58.276 0 1.099 57.16 1.071 127.416m40.24 60.376l-2.523-4.005c-10.606-16.864-16.204-36.352-16.196-56.363C22.614 69.029 70.138 21.52 128.576 21.52c28.3.012 54.896 11.044 74.9 31.06c20.003 20.018 31.01 46.628 31.003 74.93c-.026 58.395-47.551 105.91-105.943 105.91h-.042c-19.013-.01-37.66-5.116-53.922-14.765l-3.87-2.295l-40.098 10.513z"/><path fill="#FFF" d="M96.678 74.148c-2.386-5.303-4.897-5.41-7.166-5.503c-1.858-.08-3.982-.074-6.104-.074c-2.124 0-5.575.799-8.492 3.984c-2.92 3.188-11.148 10.892-11.148 26.561s11.413 30.813 13.004 32.94c1.593 2.123 22.033 35.307 54.405 48.073c26.904 10.609 32.379 8.499 38.218 7.967c5.84-.53 18.844-7.702 21.497-15.139c2.655-7.436 2.655-13.81 1.859-15.142c-.796-1.327-2.92-2.124-6.105-3.716s-18.844-9.298-21.763-10.361c-2.92-1.062-5.043-1.592-7.167 1.597c-2.124 3.184-8.223 10.356-10.082 12.48c-1.857 2.129-3.716 2.394-6.9.801c-3.187-1.598-13.444-4.957-25.613-15.806c-9.468-8.442-15.86-18.867-17.718-22.056c-1.858-3.184-.199-4.91 1.398-6.497c1.431-1.427 3.186-3.719 4.78-5.578c1.588-1.86 2.118-3.187 3.18-5.311c1.063-2.126.531-3.986-.264-5.579c-.798-1.593-6.987-17.343-9.819-23.64"/></svg>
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
