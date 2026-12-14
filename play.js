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
        $('join-error').textContent = `找不到房間「${room}」。請確認代碼，以及主機畫面是否開著。`;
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
        $('join-error').textContent = msg.error || '加入失敗';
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
      $('join-error').textContent = msg.msg || '你已被主持人移出遊戲';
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
    if (!name) return;
    if (code.length !== 5) {
      $('join-error').textContent = '請輸入 5 個字的房間代碼';
      $('join-error').hidden = false;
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
  buzzBtn.addEventListener('pointerdown', doBuzz);
  buzzBtn.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') doBuzz(e); });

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

  function flash(kind) {
    const p = document.body;
    p.classList.remove('flash-good', 'flash-bad');
    void p.offsetWidth;
    p.classList.add(kind === 'good' ? 'flash-good' : 'flash-bad');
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
      if (lr.type === 'correct') { vibrate([50, 50, 120]); flash('good'); } else { vibrate(300); flash('bad'); }
    }
    prevResultKey = rk;
    if (s.phase !== 'answering' || !s.myTurn) picked = null;

    switch (s.phase) {
      case 'lobby':
        setWait('已加入！', '看大螢幕，等主持人選好曲風開始遊戲');
        break;
      case 'loading':
        setWait('準備歌曲中…', '馬上開始');
        break;
      case 'countdown':
        showBuzz = true;
        buzzBtn.disabled = true;
        break;
      case 'playing':
        if (s.locked) setWait('這題你已經答錯', '等下一題再搶吧', 'bad');
        else { showBuzz = true; buzzBtn.disabled = false; }
        break;
      case 'answering':
        if (s.myTurn && s.settings.mode === 'choice') {
          showChoices = true;
        } else if (s.myTurn) {
          setWait('你搶到了！', '大聲說出歌名，主持人會判定對錯', 'good');
        } else if (myResult && lr.type !== 'correct') {
          setWait(lr.type === 'timeout' ? '時間到！' : '答錯了！', `扣 50 分，這題不能再搶`, 'bad');
        } else if (s.buzzer) {
          setWait(`${esc(s.buzzer.name)} 搶到了`, lr ? '答錯了！音樂馬上繼續，準備再搶' : '等他作答…');
        }
        break;
      case 'reveal': {
        const r = s.reveal || {};
        const ans = `<span class="answer">${esc(r.title || '')}</span>${r.artist ? esc(r.artist) : ''}`;
        if (r.winner && r.winner.id === me.id) setWait(`答對了！+${r.points}`, ans, 'good');
        else if (r.winner) setWait(`${esc(r.winner.name)} 答對了`, ans);
        else setWait('沒有人答對', ans);
        break;
      }
      case 'gameover':
        setWait(me.rank === 1 ? '你是冠軍！' : `你是第 ${me.rank} 名`, `總分 ${me.score} 分<br>看大螢幕上的排名`, me.rank === 1 ? 'good' : '');
        break;
      default:
        setWait('');
    }

    buzzBtn.hidden = !showBuzz;
    buzzBtn.classList.toggle('ready', showBuzz && !buzzBtn.disabled);
    $('wait').hidden = showBuzz || showChoices;
    $('choices').hidden = !showChoices;

    if (showChoices) {
      const wrong = new Set(s.wrongChoices);
      const key = JSON.stringify([s.round, s.choices, [...wrong]]);
      if ($('choice-list').dataset.key !== key) {
        $('choice-list').dataset.key = key;
        $('choice-list').innerHTML = s.choices.map((c, i) => `
          <button class="choice" data-i="${i}" ${wrong.has(i) ? 'disabled' : ''}>
            <span class="k">${'ABCD'[i]}</span><span>${esc(c)}</span>
          </button>`).join('');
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
    el.textContent = left;
    el.classList.toggle('urgent', left <= 3);
  }, 200);

  // 開啟頁面：有房間代碼和暱稱就自動加入（重新整理也能回到遊戲）
  show('join');
  if (room && myName && params.get('room')) connect();
})();
