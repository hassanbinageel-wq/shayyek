import { esc } from "./pages";
import type { Prize } from "./services/wheel";

/**
 * «عجلة الحظ»: the page a person opens from the DM. It shows the wheel, asks the server to spin (the prize is drawn
 * there), turns the wheel to that prize and shows the code. One small script under a nonce; no outside resources.
 */
export function wheelCsp(nonce: string): string {
  return ["default-src 'none'", `script-src 'nonce-${nonce}'`, "connect-src 'self'", "img-src 'self' data:", "style-src 'unsafe-inline'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'"].join("; ");
}

function wheelSvg(prizes: Prize[]): string {
  const n = prizes.length;
  const seg = (2 * Math.PI) / n;
  const parts = prizes.map((p, i) => {
    const a0 = i * seg - Math.PI / 2;
    const a1 = a0 + seg;
    const large = seg > Math.PI ? 1 : 0;
    const path = `M0 0 L${Math.cos(a0).toFixed(4)} ${Math.sin(a0).toFixed(4)} A1 1 0 ${large} 1 ${Math.cos(a1).toFixed(4)} ${Math.sin(a1).toFixed(4)} Z`;
    const am = a0 + seg / 2;
    const x = (0.62 * Math.cos(am)).toFixed(4);
    const y = (0.62 * Math.sin(am)).toFixed(4);
    // Text along the radius, never upside down.
    let deg = ((am * 180) / Math.PI + 90 + 360) % 360;
    if (deg > 90 && deg < 270) deg += 180;
    const size = p.label.length > 10 ? 0.085 : 0.105;
    return `<path d="${path}" fill="${esc(p.color)}" stroke="#fff" stroke-width=".02"/><text x="${x}" y="${y}" fill="#fff" font-size="${size}" font-weight="800" text-anchor="middle" dominant-baseline="middle" transform="rotate(${deg.toFixed(1)} ${x} ${y})">${esc(p.label)}</text>`;
  });
  return `<svg id="wheel" viewBox="-1.02 -1.02 2.04 2.04" width="100%" height="100%" aria-hidden="true">${parts.join("")}</svg>`;
}

export function wheelPage(o: {
  nonce: string;
  token: string;
  store: string;
  title: string;
  prizes: Prize[];
  done: { index: number; label: string; code: string } | null;
  shopUrl: string | null;
}): string {
  const cfg = JSON.stringify({ token: o.token, n: o.prizes.length, done: o.done, shop: o.shopUrl }).replace(/</g, "\\u003c");
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(o.title)} — ${esc(o.store)}</title>
<style>
*{box-sizing:border-box}
body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif;background:radial-gradient(circle at 50% 0,#fde68a 0,#fff7ed 40%,#f6f5fb 75%);color:#17132b;min-height:100vh;display:grid;place-items:center;padding:16px}
main{width:100%;max-width:420px;text-align:center}
.store{font-weight:800;color:#3b1f6e;font-size:1rem}
h1{font-size:1.5rem;margin:6px 0 14px}
.wrap{position:relative;width:min(84vw,320px);aspect-ratio:1;margin:0 auto}
.ptr{position:absolute;top:-6px;left:50%;transform:translateX(-50%);width:0;height:0;border-left:15px solid transparent;border-right:15px solid transparent;border-top:28px solid #17132b;z-index:2;filter:drop-shadow(0 2px 2px #0003)}
#wheel{transition:transform 5s cubic-bezier(.12,.8,.12,1);filter:drop-shadow(0 8px 18px #3b1f6e33)}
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
@media (prefers-color-scheme:dark){body{background:radial-gradient(circle at 50% 0,#3b2a0a 0,#17142a 45%,#0f0d18 80%);color:#f3f1fa}.store{color:#c4b5fd}#result{background:#17142a;border-color:#2b2740}.prize{color:#ddd6fe}.small{color:#b9b4cc}.ptr{border-top-color:#f3f1fa}.g{background:#17142a}}
</style></head><body><main>
<div class="store" dir="ltr">${esc(o.store)}</div>
<h1>${esc(o.title)}</h1>
<div class="wrap"><div class="ptr"></div>${wheelSvg(o.prizes)}<div class="hub">شيّك</div></div>
<button class="btn" id="spin" type="button">🎡 لف الحين</button>
<div class="small" id="note">لفة وحدة لكل شخص</div>
<div class="err" id="err" role="alert"></div>
<section id="result" aria-live="polite"><div style="font-size:2.4rem" id="emoji">🎉</div><div class="prize" id="prize"></div><div id="codebox"></div><div class="row" id="actions"></div></section>
</main>
<script nonce="${o.nonce}">
(function(){
var cfg=${cfg};var w=document.getElementById("wheel"),b=document.getElementById("spin"),err=document.getElementById("err");
function show(r,animate){
  var seg=360/cfg.n,center=(r.index+.5)*seg,target=360*6+(360-center);
  if(animate){w.style.transform="rotate("+target+"deg)";}else{w.style.transition="none";w.style.transform="rotate("+(360-center)+"deg)";}
  setTimeout(function(){
    b.style.display="none";document.getElementById("note").style.display="none";
    var res=document.getElementById("result");res.style.display="block";
    var won=!!r.code;document.getElementById("emoji").textContent=won?"🎉":"🍀";
    document.getElementById("prize").textContent=won?("مبروك! ربحت: "+r.label):("حظ أوفر المرة الجاية 🌸");
    var box=document.getElementById("codebox"),act=document.getElementById("actions");box.textContent="";act.textContent="";
    if(won){var c=document.createElement("div");c.className="code";c.textContent=r.code;box.appendChild(c);
      var cp=document.createElement("button");cp.className="a p";cp.type="button";cp.textContent="📋 انسخ الكود";
      cp.onclick=function(){(navigator.clipboard?navigator.clipboard.writeText(r.code):Promise.reject()).then(function(){cp.textContent="✅ تم النسخ";},function(){cp.textContent=r.code;});};act.appendChild(cp);
      var n=document.createElement("div");n.className="small";n.textContent=r.dm?"وصلك الكود كمان في الخاص ✅":"احفظ الكود — صوّر الشاشة أو انسخه 📸";box.appendChild(n);}
    if(cfg.shop){var s=document.createElement("a");s.className="a g";s.href=cfg.shop;s.rel="noopener";s.textContent="🛍️ تسوّق الحين";act.appendChild(s);}
  },animate?5200:0);
}
if(cfg.done){show(cfg.done,false);return;}
b.onclick=function(){
  b.disabled=true;err.textContent="";
  fetch("/w/"+encodeURIComponent(cfg.token)+"/spin",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"})
   .then(function(r){return r.json().then(function(j){return {ok:r.ok,j:j};});})
   .then(function(x){if(!x.ok){throw new Error((x.j&&x.j.error&&x.j.error.message)||"تعذّر اللف");}show(x.j,true);})
   .catch(function(e){err.textContent=e.message||"تعذّر اللف — حاول مرة ثانية";b.disabled=false;});
};
})();
</script></body></html>`;
}
