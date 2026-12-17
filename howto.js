// 遊戲規則：電視大廳「遊戲規則」按鈕打開的玩法動畫，給現場觀眾看懂怎麼玩、怎麼計分（口頭回答模式）
// - 一段一段自動往下播，上方段落可以點、←／→ 換段、Esc 或「關閉」回大廳
// - 打開時 #app 整個藏起來，#howto 直接放在背景上，bg.js 才會把手機和搶答鈕畫成液態玻璃
// - 白熱化那一段用 host.js 的同一支 WebGL 火焰（window.makeHeatFire）
(() => {
  const $ = (id) => document.getElementById(id);
  const app = $('app'), how = $('howto'), sc = $('hw-sc'), chs = $('hw-chs'), openBtn = $('howto-btn');
  if (!how || !sc || !openBtn) return;
  const icon = (n) => UI.icon(n);
  const fire = window.makeHeatFire ? window.makeHeatFire($('howto-fire')) : { run() {} };

  const P = { b: { n: 'Bella', c: '#fe98ca' }, m: { n: '小明', c: '#6cc9fd' }, h: { n: '阿華', c: '#bcb2fd' } };
  const cap = (p) => `<span class="pcap" style="--c:${p.c}">${p.n}</span>`;
  const phone = (w, inner, x, y, dl = 0) => `<div class="hw-ph glass-pill hw-rise" style="--w:${w}em;left:${x}em;top:${y}em;--dl:${dl}s"><div class="hw-scr">${inner}</div></div>`;
  const buzz = (p) => `<span class="buzz" style="--c:${p.c}"><span class="hw-wave"></span><span class="hw-wave"></span><span class="hw-bf">${icon('bell')}<span>搶答</span></span></span>`;
  const TAPE = '<div class="hw-tape"><i style="--y:30%;--r:-14deg;--d:.05s"></i><i style="--y:56%;--r:9deg;--d:.18s"></i><i style="--y:80%;--r:-6deg;--d:.3s"></i></div>';
  // 錯誤紅叉：和玩家手機答錯畫面同一個形狀（play.html），id 換掉免得和別頁的 SVG 撞名
  const XSVG = '<svg viewBox="0 0 100 100" aria-hidden="true"><defs><path id="hw-xp" d="M39.5 6h21v33.5H94v21H60.5V94h-21V60.5H6v-21h33.5z" transform="rotate(45 50 50)"/><clipPath id="hw-xc"><use href="#hw-xp"/></clipPath><linearGradient id="hw-xg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff7381"/><stop offset="1" stop-color="#e23d50"/></linearGradient></defs><use href="#hw-xp" transform="translate(2.6 3.2)" fill="#0b0708" stroke="#0b0708" stroke-width="5" stroke-linejoin="round"/><g clip-path="url(#hw-xc)"><rect width="100" height="100" fill="#ffd0d5"/><use href="#hw-xp" transform="translate(0 3.2)" fill="url(#hw-xg)"/></g><use href="#hw-xp" fill="none" stroke="#0b0708" stroke-width="5" stroke-linejoin="round"/></svg>';
  const shout = (word, f) => `<p class="hw-shout">${[...word].map((ch, i) => `<span style="${f(i)}">${ch}</span>`).join('')}</p>`;
  const MISS = `<div class="hw-miss"><div class="hw-flood"></div><div class="hw-x">${XSVG}</div>${shout('錯誤', (i) => `--s:42cqw;--x:${27 + i * 46}%;--y:${66 + i * 4}%;--r:${i ? 8 : -10}deg;--d:${0.62 + i * 0.12}s`)}<p class="hw-mpts">-50</p></div>`;

  let timers = [], cur = -1, viz = null;
  const at = (ms, fn) => timers.push(setTimeout(fn, ms));
  const q = (s) => sc.querySelector(s);
  const add = (html) => sc.insertAdjacentHTML('beforeend', html);
  // 說明一律排在畫面下方同一區（.hw-foot），兩行時間距由容器決定
  const note = (text, dl = 0) => {
    let f = q('.hw-foot');
    if (!f) { sc.insertAdjacentHTML('beforeend', '<div class="hw-foot"></div>'); f = q('.hw-foot'); }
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
  // 示範手指點一下：位置換算成場景的 em
  function tap(el) {
    if (!el) return;
    const a = el.getBoundingClientRect(), b = sc.getBoundingClientRect(), e = parseFloat(getComputedStyle(sc).fontSize);
    const t = document.createElement('i');
    t.className = 'hw-tap';
    t.style.left = (a.left + a.width / 2 - b.left) / e + 'em';
    t.style.top = (a.top + a.height / 2 - b.top) / e + 'em';
    sc.appendChild(t);
    setTimeout(() => t.remove(), 950);
  }
  function ring(b) {
    b.classList.remove('hw-ring'); void b.offsetWidth; b.classList.add('hw-ring');
    window.GlassFX && GlassFX.pulse(b);
  }
  const press = (ph) => { const b = ph.querySelector('.buzz'); tap(b); ring(b); };
  const lock = (ph) => ph.querySelector('.hw-scr').insertAdjacentHTML('beforeend', TAPE);
  const threePhones = (top, gap = 14, w = 9) => [P.b, P.m, P.h].map((p, i) => phone(w, cap(p) + buzz(p), 33.33 - w / 2 + (i - 1) * gap, top, i * 0.08)).join('');
  // 手機上方的說話泡泡（泡泡自己的字級是 1.75em，所以位置要除以 1.75）
  const BUB_GAP = 14.6;
  const overBub = (i, text, id = '') => add(`<div class="hw-bub down"${id ? ` id="${id}"` : ''} style="position:absolute;left:${(33.3 + (i - 1) * BUB_GAP) / 1.75}em;top:${5.8 / 1.75}em;translate:-50% 0">${text}</div>`);

  const yn = (t, ok) => `<span class="hw-chip">${t}<span class="${ok ? 'ok' : 'ng'}">${icon(ok ? 'check' : 'x')}</span></span>`;
  const pts = (v) => (v > 0 ? `<span class="hw-pts g">+${v}</span>` : v < 0 ? `<span class="hw-pts b">${v}</span>` : '<span class="hw-pts z">±0</span>');
  const ROWS = [[1, 1, 150], [1, 0, 100], [0, 1, 0], [0, 0, -50], [null, null, -50]];
  const row = (r, i, dl) => `<li class="hw-row" data-i="${i}" style="--dl:${dl}s"><span class="hw-said">${r[0] === null ? '<span class="hw-chip">超過時間沒說完</span>' : yn('歌名', r[0]) + yn('歌手', r[1])}</span>${pts(r[2])}</li>`;

  const SCENES = [
    { label: '搶答', dur: 6800, run() {
      sc.innerHTML = '<p class="hw-hl"></p><div class="viz hw-viz" aria-hidden="true"><div class="viz-glow"></div><canvas class="viz-bars"></canvas></div>' + threePhones(13, 14, 8.5);
      viz = window.makeViz ? window.makeViz(q('.hw-viz')) : null;
      viz && viz.run(true);
      hl('聽到歌就按搶答');
      const ph = [...sc.querySelectorAll('.hw-ph')];
      at(2500, () => press(ph[0]));
      at(2650, () => { viz && viz.run(false); q('.hw-viz').classList.add('stop'); add(`<span class="pcap hw-who hw-pop" style="--c:${P.b.c}">${P.b.n}</span>`); });
      at(2750, () => tap(ph[1].querySelector('.buzz')));
      at(2950, () => tap(ph[2].querySelector('.buzz')));
      at(3000, () => lock(ph[1]));
      at(3200, () => lock(ph[2]));
      at(3600, () => hl('最快按的人作答'));
    } },
    { label: '作答', dur: 9000, run() {
      sc.innerHTML = '<p class="hw-hl"></p>' + phone(10.5, `<div class="hw-flood" style="--c:${P.b.c}"></div>${shout('請回答', (i) => `--s:${[56, 60, 66][i]}cqw;--x:${[34, 62, 50][i]}%;--y:${[19, 47, 78][i]}%;--r:${[-12, 7, -9][i]}deg;--d:${0.2 + i * 0.12}s`)}`, 13, 6.5);
      q('.hw-ph').style.setProperty('--c', P.b.c);
      hl('大聲說出答案');
      at(1200, () => add('<div class="hw-bub" id="hw-first" style="left:15.43em;top:4.57em">晴天娃娃！</div>'));
      at(2200, () => add('<div class="hw-bub" style="left:15.43em;top:7.43em">星光合唱團唱的</div>'));
      at(3400, () => hl('第一個說出口的答案作數'));
      at(4300, () => add('<div class="hw-bub" id="hw-redo" style="left:15.43em;top:10.29em">啊不對 是第一場雪</div>'));
      at(5300, () => { $('hw-redo').classList.add('void'); $('hw-first').classList.add('keep'); add('<span class="hw-voidtag" style="left:27.7em;top:10.5em">改口不算</span>'); });
      at(6600, () => hl('想清楚再說出口'));
    } },
    { label: '搶快', dur: 6600, run() {
      sc.innerHTML = `<p class="hw-hl"></p><p class="hw-big hw-pop">+100</p><div class="hw-track"><div class="hw-bar"></div><span class="hw-mk">${icon('bell')}</span><div class="hw-ends"><span>音樂開始</span><span>音樂結束</span></div></div>`;
      hl('答對歌名 100 分');
      const big = q('.hw-big');
      at(1500, () => { hl('越早搶到加越多'); q('.hw-mk').style.left = '24%'; });
      at(2800, () => q('.hw-track').insertAdjacentHTML('beforeend', '<span class="hw-plus" style="left:24%">+38</span>'));
      at(3500, () => {
        let v = 100;
        const step = () => {
          if (!big.isConnected) return;
          v = Math.min(138, v + 3); big.textContent = '+' + v;
          if (v < 138) requestAnimationFrame(step);
          else { big.classList.remove('hw-pop', 'bump'); void big.offsetWidth; big.classList.add('bump'); }
        };
        step();
      });
      at(3700, () => note('搶快加分最多 50'));
    } },
    { label: '計分', dur: 7400, run() {
      sc.innerHTML = `<p class="hw-hl"></p><ol class="hw-tb">${ROWS.map((r, i) => row(r, i, 0.5 + i * 0.55)).join('')}</ol>`;
      hl('最後 5 秒前搶到');
      at(3600, () => { note('說錯或沒說都算 ✕'); note('答對歌名再加搶快分', 0.6); });
    } },
    { label: '最後 5 秒', dur: 6400, run() {
      sc.innerHTML = `<p class="hw-hl"></p><ol class="hw-tb">${ROWS.map((r, i) => row(r, i, 0)).join('')}</ol>`;
      hl('最後 5 秒可以只猜歌手');
      at(1200, () => sc.querySelectorAll('.hw-row').forEach((r) => { if (r.dataset.i !== '2') r.classList.add('dim'); }));
      at(1700, () => { const r = q('.hw-row[data-i="2"]'); r.classList.add('flip'); r.querySelector('.hw-pts').outerHTML = '<span class="hw-pts a">+50</span>'; });
    } },
    { label: '小秘訣', dur: 7600, run() {
      const opt = (said, d, v, color, what, best = '') => `<div class="hw-opt${best}"><div class="hw-bub down" style="--dl:${d}s">${said}</div><div class="hw-res" style="--dl:${d + 0.6}s"><b style="color:var(${color})">${v}</b><span>${what}</span></div></div>`;
      sc.innerHTML = `<p class="hw-hl"></p><div class="hw-cmp">${opt('第一場雪？', 0.4, '-50', '--bad', '亂猜歌名')}${opt('……', 1.5, '-50', '--bad', '不說')}${opt('星光合唱團！', 2.6, '±0', '--text', '只說歌手', ' best')}</div>`;
      hl('不知道歌名就猜歌手');
      at(4400, () => note('最後 5 秒猜對歌手還有 50 分'));
    } },
    { label: '答錯', dur: 7400, run() {
      sc.innerHTML = '<p class="hw-hl"></p>' + threePhones(10.5);
      hl('答錯扣 50 分');
      const ph = [...sc.querySelectorAll('.hw-ph')];
      const s1 = ph[1].querySelector('.hw-scr');
      at(700, () => press(ph[1]));
      at(1300, () => { s1.insertAdjacentHTML('beforeend', MISS); s1.classList.add('hw-shake'); });
      at(3400, () => { hl('喪失本題作答機會'); s1.querySelector('.hw-miss').remove(); lock(ph[1]); });
      at(4500, () => press(ph[2]));
      at(4800, () => lock(ph[0]));
      at(5600, () => note('其他人還能繼續搶'));
    } },
    // 2026-12 使用者要加：前一組說出的歌手大家都聽到了，其他組可以撿便宜；別人作答時不要出聲，不然會幫到別組
    { label: '別出聲', dur: 9400, run() {
      sc.innerHTML = '<p class="hw-hl"></p>' + threePhones(11.5, BUB_GAP);
      hl('只說歌手 別人還能搶歌名');
      const ph = [...sc.querySelectorAll('.hw-ph')];
      at(600, () => press(ph[0]));
      at(1000, () => overBub(0, '星光合唱團！'));
      at(2000, () => lock(ph[0]));
      at(2700, () => press(ph[1]));
      at(3100, () => overBub(1, '晴天娃娃！', 'hw-steal'));
      at(3700, () => { $('hw-steal').classList.add('keep'); note('前一組說的答案 大家都聽到了'); });
      at(5300, () => {
        hl('別人作答時記得閉嘴');
        sc.querySelectorAll('.hw-bub, .hw-note').forEach((el) => el.remove());
      });
      at(5900, () => overBub(2, '我知道 是第一場雪', 'hw-blurt'));
      at(6900, () => { $('hw-blurt').classList.add('warn'); add(`<span class="hw-voidtag" style="left:${26.8 / 1.75}em;top:${6.2 / 1.75}em">會幫到別組</span>`); });
    } },
    { label: '白熱化', dur: 7000, run() {
      sc.innerHTML = '<div class="hw-heat"><span class="t1">白熱化階段</span><span class="t2">最後一題最高 <em>300</em> 分</span></div>';
      fire.run(true);
      at(2400, () => note('最後一題和第一名差不到 200 分時出現'));
      at(3600, () => note('得分和扣分都 ×1.5'));
    } },
    { label: '獲勝', dur: 7000, run() {
      const rows = [{ ...P.m, s: 320 }, { ...P.b, s: 290 }, { ...P.h, s: 180 }];
      sc.innerHTML = `<p class="hw-hl"></p><ol class="hw-sb">${rows.map((r, i) => `<li class="pcap hw-rise" style="--c:${r.c};top:${i * 4.8}em;--dl:${i * 0.08}s" data-n="${r.n}"><span class="r">第 ${i + 1}</span><span class="n">${r.n}</span><span class="s">${r.s}</span></li>`).join('')}</ol>`;
      hl('總分最高的人獲勝');
      at(1600, () => {
        const s = q('li[data-n="Bella"] .s');
        let v = 290;
        const step = () => { if (!s.isConnected) return; v = Math.min(438, v + 4); s.textContent = v; if (v < 438) requestAnimationFrame(step); };
        step();
      });
      at(2400, () => {
        const o = ['Bella', '小明', '阿華'];
        sc.querySelectorAll('.hw-sb li').forEach((li) => { const i = o.indexOf(li.dataset.n); li.style.top = i * 4.8 + 'em'; li.querySelector('.r').textContent = '第 ' + (i + 1); });
      });
      at(3300, () => { const li = q('li[data-n="Bella"]'); li.classList.remove('hw-rise'); li.classList.add('win'); });
      at(4300, () => {
        add('<button class="btn-primary hw-again" type="button">重播</button>');
        q('.hw-again').addEventListener('click', () => { go(0); chs.querySelector('.hw-ch').focus(); });
      });
    } },
  ];

  chs.innerHTML = SCENES.map((s, i) => `<button class="hw-ch" type="button" data-i="${i}"><span class="hw-ch-l">${s.label}</span><span class="hw-ch-b"></span></button>`).join('');
  chs.addEventListener('click', (e) => { const c = e.target.closest('.hw-ch'); if (c) go(+c.dataset.i); });

  function stop() { timers.forEach(clearTimeout); timers = []; fire.run(false); if (viz) { viz.run(false); viz = null; } }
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
    SCENES[cur].run();
    if (cur < SCENES.length - 1) at(SCENES[cur].dur, () => go(cur + 1));
  }
  function open() {
    if (document.querySelector('dialog[open]')) return;
    app.hidden = true;
    how.hidden = false;
    go(0);
    $('hw-close').focus();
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
    else if (e.key === 'Tab') return;
    else if ((e.key === 'Enter' || e.key === ' ') && e.target.closest && e.target.closest('button')) return;
    e.stopImmediatePropagation();
  }, true);
  // 遊戲開始了（例如主持人手機按開始）就自動關掉
  new MutationObserver(() => { if (!how.hidden && !$('lobby').classList.contains('active')) close(); })
    .observe($('lobby'), { attributes: true, attributeFilter: ['class'] });
})();
