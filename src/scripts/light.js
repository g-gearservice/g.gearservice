// The home page's light: two arcs and their lens, drawn in one WebGL pass (light.frag). Text holds still while scrolling
// pulls the light into focus. Without WebGL the CSS gradients in light.css stand in and the pause button stays hidden.
import frag from './light.frag?raw';

const REDUCED=matchMedia('(prefers-reduced-motion: reduce)').matches;
{const f=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit'}),c=document.querySelector('[data-clock]'),t=()=>c.textContent=f.format(new Date());t();setInterval(t,2e4)}

(()=>{
const cv=document.querySelector('.light canvas'),btn=document.getElementById('drift'),gl=cv.getContext('webgl',{antialias:false,alpha:false,powerPreference:'low-power'});
const secs=[...document.querySelectorAll('[data-s]')],steps=[...document.querySelectorAll('.proc li')];
const clamp=(x,a=0,b=1)=>Math.min(b,Math.max(a,x)),mix=(a,b,t)=>a+(b-a)*t,ss=(a,b,x)=>(x=clamp((x-a)/(b-a)),x*x*(3-2*x));
// one lighting plan per section: where the arcs hang, how bright each is (i), how far out of focus it rests (b: 0 sharp, 1 lost), order A, B, lens
const mark=(x,y,r)=>({xa:x,xb:x,ya:y+r*.4,yb:y-r*.4,r,d:r*.3});
const plan=(W,H,narrow)=>narrow?{
 hero:{...mark(W*.56,H*.33,Math.min(W*.5,H*.24)),i:[1,.95,.9],b:[.03,.03,0]},
 intro:{xa:W*.9,ya:H*.13,xb:W*.1,yb:H*.9,r:W*.9,d:W*.2,i:[.8,.5,0],b:[.8,.8,1]},
 alpha:{xa:W*.4,ya:H*.4,xb:W*.6,yb:H*1.1,r:W*.95,d:H*.13,i:[1.25,.1,0],b:[0,1,1]},
 delta:{xa:W*.4,ya:-H*.1,xb:W*.6,yb:H*.62,r:W*.95,d:H*.11,i:[.1,1,0],b:[1,0,1]},
 lead:{xa:W*.5,xb:W*.5,ya:H*.41,yb:H*.2,r:W*.6,d:W*.1,i:[.5,.3,1.1],b:[.5,.5,0]},
 proc:{...mark(W*.5,H*.135,Math.min(W*.36,H*.115)),i:[1,1,1],b:[0,0,0]},
 taste:{xa:W*.95,ya:H*.2,xb:W*.05,yb:H*.87,r:W*.95,d:W*.14,i:[1.1,.9,0],b:[.12,.12,1]},
 contact:{xa:W*.5,xb:W*.5,ya:H*.43,yb:H*.22,r:W*.62,d:W*.09,i:[1.1,.9,1.1],b:[0,0,0]}
}:{
 hero:{...mark(W*.725,H*.5,Math.min(H*.56,W*.33)),i:[1.1,.95,.9],b:[.03,.03,0]},
 intro:{xa:W*.95,ya:H*.3,xb:W*.95,yb:H*.8,r:W*.4,d:W*.12,i:[1,.5,0],b:[.9,.9,1]},
 alpha:{xa:W*.42,ya:H*.46,xb:W*.6,yb:H*1.15,r:W*.62,d:H*.17,i:[1.3,.1,0],b:[0,1,1]},
 delta:{xa:W*.4,ya:-H*.15,xb:W*.58,yb:H*.58,r:W*.62,d:H*.16,i:[.1,1,0],b:[1,0,1]},
 lead:{...mark(W*.26,H*.5,Math.min(H*.6,W*.29)),i:[.6,.35,1.1],b:[.45,.45,0]},
 proc:{...mark(W*.775,H*.5,Math.min(W*.185,H*.42)),i:[1,1,1],b:[0,0,0]},
 taste:{xa:W*.93,ya:H*.27,xb:W*.1,yb:H*.8,r:W*.5,d:W*.07,i:[1.2,.9,0],b:[.06,.06,1]},
 contact:{xa:W*.5,xb:W*.5,ya:H*.5,yb:H*.15,r:W*.72,d:H*.1,i:[1.1,.9,1.1],b:[0,0,0]}
};
const who={A:{i:[1.35,.12,.025],b:[0,.45,.5]},B:{i:[.35,1,.025],b:[.45,0,.5]},L:{i:[.55,.35,1.15],b:[.35,.35,0]}};
const lerp=(p,q,t)=>{const o={};for(const k in p)o[k]=Array.isArray(p[k])?p[k].map((v,j)=>mix(v,q[k][j],t)):mix(p[k],q[k],t);return o};
let W,H,pl,box;
const layout=()=>{W=innerWidth;H=innerHeight;pl=plan(W,H,W<820||W<=H);box=secs.map(e=>{const r=e.getBoundingClientRect(),t=r.top+scrollY,a=t,b=t+r.height-H;return b>=a?{a,b}:{a:(a+b)/2,b:(a+b)/2}});
 if(gl){K=Math.min(devicePixelRatio||1,1.5);cv.width=W*K;cv.height=H*K;gl.viewport(0,0,cv.width,cv.height)}};
let K=1,on=-1;
// screens under 680px high cannot hold a section still, so text passes over the light there: keep it out of focus once scrolling starts.
// scroll position -> plan + focus. Inside a section the text stands still and the light pulls focus; between sections it is thrown out of focus and dim.
const at=y=>{let n=box.findIndex(b=>y<=b.b);if(n<0)n=box.length-1;const {a,b}=box[n],name=secs[n].dataset.s;
 let q=pl[name],f=1;
 if(name==='proc'){const u=clamp((y-a)/(b-a||1))*6-.5,j=clamp(Math.floor(u),0,4),s=k=>who[steps[k].dataset.w];
  q={...q,...lerp(s(j),s(j+1),ss(.25,.75,u-j))};pick(clamp(Math.round(u),0,5))}
 if(y>=a||!n){const span=(b-a)||1,h=(y-a)/span;f=n?mix(.35,1,ss(0,name==='proc'?.06:.55,h)):1;if(name==='proc')f*=mix(1,.35,ss(.94,1,h));if(H<680)f=Math.min(f,n?.25:mix(1,.25,ss(0,.12,y/H)));return{q,f}}
 const p=box[n-1].b,t=clamp((y-p)/(a-p)),from=pl[secs[n-1].dataset.s];let pq=from;if(secs[n-1].dataset.s==='proc')pq={...from,...who.L};
 if(REDUCED)return{q:t<.5?pq:q,f:1,g:ss(.12,.45,Math.abs(t-.5))}; // no travel: one plan fades out, the next fades in
 return{q:lerp(pq,q,ss(.1,.9,t)),f:(t<.5?1-ss(0,.22,t):.35*ss(.75,1,t))*(H<680?.25:pq===from?1:.35)}};
const pick=k=>{if(k===on)return;on=k;steps.forEach((e,j)=>{e.classList.toggle('on',j===k);j===k?e.setAttribute('aria-current','step'):e.removeAttribute('aria-current')})};
layout();
if(!gl){addEventListener('scroll',()=>at(scrollY),{passive:true});addEventListener('resize',()=>{layout();at(scrollY)});at(scrollY);return}
const pr=gl.createProgram(),sh=(t,s)=>{const o=gl.createShader(t);gl.shaderSource(o,s);gl.compileShader(o);gl.attachShader(pr,o)};
sh(gl.VERTEX_SHADER,'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}');sh(gl.FRAGMENT_SHADER,frag);gl.linkProgram(pr);
if(!gl.getProgramParameter(pr,gl.LINK_STATUS)){console.warn(gl.getProgramInfoLog(pr));return}
gl.useProgram(pr);gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);gl.enableVertexAttribArray(0);gl.bindAttribLocation(pr,0,'p');gl.vertexAttribPointer(gl.getAttribLocation(pr,'p'),2,gl.FLOAT,false,0,0);
const U=n=>gl.getUniformLocation(pr,n),uS=U('S'),uP=U('P'),uI=U('I'),uB=U('B'),uD=U('D'),uK=U('K');
let play=!REDUCED,clock=0,last=0,intro=REDUCED?1:0,raf=0;
const draw=()=>{let {q,f,g=1}=at(scrollY);if(H<680)g*=mix(.45,1,ss(.25,1,f));f*=mix(.25,1,1-(1-intro)**3);
 const m=Math.min(W,H),w=m*.012,s=k=>Math.sin(clock*k),bl=j=>mix(1.2,m*.17,Math.max(q.b[j],1-f)**1.3),e=g*mix(.42,1,f);
 gl.uniform2f(uS,cv.width,cv.height);gl.uniform1f(uK,K);
 gl.uniform4f(uP,q.xa+s(.11)*w*1.6,q.ya+s(.17)*w,q.xb-s(.13)*w*1.6,q.yb+Math.sin(clock*.15+1)*w-w*.8);
 gl.uniform4f(uI,q.i[0]*e,q.i[1]*e,q.i[2]*g*mix(.06,1,f*f),0);gl.uniform4f(uB,bl(0),bl(1),bl(2),0);gl.uniform2f(uD,q.r,q.d);
 gl.drawArrays(gl.TRIANGLES,0,3)};
// ponytail: drift is capped near 30 fps, it moves a few px per second
const tick=t=>{raf=0;const dt=Math.min(t-last,100)/1000;if(t-last>30||dirty){last=t;if(play)clock+=dt;intro=Math.min(1,intro+dt/1.8);dirty=false;draw()}if(play||intro<1)ask()};
let dirty=true;const ask=()=>{if(!raf&&!document.hidden)raf=requestAnimationFrame(tick)},touch=()=>{dirty=true;ask()};
document.addEventListener('visibilitychange',()=>{if(document.hidden){cancelAnimationFrame(raf);raf=0}else{last=performance.now();touch()}});
addEventListener('scroll',touch,{passive:true});new ResizeObserver(()=>{layout();touch()}).observe(document.documentElement);addEventListener('resize',()=>{layout();touch()});
const label=()=>btn.innerHTML=play?'<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M1 0h3.5v12H1zM7.5 0H11v12H7.5z"/></svg>Pause drift':'<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M1 0 11 6 1 12Z"/></svg>Play drift';
btn.onclick=()=>{play=!play;last=performance.now();label();touch()};label();
cv.addEventListener('webglcontextlost',()=>{play=false;document.documentElement.classList.remove('gl')});
document.documentElement.classList.add('gl');touch();
})();
