/* 背景與液態玻璃（主機、玩家、主持人三個畫面共用）
   - 背景：紅綠兩色的絲緞慢慢起伏，皺褶上有金色光澤，加上一直亮著、不時閃得更亮的金粉
   - 液態玻璃：直接放在背景上的膠囊按鈕（.btn-primary、.btn-ghost）和選中的曲風，由 shader 畫出
     玻璃的折射、色散、邊緣高光和落影；按鈕本身變透明，只負責字和點擊範圍
   - 玻璃後面的亮度會被限制：淺色字的玻璃不會亮到讓字低於 5:1，深色字的玻璃（淺色模式、金色按鈕）不會暗到讓字低於 5.9:1
   - 用 WebGL 分兩次畫：背景用低解析度畫再放大，玻璃用螢幕的實際解析度畫（放大畫面也清楚）；最多 30 fps；畫面切走時停住
   - 減少動態效果（系統設定或主機上的設定）：停在一張不動的畫面
   - 增加對比：不畫背景也不用玻璃，回到實心底色
   - 降低透明度：背景照畫，但按鈕回到實心的樣子
   - 不支援 WebGL：用 CSS 漸層當背景（html.no-gl），按鈕維持原本的樣子 */
(() => {
  const root = document.documentElement;
  const mq = (q) => matchMedia(q);
  const contrastMore = mq('(prefers-contrast: more)');
  const lessGlass = mq('(prefers-reduced-transparency: reduce)');
  const lessMotion = mq('(prefers-reduced-motion: reduce)');
  const MAX = 24;   // 一個畫面最多幾片玻璃
  // 畫成玻璃的元素：直接放在背景上的按鈕、曲風（選中的那個有流光金邊），以及標題前的星星
  const GLASS_SEL = '.btn-primary, .btn-ghost, .genre, .m-genres button, .star';

  // 分兩次畫：
  // 1. SCENE：絲緞和金粉很柔和，用低解析度畫進一張材質（省電）
  // 2. GLASS：用螢幕的實際解析度把材質放大鋪滿，再畫液態玻璃。
  //    玻璃的邊緣、亮邊都用實際解析度算，放大畫面（縮放 200%、高解析度螢幕）也不會有鋸齒
  const HEAD = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2 uRes;              // 這一次要畫的畫布大小（像素）
uniform float uTime, uLight, uPx;  // uPx：這一次的畫布像素和 CSS 像素的比例
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
`;
  const SCENE_FS = HEAD + `
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm3(vec2 p) {
  float v = 0.0, a = 0.5;
  mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < 3; i++) { v += a * noise(p); p = m * p; a *= 0.5; }
  return v;
}

// 調色盤：深色是酒紅、墨綠、金；淺色是珍珠白底，帶一點紅、綠和香檳金。
// 紅綠都壓得很深、很灰，不會和表示答對、答錯的亮綠、亮紅混在一起
const vec3 GREEN_D = vec3(0.012, 0.075, 0.050), GREEN_L = vec3(0.035, 0.230, 0.150);
const vec3 RED_D   = vec3(0.090, 0.012, 0.022), RED_L   = vec3(0.330, 0.035, 0.075);
const vec3 GOLD    = vec3(0.960, 0.760, 0.360);
const vec3 W = vec3(0.2126, 0.7152, 0.0722);

vec3 tone(vec3 dark) {
  vec3 pearl = vec3(0.955, 0.945, 0.930);
  return mix(dark, pearl - (vec3(0.4) - dark) * 0.12 - 0.03, uLight);
}
float redGreen(vec2 p, vec2 q, float t) {
  return smoothstep(-0.35, 0.35, sin(p.x * 2.3 - p.y * 1.5 + 3.2 * q.x + t * 0.8));
}
float silkH(vec2 p, vec2 q, float t) {
  return 0.5 + 0.28 * sin(p.x * 5.5 + 6.0 * q.y + t * 1.6) + 0.2 * sin(p.y * 4.2 + 6.5 * q.x - t * 1.2) + 0.08 * sin((p.x + p.y) * 8.0 + 4.0 * q.x);
}
vec3 silk(vec2 p, float t) {
  vec2 pp = p * 0.55;
  vec2 q = vec2(fbm3(pp + vec2(0.0, t)), fbm3(pp + vec2(5.2, 1.3) - t));
  float e = 0.004;
  float h = silkH(pp, q, t), hx = silkH(pp + vec2(e, 0.0), q, t), hy = silkH(pp + vec2(0.0, e), q, t);
  vec3 n = normalize(vec3((h - hx) / e * 0.85, (h - hy) / e * 0.85, 1.0));
  vec3 L = normalize(vec3(-0.45 + 0.25 * sin(t * 0.7), 0.55, 0.7));
  float diff = 0.02 + 0.98 * pow(max(dot(n, L), 0.0), 1.8);
  float spec = pow(max(dot(reflect(-L, n), vec3(0.0, 0.0, 1.0)), 0.0), 10.0);
  float region = redGreen(pp, q, t);
  vec3 green = mix(GREEN_D * 0.35, GREEN_L * 1.45, diff);
  vec3 red = mix(RED_D * 0.35, RED_L * 1.45, diff);
  vec3 col = tone(mix(green, red, region));
  col *= mix(1.0, 0.76 + 0.3 * diff, uLight);
  return col + mix(GOLD, vec3(0.80, 0.66, 0.40), uLight) * spec * mix(0.65, 0.2, uLight);
}

vec3 scene(vec2 fc) {
  vec2 uv = fc / uRes;
  float aspect = uRes.x / uRes.y;
  vec3 col = silk(vec2(uv.x * aspect, uv.y) * 1.6, uTime * 0.099);

  // 金粉：一直亮著，每顆各自用不同的速度和起點不時閃得更亮；亮起來時長出四道細光芒
  vec2 g = fc / max(7.0 * uPx, 4.5);   // 金粉的格子：約 7 個 CSS 像素，大電視上至少 4.5 個畫布像素，不會糊成一片
  vec2 id = floor(g);
  if (hash(id) > 0.985) {
    vec2 f = fract(g) - 0.5;
    float peak = pow(0.5 + 0.5 * sin(uTime * (0.5 + 0.6 * hash(id + 4.3)) + 6.2832 * hash(id + 1.7)), 6.0);
    float d = length(f);
    float core = smoothstep(0.22, 0.0, d) * 0.6 + smoothstep(0.12, 0.0, d) * 2.2 * peak;
    float len = 0.12 + 0.36 * peak;
    float rays = smoothstep(0.045, 0.0, abs(f.x)) * smoothstep(len, 0.0, abs(f.y))
               + smoothstep(0.045, 0.0, abs(f.y)) * smoothstep(len, 0.0, abs(f.x));
    vec3 sc = mix(vec3(1.0, 0.8, 0.45), vec3(1.0, 0.96, 0.86), peak);
    col += mix(sc, vec3(0.6, 0.42, 0.12), uLight) * (core + rays * 1.6 * peak) * mix(1.0, 0.6, uLight);
  }
  // 四周暗一點（淺色時亮一點），讓中間的內容更突出
  float vig = smoothstep(1.25, 0.25, length((uv - 0.5) * vec2(aspect * 0.8, 1.0)));
  return mix(col * mix(0.55, 1.0, vig), mix(col, vec3(0.97, 0.965, 0.955), 0.35 * (1.0 - vig)), uLight);
}

void main() {
  vec3 col = scene(gl_FragCoord.xy);
  col += (hash(gl_FragCoord.xy + fract(uTime)) - 0.5) / 255.0;   // 抖色，避免漸層出現色帶
  gl_FragColor = vec4(col, 1.0);
}`;

  const GLASS_FS = HEAD + `
uniform sampler2D uTex;            // 第一次畫好的背景
uniform float uN;
uniform vec4 uR[${MAX}];   // 每片玻璃：中心、半寬、半高（畫布像素，y 軸朝上）
uniform vec4 uK[${MAX}];   // 圓角、種類（0 一般、1 金色、2 停用、3 選中的曲風、4 星星）、按壓／滑過程度、旋轉（弧度）
uniform vec4 uF[${MAX}];   // 動態（motion.js）：浮起量 0～1（影子）、剛按下的亮光 0～1、金邊流光的起點、未用
const vec3 W = vec3(0.2126, 0.7152, 0.0722);
vec3 scene(vec2 fc) { return texture2D(uTex, clamp(fc / uRes, 0.0, 1.0)).rgb; }
vec2 rot(vec2 p, float a) { float c = cos(a), s = sin(a); return vec2(c * p.x - s * p.y, s * p.x + c * p.y); }
float sdBox(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
// 圓角五角星（尖角朝上）
float sdStar5(vec2 p, float r, float rf) {
  const vec2 k1 = vec2(0.809016994375, -0.587785252292);
  const vec2 k2 = vec2(-0.809016994375, -0.587785252292);
  p.x = abs(p.x);
  p -= 2.0 * max(dot(k1, p), 0.0) * k1;
  p -= 2.0 * max(dot(k2, p), 0.0) * k2;
  p.x = abs(p.x);
  p.y -= r;
  vec2 ba = rf * vec2(-k1.y, k1.x) - vec2(0.0, 1.0);
  float h = clamp(dot(p, ba) / dot(ba, ba), 0.0, r);
  return length(p - ba * h) * sign(p.y * ba.x - p.x * ba.y);
}
// 一片玻璃的形狀：膠囊／圓角方塊，或星星（星星稍微往下放，看起來在框的正中間）
float shape(vec2 p, vec2 hb, float rr, float kind) {
  if (kind > 3.5) { float rs = min(hb.x, hb.y) * 1.05; return sdStar5(p + vec2(0.0, rs * 0.1), rs, 0.5) - rs * 0.08; }
  return sdBox(p, hb, rr);
}
// 畫面上某一點到第 i 片玻璃的距離（玻璃跟著按鈕旋轉）
float shapeAt(vec2 fc, vec4 R, float rr, vec4 K) { return shape(rot(fc - R.xy, -K.w), R.zw, rr, K.y); }

void main() {
  vec2 fc = gl_FragCoord.xy;
  float sd = 1e5, shadow = 0.0;
  vec4 R = vec4(0.0), K = vec4(0.0), F = vec4(0.0);
  bool hit = false;
  for (int i = 0; i < ${MAX}; i++) {
    if (float(i) >= uN) break;
    vec4 r = uR[i], k = uK[i], f = uF[i];
    float rr = min(k.x, r.w);
    float d = shapeAt(fc, r, rr, k);
    // 落影：按鈕浮起來時影子往下、變大、變淡，像把卡片拿起來
    float ds = shapeAt(fc + vec2(0.0, (5.0 + 14.0 * f.x) * uPx), r, rr, k);
    shadow = max(shadow, exp(-max(ds, 0.0) / ((12.0 + 18.0 * f.x) * uPx)) * step(0.0, d) * mix(0.45, 0.16, uLight) * (1.0 - 0.3 * f.x));
    if (d < 0.0) { hit = true; sd = d; R = r; K = k; F = f; }
  }
  vec3 col;
  if (!hit) {
    col = scene(fc) * (1.0 - shadow);
  } else {
    float depth = -sd, rr = min(K.x, R.w);
    bool star = K.y > 3.5, picked = abs(K.y - 3.0) < 0.5;
    vec2 n = normalize(vec2(shapeAt(fc + vec2(1.0, 0.0), R, rr, K) - shapeAt(fc - vec2(1.0, 0.0), R, rr, K),
                            shapeAt(fc + vec2(0.0, 1.0), R, rr, K) - shapeAt(fc - vec2(0.0, 1.0), R, rr, K)) + 1e-5);
    // 玻璃邊緣是一圈弧面：越靠邊越彎、折射越強；中間把背後放大
    float bevel = star ? min(R.z, R.w) * 0.24 : min(R.w, 30.0 * uPx);
    float k = 1.0 - clamp(depth / bevel, 0.0, 1.0);
    float bend = k * k;
    vec2 base = R.xy + (fc - R.xy) * 0.78;
    vec2 off = n * bend * bevel * 3.2;
    // 色散：紅綠藍折射量略有不同，邊緣透出一點彩虹邊
    vec3 c = vec3(scene(base - off * 0.9).r, scene(base - off).g, scene(base - off * 1.14).b);
    c = star ? c * 1.1 + 0.035                                   // 星星：不加飽和度，透出背後原本的顏色
             : mix(vec3(dot(c, W)), c, 1.25) * 1.15 + mix(0.035, 0.06, uLight);
    vec2 q = rot(fc - R.xy, -K.w) / R.zw;                       // 在按鈕自己的座標裡的位置（-1～1）
    c += vec3(0.035) * clamp(q.y, -1.0, 1.0);   // 上緣稍亮、下緣稍暗，看得出厚度
    if (abs(K.y - 2.0) < 0.5) c = mix(c, vec3(dot(c, W)), 0.6);   // 停用：去掉顏色
    else if (abs(K.y - 1.0) < 0.5) c = mix(c * vec3(1.5, 1.08, 0.55) + vec3(0.10, 0.065, 0.015), mix(vec3(0.93, 0.70, 0.30), vec3(0.98, 0.82, 0.48), uLight), 0.72);  // 金色玻璃：不管背後是紅是綠都看得出是金色
    if (abs(K.y - 1.0) < 0.5) {   // 金色按鈕：每隔幾秒一道斜斜的光掃過，滑過時更亮（只會更亮，深色字的對比不會變差）
      float sweep = fract(uTime / 3.6) * 3.6 - 0.6;
      c += vec3(1.0, 0.9, 0.65) * exp(-pow((q.x + q.y * 0.35 - (sweep * 2.6 - 1.3)) * 3.2, 2.0)) * (0.16 + 0.2 * K.z);
    }
    float a = 2.3 + 0.35 * sin(uTime * 0.25);                     // 光從左上照來，會慢慢移動
    vec2 L = vec2(cos(a), sin(a));
    float facing = dot(n, L);
    c += bend * 0.35 * pow(max(facing, 0.0), 3.0) * (1.0 + 0.6 * K.z);
    c *= 1.0 - 0.18 * bend * max(-facing, 0.0);
    // 字的對比（用 WCAG 的相對亮度算，先把顏色轉成線性）：
    // 深色玻璃上是淺色字，玻璃後面最亮只到 0.13（象牙白字 ≥ 5:1）；
    // 淺色玻璃和金色玻璃上是深色字，玻璃後面最暗只到 0.30（深色字 ≥ 5.9:1）
    vec3 cl = pow(max(c, 0.0), vec3(2.2));
    float lum = dot(cl, W);
    bool gold = K.y > 0.5 && K.y < 1.5;
    float cap = 0.13 + 0.04 * F.y;                              // 剛按下去的一瞬間亮一點（0.2 秒內退回）
    if (uLight < 0.5 && !gold) { if (lum > cap) cl *= cap / lum; }
    else if (lum < 0.30) {
      vec3 T = gold ? vec3(1.0, 0.62, 0.16) : vec3(1.0);   // 往這個顏色提亮（線性）
      cl = mix(cl, T, (0.30 - lum) / (dot(T, W) - lum));
    }
    c = pow(cl, vec3(1.0 / 2.2));
    // 很細的亮邊：迎光那側最亮，對面那側也透出一點（只在最外緣，不在字的後面）
    float rim = smoothstep(1.8 * uPx, 0.0, depth - 0.5 * uPx);
    float spec = rim * (0.18 + 0.9 * pow(max(facing, 0.0), 2.0) + 0.45 * pow(max(-facing, 0.0), 3.0));
    vec3 sc = K.y > 0.5 && K.y < 1.5 ? vec3(1.0, 0.9, 0.7) : vec3(1.0, 0.97, 0.92);
    col = c + sc * spec * (1.0 + 0.6 * K.z) * mix(1.0, 0.7, uLight) * (star ? 1.6 : 1.0);   // 星星的亮邊亮一點（和樣本一樣）
    if (uLight > 0.5) col = mix(col, col * 0.75, rim * 0.5 * max(-facing, 0.0));  // 淺色時背光那側描一點暗邊
    if (picked) {
      // 選中的曲風：一圈金邊（約 4 個 CSS 像素，只在最外緣，不在字的後面），兩道光沿著金邊慢慢繞
      float band = 1.0 - smoothstep(3.2 * uPx, 4.6 * uPx, depth);
      float ang = atan(q.y, q.x) - uTime * 0.9 - F.z;            // F.z：剛選中時，流光從右邊開始繞
      float flow = pow(0.5 + 0.5 * cos(ang), 14.0) + 0.6 * pow(0.5 + 0.5 * cos(ang + 3.14159), 14.0);
      vec3 goldEdge = mix(vec3(0.80, 0.58, 0.22), vec3(0.98, 0.80, 0.42), 0.5 + 0.5 * facing);
      col = mix(col, goldEdge, band * 0.92) + vec3(1.0, 0.92, 0.70) * band * flow * 1.4;
    }
  }
  col += (hash(fc + fract(uTime)) - 0.5) / 255.0;   // 抖色，避免漸層出現色帶
  gl_FragColor = vec4(col, 1.0);
}`;

  let canvas = null, gl = null, draw = null, raf = 0;
  // 自動調整解析度：裝置跑不動時（每格超過 1/20 秒）就降低解析度，
  // 免得拖慢整個頁面（例如手把的按鍵偵測）；跑得很順時再慢慢調回來
  let quality = 1, avgGap = 33, prevTick = 0, fastFor = 0;
  const R = new Float32Array(MAX * 4), K = new Float32Array(MAX * 4), F = new Float32Array(MAX * 4);
  let targets = [];
  let hot = null, hotAmt = 0, pressing = false;

  const enabled = () => !contrastMore.matches;
  const glassOn = () => enabled() && !lessGlass.matches && !!gl;
  const moving = () => !lessMotion.matches && !root.classList.contains('rm');

  function setup() {
    canvas = document.createElement('canvas');
    canvas.id = 'bg-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    document.body.prepend(canvas);
    try {
      gl = canvas.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'low-power' });
    } catch (e) { gl = null; }
    if (!gl) { canvas.remove(); canvas = null; root.classList.add('no-gl'); return; }
    const sh = (type, src) => {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    try {
      const program = (fs) => {
        const p = gl.createProgram();
        gl.attachShader(p, sh(gl.VERTEX_SHADER, 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}'));
        gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
        gl.bindAttribLocation(p, 0, 'a');
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
        const u = {};
        for (const n of ['uRes', 'uTime', 'uLight', 'uPx', 'uN', 'uR', 'uK', 'uF', 'uTex']) u[n] = gl.getUniformLocation(p, n);
        return { p, u };
      };
      const S = program(SCENE_FS), G = program(GLASS_FS);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      // 低解析度的背景材質（線性放大，絲緞本來就柔和，放大看不出來）
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const fbo = gl.createFramebuffer();
      let tw = 0, th = 0;
      const t0 = performance.now();
      let frozen = 40;
      // 動態的時間（毫秒）換成 shader 的時間：讓金邊的流光從選中的那一刻開始
      const shaderTime = (ms) => 40 + (ms - t0) / 1000;
      draw = (now) => {
        // 用畫布實際的大小（不含捲軸），不要用 innerWidth：有捲軸時 innerWidth 會多算捲軸寬，玻璃會往左偏
        const vw = canvas.clientWidth || innerWidth, vh = canvas.clientHeight || innerHeight;
        const dpr = devicePixelRatio || 1, long = Math.max(vw, vh);
        // 背景材質：最長邊約 1080 像素，跑不動時再降低
        const ls = Math.min(dpr, 1080 / long) * quality;
        const lw = Math.max(1, Math.round(vw * ls)), lh = Math.max(1, Math.round(vh * ls));
        // 畫布：螢幕的實際解析度（最長邊最多 3840），玻璃在這裡畫，所以邊緣一直是清楚的
        const fs = Math.min(dpr, 3840 / long) * Math.min(1, Math.max(0.3, quality * 1.6));  // 真的跑不動時，畫布也一起降
        const w = Math.max(1, Math.round(vw * fs)), h = Math.max(1, Math.round(vh * fs));
        if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
        if (tw !== lw || th !== lh) {
          tw = lw; th = lh;
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, tw, th, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
          gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        }
        if (moving()) frozen = 40 + (now - t0) / 1000;
        const light = root.dataset.theme === 'light' ? 1 : 0;

        // 1. 背景畫進材質
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.viewport(0, 0, tw, th);
        gl.useProgram(S.p);
        gl.uniform2f(S.u.uRes, tw, th);
        gl.uniform1f(S.u.uTime, frozen);
        gl.uniform1f(S.u.uLight, light);
        gl.uniform1f(S.u.uPx, tw / vw);
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        // 2. 用實際解析度鋪上背景、畫玻璃
        const px = w / vw;
        let n = 0;
        if (glassOn()) {
          for (const el of targets) {
            if (n >= MAX) break;
            const b = el.getBoundingClientRect();
            if (!b.width || !b.height || b.bottom < 0 || b.top > vh || b.right < 0 || b.left > vw) continue;
            // 有動態時：外框是轉過、縮放過的，中心不變；大小用原本的大小乘上縮放
            const m = window.Motion && Motion.of(el);
            const sc = m ? m.s : 1, bw = m ? el.offsetWidth * sc : b.width, bh = m ? el.offsetHeight * sc : b.height;
            R.set([(b.left + b.width / 2) * px, h - (b.top + b.height / 2) * px, bw / 2 * px, bh / 2 * px], n * 4);
            const rad = (parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0) * sc;
            const kind = el.classList.contains('btn-primary') ? (el.disabled ? 2 : 1)
              : el.classList.contains('star') ? 4
              : el.getAttribute('aria-pressed') === 'true' && (el.classList.contains('genre') || el.parentElement.classList.contains('m-genres')) ? 3 : 0;
            K.set([Math.min(rad, bh / 2) * px, kind, el === hot ? hotAmt : 0, m ? -m.r * Math.PI / 180 : 0], n * 4);
            F.set(m ? [Math.max(0, Math.min(1, (m.s - 1) / 0.08 - m.y / 10)), m.flash, m.flowAt ? -shaderTime(m.flowAt) * 0.9 : 0, 0] : [0, 0, 0, 0], n * 4);
            n++;
          }
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, w, h);
        gl.useProgram(G.p);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.uniform1i(G.u.uTex, 0);
        gl.uniform2f(G.u.uRes, w, h);
        gl.uniform1f(G.u.uTime, frozen);
        gl.uniform1f(G.u.uLight, light);
        gl.uniform1f(G.u.uPx, px);
        gl.uniform1f(G.u.uN, n);
        gl.uniform4fv(G.u.uR, R); gl.uniform4fv(G.u.uK, K); gl.uniform4fv(G.u.uF, F);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      };
    } catch (e) {
      console.warn('背景 shader 無法使用，改用 CSS 背景', e);
      canvas.remove(); canvas = null; gl = null; root.classList.add('no-gl');
    }
  }

  // 找出直接放在背景上的按鈕：一路往上的容器都沒有底色、不是浮動的列、不在對話框裡
  function isTransparent(cs) {
    const bg = cs.backgroundColor;
    return (bg === 'transparent' || /rgba\(.*,\s*0\)$/.test(bg)) && cs.backgroundImage === 'none'
      && (cs.backdropFilter || cs.webkitBackdropFilter || 'none') === 'none';
  }
  function onBackground(el) {
    if (el.closest('dialog, .sheet, .glass, .notice')) return false;
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      const cs = getComputedStyle(a);
      if (!isTransparent(cs) || cs.position === 'fixed' || cs.position === 'sticky') return false;
    }
    return true;
  }
  function refresh() {
    const next = glassOn() ? [...document.querySelectorAll(GLASS_SEL)].filter(onBackground) : [];
    for (const el of targets) if (!next.includes(el)) el.classList.remove('lg');
    for (const el of next) if (!el.classList.contains('lg')) el.classList.add('lg');
    targets = next;
    if (root.classList.contains('lg-on') !== next.length > 0) root.classList.toggle('lg-on', next.length > 0);
    kick();
  }

  let last = 0, refreshTimer = 0;
  function loop(now) {
    raf = 0;
    if (!draw || document.hidden || !enabled()) { prevTick = 0; return; }
    const target = hot ? (pressing ? 1 : 0.35) : 0;
    const animating = Math.abs(hotAmt - target) > 0.01;
    if (animating) hotAmt += (target - hotAmt) * 0.3;
    else hotAmt = target;
    if (animating || moving()) {
      if (prevTick) {
        const gap = now - prevTick;
        if (gap < 500) avgGap = avgGap * 0.9 + gap * 0.1;
        if (avgGap > 50 && quality > 0.15) { quality *= 0.8; avgGap = 33; fastFor = 0; }
        else if (avgGap < 24 && quality < 1 && (fastFor += gap) > 3000) { quality = Math.min(1, quality * 1.15); fastFor = 0; }
      }
      prevTick = now;
      if (now - last >= 33 || animating) { last = now; draw(now); }
      raf = requestAnimationFrame(loop);
    } else { prevTick = 0; draw(now); }
  }
  function kick() { if (!raf && draw) raf = requestAnimationFrame(loop); }
  // 給 motion.js 用：按鈕在動的時候每格當下重畫玻璃（不等下一格、不受 30 fps 限制），玻璃才不會慢一格
  window.BG = {
    onBackground,
    paint(now) { if (draw && enabled() && !document.hidden) { last = now; draw(now); } },
  };
  function later() { clearTimeout(refreshTimer); refreshTimer = setTimeout(refresh, 120); kick(); }

  function apply() {
    if (enabled()) {
      if (!canvas && !root.classList.contains('no-gl')) setup();
      if (canvas) canvas.hidden = false;
    } else if (canvas) canvas.hidden = true;
    refresh();
  }

  function start() {
    apply();
    for (const m of [contrastMore, lessGlass, lessMotion]) m.addEventListener('change', apply);
    addEventListener('resize', kick);
    // 捲動時當下就重畫（不等下一格、不受 30 fps 限制），玻璃才會跟著按鈕走，不會被甩在後面
    addEventListener('scroll', () => { if (draw && enabled() && !document.hidden) draw(performance.now()); }, { capture: true, passive: true });
    document.addEventListener('visibilitychange', kick);
    // 畫面內容換了（換畫面、展開設定、按鈕停用…）就重新找按鈕、重畫一次
    // motion.js 每格改按鈕的 transform（和畫面震動），那些不算內容換了，不然一直重設計時、永遠等不到重新找按鈕。
    // 按鈕被重畫（例如選了曲風）時下一格就重新找，玻璃不會閃一下變回實心
    new MutationObserver((recs) => {
      let any = false, now = false;
      for (const r of recs) {
        if (r.type === 'attributes' && r.attributeName === 'style' && (r.target.classList.contains('mo') || r.target.tagName === 'MAIN')) continue;
        any = true; if (r.type === 'childList') now = true;
      }
      if (now) requestAnimationFrame(refresh);
      if (any) later();
    }).observe(document.body, { subtree: true, childList: true, attributes: true,
      attributeFilter: ['hidden', 'class', 'open', 'disabled', 'style'] });
    new MutationObserver(() => { later(); }).observe(root, { attributes: true, attributeFilter: ['data-theme', 'class'] });
    document.addEventListener('transitionend', kick, true);
    // 滑過時玻璃亮一點，按下去時脹起來、更亮
    const pick = (e) => (e.target.closest ? e.target.closest('.lg') : null);
    addEventListener('pointerover', (e) => { if (!pressing) { const el = pick(e); if (el !== hot) { hot = el; hotAmt = 0; } kick(); } });
    addEventListener('pointerdown', (e) => { const el = pick(e); if (el) { hot = el; pressing = true; kick(); } });
    const up = () => { pressing = false; kick(); };
    addEventListener('pointerup', up); addEventListener('pointercancel', up);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
