// 遊戲規則：電視大廳「遊戲規則」按鈕打開的玩法動畫，給現場觀眾看懂怎麼玩、怎麼計分（口頭回答模式）
// - 一段一段自動往下播，上方段落可以點、←／→ 換段、Esc 或「關閉」回大廳
// - 打開時 #app 整個藏起來，#howto 直接放在背景上，bg.js 才會把手機和搶答鈕畫成液態玻璃
// - 白熱化那一段只用探照燈（final-fx.js FinalFX.spot），和遊戲裡一致，不放火焰
(() => {
  const $ = (id) => document.getElementById(id);
  const app = $('app'), how = $('howto'), sc = $('hw-sc'), chs = $('hw-chs'), openBtn = $('howto-btn');
  if (!how || !sc || !openBtn) return;
  const icon = (n) => UI.icon(n);

  // 示範的三組玩家。手機畫面就是玩家手機頁（play.html?demo=1）本身，這裡只餵假的遊戲狀態給它
  const P = { b: { id: 'b', n: 'Bella', c: '#fe98ca' }, m: { id: 'm', n: '小明', c: '#6cc9fd' }, h: { id: 'h', n: '阿華', c: '#bcb2fd' } };
  const PL = [P.b, P.m, P.h];
  const PW = 393; // 手機頁照 iPhone 的寬度排，再整個縮到手機框裡
  const phone = (p, w, x, y, dl = 0) => `<div class="hw-ph glass-pill hw-rise" data-p="${p.id}" style="--w:${w}em;left:${x}em;top:${y}em;--dl:${dl}s"><div class="hw-scr"><iframe class="hw-if" src="play.html?demo=1" tabindex="-1" aria-hidden="true" title="${p.n}的手機"></iframe></div></div>`;
  const st = (me, o = {}) => ({
    serverNow: Date.now(), me: { id: me.id, name: me.n, color: me.c, score: 0, rank: 1 },
    players: PL.map((p) => ({ id: p.id, name: p.n, color: p.c, score: 0 })), totalRounds: 10, round: 3,
    phase: 'playing', paused: false, settings: { mode: 'judge' }, lastResult: null, locked: false, myTurn: false, buzzer: null,
    clipMs: 30000, playedMs: 6000, artistWindowMs: 0, heatScale: 1, choices: [], wrongChoices: [], ...o,
  });
  const by = (p) => ({ id: p.id, name: p.n, color: p.c });
  const buzzed = (who, me, o = {}) => st(me, { phase: 'answering', buzzer: by(who), myTurn: who === me, answerDeadline: Date.now() + 10000, ...o });
  // 手機：載入好之前先記著狀態，載好再套上去
  const phoneOf = (p) => q(`.hw-ph[data-p="${p.id}"]`);
  let uiAt = 0;
  function setPhone(p, s) {
    if (performance.now() - uiAt > 150) { uiAt = performance.now(); if (typeof FX !== 'undefined') FX.ui(); }
    if (window.__hwChg) window.__hwChg('phone:' + p.n + ':' + (s.phase || '') + (s.buzzer ? '/' + s.buzzer.name : '') + (s.locked ? '/locked' : ''));
    const ph = phoneOf(p);
    if (!ph) return;
    ph.hwState = s;
    const w = ph.querySelector('iframe').contentWindow;
    if (w && w.__demo) w.__demo.state(s);
  }
  function fitPhones() {
    sc.querySelectorAll('.hw-ph').forEach((ph) => {
      const scr = ph.querySelector('.hw-scr'), f = ph.querySelector('iframe'), k = scr.clientWidth / PW;
      if (!k) return;
      f.style.transform = `scale(${k})`;
      f.style.height = scr.clientHeight / k + 'px';
    });
  }
  function mountPhones() {
    fitPhones();
    FX.whoosh(true);
    sc.querySelectorAll('.hw-ph').forEach((ph) => {
      const f = ph.querySelector('iframe');
      f.addEventListener('load', () => {
        const w = f.contentWindow;
        if (w.__demo && ph.hwState) w.__demo.state(ph.hwState);
        f.classList.add('ready');
      });
    });
  }
  addEventListener('resize', () => { if (!how.hidden) { fitPhones(); sc.querySelectorAll('.hw-ph').forEach((ph) => fitIos && fitIos(ph)); } });
  // 示範手指點一下手機上的搶答鈕，手機頁的搶答鈕也跟著按下去
  function press(p) {
    const ph = phoneOf(p);
    if (!ph) return;
    const f = ph.querySelector('iframe'), r = f.getBoundingClientRect(), k = r.width / PW;
    let x = r.left + r.width / 2, y = r.top + r.height / 2;
    const d = f.contentDocument, btn = d && d.getElementById('buzz');
    if (btn && btn.getClientRects().length) { const a = btn.getBoundingClientRect(); x = r.left + (a.left + a.width / 2) * k; y = r.top + (a.top + a.height / 2) * k; }
    tapAt(x, y);
    const w = f.contentWindow;
    if (w && w.__demo) w.__demo.press();
  }
  let timers = [], cur = -1, viz = null;
  // 計時器記住到期時間，暫停時全部停下、繼續時照剩下的時間重新排
  let paused = false, pausedAt = 0;
  const arm = (t) => { t.id = setTimeout(() => { timers = timers.filter((x) => x !== t); t.fn(); }, Math.max(0, t.due - Date.now())); };
  const at = (ms, fn) => { const t = { fn, due: Date.now() + ms }; timers.push(t); if (!paused) arm(t); };
  const q = (s) => sc.querySelector(s);
  // 音效：遊戲裡同一套（host.js gameSfx：buzz 搶答、correct 答對／加分、wrong 答錯／印章、tick 小提示），跟著偏好設定的音效音量；暫停時計時器停住，不會出聲
  const snd = (n) => { if (window.__hwSnd) window.__hwSnd(n); if (window.gameSfx) window.gameSfx(n); };

  // ---------- 聲音：遊戲的音效之外，再合成一些動作音效、動物森友會式的講話聲，背景放〈晴天〉試聽 ----------
  // 全部跟著偏好設定的「音效音量」「音樂音量」；聲音都排在 at() 計時器上，暫停時不會響
  const GA = () => window.gameAudio;
  const ac = () => (GA() ? GA().ctx() : null);
  const sv = () => (GA() ? GA().sfx() : 0);
  let noiseBuf = null;
  function noise(c) {
    if (!noiseBuf) {
      noiseBuf = c.createBuffer(1, c.sampleRate, c.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    const n = c.createBufferSource(); n.buffer = noiseBuf; return n;
  }
  // 一個音：osc 類型、起訖頻率、長度、音量，可選濾波
  function blip(type, f0, f1, dur, vol, filt, delay = 0) {
    if (window.__hwSnd) window.__hwSnd('blip');
    const c = ac(), v = sv();
    if (!c || v <= 0) return;
    const t = c.currentTime + delay, g = c.createGain();
    const src = type === 'noise' ? noise(c) : c.createOscillator();
    if (type !== 'noise') { src.type = type; src.frequency.setValueAtTime(f0, t); src.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur); }
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol * v * 1.6, t + Math.min(0.012, dur / 4));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let node = src;
    if (filt) {
      const bq = c.createBiquadFilter(); bq.type = filt.type; bq.Q.value = filt.q || 1;
      bq.frequency.setValueAtTime(filt.f0, t); bq.frequency.exponentialRampToValueAtTime(filt.f1 || filt.f0, t + dur);
      node.connect(bq); node = bq;
    }
    node.connect(g).connect(c.destination);
    src.start(t); src.stop(t + dur + 0.02);
  }
  // 音量依實測響度平衡（100ms 最大 LUFS）：遊戲 buzz／答對約 −29 當基準；講話 −27；答對類點綴（叮、金幣、和弦、砰、難過）−30；彈出、咻、刷、點擊、變暗 −35 到 −38；倒數嗒 −40
  const FX = {
    tap: () => { blip('noise', 0, 0, 0.03, 0.1, { type: 'highpass', f0: 2500 }); blip('sine', 1800, 900, 0.05, 0.06); },
    pop: () => blip('sine', 380, 950, 0.09, 0.12),
    whoosh: (up = true) => blip('noise', 0, 0, 0.38, up ? 0.33 : 0.1, { type: 'bandpass', q: 1.2, f0: up ? 350 : 2600, f1: up ? 2600 : 350 }),
    swish: () => blip('noise', 0, 0, 0.22, 0.23, { type: 'bandpass', q: 2, f0: 900, f1: 3200 }),
    thud: () => { blip('sine', 140, 45, 0.28, 0.135); blip('noise', 0, 0, 0.12, 0.036, { type: 'lowpass', f0: 900 }); },
    scratch: () => blip('noise', 0, 0, 0.3, 0.28, { type: 'bandpass', q: 6, f0: 2200, f1: 4200 }),
    tick: () => blip('square', 1500, 1400, 0.025, 0.07, { type: 'lowpass', f0: 4000 }),
    coin: () => { blip('square', 988, 988, 0.08, 0.072, { type: 'lowpass', f0: 5000 }); blip('square', 1319, 1319, 0.28, 0.072, { type: 'lowpass', f0: 5000 }, 0.08); },
    chime: () => [523, 659, 784, 1047].forEach((f, i) => blip('triangle', f, f, 0.35, 0.1, null, i * 0.09)),
    ding: () => { blip('sine', 1568, 1568, 0.35, 0.068); blip('sine', 2093, 2093, 0.3, 0.04, null, 0.03); },
    dim: () => blip('noise', 0, 0, 0.35, 0.12, { type: 'lowpass', q: 1, f0: 2400, f1: 300 }),
    ui: () => blip('sine', 950, 720, 0.05, 0.1),
    sad: () => { blip('triangle', 392, 370, 0.22, 0.12); blip('triangle', 330, 262, 0.4, 0.12, null, 0.22); },
  };
  // 講話聲：一個字一個短音，音高在每個人自己的音域裡亂跳；小聲討論用氣音
  const VOICE = { b: 560, m: 360, h: 450 };
  function talk(text, who = 'b', soft = false, delay = 0) {
    const base = VOICE[who] || 480;
    let k = delay;
    for (const ch of String(text).replace(/<[^>]*>/g, '')) {
      if (/[\s，。！？!?、…·\-]/.test(ch)) { k += ch === ' ' ? 90 : 60; continue; }
      const f = base * (0.88 + Math.random() * 0.38);
      at(k, () => (soft
        ? blip('noise', 0, 0, 0.08, 0.38, { type: 'bandpass', q: 3, f0: f * 3.2, f1: f * 2.6 })
        : (blip('square', f * 1.12, f * 0.9, 0.075, 0.14, { type: 'lowpass', q: 4, f0: f * 5, f1: f * 2.5 }), blip('triangle', f * 2.24, f * 1.8, 0.06, 0.085))));
      k += 78;
    }
  }
  window.__hwFX = { FX, talk }; // 量音量用
  // 場景裡出現的東西自動配音：泡泡講話、說明彈出、印章、加分
  new MutationObserver((ms) => {
    if (how.hidden) return;
    ms.forEach((m) => m.addedNodes.forEach((n) => {
      if (n.nodeType !== 1) return;
      const bubs = n.matches('.hw-bub') ? [n] : [...n.querySelectorAll('.hw-bub')];
      bubs.forEach((b) => talk(b.textContent, b.dataset.v || 'b', b.classList.contains('whisper'), (parseFloat(b.style.getPropertyValue('--dl')) || 0) * 1000 + 120));
      if (n.matches('.hw-gap, .hw-ans, .hw-cap, .hw-tip, .hw-x15, .hw-inv, .hw-plus')) FX.pop();
      else if (n.matches('.hw-stamp')) FX.thud();
      else if (n.matches('.hw-gain')) FX.coin();
      else if (n.matches('.hw-heat')) { FX.thud(); at(1100, FX.swish); at(2200, FX.pop); at(3200, FX.pop); }
      else if (n.matches('.hw-tb')) n.querySelectorAll('.hw-row').forEach((r) => at((parseFloat(r.style.getPropertyValue('--dl')) || 0) * 1000, FX.swish));
      else if (n.matches('.hw-cmp')) n.querySelectorAll('.hw-res').forEach((r) => at((parseFloat(r.style.getPropertyValue('--dl')) || 0) * 1000, FX.pop));
    }));
  }).observe(sc, { childList: true });
  // 背景音樂：〈晴天〉試聽，只在示範大家搶答（播題目）的時候放，有人搶到就停（使用者要求）
  let SONG = 'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview221/v4/20/d0/e7/20d0e7db-9c12-795a-d738-2fc3dde4ac9a/mzaf_10317517925583301645.plus.aac.p.m4a';
  const mus = new Audio();
  mus.loop = true; mus.preload = 'auto';
  let musLvl = 0, musCur = 0, musTimer = 0;
  function music(lvl) {
    musLvl = lvl;
    if (!mus.src) mus.src = SONG;
    clearInterval(musTimer);
    musTimer = setInterval(() => {
      const mv = GA() ? GA().music() : 0;
      musCur += Math.sign(musLvl - musCur) * Math.min(0.05, Math.abs(musLvl - musCur));
      mus.volume = Math.max(0, Math.min(1, musCur * mv));
      if (musCur <= 0.001 && musLvl === 0) { if (!mus.paused) mus.pause(); clearInterval(musTimer); }
      else if (mus.paused && !paused && !how.hidden) mus.play().catch(() => {});
      if (musCur === musLvl) clearInterval(musTimer);
    }, 40);
  }
  const add = (html) => sc.insertAdjacentHTML('beforeend', html);
  // 說明一律排在畫面下方同一區（.hw-foot），兩行時間距由容器決定
  const note = (text, dl = 0) => {
    let f = q('.hw-foot');
    if (!f) {
      const top = SCENES[cur].foot;
      sc.insertAdjacentHTML('beforeend', `<div class="hw-foot"${top != null ? ` style="top:${top}em;bottom:auto"` : ''}></div>`);
      f = q('.hw-foot');
    }
    f.insertAdjacentHTML('beforeend', `<p class="hw-note" style="--dl:${dl}s">${text}</p>`);
    at(dl * 1000, () => FX.pop());
  };
  function hl(text) {
    const h = q('.hw-hl');
    if (!h) return;
    h.querySelectorAll('span').forEach((s) => { s.classList.add('out'); setTimeout(() => s.remove(), 260); });
    const s = document.createElement('span');
    s.innerHTML = text;
    FX.whoosh();
    h.appendChild(s);
  }
  function tapAt(x, y) {
    const b = sc.getBoundingClientRect(), e = parseFloat(getComputedStyle(sc).fontSize);
    const t = document.createElement('i');
    t.className = 'hw-tap';
    FX.tap();
    t.style.left = (x - b.left) / e + 'em';
    t.style.top = (y - b.top) / e + 'em';
    sc.appendChild(t);
    setTimeout(() => t.remove(), 950);
  }
  const threePhones = (top, gap = 14, w = 9) => PL.map((p, i) => phone(p, w, 33.33 - w / 2 + (i - 1) * gap, top, i * 0.08)).join('');
  const allPlaying = () => PL.forEach((p) => setPhone(p, st(p)));
  // 手機上方的說話泡泡（泡泡自己的字級是 1.75em，所以位置要除以 1.75）
  const BUB_GAP = 14.6;
  const overBub = (i, text, id = '', top = 5.8, gap = BUB_GAP) => add(`<div class="hw-bub down" data-v="${PL[i].id}"${id ? ` id="${id}"` : ''} style="position:absolute;left:${(33.3 + (i - 1) * gap) / 1.75}em;top:${top / 1.75}em;translate:-50% 0">${text}</div>`);

  const yn = (t, ok) => `<span class="hw-chip">${t}<span class="${ok ? 'ok' : 'ng'}">${icon(ok ? 'check' : 'x')}</span></span>`;
  const pts = (v) => (v > 0 ? `<span class="hw-pts g">+${v}</span>` : v < 0 ? `<span class="hw-pts b">${v}</span>` : '<span class="hw-pts z">±0</span>');
  const ROWS = [[1, 1, 150], [1, 0, 100], [0, 1, 0], [0, 0, -50], [null, null, -50]];
  const row = (r, i, dl) => `<li class="hw-row" data-i="${i}" style="--dl:${dl}s"><span class="hw-said">${r[0] === null ? '<span class="hw-chip">超過時間沒說完</span>' : yn('歌名', r[0]) + yn('歌手', r[1])}</span>${pts(r[2])}</li>`;

  // 大標的位置：每一段依下面示範的高度調，大標和示範之間只留一段固定的空隙
  const H = (top = 0) => `<p class="hw-hl" style="top:${top}em"></p>`;
  // 公布答案（手機上大字數上去的加分）
  // 專輯封面：先用查好的網址，打開時再向 iTunes 查一次最新的（查不到就沿用）
  const ART = {
    晴天: 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/45/8a/e4/458ae484-dc8b-5683-ce04-8d2948346462/JAY.jpg/600x600bb.jpg',
    七里香: 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/29/c1/2d/29c12de6-54b4-f549-9d9f-07d8a04221ea/JAY.jpg/600x600bb.jpg',
  };
  let artChecked = false;
  function refreshArt() {
    if (artChecked) return;
    artChecked = true;
    Object.keys(ART).forEach((t) => {
      const cb = `__hw_art_${Date.now()}_${Math.random().toString(36).slice(2)}`;
      const s = document.createElement('script');
      const done = () => { delete window[cb]; s.remove(); };
      window[cb] = (d) => {
        done();
        const r = ((d && d.results) || []).find((x) => x.trackName === t && x.artistName === '周杰倫' && x.artworkUrl100);
        if (r) ART[t] = r.artworkUrl100.replace(/100x100bb/, '600x600bb');
        if (r && t === '晴天' && r.previewUrl && !mus.src) SONG = r.previewUrl;
      };
      s.onerror = done;
      s.src = `https://itunes.apple.com/search?term=${encodeURIComponent('周杰倫 ' + t)}&country=TW&media=music&entity=song&limit=5&callback=${cb}`;
      document.head.appendChild(s);
    });
  }
  const rv = (me, winner, title, points, kind) => st(me, { phase: 'reveal', reveal: { title, artist: '周杰倫', artwork: ART[title] || '', winner: by(winner), points, kind } });
  // 數字從 a 數到 b
  function countUp(el, a, b, ms, fmtN, done) {
    const t0 = performance.now();
    const step = (t) => {
      if (!el.isConnected) return;
      const k = Math.min(1, (t - t0) / ms);
      const v = Math.round(a + (b - a) * (1 - Math.pow(1 - k, 3)));
      if (v !== el.hwLast && t - (el.hwTick || 0) > 45) { el.hwTick = t; FX.tick(); }
      el.hwLast = v;
      el.textContent = fmtN(v);
      if (k < 1) requestAnimationFrame(step); else if (done) done();
    };
    requestAnimationFrame(step);
  }
  // 排行榜分數在跑的時候配連續的嗒嗒聲
  function countTicks(ms) { for (let k = 0; k < ms; k += 70) at(k, FX.tick); }
  // 加分：說對的那個泡泡收起來，原地換成大字 +N（不蓋到手機和旁邊的人；字級 2.6em，位置要除以 2.6）
  const gain = (i, v, bubId, top = 5.8, gap = BUB_GAP) => {
    const b = $(bubId);
    if (b) { b.classList.add('hw-gone'); setTimeout(() => b.remove(), 300); }
    add(`<span class="hw-gain" style="left:${(33.3 + (i - 1) * gap) / 2.6}em;top:${(top + 0.6) / 2.6}em">+${v}</span>`);
  };
  // 印章（印泥紅）：不給位置就蓋在畫面中間
  const stamp = (text, pos = '', cls = '') => add(`<p class="hw-stamp ${cls}"${pos ? ` style="${pos}"` : ''}><span>${text}</span></p>`);

  // iPhone 的 Safari 工具列、分頁總覽、主畫面（別離開那段用）。圖示是 Phosphor Icons（和遊戲同一套），不是 Apple 的圖
  const IOSI = {"plus": "M224,128a8,8,0,0,1-8,8H136v80a8,8,0,0,1-16,0V136H40a8,8,0,0,1,0-16h80V40a8,8,0,0,1,16,0v80h80A8,8,0,0,1,224,128Z", "arrow-clockwise": "M240,56v48a8,8,0,0,1-8,8H184a8,8,0,0,1,0-16H211.4L184.81,71.64l-.25-.24a80,80,0,1,0-1.67,114.78,8,8,0,0,1,11,11.63A95.44,95.44,0,0,1,128,224h-1.32A96,96,0,1,1,195.75,60L224,85.8V56a8,8,0,1,1,16,0Z", "book-open": "M232,48H160a40,40,0,0,0-32,16A40,40,0,0,0,96,48H24a8,8,0,0,0-8,8V200a8,8,0,0,0,8,8H96a24,24,0,0,1,24,24,8,8,0,0,0,16,0,24,24,0,0,1,24-24h72a8,8,0,0,0,8-8V56A8,8,0,0,0,232,48ZM96,192H32V64H96a24,24,0,0,1,24,24V200A39.81,39.81,0,0,0,96,192Zm128,0H160a39.81,39.81,0,0,0-24,8V88a24,24,0,0,1,24-24h64Z", "calendar-blank": "M208,32H184V24a8,8,0,0,0-16,0v8H88V24a8,8,0,0,0-16,0v8H48A16,16,0,0,0,32,48V208a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V48A16,16,0,0,0,208,32Zm0,48H48V48H72v8a8,8,0,0,0,16,0V48h80v8a8,8,0,0,0,16,0V48h24Z", "camera": "M208,56H180.28L166.65,35.56A8,8,0,0,0,160,32H96a8,8,0,0,0-6.65,3.56L75.71,56H48A24,24,0,0,0,24,80V192a24,24,0,0,0,24,24H208a24,24,0,0,0,24-24V80A24,24,0,0,0,208,56Zm-44,76a36,36,0,1,1-36-36A36,36,0,0,1,164,132Z", "caret-left": "M165.66,202.34a8,8,0,0,1-11.32,11.32l-80-80a8,8,0,0,1,0-11.32l80-80a8,8,0,0,1,11.32,11.32L91.31,128Z", "caret-right": "M181.66,133.66l-80,80a8,8,0,0,1-11.32-11.32L164.69,128,90.34,53.66a8,8,0,0,1,11.32-11.32l80,80A8,8,0,0,1,181.66,133.66Z", "chat-circle": "M232,128A104,104,0,0,1,79.12,219.82L45.07,231.17a16,16,0,0,1-20.24-20.24l11.35-34.05A104,104,0,1,1,232,128Z", "clock": "M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm56,112H128a8,8,0,0,1-8-8V72a8,8,0,0,1,16,0v48h48a8,8,0,0,1,0,16Z", "cloud-sun": "M164,72a76.2,76.2,0,0,0-20.26,2.73,55.63,55.63,0,0,0-9.41-11.54l9.51-13.57a8,8,0,1,0-13.11-9.18L121.22,54A55.9,55.9,0,0,0,96,48c-.59,0-1.16,0-1.74,0L91.37,31.71a8,8,0,1,0-15.75,2.77L78.5,50.82A56.1,56.1,0,0,0,55.23,65.67L41.61,56.14a8,8,0,1,0-9.17,13.11L46,78.77A55.55,55.55,0,0,0,40,104c0,.57,0,1.15,0,1.72L23.71,108.6a8,8,0,0,0,1.38,15.88,8.24,8.24,0,0,0,1.39-.12l16.32-2.88a55.74,55.74,0,0,0,5.86,12.42A52,52,0,0,0,84,224h80a76,76,0,0,0,0-152ZM92.92,120.76a52.14,52.14,0,0,0-31,4.17,40,40,0,0,1,66.62-44.17A76.26,76.26,0,0,0,92.92,120.76Z", "compass": "M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm51.58,57.79-32,64a4.08,4.08,0,0,1-1.79,1.79l-64,32a4,4,0,0,1-5.37-5.37l32-64a4.08,4.08,0,0,1,1.79-1.79l64-32A4,4,0,0,1,179.58,81.79Z", "copy": "M216,32H88a8,8,0,0,0-8,8V80H40a8,8,0,0,0-8,8V216a8,8,0,0,0,8,8H168a8,8,0,0,0,8-8V176h40a8,8,0,0,0,8-8V40A8,8,0,0,0,216,32ZM160,208H48V96H160Zm48-48H176V88a8,8,0,0,0-8-8H96V48H208Z", "envelope-simple": "M224,48H32a8,8,0,0,0-8,8V192a16,16,0,0,0,16,16H216a16,16,0,0,0,16-16V56A8,8,0,0,0,224,48Zm-8,144H40V74.19l82.59,75.71a8,8,0,0,0,10.82,0L216,74.19V192Z", "export": "M216,112v96a16,16,0,0,1-16,16H56a16,16,0,0,1-16-16V112A16,16,0,0,1,56,96H80a8,8,0,0,1,0,16H56v96H200V112H176a8,8,0,0,1,0-16h24A16,16,0,0,1,216,112ZM93.66,69.66,120,43.31V136a8,8,0,0,0,16,0V43.31l26.34,26.35a8,8,0,0,0,11.32-11.32l-40-40a8,8,0,0,0-11.32,0l-40,40A8,8,0,0,0,93.66,69.66Z", "game-controller": "M247.44,173.75a.68.68,0,0,0,0-.14L231.05,89.44c0-.06,0-.12,0-.18A60.08,60.08,0,0,0,172,40H83.89a59.88,59.88,0,0,0-59,49.52L8.58,173.61a.68.68,0,0,0,0,.14,36,36,0,0,0,60.9,31.71l.35-.37L109.52,160h37l39.71,45.09c.11.13.23.25.35.37A36.08,36.08,0,0,0,212,216a36,36,0,0,0,35.43-42.25ZM104,112H96v8a8,8,0,0,1-16,0v-8H72a8,8,0,0,1,0-16h8V88a8,8,0,0,1,16,0v8h8a8,8,0,0,1,0,16Zm40-8a8,8,0,0,1,8-8h24a8,8,0,0,1,0,16H152A8,8,0,0,1,144,104Zm84.37,87.47a19.84,19.84,0,0,1-12.9,8.23A20.09,20.09,0,0,1,198,194.31L167.8,160H172a60,60,0,0,0,51-28.38l8.74,45A19.82,19.82,0,0,1,228.37,191.47Z", "gear": "M216,130.16q.06-2.16,0-4.32l14.92-18.64a8,8,0,0,0,1.48-7.06,107.6,107.6,0,0,0-10.88-26.25,8,8,0,0,0-6-3.93l-23.72-2.64q-1.48-1.56-3-3L186,40.54a8,8,0,0,0-3.94-6,107.29,107.29,0,0,0-26.25-10.86,8,8,0,0,0-7.06,1.48L130.16,40Q128,40,125.84,40L107.2,25.11a8,8,0,0,0-7.06-1.48A107.6,107.6,0,0,0,73.89,34.51a8,8,0,0,0-3.93,6L67.32,64.27q-1.56,1.49-3,3L40.54,70a8,8,0,0,0-6,3.94,107.71,107.71,0,0,0-10.87,26.25,8,8,0,0,0,1.49,7.06L40,125.84Q40,128,40,130.16L25.11,148.8a8,8,0,0,0-1.48,7.06,107.6,107.6,0,0,0,10.88,26.25,8,8,0,0,0,6,3.93l23.72,2.64q1.49,1.56,3,3L70,215.46a8,8,0,0,0,3.94,6,107.71,107.71,0,0,0,26.25,10.87,8,8,0,0,0,7.06-1.49L125.84,216q2.16.06,4.32,0l18.64,14.92a8,8,0,0,0,7.06,1.48,107.21,107.21,0,0,0,26.25-10.88,8,8,0,0,0,3.93-6l2.64-23.72q1.56-1.48,3-3L215.46,186a8,8,0,0,0,6-3.94,107.71,107.71,0,0,0,10.87-26.25,8,8,0,0,0-1.49-7.06ZM128,168a40,40,0,1,1,40-40A40,40,0,0,1,128,168Z", "image": "M216,40H40A16,16,0,0,0,24,56V200a16,16,0,0,0,16,16H216a16,16,0,0,0,16-16V56A16,16,0,0,0,216,40ZM156,88a12,12,0,1,1-12,12A12,12,0,0,1,156,88Zm60,112H40V160.69l46.34-46.35a8,8,0,0,1,11.32,0h0L165,181.66a8,8,0,0,0,11.32-11.32l-17.66-17.65L173,138.34a8,8,0,0,1,11.31,0L216,170.07V200Z", "map-trifold": "M228.92,49.69a8,8,0,0,0-6.86-1.45L160.93,63.52,99.58,32.84a8,8,0,0,0-5.52-.6l-64,16A8,8,0,0,0,24,56V200a8,8,0,0,0,9.94,7.76l61.13-15.28,61.35,30.68A8.15,8.15,0,0,0,160,224a8,8,0,0,0,1.94-.24l64-16A8,8,0,0,0,232,200V56A8,8,0,0,0,228.92,49.69ZM96,176a8,8,0,0,0-1.94.24L40,189.75V62.25L95.07,48.48l.93.46Zm120,17.75-55.07,13.77-.93-.46V80a8,8,0,0,0,1.94-.23L216,66.25Z", "music-notes": "M212.92,17.71a7.89,7.89,0,0,0-6.86-1.46l-128,32A8,8,0,0,0,72,56V166.1A36,36,0,1,0,88,196V102.25l112-28V134.1A36,36,0,1,0,216,164V24A8,8,0,0,0,212.92,17.71Z", "note-pencil": "M224,128v80a16,16,0,0,1-16,16H48a16,16,0,0,1-16-16V48A16,16,0,0,1,48,32h80a8,8,0,0,1,0,16H48V208H208V128a8,8,0,0,1,16,0Zm5.66-58.34-96,96A8,8,0,0,1,128,168H96a8,8,0,0,1-8-8V128a8,8,0,0,1,2.34-5.66l96-96a8,8,0,0,1,11.32,0l32,32A8,8,0,0,1,229.66,69.66Zm-17-5.66L192,43.31,179.31,56,200,76.69Z", "phone": "M231.88,175.08A56.26,56.26,0,0,1,176,224C96.6,224,32,159.4,32,80A56.26,56.26,0,0,1,80.92,24.12a16,16,0,0,1,16.62,9.52l21.12,47.15,0,.12A16,16,0,0,1,117.39,96c-.18.27-.37.52-.57.77L96,121.45c7.49,15.22,23.41,31,38.83,38.51l24.34-20.71a8.12,8.12,0,0,1,.75-.56,16,16,0,0,1,15.17-1.4l.13.06,47.11,21.11A16,16,0,0,1,231.88,175.08Z", "text-aa": "M87.24,52.59a8,8,0,0,0-14.48,0l-64,136a8,8,0,1,0,14.48,6.81L39.9,160h80.2l16.66,35.4a8,8,0,1,0,14.48-6.81ZM47.43,144,80,74.79,112.57,144ZM200,96c-12.76,0-22.73,3.47-29.63,10.32a8,8,0,0,0,11.26,11.36c3.8-3.77,10-5.68,18.37-5.68,13.23,0,24,9,24,20v3.22A42.76,42.76,0,0,0,200,128c-22.06,0-40,16.15-40,36s17.94,36,40,36a42.73,42.73,0,0,0,24-7.25,8,8,0,0,0,16-.75V132C240,112.15,222.06,96,200,96Zm0,88c-13.23,0-24-9-24-20s10.77-20,24-20,24,9,24,20S213.23,184,200,184Z"};
  const ii = (n) => `<svg viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="${IOSI[n]}"/></svg>`;
  const APPS = [['chat-circle', '訊息', '#34c759'], ['camera', '相機', '#8e8e93'], ['image', '照片', '#ff9f0a'], ['map-trifold', '地圖', '#30b0c7'],
    ['calendar-blank', '行事曆', '#ff453a'], ['envelope-simple', '郵件', '#0a84ff'], ['clock', '時鐘', '#3a3a3c'], ['cloud-sun', '天氣', '#64d2ff'],
    ['note-pencil', '備忘錄', '#ffd60a'], ['game-controller', '遊戲', '#bf5af2'], ['music-notes', '音樂', '#ff375f'], ['gear', '設定', '#636366']];
  const DOCK = [['phone', '#34c759'], ['compass', '#0a84ff'], ['music-notes', '#ff375f'], ['chat-circle', '#34c759']];
  const appIc = (n, c) => `<span class="ios-ic" style="--ic:${c}">${ii(n)}</span>`;
  // 手機頁外面包一層：Safari（網頁＋下方工具列）在上、分頁總覽和主畫面在下面
  function iosWrap(ph) {
    const scr = ph.querySelector('.hw-scr'), f = scr.querySelector('iframe');
    scr.insertAdjacentHTML('afterbegin', `<div class="hw-ios ios-home"><div class="ios-time">9:41</div><div class="ios-grid">${APPS.map(([n, l, c]) => `<span class="ios-app">${appIc(n, c)}<i>${l}</i></span>`).join('')}</div><div class="ios-dock">${DOCK.map(([n, c], i) => `<span class="ios-app"${i === 1 ? ' data-safari' : ''}>${appIc(n, c)}</span>`).join('')}</div></div>`
      + `<div class="hw-ios ios-tabs"><div class="ios-card2"><span class="ios-cardpg"></span><i>新分頁</i></div><i class="ios-mylab">猜歌名</i><div class="ios-tabbar"><span>${ii('plus')}</span><span>2 個分頁</span><span class="ios-blue">完成</span></div></div>`);
    const a = document.createElement('div');
    a.className = 'hw-app';
    scr.appendChild(a);
    a.appendChild(f);
    a.insertAdjacentHTML('beforeend', `<div class="hw-ios ios-bar"><div class="ios-url">${ii('text-aa')}<b>b29925564.github.io</b>${ii('arrow-clockwise')}</div><div class="ios-tools"><span class="dim">${ii('caret-left')}</span><span class="dim">${ii('caret-right')}</span><span>${ii('export')}</span><span>${ii('book-open')}</span><span data-tabs>${ii('copy')}</span></div><span class="ios-hb"></span></div>`);
    fitIos(ph);
  }
  // 這些層照手機頁的寬度（393px）排，再整個縮到手機框裡，和 iframe 一樣
  function fitIos(ph) {
    const scr = ph.querySelector('.hw-scr'), k = scr.clientWidth / PW;
    if (!k) return;
    scr.querySelectorAll('.hw-ios').forEach((el) => { el.style.transform = `scale(${k})`; el.style.height = scr.clientHeight / k + 'px'; });
  }
  const tapEl = (el) => { if (!el) return; const r = el.getBoundingClientRect(); tapAt(r.left + r.width / 2, r.top + r.height / 2); };
  const SCENES = [
    { label: '搶答', dur: 6800, y: -1.88, run() {
      sc.innerHTML = H(1) + '<div class="viz hw-viz" aria-hidden="true"><div class="viz-glow"></div><canvas class="viz-bars"></canvas></div>' + threePhones(14.5, 14, 8.5);
      mountPhones(); allPlaying();
      viz = window.makeViz ? window.makeViz(q('.hw-viz')) : null;
      viz && viz.run(true);
      music(1);
      hl('聽到歌就按搶答');
      at(2500, () => { press(P.b); snd('buzz'); });
      // 電視上的搶答畫面：和遊戲裡同一塊（.buzz-overlay 玩家色流光玻璃）
      at(2650, () => {
        viz && viz.run(false); q('.hw-viz').classList.add('stop'); music(0);
        add(`<div class="buzz-overlay pcap glass-pill hw-bo" style="--c:${P.b.c}"><p class="buzz-name">${P.b.n}的回答機會</p></div>`);
        setPhone(P.b, buzzed(P.b, P.b));
      });
      at(2750, () => press(P.m));
      at(2950, () => press(P.h));
      at(3000, () => setPhone(P.m, buzzed(P.b, P.m)));
      at(3200, () => setPhone(P.h, buzzed(P.b, P.h)));
      at(3600, () => hl('最快按的人作答'));
    } },
    { label: '作答', dur: 9000, y: -2.38, run() {
      sc.innerHTML = H(3.7) + phone(P.b, 10.5, 13, 8.5);
      mountPhones(); setPhone(P.b, buzzed(P.b, P.b)); music(0);
      hl('大聲說出答案');
      at(1200, () => add('<div class="hw-bub" id="hw-first" style="left:15.43em;top:5.71em">晴天！</div>'));
      at(2200, () => add('<div class="hw-bub" style="left:15.43em;top:8.57em">周杰倫唱的</div>'));
      at(3400, () => hl('第一個說出口的答案作數'));
      at(4300, () => add('<div class="hw-bub" id="hw-redo" style="left:15.43em;top:11.43em">啊不對 是七里香</div>'));
      at(5300, () => { $('hw-redo').classList.add('void'); snd('wrong'); FX.scratch(); $('hw-first').classList.add('keep'); FX.ding(); FX.ding(); stamp('改口不算', 'left:44.5em;top:18.2em;right:auto', 'sm'); });
      at(6600, () => hl('想清楚再說出口'));
    } },
    { label: '搶快', dur: 6600, y: -3.22, run() {
      sc.innerHTML = H(3.1) + `<p class="hw-big hw-pop">+100</p><div class="hw-track"><div class="hw-bar"></div><span class="hw-mk">${icon('bell')}</span><div class="hw-ends"><span>音樂開始</span><span>音樂結束</span></div></div>`;
      hl('答對歌名 100 分');
      const big = q('.hw-big');
      at(1500, () => { hl('越早搶到加越多'); q('.hw-mk').style.left = '24%'; FX.swish(); });
      at(2800, () => { snd('tick'); q('.hw-track').insertAdjacentHTML('beforeend', '<span class="hw-plus" style="left:24%">+38</span>'); });
      at(3500, () => countUp(big, 100, 138, 500, (v) => '+' + v, () => { big.classList.remove('hw-pop', 'bump'); void big.offsetWidth; big.classList.add('bump'); snd('correct'); }));
      at(3700, () => add('<p class="hw-cap">搶快加分最多 <em>+50</em></p>'));
    } },
    { label: '計分', dur: 7400, y: -1.74, foot: 24.0, run() {
      sc.innerHTML = H(0.7) + `<ol class="hw-tb">${ROWS.map((r, i) => row(r, i, 0.5 + i * 0.55)).join('')}</ol>`;
      hl('前 25 秒內搶到');
      ROWS.forEach((r, i) => at(500 + i * 550, () => snd('tick')));
      at(3600, () => { note('說錯或沒說都算 ✕'); note('答對歌名再加搶快分', 0.6); });
    } },
    // 其他列變暗 → 歌名✕歌手✓ 那一列金框 → ±0 數到 +50
    { label: '最後 5 秒', dur: 6800, y: -1.64, run() {
      sc.innerHTML = H(3.2) + `<ol class="hw-tb" style="top:8em">${ROWS.map((r, i) => row(r, i, 0)).join('')}</ol>`;
      hl('最後 5 秒可以只猜歌手');
      at(1200, () => { FX.dim(); sc.querySelectorAll('.hw-row').forEach((r) => { if (r.dataset.i !== '2') r.classList.add('dim'); }); });
      at(2000, () => { FX.ding(); q('.hw-row[data-i="2"]').classList.add('flip'); });
      at(2800, () => {
        const n = q('.hw-row[data-i="2"] .hw-pts');
        n.className = 'hw-pts a';
        countUp(n, 0, 50, 700, (v) => (v ? '+' + v : '±0'), () => { n.classList.add('bump'); snd('correct'); });
      });
    } },
    { label: '小秘訣', dur: 8400, y: -2.4, run() {
      const opt = (said, d, v, color, what, best = '') => `<div class="hw-opt${best}"><div class="hw-bub down" style="--dl:${d}s">${said}</div><div class="hw-res" style="--dl:${d + 0.6}s"><b style="color:var(${color})">${v}</b><span>${what}</span></div></div>`;
      sc.innerHTML = H(3.8) + `<div class="hw-cmp" style="top:8.6em">${opt('七里香？', 0.4, '-50', '--bad', '亂猜歌名')}${opt('……', 1.5, '-50', '--bad', '不說')}${opt('周杰倫！', 2.6, '±0', '--text', '只說歌手', ' best')}</div>`;
      hl('不小心搶到 又不知道歌名？');
      at(1000, () => snd('wrong')); at(2100, () => snd('wrong')); at(3200, () => snd('tick'));
      at(3400, () => hl('猜歌手才是比較好的策略'));
      // 快結束時，在「只說歌手」正下方補一句提示
      at(5800, () => snd('correct'));
      at(5800, () => q('.hw-opt.best').insertAdjacentHTML('beforeend', '<p class="hw-tip">最後 5 秒猜對歌手<br>還有 <em>+50</em> 分</p>'));
    } },
    { label: '答錯', dur: 13000, y: -1.36, foot: 27.7, run() {
      sc.innerHTML = H(-0.6) + threePhones(12.6, BUB_GAP, 8);
      mountPhones(); allPlaying();
      music(1);
      hl('答錯扣 50 分');
      at(900, () => add('<p class="hw-ans">（正確答案是〈晴天〉）</p>'));
      at(1900, () => { snd('buzz'); music(0); press(P.m); PL.forEach((p) => setPhone(p, buzzed(P.m, p))); });
      at(2700, () => overBub(1, '七里香！', 'hw-wrong', 7.8));
      at(3900, () => {
        snd('wrong'); FX.scratch();
        $('hw-wrong').classList.add('warn', 'void');
        PL.forEach((p) => setPhone(p, buzzed(P.m, p, { myTurn: false, lastResult: { playerId: 'm', type: 'wrong', points: -50 } })));
      });
      // 小明換成遊戲裡「此題已無搶答機會」的畫面；其他兩組回到可以搶
      at(6300, () => {
        hl('喪失本題作答機會'); music(1);
        sc.querySelectorAll('.hw-bub').forEach((el) => el.remove());
        sc.querySelectorAll('.hw-ans').forEach((el) => el.remove());
        setPhone(P.b, st(P.b)); setPhone(P.h, st(P.h)); setPhone(P.m, st(P.m, { locked: true, round: 4 }));
      });
      at(7000, () => note('其他人還能繼續搶'));
      at(8000, () => { snd('buzz'); music(0); press(P.h); setPhone(P.h, buzzed(P.h, P.h)); setPhone(P.b, buzzed(P.h, P.b)); });
      at(8800, () => overBub(2, '晴天！', 'hw-right', 7.8));
      at(9900, () => { music(0); $('hw-right').classList.add('keep'); FX.ding(); setPhone(P.h, rv(P.h, P.h, '晴天', 140, 'title')); setPhone(P.b, rv(P.b, P.h, '晴天', 140, 'title')); });
      at(10700, () => { snd('correct'); gain(2, 140, 'hw-right', 7.8); });
    } },
    // 前 25 秒內只說歌手：±0、出局。下一組搶到的人可以順便說歌手，歌名歌手都對就多拿 50
    { label: '還能搶', dur: 10000, y: -1.68, foot: 26.1, run() {
      sc.innerHTML = H(1) + threePhones(11, BUB_GAP, 8);
      mountPhones(); allPlaying();
      music(1);
      hl('前 25 秒只說歌手');
      at(600, () => { snd('buzz'); music(0); press(P.b); PL.forEach((p) => setPhone(p, buzzed(P.b, p))); });
      at(1000, () => overBub(0, '周杰倫！'));
      at(2000, () => { snd('tick'); music(1); setPhone(P.b, st(P.b, { locked: true, lastResult: { playerId: 'b', type: 'artistEarly', points: 0 } })); setPhone(P.m, st(P.m)); setPhone(P.h, st(P.h)); });
      at(3000, () => hl('下一組可以順便猜歌手'));
      at(3600, () => { snd('buzz'); music(0); press(P.m); setPhone(P.m, buzzed(P.m, P.m)); setPhone(P.h, buzzed(P.m, P.h)); });
      at(4100, () => overBub(1, '晴天 周杰倫！', 'hw-both'));
      at(5200, () => { music(0); $('hw-both').classList.add('keep'); FX.ding(); setPhone(P.m, rv(P.m, P.m, '晴天', 190, 'both')); setPhone(P.h, rv(P.h, P.m, '晴天', 190, 'both')); });
      at(6000, () => { snd('correct'); gain(1, 190, 'hw-both'); });
      at(6800, () => note('過早只說歌手 會幫到下一組'));
    } },
    // 別人作答時不要出聲：旁邊小聲講的答案，搶到的人照說就拿分
    { label: '別出聲', dur: 8600, y: -0.96, run() {
      const G = 17;
      sc.innerHTML = H(1) + threePhones(11, G, 8);
      mountPhones();
      // 小聲討論的在最左邊、搶到的在最右邊，兩個泡泡才不會疊在一起
      PL.forEach((p) => setPhone(p, buzzed(P.h, p))); music(0);
      hl('別組作答時記得小心討論別被聽到');
      at(1000, () => { overBub(0, '好像是七里香 周杰倫……？', 'hw-blurt', 5.8, G); $('hw-blurt').classList.add('whisper'); });
      at(2400, () => overBub(2, '七里香 周杰倫！', 'hw-copy', 5.8, G));
      at(3500, () => { music(0); $('hw-copy').classList.add('keep'); FX.ding(); PL.forEach((p) => setPhone(p, rv(p, P.h, '七里香', 190, 'both'))); });
      at(4300, () => { snd('correct'); gain(2, 190, 'hw-copy', 5.8, G); });
      // 偷聽的那組加完分，小聲討論的那組才發現被聽到了：虛線泡泡變成「啊……」
      at(5300, () => { const b = $('hw-blurt'); if (!b) return; b.classList.remove('hw-aah'); void b.offsetWidth; b.textContent = '啊……'; b.classList.add('hw-aah'); FX.sad(); talk('啊', 'b', true); });
    } },
    // 用公布答案時的「目前排名」：第一、二名差不到 200 分 → 只有這兩組亮著、探照燈照過去，其他人暗下去 → 白熱化
    { label: '白熱化', dur: 24000, y: -1.52, run() {
      let aim = () => null; // 聚光燈照哪裡：跟著每一幕換
      const rows = [{ ...P.b, s: 820 }, { ...P.m, s: 625 }, { ...P.h, s: 540 }, { id: 'y', n: '小美', c: '#2cdcaf', s: 430 }, { id: 'd', n: '大雄', c: '#fea572', s: 300 }];
      // 排行榜就是公布答案時那一個（host.js makeLB：一樣的彈簧、壓扁、震動、名次翻牌）
      sc.innerHTML = H(0) + '<div class="hw-rb reveal-board"><p class="label">目前排名</p><ol class="lb"></ol></div>';
      const lbEl = q('.hw-rb .lb'), lb = window.makeLB ? window.makeLB(lbEl, q('.hw-rb .label')) : null;
      const players = (m) => rows.map((r) => ({ id: r.id, name: r.n, color: r.c, connected: true, score: r.s + (r.id === 'm' ? m : 0) }));
      const before = new Map(rows.map((r) => [r.id, r.s]));
      const idOf = (li) => rows.find((r) => r.n === li.querySelector('.name').textContent).id;
      if (lb) {
        lb.show({ players: players(0), reveal: null }, before);
        [...lbEl.children].forEach((li, i) => { li.dataset.i = i; li.dataset.p = idOf(li); li.classList.add('hw-in'); li.style.setProperty('--dl', `${0.2 + i * 0.08}s`); });
      }
      const liOf = (id) => lbEl.querySelector(`li[data-p="${id}"]`);
      hl('最後一題開始前');
      at(1500, () => {
        sc.querySelectorAll('.hw-rb li').forEach((li) => li.classList.add(+li.dataset.i > 1 ? 'hw-off' : 'hw-lit'));
        // 探照燈照在第一、二名兩列的正中間（FinalFX 只要 getBoundingClientRect）
        aim = () => {
          const a = liOf('b'), b = liOf('m');
          if (!a || !b) return null;
          return { getBoundingClientRect: () => { const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect(); return { left: ra.left, width: ra.width, top: Math.min(ra.top, rb.top), height: Math.abs(rb.top - ra.top) + ra.height }; } };
        };
        if (window.FinalFX && !document.documentElement.classList.contains('rm')) FinalFX.spot('#f6c453', () => aim());
        snd('buzz'); FX.whoosh(false);
        hl('第一名和第二名');
      });
      at(2600, () => add('<p class="hw-gap">只差 <em>195</em> 分</p>'));
      at(3600, () => hl('差不到 200 分 還有機會逆轉'));
      at(5000, () => {
        // 聚光燈不關，直接轉去照「白熱化階段」（和遊戲裡一樣，出現後就一直亮著）
        sc.querySelectorAll('.hw-hl, .hw-gap').forEach((el) => el.remove());
        q('.hw-rb').classList.add('out');
        aim = () => q('.hw-heat');
        add('<div class="hw-heat"><span class="t1">白熱化階段</span><span class="t2">最後一題最高 <em class="hw-300">100</em> 分</span>'
          + '<div class="hw-heat-rules"><p style="--dl:2.2s">第一名和第二名差不到 200 分就會出現</p><p style="--dl:3.2s">得分和扣分都 ×1.5 是<b>逆轉的好機會</b></p></div></div>');
        const n = q('.hw-300');
        at(1100, () => countUp(n, 100, 300, 900, String, () => { n.classList.add('hit'); snd('correct'); }));
      });
      // 模擬最後一題：第二名小明搶到、歌名歌手都對，190 × 1.5 ＝ 285，逆轉成第一名
      at(10500, () => {
        q('.hw-heat').remove();
        add(H(0) + threePhones(10.4, BUB_GAP, 8));
        mountPhones(); allPlaying(); music(1);
        aim = () => phoneOf(P.m);
        hl('最後一題 第二名的小明搶到');
      });
      at(11800, () => { snd('buzz'); music(0); press(P.m); PL.forEach((p) => setPhone(p, buzzed(P.m, p, { heat: true, heatScale: 1.5 }))); });
      at(12500, () => overBub(1, '晴天 周杰倫！', 'hw-rev', 5.2));
      at(13600, () => { music(0); $('hw-rev').classList.add('keep'); FX.ding(); PL.forEach((p) => setPhone(p, rv(p, P.m, '晴天', 285, 'both'))); });
      at(14200, () => {
        gain(1, 190, 'hw-rev', 5.2);
        hl('白熱化 分數 ×1.5');
      });
      at(15000, () => {
        const g = q('.hw-gain');
        g.insertAdjacentHTML('afterend', `<span class="hw-x15" style="left:${(33.3 + 4.6) / 1.75}em;top:${6 / 1.75}em">×1.5</span>`);
        snd('tick');
        at(600, () => countUp(g, 190, 285, 700, (v) => '+' + v, () => { g.classList.add('bump'); snd('correct'); }));
      });
      // 回到「目前排名」：小明 625 → 910，超過 Bella 的 820 換到第一名（沒乘 1.5 只有 815，追不上）
      at(17200, () => {
        // 手機是液態玻璃（bg.js 畫在背景上），淡出時玻璃框會留著、看起來像破圖：直接拿掉，再讓排行榜淡入
        sc.querySelectorAll('.hw-ph, .hw-gain, .hw-x15').forEach((el) => el.remove());
        q('.hw-rb').classList.remove('out');
        hl('小明 +285');
        // 和公布答案一樣：小明的名牌浮起來、分數衝上去、撞開 Bella 爬到第一
        at(500, () => {
          if (lb) {
            lb.show({ players: players(285), reveal: { winner: { id: 'm' } } }, before);
            // 重建的名牌先關掉轉場再變暗，不然第 3–5 名會先亮一下
            [...lbEl.children].forEach((li) => { const id = idOf(li); li.dataset.p = id; li.style.transition = 'none'; if (id !== 'm' && id !== 'b') li.classList.add('hw-off'); });
            void lbEl.offsetWidth;
            [...lbEl.children].forEach((li) => { li.style.transition = ''; });
          }
          aim = () => liOf('m');
          FX.whoosh(true);
        });
        at(1100, () => FX.pop());
        at(1400, () => countTicks(1500));
        at(3800, () => FX.pop());
        // 超過的那一刻：探照燈換成小明的顏色、彩屑噴出、整個畫面震一下
        at(2400, () => {
          FX.thud(); snd('correct'); FX.chime();
          if (window.FinalFX && !document.documentElement.classList.contains('rm')) { FinalFX.start(P.m.c, () => aim()); FinalFX.champ(); }
          how.classList.remove('hw-shake'); void how.offsetWidth; how.classList.add('hw-shake');
          hl('逆轉成第一名！');
          const sp = q('.hw-hl span:last-child'); if (sp) sp.classList.add('hw-wow');
        });
      });
    } },
    // 不要切分頁、不要滑回主畫面：離開時會斷線（玩家手機的「連線中斷」橫幅），切回來會自動連回去（ui.js visibilitychange 馬上重連）；
    // 只有分頁被滑掉關掉，才要請主持人打開「加入遊戲」重新掃 QR Code，分數都還在
    { label: '別離開', dur: 23000, y: -0.56, foot: 24.8, run() {
      sc.innerHTML = H(0) + phone(P.b, 10.5, 28.08, 4.8); // 先放中間，對話框出來時再往左讓
      mountPhones(); setPhone(P.b, st(P.b));
      const ph = () => phoneOf(P.b), dm = () => { const w = ph() && ph().querySelector('iframe').contentWindow; return w && w.__demo; };
      const scr = () => ph().querySelector('.hw-scr');
      iosWrap(ph());
      hl('不要切換分頁');
      // 點 Safari 右下角的分頁鍵 → 網頁縮成一張分頁卡
      // 手機上的按鍵在電視上太小，旁邊用泡泡放大說明（泡泡字級 1.75em，位置要除以 1.75）
      const callout = (html, top) => add(`<div class="hw-bub hw-call" style="left:${39.8 / 1.75}em;top:${top / 1.75}em">${html}</div>`);
      const uncall = () => sc.querySelectorAll('.hw-call').forEach((el) => el.remove());
      at(700, () => callout(`<span class="hw-bi">${ii('copy')}</span>分頁鍵`, 15.2));
      at(1300, () => tapEl(q('[data-tabs]')));
      at(1500, () => { scr().classList.add('to-tabs'); FX.whoosh(false); });
      at(3300, () => tapEl(q('.hw-app')));
      at(3500, () => { scr().classList.remove('to-tabs'); FX.whoosh(true); uncall(); });
      // 從底部往上滑 → 回到主畫面
      at(4500, () => { hl('也不要滑回主畫面'); callout('從底部往上滑', 15.8); });
      at(5200, () => {
        const r = q('.ios-hb').getBoundingClientRect(), b = sc.getBoundingClientRect(), e = parseFloat(getComputedStyle(sc).fontSize);
        add(`<i class="hw-swipe" style="left:${(r.left + r.width / 2 - b.left) / e}em;top:${(r.top - b.top) / e}em"></i>`);
        FX.tap();
      });
      at(5500, () => { scr().classList.add('to-home'); FX.whoosh(false); });
      at(6300, () => { const s = q('.hw-swipe'); if (s) s.remove(); });
      at(7700, () => tapEl(q('.ios-dock [data-safari]')));
      at(7900, () => { scr().classList.remove('to-home'); FX.whoosh(true); uncall(); });
      // 切回來：先看到「連線中斷 正在重新連線」，一下子就自己連回去
      at(8800, () => { const d = dm(); d && d.offline(true); snd('wrong'); hl('離開的時候會斷線 搶不到'); add(`<div class="hw-bub warn" id="hw-off" style="left:${39.8 / 1.75}em;top:${5.1 / 1.75}em">連線中斷</div>`); });
      at(11000, () => { const d = dm(); d && d.offline(false); $('hw-off') && $('hw-off').remove(); FX.chime(); hl('切回來就會自動連回去'); });
      // 分頁被滑掉（關掉）：這時才要重新掃 QR Code
      at(13300, () => { hl('如果把分頁滑掉了'); scr().classList.add('to-tabs'); FX.whoosh(false); callout('往上滑掉分頁', 15.2); });
      at(14300, () => {
        const r = q('.hw-app').getBoundingClientRect(), b = sc.getBoundingClientRect(), e = parseFloat(getComputedStyle(sc).fontSize);
        add(`<i class="hw-swipe" style="left:${(r.left + r.width / 2 - b.left) / e}em;top:${(r.top + r.height * 0.7 - b.top) / e}em"></i>`);
        FX.tap();
      });
      at(14600, () => { scr().classList.add('tab-x'); FX.whoosh(true); snd('wrong'); const t = q('.ios-tabbar span:nth-child(2)'); if (t) t.textContent = '1 個分頁'; });
      at(15400, () => { const s = q('.hw-swipe'); if (s) s.remove(); });
      at(16300, () => {
        hl('請主持人打開加入遊戲');
        uncall();
        ph().style.left = '15em'; FX.swish();
        const qr = $('qr') && $('qr').getAttribute('src');
        add(`<div class="invite sheet hw-inv"><h2>加入遊戲</h2>${qr ? `<img class="invite-qr" src="${qr}" alt="">` : '<span class="invite-qr hw-qr"></span>'}<span class="btn-primary hw-inv-b">關閉</span></div>`);
        snd('tick');
      });
      at(18300, () => tapEl(q('.hw-inv .invite-qr')));
      at(18900, () => { scr().classList.remove('to-tabs', 'tab-x'); FX.whoosh(true); setPhone(P.b, st(P.b)); snd('correct'); FX.chime(); note('重新掃 QR Code 就能連回來 分數都還在'); });
    } },
  ];

  chs.innerHTML = SCENES.map((s, i) => `<button class="hw-ch" type="button" data-i="${i}"><span class="hw-ch-l">${s.label}</span><span class="hw-ch-b"></span></button>`).join('');
  chs.addEventListener('click', (e) => { const c = e.target.closest('.hw-ch'); if (c) go(+c.dataset.i); });

  function stop() { setPaused(false); timers.forEach((t) => clearTimeout(t.id)); timers = []; window.FinalFX && FinalFX.stop(); if (viz) { viz.run(false); viz = null; } }
  function go(i) {
    stop();
    cur = Math.max(0, Math.min(SCENES.length - 1, i));
    chs.querySelectorAll('.hw-ch').forEach((c, k) => {
      c.classList.toggle('done', k < cur);
      if (k === cur) {
        c.setAttribute('aria-current', 'step');
        c.style.setProperty('--dur', SCENES[k].dur + 'ms');
        const b = c.querySelector('.hw-ch-b'); b.replaceWith(b.cloneNode()); // 重新跑進度條動畫
      } else c.removeAttribute('aria-current');
    });
    sc.innerHTML = '';
    // 每一段整組（大標＋示範＋說明）在進度列下方到畫面底之間置中、略偏上（上：下＝2：3）；
    // y 是用 Playwright 量出每段所有元素出現過的範圍算的，改了版面要重量
    sc.style.translate = `0 ${SCENES[cur].y || 0}em`;
    music(0);
    SCENES[cur].run();
    if (cur < SCENES.length - 1) at(SCENES[cur].dur, () => go(cur + 1));
  }
  const pauseBtn = $('hw-pause');
  function setPaused(on) {
    if (on === paused) return;
    paused = on;
    const iframes = [...sc.querySelectorAll('iframe')].map((f) => f.contentWindow).filter((w) => w && w.__demo);
    if (on) {
      pausedAt = Date.now();
      mus.pause();
      timers.forEach((t) => clearTimeout(t.id));
      iframes.forEach((w) => w.__demo.freeze(true));
    } else {
      const d = Date.now() - pausedAt;
      timers.forEach((t) => { t.due += d; arm(t); });
      music(musLvl);
      iframes.forEach((w) => w.__demo.freeze(false, d));
    }
    how.classList.toggle('paused', on);
    pauseBtn.setAttribute('aria-pressed', String(on));
    $('hw-pause-ic').innerHTML = icon(on ? 'play' : 'pause');
    $('hw-pause-l').textContent = on ? '繼續' : '暫停';
  }
  $('hw-pause-ic').innerHTML = icon('pause');
  pauseBtn.addEventListener('click', () => setPaused(!paused));
  function open() {
    if (document.querySelector('dialog[open]')) return;
    app.hidden = true;
    how.hidden = false;
    refreshArt();
    go(0);
    pauseBtn.focus();
  }
  function close() {
    if (how.hidden) return;
    stop();
    musLvl = musCur = 0; clearInterval(musTimer); mus.pause();
    sc.innerHTML = '';
    how.hidden = true;
    app.hidden = false;
    openBtn.focus();
  }
  openBtn.addEventListener('click', open);
  $('hw-close').addEventListener('click', close);
  // 開著的時候只認 ←／→／Esc（和 Tab、Enter、空白鍵操作按鈕），其他鍵不要觸發大廳的快捷鍵
  document.addEventListener('keydown', (e) => {
    if (how.hidden) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); go(cur + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); go(cur - 1); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if ((e.key === 'p' || e.key === 'P') && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); setPaused(!paused); }
    else if (e.key === ' ' && !(e.target.closest && e.target.closest('button'))) { e.preventDefault(); setPaused(!paused); }
    else if (e.key === 'Tab') return;
    else if ((e.key === 'f' || e.key === 'F') && !e.ctrlKey && !e.metaKey && !e.altKey) return; // 全螢幕快捷鍵照常給電視處理
    else if ((e.key === 'Enter' || e.key === ' ') && e.target.closest && e.target.closest('button')) return;
    e.stopImmediatePropagation();
  }, true);
  // 遊戲開始了（例如主持人手機按開始）就自動關掉
  new MutationObserver(() => { if (!how.hidden && !$('lobby').classList.contains('active')) close(); })
    .observe($('lobby'), { attributes: true, attributeFilter: ['class'] });
})();
