(() => {
  const $ = (id) => document.getElementById(id);
  const { store, esc, fmt, icon } = UI;
  const LS_ID = 'gsp-id';
  const LS_NAME = 'gsp-name';

  // 開發者模式（網址加 ?dev）：身分只記在這個分頁，同一台電腦開好幾個分頁就是好幾位玩家
  const devTab = new URLSearchParams(location.search).has('dev');
  const idStore = devTab ? {
    get(k, d) { try { const v = sessionStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } },
    set(k, v) { try { sessionStorage.setItem(k, v); } catch (e) { /* */ } },
    remove(k) { try { sessionStorage.removeItem(k); } catch (e) { /* */ } },
  } : store;
  let myId = idStore.get(LS_ID, '');
  if (!myId) { myId = 'p' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36); idStore.set(LS_ID, myId); }
  let myName = idStore.get(LS_NAME, '');
  let joined = false;
  let everJoined = false; // 曾經成功加入過：之後斷線就一直自動重連
  let state = null;
  let clockOffset = 0;
  let picked = null; // 剛剛按下的選項
  let prevPhase = '';
  let prevResultKey = '';
  let artistEarlyRound = 0; // 這一題我只對歌手、但還沒到最後 5 秒
  let demoFrozen = false; // 示範模式：外層動畫暫停時作答倒數也停住
  let leaveTimer = 0;
  let miss = null; // 這一題我答錯或時間到：{ round, type, points }，同一題剩下的時間都留著這個畫面

  UI.bindAppearance(); // 外觀：跟隨系統、淺色、深色

  // ---------- 回饋：震動和聲音一組，一種模式只代表一件事；兩者都可以在選單裡關掉 ----------
  const canVibrate = typeof navigator.vibrate === 'function';
  // iPhone 不支援 navigator.vibrate，但 iOS 18 以上點一下「開關」樣式的 checkbox 會有系統觸覺回饋；
  // 只能在使用者自己點的那一下借用，所以只用在按搶答鈕
  const canSwitchHaptic = !canVibrate && 'switch' in document.createElement('input');
  let hapticsOn = store.get('gsp-haptics', '1') === '1';
  let soundOn = store.get('gsp-psfx', '1') === '1';
  // 手機音效是背景性質：跟著靜音開關，也不打斷玩家自己在聽的音樂
  try { if (navigator.audioSession) navigator.audioSession.type = 'ambient'; } catch (e) { /* */ }
  let actx = null;
  function ensureCtx() {
    try {
      if (!actx) { const C = window.AudioContext || window.webkitAudioContext; if (C) actx = new C(); }
      if (actx && actx.state === 'suspended') actx.resume();
    } catch (e) { /* */ }
  }
  function tone(freqs, dur, vol) {
    if (!soundOn || !actx) return;
    let t = actx.currentTime;
    for (const f of freqs) {
      const o = actx.createOscillator(); const g = actx.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(actx.destination); o.start(t); o.stop(t + dur);
      t += dur * 0.9;
    }
  }
  // 鈴聲：幾個泛音一起響、慢慢消失（像櫃檯的服務鈴）；悶聲：兩下低沉的短音
  function chime(parts) {
    if (!soundOn || !actx) return;
    const t0 = actx.currentTime;
    for (const [f, vol, dur, type = 'sine', at = 0] of parts) {
      const o = actx.createOscillator(); const g = actx.createGain(); const t = t0 + at;
      o.type = type; o.frequency.value = f;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(actx.destination); o.start(t); o.stop(t + dur);
    }
  }
  // 強度一致：輕的動作（倒數、按下）短而輕；結果（答對、答錯）長而明顯
  const FEEDBACK = {
    countdown: { v: 15, s: () => tone([700], 0.05, 0.05) },
    go: { v: 40, s: () => tone([990], 0.07, 0.08) },
    press: { v: 30, s: () => chime([[2093, 0.3, 1.3], [5340, 0.1, 0.45], [3136, 0.08, 0.8]]) },
    early: { v: [20, 60, 20], s: () => chime([[180, 0.25, 0.12, 'triangle'], [150, 0.2, 0.12, 'triangle', 0.11]]) },
    won: { v: [40, 30, 40], s: () => tone([880, 1320], 0.08, 0.1) },
    denied: { v: [20, 40, 20], s: () => tone([300], 0.08, 0.06) },
    correct: { v: [50, 50, 120], s: () => tone([660, 880, 1320], 0.12, 0.14) },
    wrong: { v: 300, s: () => tone([220, 160], 0.2, 0.12) },
  };
  function feedback(kind) {
    const f = FEEDBACK[kind];
    if (!f) return;
    if (hapticsOn && canVibrate) { try { navigator.vibrate(f.v); } catch (e) { /* */ } }
    f.s();
  }
  function hapticTap() {
    if (!hapticsOn || !canSwitchHaptic) return;
    try { $('haptic-tap').click(); } catch (e) { /* */ }
  }

  function show(view) {
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === view));
  }

  // ---------- 連線（PeerJS / WebRTC 直連主機） ----------
  const params = UI.params;
  let room = UI.cleanCode(params.get('room'));
  // 房間代碼只從 QR Code 的網址來（玩家不用打代碼）。沒有網址參數時用上次的房間（例如從主畫面捷徑打開）
  if (!room) room = UI.cleanCode(store.get('gsp-last-room', ''));
  const NO_ROOM = '請用手機相機掃大螢幕上的 QR Code 加入';
  const setStatus = (t) => { $('join-status').textContent = t; };

  const net = UI.client({
    room: () => room,
    onOpen: () => { setStatus(''); if (myName) net.send({ t: 'join', id: myId, name: myName }); },
    onData,
    onOffline: (off) => {
      const show = off && (joined || everJoined);
      $('offline').hidden = !show;
      // 斷線橫幅蓋在最上面：左上角側欄按鈕和搶答舞台跟著往下讓開
      document.documentElement.style.setProperty('--off-h', show ? `${$('offline').offsetTop + $('offline').offsetHeight}px` : '0px');
      if (!$('clash').hidden) placeClash();
    },
    onUnavailable: () => {
      if (everJoined) return false; // 玩過了：主機可能只是重新整理，繼續重連
      // 主機沒開或已經換了一場：不要一直重試
      show('join');
      setStatus('');
      $('join-error').textContent = '找不到這場遊戲。請確認大螢幕的遊戲畫面還開著，再掃一次 QR Code。';
      $('join-error').hidden = false;
      $('join-btn').disabled = false;
      return true;
    },
  });
  function connect() {
    if (!joined) setStatus('連線中…');
    net.connect();
  }

  function onData(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.t === 'joinResult') {
      $('join-btn').disabled = false;
      if (msg.ok) {
        joined = true;
        everJoined = true;
        idStore.set(LS_NAME, myName);
        store.set('gsp-last-room', room);
        $('join-error').hidden = true;
        show('game');
        if (state && state.me) render();
      } else {
        joined = false;
        show('join');
        $('join-error').textContent = msg.error || '沒有加入成功，請再按一次「加入遊戲」';
        $('join-error').hidden = false;
      }
    } else if (msg.t === 'state') {
      clockOffset = msg.s.serverNow - Date.now();
      state = msg.s;
      if (joined && state.me) render();
    } else if (msg.t === 'kicked') {
      joined = false;
      everJoined = false;
      if (!msg.msg) { myName = ''; idStore.remove(LS_NAME); $('name').value = ''; }
      net.stop();
      show('join');
      $('join-error').textContent = msg.msg || '主持人已將你移出這局遊戲。要再加入，請輸入暱稱後按「加入遊戲」。';
      $('join-error').hidden = false;
    } else if (msg.t === 'buzzResult') {
      buzzBtn.classList.remove('pressed');
      feedback(msg.ok ? 'won' : 'denied');
    }
  }

  // ---------- 加入 ----------
  $('name').value = myName;
  $('join-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('name').value.trim();
    if (room.length !== 5) {
      $('join-error').textContent = NO_ROOM;
      $('join-error').hidden = false;
      return;
    }
    if (!name) {
      $('join-error').textContent = '請輸入暱稱，最多 12 個字';
      $('join-error').hidden = false;
      $('name').focus();
      return;
    }
    ensureCtx();
    $('name').blur();
    $('join-error').hidden = true;
    $('join-btn').disabled = true;
    myName = name;
    clearTimeout(leaveTimer); // 剛按離開又馬上加入：不要把新的連線關掉
    if (!net.isOpen()) { everJoined = false; connect(); }
    else net.send({ t: 'join', id: myId, name });
    setTimeout(() => { $('join-btn').disabled = false; }, 4000);
  });
  $('join-look').addEventListener('click', () => $('look').showModal());

  // ---------- 選單 ----------
  const menu = $('menu');
  $('menu-btn').addEventListener('click', () => { ensureCtx(); menu.showModal(); });
  // 點側欄旁邊的暗處也會收起來（點到的是 dialog 本身，不是裡面的內容）
  menu.addEventListener('click', (e) => {
    if (e.target !== menu) return;
    const r = menu.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) menu.close();
  });
  // 側欄收起來時焦點回到側欄按鈕：用手點的就不要留下金色焦點框（用鍵盤操作才留著）
  let byKey = false;
  addEventListener('keydown', () => { byKey = true; }, true);
  addEventListener('pointerdown', () => { byKey = false; }, true);
  menu.addEventListener('close', () => { if (!byKey) requestAnimationFrame(() => $('menu-btn').blur()); });
  function renderSwitches() {
    $('haptic-sw').hidden = !canVibrate && !canSwitchHaptic; // 完全不能震動的裝置不顯示這個開關
    $('haptic-sw').setAttribute('aria-checked', String(hapticsOn));
    $('sound-sw').setAttribute('aria-checked', String(soundOn));
  }
  $('haptic-sw').addEventListener('click', () => { hapticsOn = !hapticsOn; store.set('gsp-haptics', hapticsOn ? '1' : '0'); renderSwitches(); feedback('press'); });
  $('sound-sw').addEventListener('click', () => { soundOn = !soundOn; store.set('gsp-psfx', soundOn ? '1' : '0'); renderSwitches(); ensureCtx(); feedback('press'); });
  renderSwitches();
  // 側欄放不下展開的遊戲規則時（小手機、橫放）：只有規則清單裡面捲動，側欄本身不捲
  const sbRules = menu.querySelector('.rules-box');
  function fitMenuRules() {
    const ul = sbRules && sbRules.querySelector('.rules');
    if (!ul) return;
    ul.style.maxHeight = ''; ul.style.overflowY = '';
    if (!menu.open || !sbRules.open) return;
    const over = menu.scrollHeight - menu.clientHeight;
    if (over > 0) { ul.style.maxHeight = `${Math.max(64, ul.offsetHeight - over - 2)}px`; ul.style.overflowY = 'auto'; }
  }
  if (sbRules) sbRules.addEventListener('toggle', fitMenuRules);
  $('menu-btn').addEventListener('click', () => requestAnimationFrame(fitMenuRules));
  addEventListener('resize', () => requestAnimationFrame(fitMenuRules));

  $('leave-btn').addEventListener('click', async () => {
    const inGame = state && !['lobby', 'gameover'].includes(state.phase);
    const yes = await UI.confirm({
      title: '要離開遊戲嗎？',
      body: inGame ? '這局的分數會保留，用這支手機再加入就能接著玩' : '',
      ok: '離開',
      cancel: '取消',
      danger: true,
    });
    if (!yes) return;
    menu.close();
    net.send({ t: 'leave' });
    joined = false;
    everJoined = false;
    clearTimeout(leaveTimer);
    leaveTimer = setTimeout(() => net.stop(), 300);
    show('join');
  });

  // ---------- 顏色：玩家自己選，已經有人用的不能選 ----------
  $('color-list').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-color]');
    if (!b || b.disabled) return;
    feedback('press');
    net.send({ t: 'color', color: b.dataset.color });
  });
  function renderColors(s) {
    const used = new Map(s.players.map((p) => [p.color, p]));
    const key = JSON.stringify([s.me.color, [...used.keys()]]);
    const list = $('color-list');
    if (list.dataset.key === key) return;
    list.dataset.key = key;
    list.innerHTML = s.palette.map((c) => {
      const mine = c.color === s.me.color;
      const taken = !mine && used.has(c.color);
      const label = mine ? `${c.name}，目前的顏色` : taken ? `${c.name}，${used.get(c.color).name} 在用` : c.name;
      // 還能選＝一顆糖果球；自己的＝球外面一圈玻璃；被選走＝空的灰玻璃（bg.js 的 .marble）
      return `<button data-color="${c.color}" class="${mine || taken ? 'marble' : ''}" style="--c:${c.color}" aria-label="${esc(label)}" aria-pressed="${mine}" ${taken ? 'disabled' : ''}>${taken ? '' : '<span class="ball" aria-hidden="true"></span>'}</button>`;
    }).join('');
  }

  // 「遊戲規則」：第一次展開；玩過一次之後收起來，但一直找得到（這裡和選單裡都有）
  $('rules').open = store.get('gsp-rules-seen', '0') !== '1';
  // 大廳放不下展開的規則時，只有規則清單裡面捲動，整頁不捲
  function fitRules() {
    const ul = $('rules').querySelector('.rules');
    ul.style.maxHeight = ''; ul.style.overflowY = '';
    if (!$('rules').open || $('lobby-extra').hidden) return;
    const over = document.scrollingElement.scrollHeight - innerHeight;
    if (over > 0) { ul.style.maxHeight = `${Math.max(64, ul.offsetHeight - over - 2)}px`; ul.style.overflowY = 'auto'; }
  }
  $('rules').addEventListener('toggle', fitRules);
  addEventListener('resize', () => requestAnimationFrame(fitRules));

  // ---------- 搶答 ----------
  const buzzBtn = $('buzz');
  // 準備中用 aria-disabled 而不是 disabled：按鈕還按得到，才能告訴玩家「還在準備階段」
  const notReady = () => buzzBtn.getAttribute('aria-disabled') === 'true';
  function restart(el, cls) { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); }
  function early() {
    feedback('early');
    // 整顆按鈕一起搖：有玻璃時用 bg.js 的彈簧，沒有時用 CSS
    if (!(window.lgNope && window.lgNope(buzzBtn))) restart(buzzBtn, 'nope');
    $('buzz-warn').hidden = false;
    restart($('buzz-warn'), 'pop');
  }
  function doBuzz(e) {
    e.preventDefault();
    ensureCtx();
    if (notReady()) { early(); return; }
    buzzBtn.classList.add('pressed');
    restart(buzzBtn, 'ring');
    feedback('press');
    net.send({ t: 'buzz' });
    setTimeout(() => buzzBtn.classList.remove('pressed'), 400);
  }
  // 觸控用 pointerdown 最快；VoiceOver、切換控制等輔助功能觸發的是 click，兩者都接，但同一次按壓只送一次
  let lastBuzzAt = 0;
  function buzzOnce(e) {
    if (Date.now() - lastBuzzAt < 600) { e.preventDefault(); return; }
    lastBuzzAt = Date.now();
    doBuzz(e);
  }
  buzzBtn.addEventListener('pointerdown', buzzOnce);
  buzzBtn.addEventListener('click', buzzOnce);
  buzzBtn.addEventListener('click', hapticTap);   // iPhone 的觸覺回饋只能在 click 裡觸發

  $('choice-list').addEventListener('click', (e) => {
    const b = e.target.closest('.choice');
    if (!b || b.disabled || picked !== null) return;
    picked = Number(b.dataset.i);
    b.classList.add('picked');
    document.querySelectorAll('.choice').forEach((x) => { x.disabled = true; });
    net.send({ t: 'answer', choice: picked });
  });

  // ---------- 畫面 ----------
  // opt.who：名字放進那位玩家的流光名牌（別人答對）；opt.pts：標題下的大字加分，從 0 跑上去；opt.mode：'rv' 公布答案、'pz' 暫停
  let ptsKey = '';
  let ptsRaf = 0;
  function setWait(title, sub = '', tone = '', opt = {}) {
    const w = $('wait');
    w.className = 'wait' + (tone ? ' ' + tone : '') + (opt.mode ? ' ' + opt.mode : '');
    $('wait-title').innerHTML = title;
    $('wait-sub').innerHTML = sub;
    $('pause-disc').hidden = opt.mode !== 'pz';
    $('ld-ring').hidden = opt.mode !== 'ld';
    const who = $('wait-who');
    who.hidden = !opt.who;
    who.parentElement.classList.toggle('row', !!opt.who);
    if (opt.who) { who.textContent = opt.who.name; who.style.setProperty('--c', opt.who.color); }
    const pts = $('wait-pts');
    pts.hidden = opt.pts == null;
    if (opt.pts == null) { ptsKey = ''; cancelAnimationFrame(ptsRaf); return; }
    if (ptsKey === opt.key) return;
    ptsKey = opt.key;
    cancelAnimationFrame(ptsRaf);
    pts.classList.remove('pop');
    const n = opt.pts;
    const still = document.documentElement.classList.contains('rm') || matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (still) { pts.textContent = `+${fmt(n)}`; return; }
    pts.textContent = '+0';
    const t0 = performance.now() + 350, D = 750;
    const step = (t) => {
      const k = Math.max(0, Math.min(1, (t - t0) / D));
      pts.textContent = `+${fmt(Math.round(n * (1 - Math.pow(1 - k, 3))))}`;
      if (k < 1) ptsRaf = requestAnimationFrame(step);
      else { void pts.offsetWidth; pts.classList.add('pop'); }
    };
    ptsRaf = requestAnimationFrame(step);
  }

  // 搶答結果畫面：kind = 'win' | 'lose' | ''；同一次搶答只播一次動畫
  let clashKey = '';
  let clashTimer = 0;
  let clashAt = 0; // 「請回答」出現的時間：鎖定鍵彈出來之前不接受按壓
  // 搶答結果的舞台放在左上角側欄按鈕的下方
  function placeClash() {
    const top = $('menu-btn');
    if (!top) return;
    const b = `${Math.round(top.getBoundingClientRect().bottom)}px`;
    $('clash').style.setProperty('--bar-b', b);
    $('final').style.setProperty('--bar-b', b);
  }
  addEventListener('resize', () => { if (!$('clash').hidden || !$('final').hidden) placeClash(); });

  // 結算名次畫面：同一局只播一次動畫（分數或名次變了才重播）
  let finalKey = '';
  const CONFETTI = ['#6cc9fd', '#bcb2fd', '#fe98ca', '#fea572', '#2cdcaf', '#e89cf9', '#f5d64a', '#fda1a0', '#98bffe', '#92d36c'];
  function setFinal(me) {
    const el = $('final');
    if (!me) {
      if (!el.hidden) { el.hidden = true; el.className = 'final'; finalKey = ''; }
      return;
    }
    $('menu-btn').classList.add('glass');
    const key = `${me.rank}-${me.score}-${me.color}-${me.name}`;
    if (key === finalKey) return;
    finalKey = key;
    const conf = $('fn-conf');
    if (!conf.childElementCount) {
      conf.innerHTML = Array.from({ length: 18 }, (_, i) => {
        const side = i % 2 ? 1 : -1;
        return `<i style="--x:${(i * 53) % 100}%;--k:${CONFETTI[i % 10]};--t:${(2.6 + (i % 5) * 0.45).toFixed(2)}s;--dl:${(1.2 + (i * 0.37) % 2.6).toFixed(2)}s;--sw:${side * (6 + (i % 4) * 4)}cqw;--rt:${side * (300 + i * 40)}deg"></i>`;
      }).join('');
    }
    const r = me.rank;
    el.style.setProperty('--cc', me.color);
    $('fn-num').textContent = r;
    $('fn-num').classList.toggle('two', r > 9);
    $('fn-name').textContent = me.name;
    $('fn-score').textContent = me.score < 0 ? `−${fmt(-me.score)}` : fmt(me.score);
    $('final-say').textContent = `${r === 1 ? '你是冠軍' : `你是第 ${r} 名`}，總分 ${me.score < 0 ? '負 ' + fmt(-me.score) : fmt(me.score)} 分`;
    placeClash();
    el.className = 'final r' + Math.min(r, 4);
    el.hidden = false;
    UI.fitText($('fn-name'));
    void el.offsetWidth;
    el.classList.add('go');
  }
  function setClash(kind, color = '', key = '', say = '', brief = false, extra = '') {
    const el = $('clash');
    // 搶答結果蓋住背景時，側欄按鈕的玻璃（畫在背景上）會被蓋掉：這段時間改用毛玻璃底
    const solidToggle = (on) => $('menu-btn').classList.toggle('glass', on);
    if (!kind) {
      clashKey = ''; clearTimeout(clashTimer);
      el.hidden = true; el.className = 'clash';
      solidToggle(false);
      return;
    }
    if (key === clashKey) return;
    clashKey = key; clearTimeout(clashTimer);
    el.style.setProperty('--cc', color);
    placeClash();
    el.className = 'clash ' + kind + (extra ? ' ' + extra : '');
    el.hidden = false;
    solidToggle(true);
    void el.offsetWidth;
    el.classList.add('go');
    clashAt = Date.now();
    $('clash-say').textContent = say;
    // 選擇題模式：播完「請回答」就淡出，讓出選項
    if (brief) {
      clashTimer = setTimeout(() => {
        el.classList.add('out');
        clashTimer = setTimeout(() => { el.hidden = true; solidToggle(false); }, 250);
      }, 1300);
    }
  }

  function render() {
    const s = state;
    const me = s.me;
    document.body.style.setProperty('--c', me.color);
    $('me-name').textContent = me.name;
    $('lobby-me-name').textContent = me.name;
    $('me-score').textContent = fmt(me.score);
    // 側欄的三格：只有一個人時不顯示名次；大廳和結算不顯示題號
    $('me-rank').textContent = me.rank;
    $('me-rank-total').textContent = `/ ${s.players.length}`;
    $('me-rank-box').hidden = s.players.length <= 1;
    const inRound = s.totalRounds && !['lobby', 'gameover'].includes(s.phase);
    $('round-box').hidden = !inRound;
    $('round-now').textContent = inRound ? s.round : '';
    $('round-total').textContent = inRound ? `/ ${s.totalRounds}` : '';

    let showBuzz = false;
    let showChoices = false;
    let showArt = '';
    const lr = s.lastResult;
    const myResult = lr && lr.playerId === me.id;
    const judgeMode = s.settings.mode === 'judge';

    // 回饋（震動＋聲音，畫面上也一定有文字）
    const rk = lr ? `${s.round}-${lr.playerId}-${lr.type}` : '';
    if (rk && rk !== prevResultKey && myResult && lr.type !== 'artistEarly') feedback(lr.type === 'correct' ? 'correct' : 'wrong');
    if (myResult && lr.type === 'artistEarly') artistEarlyRound = s.round;
    if (myResult && (lr.type === 'wrong' || lr.type === 'timeout') && (!miss || miss.round !== s.round)) miss = { round: s.round, type: lr.type, points: lr.points || 0 };
    if (miss && (miss.round !== s.round || ['reveal', 'lobby', 'gameover', 'loading', 'countdown'].includes(s.phase))) miss = null;
    prevResultKey = rk;
    if (s.phase !== 'answering' || !s.myTurn) picked = null;
    // 暫停時主機不收答案：恢復後重新列出選項，剛好在暫停瞬間按下的人不會卡住
    if (s.paused) { picked = null; $('choice-list').dataset.key = ''; }

    const face = $('buzz-face');
    let clash = '';
    switch (s.paused ? 'paused' : s.phase) {
      case 'paused':
        setWait('已暫停', '', '', { mode: 'pz' });
        break;
      case 'lobby':
        setWait('已加入', '等待主持人開始遊戲');
        break;
      case 'loading': {
        const L = s.loading, known = !!(L && L.total), f = known ? L.done / L.total : 0;
        const g = s.genreName || '';
        setWait('正在挑選歌曲', esc(g), '', { mode: 'ld' });
        $('ld-ring').style.setProperty('--ld-p', f.toFixed(3));
        $('ld-ring').setAttribute('aria-valuenow', String(Math.round(f * 100)));
        $('ld-n').innerHTML = known ? `${L.done}<small>/ ${L.total}</small>` : '';
        break;
      }
      case 'countdown':
        showBuzz = true;
        buzzBtn.setAttribute('aria-disabled', 'true');
        face.textContent = '準備';
        break;
      case 'playing':
        if (s.locked && artistEarlyRound === s.round) { setWait('過早只對歌手', '±0'); clash = 'early'; }
        else if (s.locked) { setWait('此題已無搶答機會'); clash = miss ? 'miss' : 'gone'; }
        else { showBuzz = true; buzzBtn.removeAttribute('aria-disabled'); face.textContent = '搶答'; }
        break;
      case 'answering':
        if (s.myTurn && !judgeMode) {
          showChoices = true;
          clash = 'win';
        } else if (s.myTurn) {
          setWait('你搶到了', s.buzzArtistOk ? '最後 5 秒搶到：說出歌名或歌手都可以' : `大聲說出歌名，連歌手也說對再加 ${Math.round(50 * (s.heatScale || 1))} 分`, 'good');
          clash = 'win';
        } else if (myResult && lr.type === 'artistEarly') {
          setWait('過早只對歌手', '±0');
          clash = 'early';
        } else if (myResult && lr.type !== 'correct') {
          setWait(icon('x') + (lr.type === 'timeout' ? '超過時間' : '答錯了'), lr.points ? `扣 ${-lr.points} 分` : '失去本題作答機會', 'bad');
          if (miss) clash = 'miss';
        } else if (s.buzzer) {
          setWait(`${esc(s.buzzer.name)} 搶到了`, lr ? '沒答對' : '正在作答…');
          clash = 'lose';
        }
        break;
      case 'reveal': {
        const r = s.reveal || {};
        showArt = r.artwork || '';
        const ans = `<span class="answer">${esc(r.title || '')}</span>${r.artist ? `<span class="answer-artist">${esc(r.artist)}</span>` : ''}`;
        // 自己答對：「正確解答」＋大字「+288」；口頭模式依答對的部分寫「歌名+歌手正確」「歌名正確」「歌手正確」
        const what = r.kind === 'both' ? '歌名+歌手正確' : r.kind === 'title' ? '歌名正確' : r.kind === 'artist' ? '歌手正確' : '正確解答';
        if (r.winner && r.winner.id === me.id) setWait(what, ans, 'good', { mode: 'rv', pts: r.points || 0, key: `${s.round}-${r.points}` });
        else if (r.winner) setWait('回答正確', ans, '', { mode: 'rv', who: r.winner });
        else setWait('無人答對', ans, '', { mode: 'rv' });
        break;
      }
      case 'gameover':
        setWait('');
        break;
      default:
        setWait('');
    }

    if (clash === 'gone') {
      setClash('gone', '#8fa6c4', `${s.round}-gone`, '此題已無搶答機會');
    } else if (clash === 'early') {
      setClash('early', '#f0a92c', `${s.round}-early`, '過早只對歌手，不加不扣，這題不能再搶');
    } else if (clash === 'miss') {
      const timeout = miss.type === 'timeout';
      const w = $('ms-word');
      const chars = timeout ? ['超', '過', '時', '間'] : ['錯', '誤'];
      w.className = 'ms-word' + (timeout ? ' t4' : '');
      if (w.dataset.k !== miss.type) { w.dataset.k = miss.type; w.innerHTML = chars.map((c) => `<span>${c}</span>`).join(''); }
      $('ms-pts').textContent = miss.points < 0 ? `−${fmt(-miss.points)}` : '';
      setClash('miss', '#ff5c6c', `${miss.round}-miss`,
        (timeout ? '超過時間' : '答錯了') + (miss.points < 0 ? `，扣 ${fmt(-miss.points)} 分` : '，失去本題作答機會'));
    } else if (clash && s.buzzer) {
      const key = `${s.round}-${s.buzzer.id}-${clash}`;
      setClash(clash, s.buzzer.color, key,
        clash === 'win' ? '你搶到了，請回答' : `${s.buzzer.name} 搶到了`, clash === 'win' && !judgeMode, clash === 'win' && judgeMode ? 'oral' : '');
    } else setClash('');
    setFinal(s.phase === 'gameover' ? me : null);

    // 公布答案時，歌名上面放專輯封面；圖片載不到就收起來
    const art = $('rv-art');
    if (!showArt) { art.hidden = true; art.dataset.src = ''; }
    else if (art.dataset.src !== showArt) { art.dataset.src = showArt; art.hidden = true; art.src = showArt; }

    $('buzz-wrap').hidden = !showBuzz;
    // 語音控制要能說出畫面上的字，所以名稱以畫面上的字開頭
    if (notReady()) buzzBtn.setAttribute('aria-label', '準備，還不能搶答'); else buzzBtn.removeAttribute('aria-label');
    // 「還在準備階段」留到可以搶的時候才收起來
    if (!showBuzz || !notReady()) { $('buzz-warn').hidden = true; buzzBtn.classList.remove('ring', 'nope'); }
    // 情境提示：第一次能搶答時，在按鈕旁邊說明一次
    $('wait').hidden = showBuzz || showChoices;
    $('choices').hidden = !showChoices;
    // 遊戲規則只列這一局作答方式用得到的幾條（口頭回答才有的三條，四選一時不顯示）
    const ruleMode = s.settings && s.settings.mode === 'judge' ? 'judge' : 'choice';
    document.querySelectorAll('.rules li[data-mode]').forEach((li) => { li.hidden = li.dataset.mode !== ruleMode; });
    const inLobby = s.phase === 'lobby' && !s.paused;
    $('lobby-extra').hidden = !inLobby;
    if (inLobby) requestAnimationFrame(fitRules);
    if (inLobby) renderColors(s);
    if (s.phase !== 'lobby' && s.phase !== 'gameover' && store.get('gsp-rules-seen', '0') !== '1') { store.set('gsp-rules-seen', '1'); $('rules').open = false; }

    if (showChoices) {
      updateChoiceSec();
      const wrong = new Set(s.wrongChoices);
      const key = JSON.stringify([s.round, s.choices, [...wrong]]);
      if ($('choice-list').dataset.key !== key) {
        $('choice-list').dataset.key = key;
        $('choice-list').innerHTML = s.choices.map((c, i) => `
          <button class="choice" data-i="${i}" ${wrong.has(i) ? 'disabled' : ''}>
            <span class="k" aria-hidden="true">${'ABCD'[i]}</span><span class="t">${esc(c)}</span>${wrong.has(i) ? `<span class="why">${icon('x')}有人選過，不是這個</span>` : ''}
          </button>`).join('');
        // 輪到自己作答時，把焦點移到第一個可選的答案，VoiceOver 會直接讀出來
        const first = $('choice-list').querySelector('.choice:not([disabled])');
        if (first) first.focus({ preventScroll: true });
      }
    }

    if (s.phase === 'countdown' && prevPhase !== 'countdown') feedback('countdown');
    if (s.phase === 'playing' && prevPhase !== 'playing' && !s.locked && !s.paused) feedback('go');
    prevPhase = s.phase;
  }

  // 最後 5 秒開放只猜歌手（口頭回答）：在搶答鈕下方顯示提示和倒數小圈
  function updateArtistWindow() {
    const s = state;
    const aw = $('artist-window');
    let show = false;
    let left = 0;
    if (s && s.artistWindowMs && s.phase === 'playing' && !s.paused && !s.locked) {
      left = s.clipMs - (s.playedMs + (Date.now() + clockOffset - s.serverNow));
      show = left > 0 && left <= s.artistWindowMs;
    }
    if (aw.hidden === show) aw.hidden = !show;
    if (show) {
      const n = String(Math.max(1, Math.ceil(left / 1000)));
        if ($('aw-sec').textContent !== n) {
        $('aw-sec').textContent = n;
        aw.classList.remove('beat'); void aw.offsetWidth; aw.classList.add('beat'); // 每秒彈一下
      }
      aw.style.setProperty('--p', (left / s.artistWindowMs).toFixed(3));
    }
  }
  setInterval(updateArtistWindow, 100);

  // 口頭回答的作答倒數（搶到的人的「請回答」畫面右上角）
  let cwLast = '';
  function updateAnswerSec() {
    if (demoFrozen) return;
    const el = $('cw-sec');
    const s = state;
    const on = !!(s && s.myTurn && s.settings.mode === 'judge' && s.answerDeadline && !$('clash').hidden);
    $('clash').classList.toggle('locked', on && !!s.answerLocked);
    if (el.hidden === on) el.hidden = !on;
    // 鎖定鍵：作答中、還沒判定才出現；鎖定後淡出（封鎖線拉過來）
    const lb = $('lock-btn');
    const lockOn = on && !s.lastResult && (!s.paused || s.answerLocked);
    if (lb.hidden === lockOn) lb.hidden = !lockOn;
    lb.disabled = !!(s && s.answerLocked);
    if (!on) { cwLast = ''; return; }
    if (s.paused && !s.answerLocked) return; // 暫停時作答時間停住
    const ms = s.answerLocked ? s.answerLeftMs : s.answerDeadline - (Date.now() + clockOffset);
    const n = String(Math.max(0, Math.ceil(ms / 1000)));
    el.classList.toggle('urgent', !s.answerLocked && Number(n) <= 3);
    if (n === cwLast) return;
    cwLast = n;
    el.textContent = n;
    if (!s.answerLocked) { el.classList.remove('hit'); void el.offsetWidth; el.classList.add('hit'); }
  }
  setInterval(updateAnswerSec, 100);
  const LOCK_ARM_MS = 1100;
  $('lock-btn').addEventListener('click', () => {
    const b = $('lock-btn');
    if (b.disabled || !state || state.answerLocked) return;
    // 鎖定鍵 0.62 秒後才開始彈出（彈出前是透明、放大的），搶答那一下放開手指的 click 會落在它上面：
    // 彈完（約 1.1 秒）之前一律不算
    if (Date.now() - clashAt < LOCK_ARM_MS) return;
    b.disabled = true;
    feedback('press');
    net.send({ t: 'lock' });
    setTimeout(() => { if (state && !state.answerLocked) b.disabled = false; }, 1500); // 主機沒收到就讓玩家再按一次
  });
  $('rv-art').addEventListener('load', (e) => { if (state && state.phase === 'reveal') e.target.hidden = false; });
  $('rv-art').addEventListener('error', (e) => { e.target.hidden = true; });

  // 選擇題倒數
  function updateChoiceSec() {
    if (!state || state.paused || !state.myTurn || !state.answerDeadline) return; // 暫停時作答時間停住
    const left = Math.max(0, Math.ceil((state.answerDeadline - (Date.now() + clockOffset)) / 1000));
    const el = $('choice-sec');
    el.textContent = `剩 ${left} 秒`;
    el.classList.toggle('urgent', left <= 3);
  }
  setInterval(updateChoiceSec, 200);

  // 示範模式（電視「遊戲規則」動畫裡的手機）：不連線、不出聲、不震動、不寫入設定，畫面由外層頁面餵假的遊戲狀態
  if (params.get('demo') === '1') {
    document.documentElement.dataset.theme = 'dark';
    soundOn = false; hapticsOn = false;
    store.set = () => {};
    joined = true;
    show('game');
    window.__demo = {
      state(s) { clockOffset = s.serverNow - Date.now(); state = s; render(); },
      press() { buzzBtn.classList.add('pressed'); restart(buzzBtn, 'ring'); setTimeout(() => buzzBtn.classList.remove('pressed'), 400); },
      // 斷線橫幅（和真的斷線同一個畫面）
      offline(on) {
        $('offline').hidden = !on;
        document.documentElement.style.setProperty('--off-h', on ? `${$('offline').offsetTop + $('offline').offsetHeight}px` : '0px');
      },
      // 暫停：動畫和倒數停住；繼續時把作答截止時間往後推暫停的長度
      freeze(on, pausedMs = 0) {
        demoFrozen = on;
        document.documentElement.classList.toggle('demo-frozen', on);
        if (!on && state && state.answerDeadline) state.answerDeadline += pausedMs;
      },
    };
    const fz = document.createElement('style');
    fz.textContent = '.demo-frozen *, .demo-frozen *::before, .demo-frozen *::after { animation-play-state: paused !important; }';
    document.head.appendChild(fz);
    return;
  }

  // 開啟頁面：有房間代碼和暱稱就自動加入（重新整理也能回到遊戲）
  show('join');
  if (room && myName && params.get('room')) connect();
  if (!room) { $('join-error').textContent = NO_ROOM; $('join-error').hidden = false; }
})();
