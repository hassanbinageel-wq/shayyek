import { labelAngle, labelLines, labelSize } from "../shared/wheelLabel";
import { esc } from "./pages";
import type { Prize } from "./services/wheel";

/**
 * «عجلة الحظ»: the page a person opens from the DM. It shows the wheel, asks the server to spin (the prize is drawn
 * there), turns the wheel to that prize and shows the code. One small script under a nonce; no outside resources.
 */
export function wheelCsp(nonce: string): string {
  return ["default-src 'none'", `script-src 'nonce-${nonce}'`, "connect-src 'self'", "img-src 'self' data:", "style-src 'unsafe-inline'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'"].join("; ");
}

/**
 * The wheel: slices in SVG, names as HTML text on top (Arabic in SVG text breaks apart in Android browsers once the
 * wheel turns). Slices and names sit in one disc that turns together.
 */
function wheelDisc(prizes: Prize[]): string {
  const n = prizes.length;
  const seg = (2 * Math.PI) / n;
  const R = 100;
  const paths: string[] = [];
  const labels: string[] = [];
  prizes.forEach((p, i) => {
    const a0 = i * seg - Math.PI / 2;
    const a1 = a0 + seg;
    const large = seg > Math.PI ? 1 : 0;
    paths.push(`<path d="M0 0 L${(R * Math.cos(a0)).toFixed(2)} ${(R * Math.sin(a0)).toFixed(2)} A${R} ${R} 0 ${large} 1 ${(R * Math.cos(a1)).toFixed(2)} ${(R * Math.sin(a1)).toFixed(2)} Z" fill="${esc(p.color)}" stroke="#fff" stroke-width="2"/>`);
    const am = a0 + seg / 2;
    // Along the radius, so a long name has the slice's whole length (two lines and smaller type when needed).
    // Before the spin every name reads upright on screen; once it stops, they turn again to read upright there.
    const deg = (((am * 180) / Math.PI) % 360 + 360) % 360;
    const up = labelAngle(am);
    const lines = labelLines(p.label);
    const left = (50 + 29.5 * Math.cos(am)).toFixed(2);
    const top = (50 + 29.5 * Math.sin(am)).toFixed(2);
    labels.push(`<span class="lbl" data-win="${deg.toFixed(1)}" style="left:${left}%;top:${top}%;font-size:calc(min(84vw,320px)*${(labelSize(lines) / 2).toFixed(4)});transform:translate(-50%,-50%) rotate(${up.toFixed(1)}deg)">${lines.map(esc).join("<br>")}</span>`);
  });
  return `<div id="wheel"><svg viewBox="-102 -102 204 204" width="100%" height="100%" aria-hidden="true">${paths.join("")}</svg>${labels.join("")}</div>`;
}

export function wheelPage(o: {
  nonce: string;
  token: string;
  store: string;
  title: string;
  prizes: Prize[];
  done: { index: number; label: string; code: string; won: boolean } | null;
  shopUrl: string | null;
  test?: boolean;
  validUntil?: string | null;
}): string {
  const cfg = JSON.stringify({ token: o.token, n: o.prizes.length, done: o.done, shop: o.shopUrl, test: !!o.test, valid: o.validUntil ?? null }).replace(/</g, "\\u003c");
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(o.title)} — ${esc(o.store)}</title>
<style>
*{box-sizing:border-box}
html,body{overflow-x:hidden}
body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif;background:radial-gradient(circle at 50% 0,#fde68a 0,#fff7ed 40%,#f6f5fb 75%);color:#17132b;min-height:100vh;display:grid;place-items:center;padding:16px}
main{width:100%;max-width:420px;text-align:center}
.store{font-weight:800;color:#3b1f6e;font-size:1rem}
h1{font-size:1.5rem;margin:6px 0 14px}
.wrap{position:relative;width:min(84vw,320px);aspect-ratio:1;margin:0 auto}
.ptr{position:absolute;top:-6px;left:50%;transform:translateX(-50%);width:0;height:0;border-left:15px solid transparent;border-right:15px solid transparent;border-top:28px solid #17132b;z-index:2;filter:drop-shadow(0 2px 2px #0003)}
#wheel{position:absolute;inset:0;transition:transform 5s cubic-bezier(.12,.8,.12,1);filter:drop-shadow(0 8px 18px #3b1f6e33)}
#wheel svg{display:block}
.lbl{transition:transform .5s ease;position:absolute;color:#fff;font-weight:800;white-space:nowrap;text-align:center;line-height:1.15;pointer-events:none;text-shadow:0 1px 2px #0003}
.hub{position:absolute;inset:0;margin:auto;width:17%;aspect-ratio:1;border-radius:50%;background:#fff;box-shadow:0 2px 8px #0003;display:grid;place-items:center;font-weight:800;font-size:.8rem;color:#7c3aed}
.btn{display:block;width:100%;border:0;border-radius:16px;padding:15px;font-weight:800;font-size:1.1rem;color:#fff;background:linear-gradient(135deg,#7c3aed,#f97316);margin-top:18px;cursor:pointer;box-shadow:0 10px 22px #7c3aed44}
.btn[disabled]{opacity:.6;cursor:wait}
.small{color:#6b6880;font-size:.8rem;margin-top:8px}
#result{display:none;background:#fff;border:1px solid #ece9f6;border-radius:22px;padding:20px;margin-top:16px;box-shadow:0 10px 30px #17132b10}
.prize{font-size:1.3rem;font-weight:800;color:#3b1f6e;margin:4px 0}
.code{display:inline-block;border:2px dashed #7c3aed;border-radius:14px;padding:10px 18px;font-weight:800;font-size:1.3rem;letter-spacing:2px;color:#7c3aed;direction:ltr;margin:10px 0}
.row{display:flex;gap:8px;justify-content:center;flex-wrap:wrap}
.a{border-radius:12px;padding:10px 16px;font-weight:700;text-decoration:none;font-size:.95rem;border:0;cursor:pointer}
.p{background:#7c3aed;color:#fff}.g{background:#fff;color:#7c3aed;border:1.5px solid #7c3aed}
.err{color:#b91c1c;margin-top:10px}
.test{background:#fef3c7;color:#92400e;border:1px solid #fcd34d;border-radius:12px;padding:8px 12px;font-weight:700;font-size:.85rem;margin-bottom:12px}
.snd{position:fixed;top:12px;left:12px;border:0;background:#fff9;border-radius:50%;width:40px;height:40px;font-size:1.1rem;cursor:pointer;box-shadow:0 2px 6px #0002}
@media (prefers-color-scheme:dark){body{background:radial-gradient(circle at 50% 0,#3b2a0a 0,#17142a 45%,#0f0d18 80%);color:#f3f1fa}.store{color:#c4b5fd}#result{background:#17142a;border-color:#2b2740}.prize{color:#ddd6fe}.small{color:#b9b4cc}.ptr{border-top-color:#f3f1fa}.g{background:#17142a}}
</style></head><body><main>
${o.test ? `<div class="test">🧪 لفة تجربة — ما تنحسب، وما تاخذ كود من قائمة الأكواد</div>` : ""}<div class="store" dir="ltr">${esc(o.store)}</div>
<h1>${esc(o.title)}</h1>
<div class="wrap"><div class="ptr"></div>${wheelDisc(o.prizes)}<div class="hub">شيّك</div></div>
<button class="snd" id="snd" type="button" aria-label="الصوت">🔊</button>
<button class="btn" id="spin" type="button">🎡 لف الحين</button>
<div class="small" id="note">لفة وحدة لكل شخص</div>
<div class="err" id="err" role="alert"></div>
<section id="result" aria-live="polite"><div style="font-size:2.4rem" id="emoji">🎉</div><div class="prize" id="prize"></div><div id="codebox"></div><div class="row" id="actions"></div></section>
</main>
<script nonce="${o.nonce}">
(function(){
var cfg=${cfg};var w=document.getElementById("wheel"),b=document.getElementById("spin"),err=document.getElementById("err");
// Sounds made in the page (Web Audio): a tick for each slot passing the pointer, and a short tune at the end.
var ac=null,muted=false,sb=document.getElementById("snd");
sb.onclick=function(){muted=!muted;sb.textContent=muted?"🔇":"🔊";};
function audio(){if(!ac){try{ac=new (window.AudioContext||window.webkitAudioContext)();}catch(e){ac=null;}}if(ac&&ac.state==="suspended")ac.resume();return ac;}
function tone(f,t0,d,type,vol){if(muted||!ac)return;var o=ac.createOscillator(),g=ac.createGain();o.type=type||"sine";o.frequency.value=f;g.gain.setValueAtTime(vol||.2,ac.currentTime+t0);g.gain.exponentialRampToValueAtTime(.001,ac.currentTime+t0+d);o.connect(g);g.connect(ac.destination);o.start(ac.currentTime+t0);o.stop(ac.currentTime+t0+d+.02);}
function tick(){tone(1400,0,.04,"square",.06);}
function winTune(){[523,659,784,1047].forEach(function(f,i){tone(f,i*.12,.25,"triangle",.22);});tone(1319,.5,.5,"triangle",.18);}
function loseTune(){tone(392,0,.25,"sine",.18);tone(330,.22,.4,"sine",.16);}
function angle(){var m=getComputedStyle(w).transform;if(!m||m==="none")return 0;if(m.indexOf("matrix(")!==0)return 0;var p=m.slice(7,m.indexOf(")")).split(",");return Math.atan2(+p[1],+p[0])*180/Math.PI;}
function watchTicks(ms){var seg=360/cfg.n,last=null,acc=0,prev=angle(),end=Date.now()+ms;
  (function f(){var a=angle(),d=a-prev;if(d<-180)d+=360;if(d>180)d-=360;acc+=d;prev=a;var k=Math.floor(acc/seg);if(last!==null&&k!==last)tick();last=k;if(Date.now()<end)requestAnimationFrame(f);})();}
// Names upright on screen where the wheel stops (the turn is a whole number of rounds plus «rest»).
function settleLabels(rest){var ls=w.querySelectorAll(".lbl");for(var i=0;i<ls.length;i++){var d=+ls[i].getAttribute("data-win"),s=((d+rest)%360+360)%360;if(s>90&&s<270)d-=180;ls[i].style.transform="translate(-50%,-50%) rotate("+d+"deg)";}}
function show(r,animate){
  var seg=360/cfg.n,center=(r.index+.5)*seg,target=360*6+(360-center);settleLabels(360-center);
  if(animate){w.style.transform="rotate("+target+"deg)";watchTicks(5000);}else{w.style.transition="none";w.style.transform="rotate("+(360-center)+"deg)";}
  setTimeout(function(){
    b.style.display="none";document.getElementById("note").style.display="none";
    var res=document.getElementById("result");res.style.display="block";
    var won=r.won!==undefined?!!r.won:!!r.code;document.getElementById("emoji").textContent=won?"🎉":"🍀";
    if(animate){won?winTune():loseTune();}
    document.getElementById("prize").textContent=won?("مبروك! ربحت "+r.label+" 🎁"):("حظ أوفر المرة الجاية 🌸");
    var box=document.getElementById("codebox"),act=document.getElementById("actions");box.textContent="";act.textContent="";
    if(won&&r.code){var c=document.createElement("div");c.className="code";c.textContent=r.code;box.appendChild(c);
      var cp=document.createElement("button");cp.className="a p";cp.type="button";cp.textContent="📋 انسخ الكود";
      cp.onclick=function(){(navigator.clipboard?navigator.clipboard.writeText(r.code):Promise.reject()).then(function(){cp.textContent="✅ تم النسخ";},function(){cp.textContent=r.code;});};act.appendChild(cp);
      if(cfg.valid){var v=document.createElement("div");v.className="small";v.textContent="⏳ الكود صالح لين "+cfg.valid;box.appendChild(v);}
      var n=document.createElement("div");n.className="small";n.textContent=cfg.test?"🧪 هذي تجربة — العميل يشوف كوده الحقيقي هنا":r.dm?"انسخ الكود واستخدمه في المتجر عند الدفع — ووصلك كمان في الخاص ✅":"انسخ الكود واستخدمه في المتجر عند الدفع 🛒";box.appendChild(n);}
    if(cfg.shop){var s=document.createElement("a");s.className="a g";s.href=cfg.shop;s.rel="noopener";s.textContent="🛍️ تسوّق الحين";act.appendChild(s);}
  },animate?5200:0);
}
if(cfg.done){show(cfg.done,false);return;}
b.onclick=function(){
  audio();b.disabled=true;err.textContent="";
  fetch("/w/"+encodeURIComponent(cfg.token)+"/spin",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"})
   .then(function(r){return r.json().then(function(j){return {ok:r.ok,j:j};});})
   .then(function(x){if(!x.ok){throw new Error((x.j&&x.j.error&&x.j.error.message)||"تعذّر اللف");}show(x.j,true);})
   .catch(function(e){err.textContent=e.message||"تعذّر اللف — حاول مرة ثانية";b.disabled=false;});
};
})();
</script></body></html>`;
}
