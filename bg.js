/* 背景與液態玻璃（主機、玩家、主持人三個畫面共用）
   - 背景：紅綠兩色的絲緞慢慢起伏，皺褶上有金色光澤，加上一直亮著、不時閃得更亮的金粉
   - 液態玻璃：直接放在背景上的膠囊按鈕（.btn-primary、.btn-ghost）和選中的曲風，由 shader 畫出
     玻璃的折射、色散、邊緣高光和落影；按鈕本身變透明，只負責字和點擊範圍
   - 玻璃後面的亮度會被限制：淺色字的玻璃不會亮到讓字低於 5:1，深色字的玻璃（淺色模式、主要按鈕）不會暗到讓字低於 5.9:1
   - 主要按鈕（.btn-primary）是彩繪玻璃：強調色 --accent-tint 幾乎不透明地染進玻璃，保留邊緣高光；一個畫面只有這一顆染色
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
  // 畫成玻璃的元素：直接放在背景上的按鈕、曲風（選中的那個有流光金邊）、最後 5 秒的「可以只猜歌手」膠囊（也有流光金邊）、搶答鈕，以及標題前的星星
  const GLASS_SEL = '.btn-primary, .btn-ghost, .genre, .m-genres button, .star, .buzz, .glass-pill, .color-list .marble';  // .glass-pill：不是按鈕的玻璃（電視的曲風、讀秒、直寫提示、搶答和公布答案面板）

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
uniform vec4 uK[${MAX}];   // 圓角、種類（0 一般、1 主要按鈕的彩繪玻璃、2 停用、3 選中的曲風、4 星星、5 玩家色的搶答鈕）、按壓／滑過程度、旋轉（弧度，逆時針）
uniform vec4 uF[${MAX}];   // 浮起量 0～1（影子用）、按下的閃光 0～1、流光相位、未用
uniform vec3 uC[${MAX}];   // 玩家色（搶答鈕）或強調色（主要按鈕），sRGB 0～1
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
  if (abs(kind - 4.0) < 0.5) { float rs = min(hb.x, hb.y) * 1.05; return sdStar5(p + vec2(0.0, rs * 0.1), rs, 0.5) - rs * 0.08; }
  return sdBox(p, hb, rr);
}

void main() {
  vec2 fc = gl_FragCoord.xy;
  float sd = 1e5, shadow = 0.0;
  vec4 R = vec4(0.0), K = vec4(0.0), F = vec4(0.0);
  vec3 C = vec3(0.0);
  bool hit = false;
  for (int i = 0; i < ${MAX}; i++) {
    if (float(i) >= uN) break;
    vec4 r = uR[i], k = uK[i], f = uF[i];
    vec2 hb = r.zw + 2.5 * uPx * k.z;                      // 按下去時玻璃微微脹大
    float rr = min(k.x, hb.y);
    float d = shape(rot(fc - r.xy, -k.w), hb, rr, k.y);
    // 落影：浮起來（放大、往上彈）時影子往下移、變大變淡
    float ds = shape(rot(fc - r.xy + vec2(0.0, (5.0 + 14.0 * f.x) * uPx), -k.w), hb, rr, k.y);
    shadow = max(shadow, exp(-max(ds, 0.0) / ((12.0 + 16.0 * f.x) * uPx)) * step(0.0, d) * mix(0.45, 0.16, uLight) * (1.0 - 0.25 * f.x));
    if (d < uPx) { hit = true; sd = d; R = vec4(r.xy, hb); K = k; F = f; C = uC[i]; }   // 外面一個像素也算，用來把邊緣抗鋸齒
  }
  vec3 col;
  if (!hit) {
    col = scene(fc) * (1.0 - shadow);
  } else {
    float depth = max(-sd, 0.0), rr = min(K.x, R.w);
    bool star = abs(K.y - 4.0) < 0.5, buzz = K.y > 4.5, picked = abs(K.y - 3.0) < 0.5;
    vec2 p = rot(fc - R.xy, -K.w);                         // 玻璃自己的座標（跟著按鈕一起轉）
    vec2 n = rot(normalize(vec2(shape(p + vec2(1.0, 0.0), R.zw, rr, K.y) - shape(p - vec2(1.0, 0.0), R.zw, rr, K.y),
                                shape(p + vec2(0.0, 1.0), R.zw, rr, K.y) - shape(p - vec2(0.0, 1.0), R.zw, rr, K.y)) + 1e-5), K.w);
    // 玻璃邊緣是一圈弧面：越靠邊越彎、折射越強；中間把背後放大
    float bevel = star ? min(R.z, R.w) * 0.24 : buzz ? R.w * 0.22 : min(R.w, 30.0 * uPx);   // 搶答鈕的弧邊寬一點，看起來像一顆圓頂
    float k = 1.0 - clamp(depth / bevel, 0.0, 1.0);
    float bend = k * k;
    vec2 base = R.xy + (fc - R.xy) * 0.78;
    vec2 off = n * bend * bevel * 3.2;
    // 色散：紅綠藍折射量略有不同，邊緣透出一點彩虹邊
    vec3 c = vec3(scene(base - off * 0.9).r, scene(base - off).g, scene(base - off * 1.14).b);
    c = star ? c * 1.1 + 0.035                                   // 星星：不加飽和度，透出背後原本的顏色
             : mix(vec3(dot(c, W)), c, 1.25) * 1.15 + mix(0.035, 0.06, uLight);
    c += vec3(0.035) * clamp(p.y / R.w, -1.0, 1.0);   // 上緣稍亮、下緣稍暗，看得出厚度
    if (abs(K.y - 2.0) < 0.5) c = mix(c, vec3(dot(c, W)), 0.6);   // 停用：去掉顏色
    else if (abs(K.y - 1.0) < 0.5) {
      // 彩繪玻璃：強調色幾乎不透明地染進玻璃。像有色玻璃濾光，只取背後的明暗、不混進背後的紅綠，顏色才乾淨
      float bl = dot(pow(max(c, 0.0), vec3(2.2)), W);
      c = pow(pow(C, vec3(2.2)) * (0.9 + 0.35 * smoothstep(0.0, 0.25, bl)) * (1.0 + 0.08 * clamp(p.y / R.w, -1.0, 1.0)), vec3(1.0 / 2.2));
    }
    else if (buzz) c = mix(c, c * (C * 1.6 + 0.15), 0.7);   // 搶答鈕：透明玻璃，只帶一點玩家色（外圈另有玩家色的細邊）
    float a = 2.3 + 0.35 * sin(uTime * 0.25);                     // 光從左上照來，會慢慢移動
    vec2 L = vec2(cos(a), sin(a));
    float facing = dot(n, L);
    c += bend * 0.35 * pow(max(facing, 0.0), 3.0) * (1.0 + 0.6 * K.z);
    c *= 1.0 - 0.18 * bend * max(-facing, 0.0);
    // 字的對比（用 WCAG 的相對亮度算，先把顏色轉成線性）：
    // 深色玻璃上是淺色字，玻璃後面最亮只到 0.13（象牙白字 ≥ 5:1）；
    // 淺色玻璃上是深色字，玻璃後面最暗只到 0.30（深色字 ≥ 5.9:1）；彩繪玻璃見下面
    vec3 cl = pow(max(c, 0.0), vec3(2.2));
    float lum = dot(cl, W);
    bool gold = K.y > 0.5 && K.y < 1.5;
    // 彩繪玻璃上是深色字（--on-accent）：玻璃最暗只到 0.32，照比例提亮、不改顏色（≥ 6:1）。
    // 沒有定期掃過的流光；只有滑過、按下時亮（和 Liquid Glass 一樣，互動才有反應）
    if (gold) { if (lum < 0.32) cl *= 0.32 / max(lum, 0.01); }
    else if (uLight < 0.5) { if (lum > 0.13) cl *= 0.13 / lum; }
    else if (lum < 0.30) cl = mix(cl, vec3(1.0), (0.30 - lum) / (1.0 - lum));
    cl += vec3(1.0, 0.85, 0.55) * F.y * (buzz ? 0.35 : 0.10);   // 按下的一瞬間亮一下（0.2 秒內退掉）
    c = pow(cl, vec3(1.0 / 2.2));
    // 很細的亮邊：迎光那側最亮，對面那側也透出一點（只在最外緣，不在字的後面）
    float rim = smoothstep(1.8 * uPx, 0.0, depth - 0.5 * uPx);
    float spec = rim * (0.18 + 0.9 * pow(max(facing, 0.0), 2.0) + 0.45 * pow(max(-facing, 0.0), 3.0));
    vec3 sc = vec3(1.0, 0.97, 0.92);
    col = c + sc * spec * (1.0 + 0.6 * K.z) * mix(1.0, 0.7, uLight) * (star ? 1.6 : 1.0);   // 星星的亮邊亮一點（和樣本一樣）
    if (uLight > 0.5) col = mix(col, col * 0.75, rim * 0.5 * max(-facing, 0.0));  // 淺色時背光那側描一點暗邊
    if (picked || gold) {   // 彩繪玻璃（主要按鈕）也有同一圈流光金邊
      // 選中的曲風：一圈金邊（約 4 個 CSS 像素，只在最外緣，不在字的後面），兩道光沿著金邊慢慢繞
      float band = 1.0 - smoothstep(3.2 * uPx, 4.6 * uPx, depth);
      vec2 q = p / R.zw;
      float ang = atan(q.y, q.x) - uTime * 0.9 - F.z;   // 剛選中時，流光從右邊開始繞
      float flow = pow(0.5 + 0.5 * cos(ang), 14.0) + 0.6 * pow(0.5 + 0.5 * cos(ang + 3.14159), 14.0);
      vec3 goldEdge = mix(vec3(0.80, 0.58, 0.22), vec3(0.98, 0.80, 0.42), 0.5 + 0.5 * facing);
      col = mix(col, goldEdge, band * 0.92) + vec3(1.0, 0.92, 0.70) * band * flow * 1.4;
    }
    if (buzz) { float bb = 1.0 - smoothstep(3.0 * uPx, 4.4 * uPx, depth); col = mix(col, C, bb * 0.95); }   // 搶答鈕：一圈玩家色的細邊（約 4 個 CSS 像素，只在最外緣）
    // 邊緣抗鋸齒：按鈕被轉了一點點時，斜的邊和亮邊才不會變成一段一段的
    col = mix(scene(fc) * (1.0 - shadow), col, clamp(0.5 - sd / uPx, 0.0, 1.0));
  }
  col += (hash(fc + fract(uTime)) - 0.5) / 255.0;   // 抖色，避免漸層出現色帶
  gl_FragColor = vec4(col, 1.0);
}`;

  let canvas = null, gl = null, draw = null, raf = 0;
  // 自動調整解析度：裝置跑不動時（每格超過 1/20 秒）就降低解析度，
  // 免得拖慢整個頁面（例如手把的按鍵偵測）；跑得很順時再慢慢調回來
  let quality = 1, avgGap = 33, prevTick = 0, fastFor = 0;
  const R = new Float32Array(MAX * 4), K = new Float32Array(MAX * 4), F = new Float32Array(MAX * 4), C = new Float32Array(MAX * 3);
  // 搶答鈕的玩家色：讀 CSS 變數 --c（#rrggbb），讀不到就用金色
  function hexRGB(v) { const m = /^#?([0-9a-f]{6})$/i.exec((v || '').trim()); const n = m ? parseInt(m[1], 16) : 0xf6c453; return [(n >> 16) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; }
  let targets = [];
  let hot = null, hotAmt = 0, pressing = false;

  // ---------- 動態（照「按鈕動態預覽」demo）----------
  // 每顆玻璃按鈕有位移、縮放、旋轉四個量，各自用彈簧朝目標彈過去（阻尼比約 0.5，會稍微超過再回來）：
  // - 出現時（換畫面、按鈕顯示出來）：像發牌一樣一張張彈進來
  // - 滑鼠滑過、手把或鍵盤選到：放大、浮起、朝游標傾斜，晃一下；按住時壓扁，放開彈回來
  // - 曲風平常會輕輕飄；按下去會彈一下、晃一下、噴金粉，金邊的流光從右邊重新開始繞
  // - 金色按鈕：噴金粉；「開始遊戲」畫面再震一下
  // 減少動態效果時全部不做（按鈕停在原位，只有亮度變化）
  let shaderTime = 40;
  const spring = new WeakMap();
  const SK = 380, SC = 20;
  const isTile = (el) => el.classList.contains('genre') || (el.parentElement && el.parentElement.classList.contains('m-genres'));
  const springy = (el) => !el.classList.contains('star');
  let ptr = { x: -1e4, y: -1e4, mouse: false };
  let lastStep = 0, wave = 0, shakeT = -1e4, shakeEl = null, fxOn = false;
  function sp(el) {
    let m = spring.get(el);
    if (!m) {
      m = { x: 0, y: 0, s: 1, r: 0, vx: 0, vy: 0, vs: 0, vr: 0, hover: 0, h: 0, press: false, flash: 0, flowPh: 0,
        phase: Math.random() * 6.283, enterAt: 0, shown: false, live: false, lift: 0, cx: 0, cy: 0, w: 1, hh: 1 };
      spring.set(el, m);
    }
    return m;
  }
  const wiggle = (m, amt) => { m.vr += (Math.random() < 0.5 ? -1 : 1) * amt; };
  function clearMotion(el) {
    const m = spring.get(el);
    if (m && m.live) { m.live = false; el.style.transform = ''; }
  }
  // 金粉噴發：畫在一張蓋在最上面、點不到的畫布上，只有在噴的時候才畫
  let fx = null, g2 = null, parts = [];
  function burst(el, n) {
    if (!moving()) return;
    if (!fx) {
      fx = document.createElement('canvas'); fx.id = 'fx-canvas'; fx.setAttribute('aria-hidden', 'true');
      document.body.append(fx); g2 = fx.getContext('2d');
    }
    const b = el.getBoundingClientRect(), cx = b.left + b.width / 2, cy = b.top + b.height / 2;
    const w = el.offsetWidth / 2, h = el.offsetHeight / 2;
    const k = Math.min(1.6, Math.max(0.7, Math.min(innerWidth, innerHeight) / 700));  // 大螢幕上金粉飛遠一點
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, v = (180 + Math.random() * 320) * k;
      parts.push({ x: cx + Math.cos(a) * w * 0.9, y: cy + Math.sin(a) * h * 0.9, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 120 * k,
        life: 0, max: 0.55 + Math.random() * 0.4, sz: (2.5 + Math.random() * 3.5) * k, tw: Math.random() * 6 });
    }
  }
  function drawParts(dt) {
    if (!fx) return;
    const d = devicePixelRatio || 1, W = Math.round(innerWidth * d), H = Math.round(innerHeight * d);
    if (fx.width !== W || fx.height !== H) { fx.width = W; fx.height = H; }
    g2.clearRect(0, 0, W, H);
    parts = parts.filter((p) => (p.life += dt) < p.max);
    for (const p of parts) {
      p.vy += 520 * dt; p.vx *= 0.985; p.x += p.vx * dt; p.y += p.vy * dt;
      const k = 1 - p.life / p.max, tw = 0.6 + 0.4 * Math.sin(p.life * 30 + p.tw);
      g2.fillStyle = `rgba(255,${200 + 40 * tw | 0},${120 + 60 * tw | 0},${(k * tw).toFixed(3)})`;
      const r0 = (p.sz * k + 0.5) * d, l0 = r0 * (2.2 + 1.6 * tw);
      g2.beginPath(); g2.arc(p.x * d, p.y * d, r0 * 0.6, 0, 6.283); g2.fill();
      // 小圓點加四道細光芒，和背景的金粉一樣
      g2.fillRect(p.x * d - l0, p.y * d - r0 * 0.18, l0 * 2, r0 * 0.36); g2.fillRect(p.x * d - r0 * 0.18, p.y * d - l0, r0 * 0.36, l0 * 2);
    }
    if (!parts.length) { fx.width = fx.width; }
  }
  // 一格動態：更新每顆按鈕的彈簧、寫進 transform。回傳是否還在動（還在動就每格都畫）
  function stepMotion(now) {
    const dt = Math.min(0.033, Math.max(0.001, (now - (lastStep || now - 16)) / 1000));
    lastStep = now;
    if (!moving() || !glassOn()) {
      for (const el of targets) clearMotion(el);
      if (shakeEl) { shakeEl.style.transform = ''; shakeEl = null; }
      parts = []; if (fx) drawParts(0);
      setFx(false);
      return false;
    }
    const t = now / 1000;
    let busy = false, entering = false;
    let order = 0;
    for (const el of targets) {
      if (!springy(el)) continue;
      const m = sp(el);
      const shown = el.getClientRects().length > 0;
      if (!shown) { m.shown = false; continue; }
      const tile = isTile(el);
      if (!m.shown) {
        // 剛出現：從下面（曲風）或上面（工具列的按鈕）稍微歪著、縮小，一張張彈進來
        m.shown = true;
        if (now - wave > 600) wave = now;
        m.enterAt = wave + Math.min(order++ * 45, 420);
        m.x = (Math.random() - 0.5) * 24; m.y = tile ? 28 : -14; m.r = (Math.random() - 0.5) * (tile ? 14 : 8); m.s = 0.86;
        m.vx = m.vy = m.vr = m.vs = 0;
      }
      const active = now >= m.enterAt;
      if (!active) entering = true;
      const off = el.disabled || el.getAttribute('aria-disabled') === 'true';
      m.h += ((off ? 0 : m.hover) - m.h) * Math.min(1, dt * 14);
      let ts = 1 + (tile ? 0.045 : 0.06) * m.h, ty = -4 * m.h, tr = 0, tx = 0;
      // 只有滑鼠真的在按鈕上才往游標方向歪；鍵盤／程式給的焦點只浮起來，不要歪向遠處的游標
      if (m.over && ptr.mouse && !off) {
        const ux = Math.max(-1, Math.min(1, (ptr.x - m.cx) / (m.w / 2))), uy = Math.max(-1, Math.min(1, (ptr.y - m.cy) / m.hh));
        tr = ux * (tile ? 2.2 : 3) * m.h; tx = ux * 3 * m.h; ty += uy * 2 * m.h;
      }
      if (m.press && !off) { ts = el.classList.contains('buzz') ? 0.9 : 0.94; ty = 1; }
      if (tile) { tr += Math.sin(t * 0.9 + m.phase) * 0.7; ty += Math.sin(t * 1.3 + m.phase * 1.7) * 2; }
      if (!active) { ts = m.s; tx = m.x; ty = m.y; tr = m.r; }
      m.vx += (SK * (tx - m.x) - SC * m.vx) * dt; m.x += m.vx * dt;
      m.vy += (SK * (ty - m.y) - SC * m.vy) * dt; m.y += m.vy * dt;
      m.vs += (SK * (ts - m.s) - SC * m.vs) * dt; m.s += m.vs * dt;
      m.vr += (SK * (tr - m.r) - SC * 1.1 * m.vr) * dt; m.r += m.vr * dt;
      m.flash = Math.max(0, m.flash - dt * 5);
      m.lift = Math.max(0, Math.min(1, (m.s - 1) / 0.08 + (-m.y) / 10));
      if (Math.abs(m.vx) + Math.abs(m.vy) + Math.abs(m.vr) + Math.abs(m.vs) * 40 > 0.4 || m.flash > 0 || Math.abs(m.h - m.hover) > 0.01) busy = true;
      m.live = true;
      el.style.transform = `translate(${m.x.toFixed(2)}px,${m.y.toFixed(2)}px) rotate(${m.r.toFixed(3)}deg) scale(${m.s.toFixed(4)})`;
    }
    // 讀外框放在寫完 transform 之後，一格只排版一次
    for (const el of targets) {
      const m = spring.get(el);
      if (!m || !m.live) continue;
      const b = el.getBoundingClientRect();
      m.cx = b.left + b.width / 2; m.cy = b.top + b.height / 2; m.w = el.offsetWidth || 1; m.hh = (el.offsetHeight || 2) / 2;
    }
    // 畫面震一下（0.35 秒）
    const st = (now - shakeT) / 1000;
    if (shakeEl) {
      if (st < 0.35) {
        const a = (1 - st / 0.35) * 6;
        shakeEl.style.transform = `translate(${(Math.sin(st * 90) * a).toFixed(2)}px,${(Math.cos(st * 73) * a * 0.6).toFixed(2)}px)`;
        busy = true;
      } else { shakeEl.style.transform = ''; shakeEl = null; }
    }
    if (parts.length) { busy = true; drawParts(dt); }
    // 進場、震動時按鈕可能暫時超出畫面：這段時間不讓頁面出現捲軸
    setFx(entering || !!shakeEl);
    return busy || entering;
  }
  function setFx(on) {
    if (on === fxOn) return;
    fxOn = on;
    if (on) root.setAttribute('data-fx', ''); else root.removeAttribute('data-fx');
  }
  // 搶答鈕在準備中被按：整顆按鈕（玻璃、圖示、字）一起左右搖三下，表示「這次不算」
  window.lgNope = function (el) { if (!moving() || !el.classList.contains('lg')) return false; const m = sp(el); [[0, -620], [110, 760], [220, -560], [330, 300]].forEach(([at, v]) => setTimeout(() => { m.vx += v; m.vr += v * 0.06; kick(); }, at)); return true; };
  function onClick(e) {
    const el = e.target.closest ? e.target.closest('.lg') : null;
    if (!el || el.disabled || el.getAttribute('aria-disabled') === 'true' || !moving() || !springy(el)) return;
    const m = sp(el);
    if (isTile(el)) { m.vs += 3.2; wiggle(m, 260); m.flowPh = -shaderTime * 0.9; burst(el, 18); }
    else if (el.classList.contains('buzz')) { m.vs += 3.4; wiggle(m, 220); burst(el, 40); }
    else if (el.classList.contains('btn-primary')) {
      m.vs += 2.5; burst(el, 26);
      if (el.id === 'start-btn') { shakeT = performance.now(); shakeEl = document.getElementById('app') || document.querySelector('main'); }
    } else { m.vs += 1.6; wiggle(m, 120); }
    kick();
  }

  const enabled = () => !contrastMore.matches;
  // iPhone 打開鍵盤時，Safari 會把整頁（連固定的背景畫布）往上推，玻璃會畫錯位置：
  // 手機上正在輸入文字時先關掉玻璃，按鈕改用一般樣式，收起鍵盤再開回來
  const typing = () => { const a = document.activeElement; return !!a && matchMedia('(pointer: coarse)').matches && a.matches('input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, [contenteditable]'); };
  const glassOn = () => enabled() && !lessGlass.matches && !!gl && !typing();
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
        for (const n of ['uRes', 'uTime', 'uLight', 'uPx', 'uN', 'uR', 'uK', 'uF', 'uC', 'uTex']) u[n] = gl.getUniformLocation(p, n);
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
        shaderTime = frozen;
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
          const cr = canvas.getBoundingClientRect();
          for (const el of targets) {
            if (n >= MAX) break;
            const r0 = el.getBoundingClientRect();
            // 位置換算成畫布自己的座標（畫布被推走時也對得上）
            const b = { left: r0.left - cr.left, top: r0.top - cr.top, right: r0.right - cr.left, bottom: r0.bottom - cr.top, width: r0.width, height: r0.height };
            if (!b.width || !b.height || b.bottom < 0 || b.top > vh || b.right < 0 || b.left > vw) continue;
            // 有動態時，按鈕被轉了、縮放了：中心還是外框的中心，大小用排版的大小乘上縮放
            const m = spring.get(el), live = m && m.live;
            const hw = live ? el.offsetWidth / 2 * m.s : b.width / 2, hh = live ? el.offsetHeight / 2 * m.s : b.height / 2;
            R.set([(b.left + b.width / 2) * px, h - (b.top + b.height / 2) * px, hw * px, hh * px], n * 4);
            const rs = getComputedStyle(el).borderTopLeftRadius;
            const rad = el.matches('.buzz, .marble') ? el.offsetWidth / 2   // 搶答鈕一定是正圓（不受外面的按鈕樣式影響）
              : (parseFloat(rs) || 0) * (rs.endsWith('%') ? el.offsetWidth / 100 : 1);
            const buzz = el.matches('.buzz, .marble');   // 玩家手機選色的玻璃外圈和搶答鈕同一種玻璃
            const kind = buzz ? (el.disabled || el.getAttribute('aria-disabled') === 'true' ? 2 : 5)
              : el.classList.contains('btn-primary') ? (el.disabled ? 2 : 1)
              : el.classList.contains('star') ? 4
              : el.classList.contains('btn-lock') ? 3   // 主持人手機「鎖定倒數」：和選中曲風一樣的流光金邊
              : el.classList.contains('picked') ? 3      // 電視「自選音樂」：這局用自選音樂時，和選中曲風一樣的流光金邊
              : (el.getAttribute('aria-pressed') === 'true' && (el.classList.contains('genre') || el.parentElement.classList.contains('m-genres'))) ? 3 : 0;
            K.set([Math.min(rad * (live ? m.s : 1), hw, hh) * px,  // 圓角不超過短邊的一半（直的膠囊才不會變橢圓）
               kind, el === hot ? hotAmt : 0, live ? -m.r * Math.PI / 180 : 0], n * 4);
            F.set(live ? [m.lift, m.flash, m.flowPh, 0] : [0, 0, 0, 0], n * 4);
            C.set(buzz ? hexRGB(getComputedStyle(el).getPropertyValue('--c')) : kind === 1 ? hexRGB(getComputedStyle(el).getPropertyValue('--accent-tint')) : [0, 0, 0], n * 3);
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
        gl.uniform4fv(G.u.uR, R); gl.uniform4fv(G.u.uK, K); gl.uniform4fv(G.u.uF, F); gl.uniform3fv(G.u.uC, C);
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
    if (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true })) return false;  // 藏起來（visibility: hidden）的不畫玻璃
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      if (a.classList.contains('glass-pill')) continue;   // 玻璃面板（電視的搶答、公布答案）：裡面的按鈕直接畫在背景上，跟面板一起成玻璃
      const cs = getComputedStyle(a);
      if (!isTransparent(cs) || cs.position === 'fixed' || cs.position === 'sticky') return false;
    }
    return true;
  }
  function refresh() {
    const next = glassOn() ? [...document.querySelectorAll(GLASS_SEL)].filter(onBackground) : [];
    for (const el of targets) if (!next.includes(el)) { el.classList.remove('lg'); clearMotion(el); }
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
    const springing = stepNeeded(now);
    if (animating || moving() || springing) {
      if (prevTick) {
        const gap = now - prevTick;
        if (gap < 500) avgGap = avgGap * 0.9 + gap * 0.1;
        if (avgGap > 50 && quality > 0.15) { quality *= 0.8; avgGap = 33; fastFor = 0; }
        else if (avgGap < 24 && quality < 1 && (fastFor += gap) > 3000) { quality = Math.min(1, quality * 1.15); fastFor = 0; }
      }
      prevTick = now;
      if (now - last >= 33 || animating || springing) { last = now; motionBusy = stepMotion(now); draw(now); }
      raf = requestAnimationFrame(loop);
    } else { prevTick = 0; motionBusy = stepMotion(now); draw(now); }
  }
  // 彈簧還在動時，每一格都要畫（不受 30 fps 限制），字和玻璃才會一起動
  let motionBusy = false;
  const stepNeeded = () => motionBusy && moving() && glassOn();
  function kick() { if (!raf && draw) raf = requestAnimationFrame(loop); }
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
    // 鍵盤打開／收起：重新決定要不要玻璃，跟著可見範圍重畫
    document.addEventListener('focusin', later); document.addEventListener('focusout', later);
    if (window.visualViewport) { visualViewport.addEventListener('resize', kick); visualViewport.addEventListener('scroll', kick); }
    // 捲動時當下就重畫（不等下一格、不受 30 fps 限制），玻璃才會跟著按鈕走，不會被甩在後面
    addEventListener('scroll', () => { if (draw && enabled() && !document.hidden) draw(performance.now()); }, { capture: true, passive: true });
    document.addEventListener('visibilitychange', kick);
    // 畫面內容換了（換畫面、展開設定、按鈕停用…）就重新找按鈕、重畫一次
    // 動態每一格都會改按鈕和畫面的 style（transform），那些不算內容改變
    new MutationObserver((recs) => {
      if (recs.some((r) => !(r.type === 'attributes' && r.attributeName === 'style' && (r.target.classList.contains('lg') || r.target === shakeEl || r.target.id === 'app')))) later();
    }).observe(document.body, { subtree: true, childList: true, attributes: true,
      attributeFilter: ['hidden', 'class', 'open', 'disabled', 'style', 'aria-pressed', 'aria-disabled'] });
    new MutationObserver(() => { later(); }).observe(root, { attributes: true, attributeFilter: ['data-theme', 'class'] });
    document.addEventListener('transitionend', kick, true);
    // 滑過時玻璃亮一點，按下去時脹起來、更亮
    const pick = (e) => (e.target.closest ? e.target.closest('.lg:not(.glass-pill)') : null);  // 不是按鈕的玻璃不會被滑過、按下
    addEventListener('pointerover', (e) => { if (!pressing) { const el = pick(e); if (el !== hot) { hot = el; hotAmt = 0; } kick(); } });
    addEventListener('pointerdown', (e) => { const el = pick(e); if (el) { hot = el; pressing = true; const m = sp(el); m.press = true; m.flash = 1; kick(); } });
    const up = () => {
      pressing = false;
      for (const el of targets) { const m = spring.get(el); if (m && m.press) { m.press = false; if (moving()) m.vs += 2.2; } }
      kick();
    };
    // 動態：滑鼠滑過（觸控不算，免得手指一碰就歪）、手把或鍵盤選到
    addEventListener('pointermove', (e) => { ptr = { x: e.clientX, y: e.clientY, mouse: e.pointerType === 'mouse' }; }, { passive: true });
    addEventListener('pointerover', (e) => {
      const el = pick(e);
      if (!el || e.pointerType !== 'mouse' || (e.relatedTarget && el.contains(e.relatedTarget))) return;
      ptr = { x: e.clientX, y: e.clientY, mouse: true };
      const m = sp(el); m.hover = 1; m.over = true; if (moving() && !el.disabled) wiggle(m, 90); kick();
    });
    addEventListener('pointerout', (e) => {
      const el = pick(e);
      if (!el || (e.relatedTarget && el.contains(e.relatedTarget))) return;
      const m = sp(el); m.hover = 0; m.over = false; m.press = false; kick();
    });
    document.addEventListener('focusin', (e) => {
      const el = pick(e);
      if (!el || !el.matches(':focus-visible') || !document.documentElement.classList.contains('kb-nav')) return;
      const m = sp(el); m.hover = 1; if (moving()) wiggle(m, 60); kick();
    });
    document.addEventListener('focusout', (e) => { const el = pick(e); if (el && !el.matches(':hover')) { sp(el).hover = 0; kick(); } });
    document.addEventListener('click', onClick, true);
    addEventListener('pointerup', up); addEventListener('pointercancel', up);
  }

  // 給遊戲用：讓一片玻璃（最後 5 秒的倒數膠囊）彈一下，字和玻璃一起動
  window.GlassFX = {
    pulse(el, amt = 4.2) {
      if (!el || !moving() || !el.classList.contains('lg')) return;
      const m = sp(el); m.vs += amt; wiggle(m, 220); kick();
    },
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
