/* 電視結算：冠軍出場的 WebGL 特效（host.js 的 renderGameover 用）
   - 探照燈：上方兩盞燈打出體積光，照在流動的煙霧上，光裡有浮塵；兩道光繞著冠軍那一列交錯掃動（半解析度全畫面 shader，screen 混合）
   - 彩屑：兩側禮炮往中間噴，之後一直從上面飄下來。每片是 3D 翻轉的紙（重力、空氣阻力、左右飄），正反面受光不同，兩成是會閃的金箔。
     分前後兩層：後層在名單後面，前層飄過名單上方
   - 皇冠：Phosphor crown-simple 的形狀做成高度圖算法線，畫成拋光黃金（反射上亮下暗的環境、一道慢慢移動的光條）
   不支援 WebGL 時什麼都不畫；減少動態效果時只畫靜止的皇冠 */
window.FinalFX = (() => {
  const hexRGB = (h) => { const n = parseInt(String(h || '#f6c453').replace('#', ''), 16) || 0; return [(n >> 16) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
  const PAL = ['#6cc9fd', '#bcb2fd', '#fe98ca', '#fea572', '#2cdcaf', '#e89cf9', '#f5d64a', '#fda1a0', '#98bffe', '#92d36c'].map(hexRGB);
  const GOLD = [0.96, 0.77, 0.33];
  const TRI = new Float32Array([-1, -1, 3, -1, -1, 3]);

  function program(gl, vs, fs) {
    const sh = (t, src) => { const o = gl.createShader(t); gl.shaderSource(o, src); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
    const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p); gl.useProgram(p);
    const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name] = gl.getUniformLocation(p, a.name); }
    return { p, u };
  }
  function fullTri(gl, p) {
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, TRI, gl.STATIC_DRAW);
    const l = gl.getAttribLocation(p, 'a'); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 2, gl.FLOAT, false, 0, 0);
  }

  // ---------- 探照燈 ----------
  const BEAM_FS = `
precision highp float;
uniform vec2 uR;uniform float uT,uOn;uniform vec3 uCol;uniform vec2 uTgt;
float h1(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float ns(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+1.),f.x),f.y);}
float fbm(vec2 p){float v=0.,a=.5;for(int i=0;i<5;i++){v+=a*ns(p);p=p*2.03+vec2(1.7,9.2);a*=.5;}return v;}
float cone(vec2 p,vec2 o,vec2 dir,float w){vec2 d=p-o;float c=dot(d,dir);
 float perp=abs(d.x*dir.y-d.y*dir.x);float rad=w*max(c,0.)+.012;      // 光錐隨距離變寬
 float x=perp/rad;return step(0.,c)*(exp(-x*x*2.2)*.5+exp(-x*x*14.)*.55)/(1.+c*c*.18);}
void main(){
 float asp=uR.x/uR.y;vec2 p=(gl_FragCoord.xy/uR*2.-1.)*vec2(asp,1.);
 vec2 oL=vec2(-asp*.66,1.08),oR=vec2(asp*.66,1.08);
 float s=uT*.42;
 vec2 tL=uTgt+vec2(sin(s)*.38,cos(s*1.3)*.05),tR=uTgt+vec2(sin(s+2.4)*.38,cos(s*1.1+1.)*.05);
 float bL=cone(p,oL,normalize(tL-oL),.2),bR=cone(p,oR,normalize(tR-oR),.2);
 vec2 q=p*1.6;float sm=fbm(q+vec2(uT*.06,-uT*.04)+fbm(q*1.7-uT*.05)*1.4);     // 煙霧
 float B=(bL+bR)*(.35+1.25*sm*sm);
 vec2 eL=(p-tL)/vec2(.42,.11),eR=(p-tR)/vec2(.42,.11);
 float pool=exp(-dot(eL,eL))+exp(-dot(eR,eR));                               // 光打到的地方
 float dust=0.;                                                               // 浮塵：只在光柱裡亮
 for(int k=0;k<2;k++){float sc=k==0?18.:31.;vec2 g=p*sc+vec2(uT*.12*(1.+float(k)),uT*.22);vec2 id=floor(g);vec2 f=fract(g)-.5;
  float hh=h1(id+float(k)*7.);vec2 o=(vec2(h1(id+3.1),h1(id+5.7))-.5)*.7;
  dust+=step(.72,hh)*smoothstep(.09,0.,length(f-o))*(.55+.45*sin(uT*2.+hh*60.));}
 dust*=(bL+bR)*2.2;
 vec3 warm=vec3(1.,.94,.82);vec3 lc=mix(warm,uCol,.32);
 vec3 col=lc*B*1.05+lc*pool*.4+warm*dust+warm*(exp(-length(p-oL)*7.)+exp(-length(p-oR)*7.))*.9;
 gl_FragColor=vec4(col*uOn,1.);}`;

  // ---------- 彩屑 ----------
  const CF_VS = `
attribute vec2 aC;attribute vec4 aS;attribute vec4 aK;attribute vec3 aCol;
uniform float uT,uB,uAsp,uLayer;
varying vec3 vN;varying vec3 vCol;varying vec2 vUV;varying float vMetal,vShape;
vec3 rot(vec3 v,vec3 k,float a){float c=cos(a),s=sin(a);return v*c+cross(k,v)*s+k*dot(k,v)*(1.-c);}
void main(){
 float z=aK.w;
 if((uLayer>.5)!=(z>.35)){gl_Position=vec4(2,2,2,1);return;}
 float tt=uT-uB;vec2 pos;float spin;
 float drag=1.4+aS.x*1.6;vec2 vt=vec2(0.,-(.22+aS.y*.2));                    // 終端速度：紙片落得慢
 if(aK.x<1.5){                                                                // 兩側禮炮
  float side=aK.x<.5?-1.:1.;tt-=aS.w*.18;
  if(tt<0.){gl_Position=vec4(2,2,2,1);return;}
  float ang=radians(58.+aS.z*26.);vec2 v0=vec2(-side*cos(ang),sin(ang))*(2.6+aS.y*2.4);
  pos=vec2(side*uAsp*1.02,-1.05)+vt*tt+(v0-vt)*(1.-exp(-drag*tt))/drag;spin=tt;
 }else{                                                                       // 之後從上面一直飄下來
  float life=2.6/(-vt.y);tt-=1.1+aS.w*life;
  if(tt<0.){gl_Position=vec4(2,2,2,1);return;}
  tt=mod(tt,life);pos=vec2((aS.z*2.-1.)*uAsp*1.05,1.15)+vt*tt;spin=tt+aS.w*9.;
 }
 pos.x+=sin(spin*(2.+aS.x*2.)+aS.z*30.)*(.05+aS.y*.05)*smoothstep(0.,1.2,spin);
 vec3 ax=normalize(vec3(aS.x-.5,aS.y-.5,aS.z-.5)+vec3(0.,0.,.15));
 float a=spin*(5.+aS.w*9.)+aS.x*6.28;
 vec2 sz=aK.y<.5?vec2(.017,.026):aK.y<1.5?vec2(.008,.05):vec2(.016,.016);
 vec3 c=rot(vec3(aC*sz,0.),ax,a)*(1.5/(1.5-z*.55));
 vN=rot(vec3(0,0,1),ax,a);
 vec3 P=vec3(pos,0)+c;
 gl_Position=vec4(P.x/uAsp,P.y,.5-z*.4,1.);
 vCol=aCol*(uLayer>.5?1.:.82-.25*max(0.,-z));vUV=aC;vMetal=aK.z;vShape=aK.y;
}`;
  const CF_FS = `
precision mediump float;
varying vec3 vN;varying vec3 vCol;varying vec2 vUV;varying float vMetal,vShape;
void main(){
 if(vShape>1.5&&dot(vUV,vUV)>1.)discard;
 vec3 n=normalize(vN);float back=step(n.z,0.);n*=n.z<0.?-1.:1.;
 vec3 L=normalize(vec3(-.35,.75,.6));vec3 H=normalize(L+vec3(0,0,1));
 float dif=max(dot(n,L),0.);float sp=pow(max(dot(n,H),0.),vMetal>.5?60.:18.);
 vec3 c=vCol*(back>.5?.72:1.)*(.38+.8*dif)+vec3(1.,.97,.9)*sp*(vMetal>.5?1.6:.35);
 if(vMetal>.5)c=mix(c,c*vec3(1.,.9,.7)*(.6+1.2*dif),.4);
 gl_FragColor=vec4(c,1.);}`;
  const N = 260;
  function confettiData() {
    const d = []; const cs = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]];
    let r = 1; const rnd = () => { r = (r * 16807) % 2147483647; return r / 2147483647; };
    for (let i = 0; i < N; i++) {
      const typ = i < 170 ? (i % 2) : 2; const shape = rnd() < 0.62 ? 0 : rnd() < 0.5 ? 1 : 2; const metal = rnd() < 0.22 ? 1 : 0;
      const col = metal ? GOLD : PAL[Math.floor(rnd() * 10)]; const S = [rnd(), rnd(), rnd(), rnd()]; const z = rnd() * 2 - 1;
      for (const c of cs) d.push(c[0], c[1], ...S, typ, shape, metal, z, ...col);
    }
    return new Float32Array(d);
  }

  // ---------- 黃金皇冠 ----------
  const CROWN = 'M239.75,90.81c0,.11,0,.21-.07.32L217,195a16,16,0,0,1-15.72,13H54.71A16,16,0,0,1,39,195L16.32,91.13c0-.11-.05-.21-.07-.32A16,16,0,0,1,44,77.39l33.67,36.29,35.8-80.29a1,1,0,0,0,0-.1,16,16,0,0,1,29.06,0,1,1,0,0,0,0,.1l35.8,80.29L212,77.39a16,16,0,0,1,27.71,13.42Z';
  const S = 256, PAD = 20;
  let heightMap = null;
  // 高度圖：形狀模糊幾次疊起來＝邊緣倒角＋中間微微鼓起。高度拆成兩個 8 位元通道，法線才不會一階一階
  function makeHeight() {
    const m = document.createElement('canvas'); m.width = m.height = S; const c = m.getContext('2d');
    const sc = (S - PAD * 2) / 256; c.translate(PAD, PAD + 12 * sc); c.scale(sc, sc); c.fillStyle = '#fff'; c.fill(new Path2D(CROWN));
    const blur = (px) => { const b = document.createElement('canvas'); b.width = b.height = S; const x = b.getContext('2d'); x.filter = `blur(${px}px)`; x.drawImage(m, 0, 0); return x.getImageData(0, 0, S, S).data; };
    const M = c.getImageData(0, 0, S, S).data, b0 = blur(2.2), b1 = blur(5), b2 = blur(16);
    const out = new Uint8Array(S * S * 4);
    for (let i = 0; i < S * S; i++) {
      const a = M[i * 4 + 3] / 255;
      const h1 = Math.min(1, Math.max(0, (b1[i * 4 + 3] / 255 - 0.5) * 2.2)), h2 = Math.min(1, Math.max(0, (b2[i * 4 + 3] / 255 - 0.35) * 1.6));
      const q = Math.round(Math.sqrt(Math.max(0, 0.62 * h1 + 0.38 * h2)) * a * 65535);
      const e = Math.min(1, Math.max(0, (b0[i * 4 + 3] / 255 - 0.5) * 2));
      out[i * 4] = q >> 8; out[i * 4 + 1] = a * 255; out[i * 4 + 2] = a * (1 - e) * 255; out[i * 4 + 3] = q & 255;
    }
    return out;
  }
  const CROWN_FS = `
precision highp float;
uniform sampler2D uH;uniform float uT;
varying vec2 v;
float H(vec2 p){vec4 t=texture2D(uH,p);return t.r*(255./256.)+t.a/256.;}
void main(){
 float a=texture2D(uH,v).g;if(a<.01)discard;
 float e=1.6/${S}.;float h=H(v);
 vec2 g=vec2(H(v+vec2(e,0))-H(v-vec2(e,0)),H(v-vec2(0,e))-H(v+vec2(0,e)));
 vec3 n=normalize(vec3(-g*9.,1.));
 vec3 V=vec3(0,0,1);vec3 Hh=normalize(normalize(vec3(-.45,.7,.55))+V);
 float la=2.3+.35*sin(uT*.25);float facing=dot(normalize(vec2(n.x,-n.y)+1e-5),vec2(cos(la),-sin(la)));
 float rim=texture2D(uH,v).b;
 vec3 R=reflect(-V,n);
 float sky=smoothstep(-.5,.7,R.y);float bands=.5+.5*sin(R.y*7.+R.x*3.);
 float strip=exp(-pow((R.x-sin(uT*.6)*.6)*4.,2.))*smoothstep(-.3,.5,R.y);
 vec3 lo=vec3(.36,.18,.03),mid=vec3(1.,.7,.22),hi=vec3(1.,.93,.7);
 vec3 c=mix(lo,mid,sky)*(.8+.35*bands)+hi*strip*1.2;
 c=mix(c,hi,pow(1.-n.z,2.2)*.45);
 c+=vec3(1.,.96,.85)*pow(max(dot(n,Hh),0.),80.)*1.8;
 c+=hi*rim*pow(max(facing,0.),2.)*.8;
 c*=.7+.3*smoothstep(0.,.3,h);
 gl_FragColor=vec4(c*a,a);}`;
  function makeCrown(host) {
    const cv = document.createElement('canvas');
    const gl = cv.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: true });
    if (!gl) return null;
    try {
      const { p, u } = program(gl, 'attribute vec2 a;varying vec2 v;void main(){v=vec2(a.x+1.,1.-a.y)*.5;gl_Position=vec4(a,0,1);}', CROWN_FS);
      fullTri(gl, p);
      const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t);
      [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER].forEach((k) => gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR));
      [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach((k) => gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE));
      if (!heightMap) heightMap = makeHeight();
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, S, S, 0, gl.RGBA, gl.UNSIGNED_BYTE, heightMap);
      gl.uniform1i(u.uH, 0);
      host.appendChild(cv);
      return { cv, gl, u };
    } catch (e) { return null; }
  }
  function drawCrown(c, t) {
    const w = Math.round(c.cv.clientWidth * Math.min(2, devicePixelRatio || 1));
    if (!w) return;
    if (c.cv.width !== w) { c.cv.width = c.cv.height = w; }
    const gl = c.gl; gl.viewport(0, 0, w, w); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform1f(c.u.uT, t); gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // ---------- 全畫面圖層 ----------
  let beam = null, cb = null, cf = null, built = false;
  function layer(cls, front) {
    const cv = document.createElement('canvas'); cv.className = `fo-layer ${cls}`; cv.setAttribute('aria-hidden', 'true');
    if (front) document.body.appendChild(cv);
    else { const bg = document.getElementById('bg-canvas'); if (bg) bg.after(cv); else document.body.prepend(cv); }
    return cv;
  }
  function build() {
    built = true;
    try {
      const cv = layer('fo-beam', false);
      const gl = cv.getContext('webgl', { alpha: false, antialias: false });
      if (gl) { const o = program(gl, 'attribute vec2 a;void main(){gl_Position=vec4(a,0,1);}', BEAM_FS); fullTri(gl, o.p); beam = { cv, gl, u: o.u, sc: 0.5 }; } else cv.remove();
    } catch (e) { beam = null; }
    const data = confettiData();
    const conf = (cls, front, lay) => {
      const cv = layer(cls, front);
      const gl = cv.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: true, depth: true });
      if (!gl) { cv.remove(); return null; }
      try {
        const o = program(gl, CF_VS, CF_FS);
        const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        [['aC', 2, 0], ['aS', 4, 2], ['aK', 4, 6], ['aCol', 3, 10]].forEach(([nm, sz, off]) => { const l = gl.getAttribLocation(o.p, nm); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, sz, gl.FLOAT, false, 52, off * 4); });
        gl.enable(gl.DEPTH_TEST); gl.uniform1f(o.u.uLayer, lay);
        return { cv, gl, u: o.u, sc: 1 };
      } catch (e) { cv.remove(); return null; }
    };
    cb = conf('fo-conf', false, 0); cf = conf('fo-conf fo-front', true, 1);
  }
  function fit(o) {
    const dp = Math.min(2, devicePixelRatio || 1) * o.sc;
    const w = Math.round(innerWidth * dp), h = Math.round(innerHeight * dp);
    if (o.cv.width !== w || o.cv.height !== h) { o.cv.width = w; o.cv.height = h; }
    o.gl.viewport(0, 0, w, h); return [w, h];
  }

  let lit = false; // 只開探照燈（遊戲規則動畫用）：不噴彩屑
  let raf = 0, t0 = 0, on = 0, burst = -1, col = GOLD, target = null, crowns = [], running = false;
  function frame(now) {
    const t = (now - t0) / 1000;
    if (burst >= 0 || lit) on = Math.min(1, on + 0.025);
    let tg = [0, 0.3];
    const el = target && target();
    if (el) { const r = el.getBoundingClientRect(); const asp = innerWidth / innerHeight; tg = [((r.left + r.width / 2) / innerWidth * 2 - 1) * asp, 1 - (r.top + r.height / 2) / innerHeight * 2]; }
    if (beam) { const g = beam.gl, [w, h] = fit(beam); g.uniform2f(beam.u.uR, w, h); g.uniform1f(beam.u.uT, t); g.uniform1f(beam.u.uOn, on); g.uniform3fv(beam.u.uCol, col); g.uniform2f(beam.u.uTgt, tg[0], tg[1]); g.drawArrays(g.TRIANGLES, 0, 3); }
    for (const o of [cb, cf]) {
      if (!o || lit) continue;
      const g = o.gl, [w, h] = fit(o); g.clearColor(0, 0, 0, 0); g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT);
      if (burst < 0) continue;
      g.uniform1f(o.u.uT, t); g.uniform1f(o.u.uB, burst); g.uniform1f(o.u.uAsp, w / h); g.drawArrays(g.TRIANGLES, 0, N * 6);
    }
    crowns.forEach((c) => drawCrown(c, t));
    if (running) raf = requestAnimationFrame(frame);
  }
  function show(v) { [beam, cb, cf].forEach((o) => { if (o) o.cv.hidden = !v; }); }

  return {
    // 開始一段揭曉：color＝冠軍的玩家色，tgt()＝回傳冠軍那一列（探照燈瞄準它）
    start(color, tgt) {
      this.stop();
      if (!built) build();
      col = hexRGB(color); target = tgt; on = 0; burst = -1; running = true; show(true);
      t0 = performance.now(); raf = requestAnimationFrame(frame);
    },
    // 只打探照燈照著 tgt()，不噴彩屑
    // 彩屑圖層要藏起來：只打燈時不會重畫它們，不藏會留著上一次結算的彩屑
    spot(color, tgt) { this.start(color, tgt); lit = true; [cb, cf].forEach((o) => { if (o) o.cv.hidden = true; }); },
    // 冠軍砸下的那一刻：探照燈亮起、禮炮噴出
    champ() { if (running) burst = (performance.now() - t0) / 1000; },
    // 在這些元素裡各畫一頂黃金皇冠；still＝減少動態效果，只畫一張靜止的
    crowns(hosts, still) {
      crowns = hosts.map(makeCrown).filter(Boolean);
      if (still) requestAnimationFrame(() => crowns.forEach((c) => drawCrown(c, 0)));
    },
    redraw() { if (!running) crowns.forEach((c) => drawCrown(c, 0)); },
    stop() {
      running = false; lit = false; cancelAnimationFrame(raf); raf = 0;
      crowns.forEach((c) => { const x = c.gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); c.cv.remove(); });
      crowns = []; show(false);
    },
  };
})();
