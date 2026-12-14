(() => {
  const $ = (id) => document.getElementById(id);
  const LS_ID = 'gsp-id';
  const LS_NAME = 'gsp-name';

  function makeId() {
    return 'p' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  }
  let myId = localStorage.getItem(LS_ID);
  if (!myId) { myId = makeId(); localStorage.setItem(LS_ID, myId); }
  let myName = localStorage.getItem(LS_NAME) || '';
  let joined = false;
  let state = null;
  let clockOffset = 0;
  let picked = null; // 剛剛按下的選項
  let prevPhase = '';
  let prevResultKey = '';

  const vibrate = (p) => { try { navigator.vibrate && navigator.vibrate(p); } catch (e) { /* ignore */ } };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function show(view) {
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === view));
  }

  // ---------- 連線（PeerJS / WebRTC 直連主機） ----------
  const params = new URLSearchParams(location.search);
  const peerParam = params.get('peer');
  const peerOpts = { debug: 1 };
  if (peerParam) {
    const [h, port] = peerParam.split(':');
    Object.assign(peerOpts, { host: h, port: Number(port) || 9000, path: '/', secure: location.protocol === 'https:' });
  }
  const cleanCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
  let room = cleanCode(params.get('room'));
  if (!room) { try { room = cleanCode(localStorage.getItem('gsp-last-room')); } catch (e) { /* */ } $('room').value = room; }
  $('room-field').hidden = !!params.get('room');

  let peer = null;
  let conn = null;
  let wantOnline = false;
  let everJoined = false; // 曾經成功加入過：之後斷線就一直自動重連
  let retryTimer = 0;
  let openTimer = 0;
  let lastHeard = 0;
  let retryDelay = 1500;

  const send = (msg) => { try { if (conn && conn.open) conn.send(msg); } catch (e) { /* */ } };
  const setStatus = (t) => { $('join-status').textContent = t; };

  function cleanup() {
    clearTimeout(retryTimer);
    clearTimeout(openTimer);
    if (conn) { conn.removeAllListeners && conn.removeAllListeners(); try { conn.close(); } catch (e) { /* */ } }
    if (peer) { peer.removeAllListeners && peer.removeAllListeners(); try { peer.destroy(); } catch (e) { /* */ } }
    conn = null;
    peer = null;
  }

  function connect() {
    cleanup();
    wantOnline = true;
    if (!joined) setStatus('連線中…');
    peer = new Peer(peerOpts);
    openTimer = setTimeout(lost, 12000);
    peer.on('open', () => {
      conn = peer.connect(`gsp-${room}`, { serialization: 'json', reliable: true });
      conn.on('open', () => {
        clearTimeout(openTimer);
        retryDelay = 1500;
        lastHeard = Date.now();
        $('offline').hidden = true;
        setStatus('');
        if (myName) send({ t: 'join', id: myId, name: myName });
      });
      conn.on('data', onData);
      conn.on('close', lost);
      conn.on('error', lost);
    });
    peer.on('error', (err) => {
      if (err && err.type === 'peer-unavailable' && !everJoined) {
        // 代碼打錯或主機沒開：不要一直重試
        cleanup();
        wantOnline = false;
        show('join');
        setStatus('');
        $('join-error').textContent = `找不到房間「${room}」。請核對大螢幕上的房間代碼，並確認主機畫面還開著。`;
        $('join-error').hidden = false;
        $('room-field').hidden = false;
        $('join-btn').disabled = false;
        return;
      }
      lost();
    });
  }

  function lost() {
    if (!wantOnline) return;
    cleanup();
    if (joined || everJoined) $('offline').hidden = false;
    retryTimer = setTimeout(connect, retryDelay);
    retryDelay = Math.min(retryDelay * 1.5, 6000);
  }

  // 心跳：讓主機知道我還在，也偵測主機是否還在
  setInterval(() => {
    if (!conn || !conn.open) return;
    send({ t: 'ping' });
    if (Date.now() - lastHeard > 12000) lost();
  }, 3000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && wantOnline && (!conn || !conn.open)) { retryDelay = 500; lost(); }
  });

  function onData(msg) {
    lastHeard = Date.now();
    if (!msg || typeof msg !== 'object') return;
    if (msg.t === 'joinResult') {
      $('join-btn').disabled = false;
      if (msg.ok) {
        joined = true;
        everJoined = true;
        localStorage.setItem(LS_NAME, myName);
        try { localStorage.setItem('gsp-last-room', room); } catch (e) { /* */ }
        $('join-error').hidden = true;
        show('game');
        if (state && state.me) render();
      } else {
        joined = false;
        show('join');
        $('join-error').textContent = msg.error || '沒有加入成功，請再按一次「加入遊戲」。';
        $('join-error').hidden = false;
      }
    } else if (msg.t === 'state') {
      clockOffset = msg.s.serverNow - Date.now();
      state = msg.s;
      if (joined && state.me) render();
    } else if (msg.t === 'kicked') {
      joined = false;
      everJoined = false;
      wantOnline = false;
      if (!msg.msg) { myName = ''; localStorage.removeItem(LS_NAME); $('name').value = ''; }
      cleanup();
      show('join');
      $('join-error').textContent = msg.msg || '主持人已將你移出這局遊戲。要再加入，請輸入暱稱後按「加入遊戲」。';
      $('join-error').hidden = false;
    } else if (msg.t === 'buzzResult') {
      buzzBtn.classList.remove('pressed');
      if (!msg.ok) vibrate([30, 40, 30]);
    }
  }

  // ---------- 加入 ----------
  $('name').value = myName;
  $('join-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('name').value.trim();
    const code = $('room-field').hidden ? room : cleanCode($('room').value);
    if (code.length !== 5) {
      $('join-error').textContent = '請輸入大螢幕上 5 個字的房間代碼。';
      $('join-error').hidden = false;
      $('room').focus();
      return;
    }
    if (!name) {
      $('join-error').textContent = '請輸入暱稱，最多 12 個字。';
      $('join-error').hidden = false;
      $('name').focus();
      return;
    }
    $('name').blur();
    $('room').blur();
    $('join-error').hidden = true;
    $('join-btn').disabled = true;
    myName = name;
    if (code !== room || !conn || !conn.open) { room = code; everJoined = false; connect(); }
    else send({ t: 'join', id: myId, name });
    setTimeout(() => { $('join-btn').disabled = false; }, 4000);
  });

  $('leave-btn').addEventListener('click', () => {
    if (!confirm('確定要離開遊戲嗎？分數會清除。')) return;
    send({ t: 'leave' });
    joined = false;
    everJoined = false;
    wantOnline = false;
    setTimeout(cleanup, 300);
    show('join');
  });

  // ---------- 搶答 ----------
  const buzzBtn = $('buzz');
  function doBuzz(e) {
    e.preventDefault();
    if (buzzBtn.disabled) return;
    buzzBtn.classList.add('pressed');
    vibrate(60);
    send({ t: 'buzz' });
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
    send({ t: 'answer', choice: picked });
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
    $('me-score').textContent = me.score;
    $('me-rank').textContent = s.players.length > 1 ? `第 ${me.rank} 名` : '';
    $('me-rank').hidden = s.players.length <= 1;
    $('round-label').textContent = s.totalRounds && !['lobby', 'gameover'].includes(s.phase) ? `第 ${s.round} / ${s.totalRounds} 題` : '';

    let showBuzz = false;
    let showChoices = false;
    const lr = s.lastResult;
    const myResult = lr && lr.playerId === me.id;

    // 震動回饋
    const rk = lr ? `${s.round}-${lr.playerId}-${lr.type}` : '';
    if (rk && rk !== prevResultKey && myResult) {
      if (lr.type === 'correct') vibrate([50, 50, 120]); else vibrate(300);
    }
    prevResultKey = rk;
    if (s.phase !== 'answering' || !s.myTurn) picked = null;

    const face = $('buzz-face');
    switch (s.paused ? 'paused' : s.phase) {
      case 'paused':
        setWait('已暫停', '主持人按「繼續」後就會接著玩');
        break;
      case 'lobby':
        setWait('已加入', '等主持人開始遊戲。<ul class="rules"><li>音樂播出後，知道歌名就按「搶答」。</li><li>最快按的人作答，答對加 100 分，越早搶到加越多。</li><li>答錯扣 50 分，這題不能再搶。</li></ul>');
        break;
      case 'loading':
        setWait('準備歌曲中…', '馬上開始');
        break;
      case 'countdown':
        showBuzz = true;
        buzzBtn.disabled = true;
        face.textContent = '準備';
        break;
      case 'playing':
        if (s.locked) setWait('✕ 這題你已經答錯', '下一題再搶', 'bad');
        else { showBuzz = true; buzzBtn.disabled = false; face.textContent = '搶答'; }
        break;
      case 'answering':
        if (s.myTurn && s.settings.mode === 'choice') {
          showChoices = true;
        } else if (s.myTurn) {
          setWait('你搶到了', '大聲說出歌名，主持人會判定對錯', 'good');
        } else if (myResult && lr.type !== 'correct') {
          setWait(lr.type === 'timeout' ? '✕ 時間到' : '✕ 答錯了', '扣 50 分，這題不能再搶', 'bad');
        } else if (s.buzzer) {
          setWait(`${esc(s.buzzer.name)} 搶到了`, lr ? '沒答對，音樂馬上繼續，準備再搶' : '正在作答…');
        }
        break;
      case 'reveal': {
        const r = s.reveal || {};
        const ans = `<span class="answer">${esc(r.title || '')}</span>${r.artist ? esc(r.artist) : ''}`;
        if (r.winner && r.winner.id === me.id) setWait(`✓ 答對了，加 ${r.points} 分`, ans, 'good');
        else if (r.winner) setWait(`${esc(r.winner.name)} 答對了`, ans);
        else setWait('這題沒有人答對', ans);
        break;
      }
      case 'gameover':
        setWait(me.rank === 1 ? '你是冠軍' : `你是第 ${me.rank} 名`, `總分 ${me.score} 分，完整排名在大螢幕上`, me.rank === 1 ? 'good' : '');
        break;
      default:
        setWait('');
    }

    buzzBtn.hidden = !showBuzz;
    buzzBtn.setAttribute('aria-label', buzzBtn.disabled ? '搶答（準備中，還不能按）' : '搶答');
    $('wait').hidden = showBuzz || showChoices;
    $('choices').hidden = !showChoices;

    if (showChoices) {
      const wrong = new Set(s.wrongChoices);
      const key = JSON.stringify([s.round, s.choices, [...wrong]]);
      if ($('choice-list').dataset.key !== key) {
        $('choice-list').dataset.key = key;
        $('choice-list').innerHTML = s.choices.map((c, i) => `
          <button class="choice" data-i="${i}" ${wrong.has(i) ? 'disabled' : ''}>
            <span class="k" aria-hidden="true">${'ABCD'[i]}</span><span class="t">${esc(c)}</span>${wrong.has(i) ? '<span class="why">已有人選過，答錯</span>' : ''}
          </button>`).join('');
        // 輪到自己作答時，把焦點移到第一個可選的答案，VoiceOver 會直接讀出來
        const first = $('choice-list').querySelector('.choice:not([disabled])');
        if (first) first.focus({ preventScroll: true });
      }
    }

    if (s.phase === 'countdown' && prevPhase !== 'countdown') vibrate(20);
    if (s.phase === 'playing' && prevPhase !== 'playing' && !s.locked) vibrate(40);
    prevPhase = s.phase;
  }

  // 選擇題倒數
  setInterval(() => {
    if (!state || !state.myTurn || !state.answerDeadline) return;
    const left = Math.max(0, Math.ceil((state.answerDeadline - (Date.now() + clockOffset)) / 1000));
    const el = $('choice-sec');
    el.textContent = `剩 ${left} 秒`;
    el.classList.toggle('urgent', left <= 3);
  }, 200);

  // 開啟頁面：有房間代碼和暱稱就自動加入（重新整理也能回到遊戲）
  show('join');
  if (room && myName && params.get('room')) connect();
})();
