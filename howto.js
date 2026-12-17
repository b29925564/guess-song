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
  function setPhone(p, s) {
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
    sc.querySelectorAll('.hw-ph').forEach((ph) => {
      const f = ph.querySelector('iframe');
      f.addEventListener('load', () => {
        const w = f.contentWindow;
        if (w.__demo && ph.hwState) w.__demo.state(ph.hwState);
        f.classList.add('ready');
      });
    });
  }
  addEventListener('resize', () => { if (!how.hidden) fitPhones(); });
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
  const snd = (n) => { if (window.gameSfx) window.gameSfx(n); };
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
  };
  function hl(text) {
    const h = q('.hw-hl');
    if (!h) return;
    h.querySelectorAll('span').forEach((s) => { s.classList.add('out'); setTimeout(() => s.remove(), 260); });
    const s = document.createElement('span');
    s.innerHTML = text;
    h.appendChild(s);
  }
  function tapAt(x, y) {
    const b = sc.getBoundingClientRect(), e = parseFloat(getComputedStyle(sc).fontSize);
    const t = document.createElement('i');
    t.className = 'hw-tap';
    t.style.left = (x - b.left) / e + 'em';
    t.style.top = (y - b.top) / e + 'em';
    sc.appendChild(t);
    setTimeout(() => t.remove(), 950);
  }
  const threePhones = (top, gap = 14, w = 9) => PL.map((p, i) => phone(p, w, 33.33 - w / 2 + (i - 1) * gap, top, i * 0.08)).join('');
  const allPlaying = () => PL.forEach((p) => setPhone(p, st(p)));
  // 手機上方的說話泡泡（泡泡自己的字級是 1.75em，所以位置要除以 1.75）
  const BUB_GAP = 14.6;
  const overBub = (i, text, id = '', top = 5.8, gap = BUB_GAP) => add(`<div class="hw-bub down"${id ? ` id="${id}"` : ''} style="position:absolute;left:${(33.3 + (i - 1) * gap) / 1.75}em;top:${top / 1.75}em;translate:-50% 0">${text}</div>`);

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
      el.textContent = fmtN(Math.round(a + (b - a) * (1 - Math.pow(1 - k, 3))));
      if (k < 1) requestAnimationFrame(step); else if (done) done();
    };
    requestAnimationFrame(step);
  }
  // 加分：說對的那個泡泡收起來，原地換成大字 +N（不蓋到手機和旁邊的人；字級 2.6em，位置要除以 2.6）
  const gain = (i, v, bubId, top = 5.8, gap = BUB_GAP) => {
    const b = $(bubId);
    if (b) { b.classList.add('hw-gone'); setTimeout(() => b.remove(), 300); }
    add(`<span class="hw-gain" style="left:${(33.3 + (i - 1) * gap) / 2.6}em;top:${(top + 0.6) / 2.6}em">+${v}</span>`);
  };
  // 印章（印泥紅）：不給位置就蓋在畫面中間
  const stamp = (text, pos = '', cls = '') => add(`<p class="hw-stamp ${cls}"${pos ? ` style="${pos}"` : ''}><span>${text}</span></p>`);

  const SCENES = [
    { label: '搶答', dur: 6800, y: -1.88, run() {
      sc.innerHTML = H(1) + '<div class="viz hw-viz" aria-hidden="true"><div class="viz-glow"></div><canvas class="viz-bars"></canvas></div>' + threePhones(14.5, 14, 8.5);
      mountPhones(); allPlaying();
      viz = window.makeViz ? window.makeViz(q('.hw-viz')) : null;
      viz && viz.run(true);
      hl('聽到歌就按搶答');
      at(2500, () => { press(P.b); snd('buzz'); });
      // 電視上的搶答畫面：和遊戲裡同一塊（.buzz-overlay 玩家色流光玻璃）
      at(2650, () => {
        viz && viz.run(false); q('.hw-viz').classList.add('stop');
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
      mountPhones(); setPhone(P.b, buzzed(P.b, P.b));
      hl('大聲說出答案');
      at(1200, () => add('<div class="hw-bub" id="hw-first" style="left:15.43em;top:5.71em">晴天！</div>'));
      at(2200, () => add('<div class="hw-bub" style="left:15.43em;top:8.57em">周杰倫唱的</div>'));
      at(3400, () => hl('第一個說出口的答案作數'));
      at(4300, () => add('<div class="hw-bub" id="hw-redo" style="left:15.43em;top:11.43em">啊不對 是七里香</div>'));
      at(5300, () => { $('hw-redo').classList.add('void'); snd('wrong'); $('hw-first').classList.add('keep'); stamp('改口不算', 'left:44.5em;top:18.2em;right:auto', 'sm'); });
      at(6600, () => hl('想清楚再說出口'));
    } },
    { label: '搶快', dur: 6600, y: -3.22, run() {
      sc.innerHTML = H(3.1) + `<p class="hw-big hw-pop">+100</p><div class="hw-track"><div class="hw-bar"></div><span class="hw-mk">${icon('bell')}</span><div class="hw-ends"><span>音樂開始</span><span>音樂結束</span></div></div>`;
      hl('答對歌名 100 分');
      const big = q('.hw-big');
      at(1500, () => { hl('越早搶到加越多'); q('.hw-mk').style.left = '24%'; });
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
      at(1200, () => sc.querySelectorAll('.hw-row').forEach((r) => { if (r.dataset.i !== '2') r.classList.add('dim'); }));
      at(2000, () => { snd('tick'); q('.hw-row[data-i="2"]').classList.add('flip'); });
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
      hl('答錯扣 50 分');
      at(900, () => add('<p class="hw-ans">（正確答案是〈晴天〉）</p>'));
      at(1900, () => { snd('buzz'); press(P.m); PL.forEach((p) => setPhone(p, buzzed(P.m, p))); });
      at(2700, () => overBub(1, '七里香！', 'hw-wrong', 7.8));
      at(3900, () => {
        snd('wrong');
        $('hw-wrong').classList.add('warn', 'void');
        PL.forEach((p) => setPhone(p, buzzed(P.m, p, { myTurn: false, lastResult: { playerId: 'm', type: 'wrong', points: -50 } })));
      });
      // 小明換成遊戲裡「此題已無搶答機會」的畫面；其他兩組回到可以搶
      at(6300, () => {
        hl('喪失本題作答機會');
        sc.querySelectorAll('.hw-bub').forEach((el) => el.remove());
        sc.querySelectorAll('.hw-ans').forEach((el) => el.remove());
        setPhone(P.b, st(P.b)); setPhone(P.h, st(P.h)); setPhone(P.m, st(P.m, { locked: true, round: 4 }));
      });
      at(7000, () => note('其他人還能繼續搶'));
      at(8000, () => { snd('buzz'); press(P.h); setPhone(P.h, buzzed(P.h, P.h)); setPhone(P.b, buzzed(P.h, P.b)); });
      at(8800, () => overBub(2, '晴天！', 'hw-right', 7.8));
      at(9900, () => { $('hw-right').classList.add('keep'); setPhone(P.h, rv(P.h, P.h, '晴天', 140, 'title')); setPhone(P.b, rv(P.b, P.h, '晴天', 140, 'title')); });
      at(10700, () => { snd('correct'); gain(2, 140, 'hw-right', 7.8); });
    } },
    // 最後 5 秒前只說歌手：±0、出局。下一組搶到的人可以順便說歌手，歌名歌手都對就多拿 50
    { label: '還能搶', dur: 10000, y: -1.68, foot: 26.1, run() {
      sc.innerHTML = H(1) + threePhones(11, BUB_GAP, 8);
      mountPhones(); allPlaying();
      hl('最後 5 秒前只說歌手');
      at(600, () => { snd('buzz'); press(P.b); PL.forEach((p) => setPhone(p, buzzed(P.b, p))); });
      at(1000, () => overBub(0, '周杰倫！'));
      at(2000, () => { snd('tick'); setPhone(P.b, st(P.b, { locked: true, lastResult: { playerId: 'b', type: 'artistEarly', points: 0 } })); setPhone(P.m, st(P.m)); setPhone(P.h, st(P.h)); });
      at(3000, () => hl('下一組可以順便猜歌手'));
      at(3600, () => { snd('buzz'); press(P.m); setPhone(P.m, buzzed(P.m, P.m)); setPhone(P.h, buzzed(P.m, P.h)); });
      at(4100, () => overBub(1, '晴天 周杰倫！', 'hw-both'));
      at(5200, () => { $('hw-both').classList.add('keep'); setPhone(P.m, rv(P.m, P.m, '晴天', 190, 'both')); setPhone(P.h, rv(P.h, P.m, '晴天', 190, 'both')); });
      at(6000, () => { snd('correct'); gain(1, 190, 'hw-both'); });
      at(6800, () => note('過早只說歌手 會幫到下一組'));
    } },
    // 別人作答時不要出聲：旁邊小聲講的答案，搶到的人照說就拿分
    { label: '別出聲', dur: 8600, y: -0.96, run() {
      const G = 17;
      sc.innerHTML = H(1) + threePhones(11, G, 8);
      mountPhones();
      // 小聲討論的在最左邊、搶到的在最右邊，兩個泡泡才不會疊在一起
      PL.forEach((p) => setPhone(p, buzzed(P.h, p)));
      hl('別組作答時記得小心討論別被聽到');
      at(1000, () => { overBub(0, '好像是七里香 周杰倫……？', 'hw-blurt', 5.8, G); $('hw-blurt').classList.add('whisper'); });
      at(2400, () => overBub(2, '七里香 周杰倫！', 'hw-copy', 5.8, G));
      at(3500, () => { $('hw-copy').classList.add('keep'); PL.forEach((p) => setPhone(p, rv(p, P.h, '七里香', 190, 'both'))); });
      at(4300, () => { snd('correct'); gain(2, 190, 'hw-copy', 5.8, G); });
      at(5400, () => { snd('wrong'); stamp('會幫到別組'); });
    } },
    // 用公布答案時的「目前排名」：第一、二名差不到 200 分 → 只有這兩組亮著、探照燈照過去，其他人暗下去 → 白熱化
    { label: '白熱化', dur: 22000, y: -1.52, run() {
      let aim = () => q('.hw-spot-tgt'); // 聚光燈照哪裡：跟著每一幕換
      const rows = [{ ...P.b, s: 820 }, { ...P.m, s: 700 }, { ...P.h, s: 540 }, { id: 'y', n: '小美', c: '#2cdcaf', s: 430 }, { id: 'd', n: '大雄', c: '#fea572', s: 300 }];
      sc.innerHTML = H(0) + `<div class="hw-rb reveal-board"><p class="label">目前排名</p><ol class="lb" style="height:${rows.length * 3.6 - 0.5}em">${rows.map((r, i) => `<li class="pcap hw-in" style="--c:${r.c};--d:${-i * 1.3}s;top:${i * 3.6}em;--dl:${0.2 + i * 0.08}s" data-i="${i}"><span class="rank">${i + 1}</span><span class="name">${r.n}</span><span class="score">${r.s}</span></li>`).join('')}</ol><span class="hw-spot-tgt"></span></div>`;
      hl('最後一題開始前');
      at(1500, () => {
        sc.querySelectorAll('.hw-rb li').forEach((li) => li.classList.toggle(+li.dataset.i > 1 ? 'hw-off' : 'hw-lit', true));
        const a = q('.hw-rb li[data-i="0"]'), b = q('.hw-rb li[data-i="1"]'), t = q('.hw-spot-tgt'), w = q('.hw-rb').getBoundingClientRect(), e = parseFloat(getComputedStyle(sc).fontSize);
        const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
        Object.assign(t.style, { left: (ra.left - w.left) / e + 'em', width: ra.width / e + 'em', top: (ra.top - w.top) / e + 'em', height: (rb.bottom - ra.top) / e + 'em' });
        if (window.FinalFX && !document.documentElement.classList.contains('rm')) FinalFX.spot('#f6c453', () => aim());
        snd('buzz');
        hl('第一名和第二名');
      });
      at(2600, () => add('<p class="hw-gap">只差 <em>120</em> 分</p>'));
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
        mountPhones(); allPlaying();
        aim = () => phoneOf(P.m);
        hl('最後一題 第二名的小明搶到');
      });
      at(11800, () => { snd('buzz'); press(P.m); PL.forEach((p) => setPhone(p, buzzed(P.m, p, { heat: true, heatScale: 1.5 }))); });
      at(12500, () => overBub(1, '晴天 周杰倫！', 'hw-rev', 5.2));
      at(13600, () => { $('hw-rev').classList.add('keep'); PL.forEach((p) => setPhone(p, rv(p, P.m, '晴天', 285, 'both'))); });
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
      // 回到「目前排名」：小明 700 → 985，超過 Bella 的 820 換到第一名
      at(17200, () => {
        sc.querySelectorAll('.hw-ph, .hw-gain, .hw-x15').forEach((el) => el.classList.add('hw-fade'));
        at(400, () => sc.querySelectorAll('.hw-ph, .hw-gain, .hw-x15').forEach((el) => el.remove()));
        const rb = q('.hw-rb'), m = q('.hw-rb li[data-i="1"]');
        rb.classList.remove('out');
        aim = () => q('.hw-rb li[data-i="1"]');
        hl('逆轉成第一名');
        m.querySelector('.name').insertAdjacentHTML('afterend', '<span class="gain on">+285</span>');
        at(500, () => countUp(m.querySelector('.score'), 700, 985, 900, String));
        at(1500, () => {
          const b = q('.hw-rb li[data-i="0"]');
          m.style.top = '0em'; b.style.top = '3.6em';
          m.querySelector('.rank').textContent = '1'; b.querySelector('.rank').textContent = '2';
          m.classList.add('hw-win');
          snd('correct');
        });
      });
    } },
    // 不要跳出瀏覽器、不要切分頁：手機上的頁面一離開就會斷線（玩家手機的「連線中斷」橫幅）→ 請主持人打開「加入遊戲」重新掃 QR Code，分數都還在
    { label: '別離開', dur: 11500, y: -0.56, foot: 24.8, run() {
      sc.innerHTML = H(0) + phone(P.b, 10.5, 28.08, 4.8); // 先放中間，對話框出來時再往左讓
      mountPhones(); setPhone(P.b, st(P.b));
      hl('不要跳出瀏覽器或切換分頁');
      const ph = () => phoneOf(P.b), dm = () => { const w = ph() && ph().querySelector('iframe').contentWindow; return w && w.__demo; };
      // 點 Safari 下方的分頁鍵 → 手機畫面縮小離開
      at(1500, () => { const r = ph().getBoundingClientRect(); tapAt(r.left + r.width * 0.8, r.bottom - r.height * 0.07); });
      at(1800, () => ph().classList.add('hw-away'));
      at(3300, () => { ph().classList.remove('hw-away'); const d = dm(); d && d.offline(true); snd('wrong'); hl('離開一下就會斷線'); add(`<div class="hw-bub warn" id="hw-off" style="left:${39.8 / 1.75}em;top:${5.1 / 1.75}em">連線中斷</div>`); });
      at(5600, () => {
        hl('請主持人打開加入遊戲');
        ph().style.left = '15em';
        $('hw-off') && $('hw-off').remove();
        const qr = $('qr') && $('qr').getAttribute('src');
        add(`<div class="invite sheet hw-inv"><h2>加入遊戲</h2>${qr ? `<img class="invite-qr" src="${qr}" alt="">` : '<span class="invite-qr hw-qr"></span>'}<span class="btn-primary hw-inv-b">關閉</span></div>`);
        snd('tick');
      });
      at(7600, () => { const r = q('.hw-inv .invite-qr').getBoundingClientRect(); tapAt(r.left + r.width / 2, r.top + r.height / 2); });
      at(8200, () => { const d = dm(); d && d.offline(false); setPhone(P.b, st(P.b)); snd('correct'); note('重新掃 QR Code 就能連回來 分數都還在'); });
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
      timers.forEach((t) => clearTimeout(t.id));
      iframes.forEach((w) => w.__demo.freeze(true));
    } else {
      const d = Date.now() - pausedAt;
      timers.forEach((t) => { t.due += d; arm(t); });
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
