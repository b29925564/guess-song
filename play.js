(() => {
  const $ = (id) => document.getElementById(id);
  const { store, esc, fmt, icon } = UI;
  const LS_ID = 'gsp-id';
  const LS_NAME = 'gsp-name';

  let myId = store.get(LS_ID, '');
  if (!myId) { myId = 'p' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36); store.set(LS_ID, myId); }
  let myName = store.get(LS_NAME, '');
  let joined = false;
  let everJoined = false; // 曾經成功加入過：之後斷線就一直自動重連
  let state = null;
  let clockOffset = 0;
  let picked = null; // 剛剛按下的選項
  let prevPhase = '';
  let prevResultKey = '';

  UI.bindAppearance(); // 外觀：跟隨系統、淺色、深色

  // ---------- 回饋：震動和聲音一組，一種模式只代表一件事；兩者都可以在選單裡關掉 ----------
  const canVibrate = typeof navigator.vibrate === 'function';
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
  // 強度一致：輕的動作（倒數、按下）短而輕；結果（答對、答錯）長而明顯
  const FEEDBACK = {
    countdown: { v: 15, s: () => tone([700], 0.05, 0.05) },
    go: { v: 40, s: () => tone([990], 0.07, 0.08) },
    press: { v: 25, s: () => tone([1200], 0.04, 0.08) },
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

  function show(view) {
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === view));
  }

  // ---------- 連線（PeerJS / WebRTC 直連主機） ----------
  const params = UI.params;
  let room = UI.cleanCode(params.get('room'));
  if (!room) { room = UI.cleanCode(store.get('gsp-last-room', '')); $('room').value = room; }
  $('room-field').hidden = !!params.get('room');
  const setStatus = (t) => { $('join-status').textContent = t; };

  const net = UI.client({
    room: () => room,
    onOpen: () => { setStatus(''); if (myName) net.send({ t: 'join', id: myId, name: myName }); },
    onData,
    onOffline: (off) => { $('offline').hidden = !off || !(joined || everJoined); },
    onUnavailable: () => {
      if (everJoined) return false; // 玩過了：主機可能只是重新整理，繼續重連
      // 代碼打錯或主機沒開：不要一直重試
      show('join');
      setStatus('');
      $('join-error').textContent = `找不到房間「${room}」。請核對大螢幕上的房間代碼，並確認主機畫面還開著。`;
      $('join-error').hidden = false;
      $('room-field').hidden = false;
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
        store.set(LS_NAME, myName);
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
      if (!msg.msg) { myName = ''; store.remove(LS_NAME); $('name').value = ''; }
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
    const code = $('room-field').hidden ? room : UI.cleanCode($('room').value);
    if (code.length !== 5) {
      $('join-error').textContent = '請輸入大螢幕上 5 個字的房間代碼';
      $('join-error').hidden = false;
      $('room').focus();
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
    $('room').blur();
    $('join-error').hidden = true;
    $('join-btn').disabled = true;
    myName = name;
    if (code !== room || !net.isOpen()) { room = code; everJoined = false; connect(); }
    else net.send({ t: 'join', id: myId, name });
    setTimeout(() => { $('join-btn').disabled = false; }, 4000);
  });
  $('join-look').addEventListener('click', () => $('look').showModal());

  // ---------- 選單 ----------
  const menu = $('menu');
  $('menu-btn').addEventListener('click', () => { ensureCtx(); menu.showModal(); });
  function renderSwitches() {
    $('haptic-sw').hidden = !canVibrate; // iPhone 的網頁不能震動，就不顯示這個開關
    $('haptic-sw').setAttribute('aria-checked', String(hapticsOn));
    $('sound-sw').setAttribute('aria-checked', String(soundOn));
  }
  $('haptic-sw').addEventListener('click', () => { hapticsOn = !hapticsOn; store.set('gsp-haptics', hapticsOn ? '1' : '0'); renderSwitches(); feedback('press'); });
  $('sound-sw').addEventListener('click', () => { soundOn = !soundOn; store.set('gsp-psfx', soundOn ? '1' : '0'); renderSwitches(); ensureCtx(); feedback('press'); });
  renderSwitches();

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
    setTimeout(() => net.stop(), 300);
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
      return `<button data-color="${c.color}" style="--sw:${c.color}" aria-label="${esc(label)}" aria-pressed="${mine}" ${taken ? 'disabled' : ''}>${mine ? icon('check') : taken ? icon('x') : ''}</button>`;
    }).join('');
  }

  // 「怎麼玩」：第一次展開；玩過一次之後收起來，但一直找得到（這裡和選單裡都有）
  $('rules').open = store.get('gsp-rules-seen', '0') !== '1';

  // ---------- 搶答 ----------
  const buzzBtn = $('buzz');
  function doBuzz(e) {
    e.preventDefault();
    if (buzzBtn.disabled) return;
    ensureCtx();
    buzzBtn.classList.add('pressed');
    feedback('press');
    store.set('gsp-buzzed', '1');
    $('buzz-tip').hidden = true;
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

  $('choice-list').addEventListener('click', (e) => {
    const b = e.target.closest('.choice');
    if (!b || b.disabled || picked !== null) return;
    picked = Number(b.dataset.i);
    b.classList.add('picked');
    document.querySelectorAll('.choice').forEach((x) => { x.disabled = true; });
    net.send({ t: 'answer', choice: picked });
  });

  // ---------- 畫面 ----------
  function setWait(title, sub = '', tone = '') {
    const w = $('wait');
    w.className = 'wait' + (tone ? ' ' + tone : '');
    $('wait-title').innerHTML = title;
    $('wait-sub').innerHTML = sub;
  }

  function render() {
    const s = state;
    const me = s.me;
    document.body.style.setProperty('--c', me.color);
    $('me-name').textContent = me.name;
    $('me-score').textContent = fmt(me.score);
    $('me-rank').textContent = s.players.length > 1 ? `第 ${me.rank} 名` : '';
    $('me-rank').hidden = s.players.length <= 1;
    $('round-label').textContent = s.totalRounds && !['lobby', 'gameover'].includes(s.phase) ? `第 ${s.round} / ${s.totalRounds} 題` : '';

    let showBuzz = false;
    let showChoices = false;
    const lr = s.lastResult;
    const myResult = lr && lr.playerId === me.id;
    const judgeMode = s.settings.mode === 'judge';

    // 回饋（震動＋聲音，畫面上也一定有文字）
    const rk = lr ? `${s.round}-${lr.playerId}-${lr.type}` : '';
    if (rk && rk !== prevResultKey && myResult) feedback(lr.type === 'correct' ? 'correct' : 'wrong');
    prevResultKey = rk;
    if (s.phase !== 'answering' || !s.myTurn) picked = null;
    // 暫停時主機不收答案：恢復後重新列出選項，剛好在暫停瞬間按下的人不會卡住
    if (s.paused) { picked = null; $('choice-list').dataset.key = ''; }

    const face = $('buzz-face');
    switch (s.paused ? 'paused' : s.phase) {
      case 'paused':
        setWait('已暫停', '主持人按「繼續」後就會接著玩');
        break;
      case 'lobby':
        setWait('已加入', s.hasMod ? '等主持人開始遊戲' : '等大螢幕開始遊戲');
        break;
      case 'loading': {
        const L = s.loading;
        setWait('準備歌曲中…', L && L.total ? `搜尋進度 ${L.done} / ${L.total}` : '馬上開始');
        break;
      }
      case 'countdown':
        showBuzz = true;
        buzzBtn.disabled = true;
        face.textContent = '準備';
        break;
      case 'playing':
        if (s.locked) setWait(icon('x') + '這題你已經答錯', '下一題再搶', 'bad');
        else { showBuzz = true; buzzBtn.disabled = false; face.textContent = '搶答'; }
        break;
      case 'answering':
        if (s.myTurn && !judgeMode) {
          showChoices = true;
        } else if (s.myTurn) {
          setWait('你搶到了', '大聲說出歌名，連歌手也說對再加 50 分', 'good');
        } else if (myResult && lr.type !== 'correct') {
          setWait(icon('x') + (lr.type === 'timeout' ? '時間到' : '答錯了'), '扣 50 分，這題不能再搶', 'bad');
        } else if (s.buzzer) {
          setWait(`${esc(s.buzzer.name)} 搶到了`, lr ? '沒答對，音樂馬上繼續，準備再搶' : '正在作答…');
        }
        break;
      case 'reveal': {
        const r = s.reveal || {};
        const ans = `<span class="answer">${esc(r.title || '')}</span>${r.artist ? esc(r.artist) : ''}`;
        const what = r.kind === 'both' ? '歌名和歌手都答對' : r.kind === 'title' ? '答對歌名' : '答對了';
        if (r.winner && r.winner.id === me.id) setWait(`${icon('check')}${what}，加 ${fmt(r.points)} 分`, ans, 'good');
        else if (r.winner) setWait(`${esc(r.winner.name)} ${what}`, ans);
        else setWait('這題沒有人答對', ans);
        break;
      }
      case 'gameover':
        setWait(me.rank === 1 ? '你是冠軍！' : `你是第 ${me.rank} 名`, `總分 ${fmt(me.score)} 分，完整排名在大螢幕上`, me.rank === 1 ? 'good' : '');
        break;
      default:
        setWait('');
    }

    $('buzz-wrap').hidden = !showBuzz;
    // 語音控制要能說出畫面上的字，所以名稱以畫面上的字開頭
    if (buzzBtn.disabled) buzzBtn.setAttribute('aria-label', '準備，還不能搶答'); else buzzBtn.removeAttribute('aria-label');
    // 情境提示：第一次能搶答時，在按鈕旁邊說明一次
    $('buzz-tip').hidden = !(showBuzz && !buzzBtn.disabled && store.get('gsp-buzzed', '0') !== '1');
    $('wait').hidden = showBuzz || showChoices;
    $('choices').hidden = !showChoices;
    const inLobby = s.phase === 'lobby' && !s.paused;
    $('lobby-extra').hidden = !inLobby;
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

  // 選擇題倒數
  function updateChoiceSec() {
    if (!state || state.paused || !state.myTurn || !state.answerDeadline) return; // 暫停時作答時間停住
    const left = Math.max(0, Math.ceil((state.answerDeadline - (Date.now() + clockOffset)) / 1000));
    const el = $('choice-sec');
    el.textContent = `剩 ${left} 秒`;
    el.classList.toggle('urgent', left <= 3);
  }
  setInterval(updateChoiceSec, 200);

  // 開啟頁面：有房間代碼和暱稱就自動加入（重新整理也能回到遊戲）
  show('join');
  if (room && myName && params.get('room')) connect();
})();
