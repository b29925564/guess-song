(() => {
  const $ = (id) => document.getElementById(id);
  // ---------- 房間 & 連線（PeerJS / WebRTC） ----------
  const params = new URLSearchParams(location.search);
  const peerParam = params.get('peer'); // 測試用：自架 PeerJS 伺服器 host:port
  const peerOpts = { debug: 1 };
  if (peerParam) {
    const [h, port] = peerParam.split(':');
    Object.assign(peerOpts, { host: h, port: Number(port) || 9000, path: '/', secure: location.protocol === 'https:' });
  }
  const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const newCode = () => Array.from({ length: 5 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
  let roomCode = '';
  try { roomCode = localStorage.getItem('gsp-room') || ''; } catch (e) { /* */ }
  if (!/^[A-Z0-9]{5}$/.test(roomCode)) roomCode = newCode();
  let netStatus = 'connecting'; // connecting | online | error
  let netError = '';
  let joinUrl = '';
  let joinQr = '';

  function makeJoinInfo() {
    const u = new URL('play.html', location.href);
    u.search = '';
    u.hash = '';
    u.searchParams.set('room', roomCode);
    if (peerParam) u.searchParams.set('peer', peerParam);
    joinUrl = u.toString();
    const qr = qrcode(0, 'M');
    qr.addData(joinUrl);
    qr.make();
    joinQr = qr.createDataURL(10, 2);
  }

  const engine = GameEngine.create({
    onHostState: (s) => {
      clockOffset = 0;
      const old = state;
      state = s;
      render(old);
    },
    extraHostState: () => ({ joinUrl, joinQr, roomCode, netStatus, netError }),
  });
  // 保留原本 socket.emit('host:xxx') 的寫法
  const socket = { emit: (ev, payload) => engine.host(ev.replace(/^host:/, ''), payload) };

  let peer = null;
  let idRetries = 0;
  function startPeer() {
    makeJoinInfo();
    netStatus = 'connecting';
    peer = new Peer(`gsp-${roomCode}`, peerOpts);
    peer.on('open', () => {
      netStatus = 'online';
      netError = '';
      idRetries = 0;
      try { localStorage.setItem('gsp-room', roomCode); } catch (e) { /* */ }
      engine.host('refresh');
    });
    peer.on('connection', (conn) => {
      conn.on('data', (msg) => engine.playerMessage(conn, msg));
      conn.on('close', () => engine.connectionClosed(conn));
      conn.on('error', () => engine.connectionClosed(conn));
    });
    peer.on('disconnected', () => {
      if (peer.destroyed) return;
      netStatus = 'connecting';
      engine.host('refresh');
      setTimeout(() => { if (!peer.destroyed && peer.disconnected) peer.reconnect(); }, 1500);
    });
    peer.on('error', (err) => {
      if (err.type === 'unavailable-id') {
        // 重新整理時舊連線可能還沒釋放：等一下再試，太多次就換新代碼
        peer.destroy();
        idRetries += 1;
        if (idRetries > 4) { roomCode = newCode(); idRetries = 0; }
        setTimeout(startPeer, 2500);
        return;
      }
      if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(err.type)) {
        netStatus = 'error';
        netError = '連線伺服器失敗，請確認這台電腦有網路，稍後會自動重試。';
        engine.host('refresh');
        setTimeout(() => { if (peer.destroyed) startPeer(); else if (peer.disconnected) peer.reconnect(); }, 4000);
      }
    });
  }
  window.addEventListener('beforeunload', () => { if (peer) peer.destroy(); });
  const audio = $('player');
  const preloader = $('preloader');

  let state = null;
  let clockOffset = 0;
  let loadedUrl = '';
  let pendingSeek = 0;
  let prevPhase = '';
  let prevScores = new Map();
  let prevLastResultKey = '';
  let rafId = 0;
  const now = () => Date.now() + clockOffset;

  // ---------- 偏好設定（存在這台電腦） ----------
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* */ } },
    remove(k) { try { localStorage.removeItem(k); } catch (e) { /* */ } },
    json(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } },
  };
  // 音量只調「相對大小」：最終音量由系統音量決定（HIG：音樂和音效分開調，讓玩家自己平衡）
  let musicVol = Number(store.get('gsp-volume', '1'));
  let sfxVol = Number(store.get('gsp-sfx-vol', store.get('gsp-sfx', '1') === '0' ? '0' : '0.6'));
  let textScale = store.get('gsp-ts', '1');
  let motionPref = store.get('gsp-motion', 'system');

  function pressSeg(seg, val) {
    seg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === val)));
  }
  function applyTextScale() {
    document.documentElement.style.setProperty('--ts', textScale);
    pressSeg($('text-size'), textScale);
  }
  $('text-size').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    textScale = b.dataset.v;
    store.set('gsp-ts', textScale);
    applyTextScale();
  });
  applyTextScale();

  // 動態效果：預設跟隨系統的「減少動態效果」；主機常接在共用的電視上，所以也能在這裡直接減少
  function applyMotion() {
    document.documentElement.classList.toggle('rm', motionPref === 'reduce');
    pressSeg($('motion'), motionPref);
  }
  $('motion').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    motionPref = b.dataset.v;
    store.set('gsp-motion', motionPref);
    applyMotion();
  });
  applyMotion();

  const pct = (v) => `${Math.round(v * 100)}%`;
  function applySound() {
    audio.volume = Math.max(0, Math.min(1, musicVol));
    $('music-vol').value = String(musicVol);
    $('music-vol').setAttribute('aria-valuetext', pct(musicVol));
    $('sfx-vol').value = String(sfxVol);
    $('sfx-vol').setAttribute('aria-valuetext', sfxVol > 0 ? pct(sfxVol) : '關閉');
  }
  $('music-vol').addEventListener('input', (e) => { musicVol = Number(e.target.value); store.set('gsp-volume', String(musicVol)); applySound(); });
  $('sfx-vol').addEventListener('input', (e) => { sfxVol = Number(e.target.value); store.set('gsp-sfx-vol', String(sfxVol)); applySound(); });
  $('sfx-vol').addEventListener('change', () => { ensureCtx(); sfx.correct(); }); // 放開時播一聲，聽得出大小
  applySound();

  // 遊戲音樂是題目本身，不是背景音樂：iPad 當主機時，靜音開關打開也要能播（Safari 16.4+）
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* */ }

  // ---------- 音效（一定搭配畫面上的文字；手機上搭配震動） ----------
  let actx = null;
  function ensureCtx() {
    if (!actx) {
      const C = window.AudioContext || window.webkitAudioContext;
      if (C) actx = new C();
    }
    if (actx && actx.state === 'suspended') actx.resume();
  }
  function tone(freqs, dur = 0.12, type = 'square', vol = 0.12) {
    if (!actx || sfxVol <= 0) return;
    let t = actx.currentTime;
    for (const f of freqs) {
      const o = actx.createOscillator();
      const g = actx.createGain();
      o.type = type; o.frequency.value = f;
      g.gain.setValueAtTime(vol * sfxVol * 1.6, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(actx.destination);
      o.start(t); o.stop(t + dur);
      t += dur * 0.9;
    }
  }
  const sfx = {
    buzz: () => tone([880, 1320], 0.11, 'square', 0.14),
    correct: () => tone([660, 880, 1320], 0.13, 'triangle', 0.2),
    wrong: () => tone([220, 160], 0.22, 'sawtooth', 0.12),
    tick: () => tone([1000], 0.05, 'sine', 0.08),
  };

  // ---------- 快捷鍵：單鍵、可以重新指定（Esc 固定是暫停／設定選單） ----------
  const KEY_ACTIONS = [
    ['pause', '暫停／繼續', 'p'],
    ['skip', '跳過這題', 's'],
    ['next', '公布答案後：下一題', 'Enter'],
    ['yes', '主持人判定：答對', 'y'],
    ['no', '主持人判定：答錯', 'n'],
    ['invite', '顯示加入代碼', 'i'],
    ['fullscreen', '全螢幕', 'f'],
  ];
  const DEFAULT_KEYS = Object.fromEntries(KEY_ACTIONS.map(([id, , k]) => [id, k]));
  let keymap = { ...DEFAULT_KEYS, ...(store.json('gsp-keys') || {}) };
  let capturing = null;
  const normKey = (e) => (e.key.length === 1 ? e.key.toLowerCase() : e.key);
  const keyName = (k) => (k === ' ' ? '空白鍵' : k.length === 1 ? k.toUpperCase() : k);
  const kb = (act) => `<kbd>${esc(keyName(keymap[act]))}</kbd>`;

  function renderKeymap() {
    $('keymap').innerHTML = KEY_ACTIONS.map(([id, label]) => `
      <li><span id="km-${id}">${label}</span>
        <button class="key-btn" id="kb-${id}" data-act="${id}" aria-labelledby="km-${id} kb-${id}" aria-pressed="${capturing === id}">${capturing === id ? '請按新按鍵…' : kb(id)}</button></li>`).join('');
  }
  $('keymap').addEventListener('click', (e) => {
    const b = e.target.closest('.key-btn');
    if (!b) return;
    capturing = capturing === b.dataset.act ? null : b.dataset.act;
    renderKeymap();
    $(`kb-${b.dataset.act}`).focus();
  });
  $('keys-reset').addEventListener('click', () => {
    keymap = { ...DEFAULT_KEYS };
    store.remove('gsp-keys');
    capturing = null;
    renderKeymap();
    if (state) render(state);
  });
  function captureKey(e) {
    e.preventDefault();
    e.stopPropagation();
    const act = capturing;
    if (e.key === 'Escape' || e.key === 'Tab') { capturing = null; renderKeymap(); $(`kb-${act}`).focus(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey || ['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(e.key)) return;
    const k = normKey(e);
    const clash = Object.keys(keymap).find((a) => a !== act && keymap[a] === k);
    if (clash) keymap[clash] = keymap[act]; // 撞到別的動作就互換
    keymap[act] = k;
    store.set('gsp-keys', JSON.stringify(keymap));
    capturing = null;
    renderKeymap();
    $(`kb-${act}`).focus();
    if (state) render(state);
  }
  renderKeymap();

  // ---------- 通知：不會自己消失 ----------
  function notify(msg) {
    $('notice-text').textContent = msg;
    $('notice').hidden = false;
  }
  $('notice-close').addEventListener('click', () => { $('notice').hidden = true; });

  // ---------- 大廳互動 ----------
  const NUM_KEYS = new Set(['rounds', 'clipSeconds', 'answerSeconds']);
  function sendSettings(patch) {
    socket.emit('host:settings', { ...state.settings, ...patch });
  }
  document.querySelectorAll('.seg[data-key]').forEach((seg) => {
    seg.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const key = seg.dataset.key;
      sendSettings({ [key]: NUM_KEYS.has(key) ? Number(b.dataset.v) : b.dataset.v });
    });
  });
  $('genres').addEventListener('click', (e) => {
    const b = e.target.closest('.genre');
    if (b) sendSettings({ genre: b.dataset.id });
  });
  $('lobby-players').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-kick]');
    if (b && confirm(`要把「${b.dataset.name}」移出這局遊戲嗎？`)) socket.emit('host:kick', b.dataset.kick);
  });
  $('start-btn').addEventListener('click', () => {
    ensureCtx();
    unlockAudio();
    socket.emit('host:start', state.settings);
  });
  $('pause-btn').addEventListener('click', togglePause);
  $('resume-btn').addEventListener('click', togglePause);
  $('skip-btn').addEventListener('click', () => socket.emit('host:skip'));
  $('next-btn').addEventListener('click', () => socket.emit('host:skip'));
  $('end-btn').addEventListener('click', () => { if (confirm('要結束這局並看排名嗎？')) socket.emit('host:end'); });
  $('again-btn').addEventListener('click', () => socket.emit('host:lobby'));
  $('judge-yes').addEventListener('click', () => socket.emit('host:judge', true));
  $('judge-no').addEventListener('click', () => socket.emit('host:judge', false));
  $('unlock-btn').addEventListener('click', () => { ensureCtx(); $('unlock').hidden = true; syncAudio(true); });
  $('invite-btn').addEventListener('click', openInvite);
  // 暫停選單蓋住整個畫面，所以必要的動作在選單裡也都有
  $('pm-invite').addEventListener('click', openInvite);
  $('pm-skip').addEventListener('click', () => { autoPaused = false; socket.emit('host:skip'); });
  $('pm-end').addEventListener('click', () => $('end-btn').click());

  let autoPaused = false;
  const canPause = () => !!state && ['countdown', 'playing', 'answering', 'reveal'].includes(state.phase);
  function togglePause() {
    if (!state) return;
    if (state.paused) { autoPaused = false; socket.emit('host:resume'); } else if (canPause()) socket.emit('host:pause');
  }

  // 切換到別的視窗或分頁時自動暫停，回來由主持人按「繼續遊戲」（HIG：離開時暫停、回來接著玩）
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && canPause() && !state.paused) { autoPaused = true; socket.emit('host:pause'); }
  });

  // ---------- 邀請：遊戲中也看得到加入代碼 ----------
  function openInvite() {
    if (!state) return;
    $('invite-qr').src = state.joinQr;
    $('invite-code').textContent = state.roomCode;
    $('invite-url').textContent = state.joinUrl;
    if (!$('invite').open) $('invite').showModal();
  }

  // ---------- 全螢幕：由玩家自己決定進出 ----------
  const fsSupported = !!(document.fullscreenEnabled && document.documentElement.requestFullscreen);
  function toggleFullscreen() {
    if (!fsSupported) return;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else document.documentElement.requestFullscreen().catch(() => {});
  }
  function renderFsButtons() {
    document.querySelectorAll('.fs-btn').forEach((b) => {
      b.hidden = !fsSupported;
      b.innerHTML = `${document.fullscreenElement ? '結束全螢幕' : '全螢幕'}${kb('fullscreen')}`;
    });
  }
  document.querySelectorAll('.fs-btn').forEach((b) => b.addEventListener('click', toggleFullscreen));
  document.addEventListener('fullscreenchange', renderFsButtons);
  renderFsButtons();

  // ---------- Esc／手把選單鍵：暫停並打開設定（大廳裡打開「更多設定」）；返回鍵：關閉 ----------
  function menuAction() {
    if (!state) return;
    if ($('invite').open) { $('invite').close(); return; }
    if (state.phase === 'lobby') {
      const more = $('more');
      more.open = !more.open;
      more.querySelector('summary').focus();
      if (more.open) more.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (state.paused || canPause()) togglePause();
  }
  function backAction() {
    if ($('invite').open) { $('invite').close(); return; }
    if (capturing) { const a = capturing; capturing = null; renderKeymap(); $(`kb-${a}`).focus(); return; }
    if (state && state.paused) { togglePause(); return; }
    if (state && state.phase === 'lobby' && $('more').open) { $('more').open = false; $('more').querySelector('summary').focus(); }
  }

  function runAction(act) {
    const s = state;
    if (!s) return false;
    const inRound = ['countdown', 'playing', 'answering', 'reveal'].includes(s.phase);
    const judging = s.phase === 'answering' && s.settings.mode === 'judge' && !s.lastResult && !s.paused;
    switch (act) {
      case 'pause': if (s.paused || canPause()) { togglePause(); return true; } return false;
      case 'skip': if (inRound) { socket.emit('host:skip'); return true; } return false;
      case 'next': if (s.phase === 'reveal') { socket.emit('host:skip'); return true; } return false;
      case 'yes': if (judging) { socket.emit('host:judge', true); return true; } return false;
      case 'no': if (judging) { socket.emit('host:judge', false); return true; } return false;
      case 'invite': if (s.phase !== 'loading') { openInvite(); return true; } return false;
      case 'fullscreen': toggleFullscreen(); return true;
      default: return false;
    }
  }

  // 鍵盤：不蓋掉系統與瀏覽器的組合鍵；焦點在按鈕上時，Enter／空白鍵交給那個按鈕
  document.addEventListener('keydown', (e) => {
    if (capturing) { captureKey(e); return; }
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    const t = e.target;
    if (t.closest && t.closest('textarea, select, input:not([type=range])')) return;
    if (e.key === 'Escape') {
      if ($('invite').open) return; // 對話框自己會關
      e.preventDefault();
      menuAction();
      return;
    }
    const k = normKey(e);
    if ((k === 'Enter' || k === ' ') && t.closest && t.closest('button, summary, a, input')) return;
    if (t.type === 'range' && k.startsWith('Arrow')) return;
    const act = Object.keys(keymap).find((a) => keymap[a] === k);
    if (act && !$('invite').open && runAction(act)) e.preventDefault();
  });

  // ---------- 遊戲手把（Gamepad API）：鍵位照平台慣例 ----------
  // A 啟動、B 返回、方向鍵／左搖桿移動選取、選單鍵暫停或打開設定；Home 鍵留給系統
  const PAD_GLYPHS = [
    [/xbox|xinput|045e/i, { a: 'A', b: 'B', menu: '☰' }],
    [/playstation|dualshock|dualsense|054c/i, { a: '✕', b: '○', menu: 'OPTIONS' }],
    [/nintendo|pro controller|057e/i, { a: 'B', b: 'A', menu: '＋' }], // 任天堂手把下方鍵印的是 B
  ];
  let padIndex = -1;
  const padPrev = [];
  let padRepeatAt = 0;
  let padLoopOn = false;
  const glyphsFor = (pad) => (PAD_GLYPHS.find(([re]) => re.test(pad.id)) || [null, { a: '下方鍵', b: '右方鍵', menu: '選單鍵' }])[1];
  function renderPadHint() {
    const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : [];
    const pad = pads.find((p) => p.index === padIndex) || pads[0];
    const hint = $('pad-hint');
    hint.hidden = !pad;
    document.body.classList.toggle('has-pad', !!pad);
    if (!pad) return;
    const g = glyphsFor(pad);
    hint.innerHTML = `<span><b>${g.a}</b> 選擇</span><span><b>${g.b}</b> 返回</span><span><b>${g.menu}</b> 暫停／設定</span><span><b>方向鍵</b> 移動</span>`;
  }
  function focusableEls() {
    const scope = $('invite').open ? $('invite') : document;
    return [...scope.querySelectorAll('button, summary, input[type=range]')].filter((el) => {
      if (el.disabled || !el.getClientRects().length) return false;
      if (el.closest('[hidden], .screen:not(.active)')) return false;
      if (el.tagName !== 'SUMMARY' && el.closest('details:not([open])')) return false;
      return true;
    });
  }
  function moveFocus(dx, dy) {
    const els = focusableEls();
    if (!els.length) return;
    const cur = document.activeElement;
    if (cur && cur.type === 'range' && dx) { // 滑桿：左右調整數值
      cur.value = String(Number(cur.value) + dx * Number(cur.step || 0.05));
      cur.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    if (!cur || !els.includes(cur)) { els[0].focus(); return; }
    const r = cur.getBoundingClientRect();
    const cx = r.left + r.width / 2; const cy = r.top + r.height / 2;
    let best = null; let bestScore = Infinity;
    for (const el of els) {
      if (el === cur) continue;
      const q = el.getBoundingClientRect();
      const ex = q.left + q.width / 2 - cx; const ey = q.top + q.height / 2 - cy;
      const along = ex * dx + ey * dy;
      if (along <= 1) continue;
      const score = along + Math.abs(dx ? ey : ex) * 2.5;
      if (score < bestScore) { bestScore = score; best = el; }
    }
    if (best) { best.focus(); best.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
  }
  function padPress(i) {
    if (i === 0) {
      const el = document.activeElement;
      if (el && focusableEls().includes(el)) el.click(); else moveFocus(0, 1);
    }
    if (i === 1) backAction();
    if (i === 9) menuAction();
  }
  function padLoop() {
    const pads = [...navigator.getGamepads()].filter(Boolean);
    if (!pads.length) { padLoopOn = false; renderPadHint(); return; }
    const t = performance.now();
    for (const pad of pads) {
      const prev = padPrev[pad.index] || { buttons: [], dir: null };
      const down = pad.buttons.map((b) => b.pressed);
      const ax = pad.axes[0] || 0; const ay = pad.axes[1] || 0;
      const dir = down[12] || ay < -0.6 ? [0, -1] : down[13] || ay > 0.6 ? [0, 1]
        : down[14] || ax < -0.6 ? [-1, 0] : down[15] || ax > 0.6 ? [1, 0] : null;
      const used = dir || down.some((d, i) => d && !prev.buttons[i]);
      if (used && padIndex !== pad.index) { padIndex = pad.index; renderPadHint(); } // 提示跟著正在用的那支手把
      [0, 1, 9].forEach((i) => { if (down[i] && !prev.buttons[i]) padPress(i); });
      if (dir && (!prev.dir || t >= padRepeatAt)) {
        moveFocus(dir[0], dir[1]);
        padRepeatAt = t + (prev.dir ? 140 : 380);
      }
      padPrev[pad.index] = { buttons: down, dir };
    }
    requestAnimationFrame(padLoop);
  }
  window.addEventListener('gamepadconnected', (e) => {
    padIndex = e.gamepad.index;
    renderPadHint();
    if (!padLoopOn) { padLoopOn = true; requestAnimationFrame(padLoop); }
  });
  window.addEventListener('gamepaddisconnected', () => { padIndex = -1; renderPadHint(); });

  // ---------- 系統媒體鍵與控制中心：維持原本的意思，也不透露歌名 ----------
  const ms = 'mediaSession' in navigator ? navigator.mediaSession : null;
  if (ms) {
    const on = (a, fn) => { try { ms.setActionHandler(a, fn); } catch (e) { /* 不支援的動作 */ } };
    on('play', () => { if (state && state.paused) togglePause(); });
    on('pause', () => { if (state && !state.paused && canPause()) togglePause(); });
    on('nexttrack', () => runAction('skip'));
  }
  let lastMetaKey = '';
  function updateMediaMeta() {
    if (!ms || typeof MediaMetadata === 'undefined' || !state) return;
    const s = state;
    const r = s.phase === 'reveal' && s.reveal;
    const key = r ? `r${s.round}` : `q${s.round}`;
    if (key === lastMetaKey) return;
    lastMetaKey = key;
    ms.metadata = r
      ? new MediaMetadata({ title: r.title, artist: r.artist || '', album: '猜歌名派對', artwork: r.artwork ? [{ src: r.artwork, sizes: '600x600' }] : [] })
      : new MediaMetadata({ title: s.round ? `第 ${s.round} 題` : '猜歌名派對', artist: '猜猜看是哪首歌', album: '猜歌名派對' });
  }

  // ---------- 自選音樂 ----------
  $('pick-folder-btn').addEventListener('click', () => $('pick-folder').click());
  $('pick-files-btn').addEventListener('click', () => $('pick-files').click());
  function onPickFiles(e) {
    const n = Songs.setLocalFiles(e.target.files || []);
    e.target.value = '';
    const st = $('mine-status');
    if (!n) {
      st.className = 'mine-status error';
      st.textContent = '沒有找到音樂檔。請選 mp3、m4a、wav、ogg 或 flac 檔。';
      return;
    }
    st.className = 'mine-status';
    st.textContent = `已載入 ${n} 首歌，曲風已切換到「自選音樂」。`;
    sendSettings({ genre: 'local' });
  }
  $('pick-folder').addEventListener('change', onPickFiles);
  $('pick-files').addEventListener('change', onPickFiles);

  // 在使用者按下按鈕時先解鎖 audio，之後才能自動播放
  function unlockAudio() {
    const p = audio.play();
    if (p) p.then(() => audio.pause()).catch(() => {});
  }

  // ---------- 音樂播放 ----------
  audio.addEventListener('loadedmetadata', () => {
    if (pendingSeek > 0 && isFinite(audio.duration) && audio.duration > 40) audio.currentTime = audio.duration * pendingSeek;
    pendingSeek = 0;
  });
  audio.addEventListener('error', () => {
    if (!state || !state.audio || !loadedUrl) return;
    if (['countdown', 'playing'].includes(state.phase)) socket.emit('host:audioError');
  });
  audio.addEventListener('ended', () => {
    if (state && state.phase === 'playing' && !state.paused) socket.emit('host:audioEnded');
  });

  function syncAudio(fromGesture = false) {
    if (!state) return;
    const a = state.audio;
    const inRound = ['countdown', 'playing', 'answering', 'reveal'].includes(state.phase);
    if (inRound && a && a.url !== loadedUrl) {
      loadedUrl = a.url;
      pendingSeek = a.startFraction || 0;
      audio.src = a.url;
      audio.load();
    }
    if (state.nextAudio && preloader.dataset.url !== state.nextAudio.url) {
      preloader.dataset.url = state.nextAudio.url;
      preloader.src = state.nextAudio.url;
      preloader.load();
    }
    if (state.paused) { audio.pause(); return; }
    if (state.phase === 'playing') {
      applySound();
      const p = audio.play();
      if (p) p.then(() => { $('unlock').hidden = true; }).catch((err) => {
        if (err && err.name === 'NotAllowedError' && !fromGesture) $('unlock').hidden = false;
      });
    } else if (state.phase === 'reveal') {
      // 公布答案時繼續播一小段，之後慢慢轉小聲
      if (audio.paused && audio.src) audio.play().catch(() => {});
      fadeOutLater();
    } else {
      audio.pause();
    }
  }
  let fadeTimer = 0;
  function fadeOutLater() {
    clearInterval(fadeTimer);
    const start = Date.now();
    fadeTimer = setInterval(() => {
      if (!state || state.phase !== 'reveal' || state.paused) { clearInterval(fadeTimer); applySound(); return; }
      const t = (Date.now() - start) / 1000;
      if (t > 6) audio.volume = Math.max(0, musicVol * (1 - (t - 6) / 3));
      if (t > 9) { audio.pause(); clearInterval(fadeTimer); applySound(); }
    }, 100);
  }

  // ---------- 畫面 ----------
  function showScreen(id) {
    document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === id));
  }
  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  const genreOf = (id) => (state.genres || []).find((g) => g.id === id) || { name: id };

  function renderLobby() {
    const s = state.settings;
    $('genres').innerHTML = state.genres.map((g) => {
      const on = g.id === s.genre;
      return `<button class="genre" aria-pressed="${on}" data-id="${esc(g.id)}">
        ${on ? '<span class="check" aria-hidden="true">✓ 已選</span>' : ''}
        <span class="genre-name">${esc(g.name)}</span>
        <span class="genre-desc">${esc(g.desc)}</span>
      </button>`;
    }).join('');
    document.querySelectorAll('.seg[data-key]').forEach((seg) => {
      const val = String(s[seg.dataset.key]);
      seg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === val)));
    });
    if ($('qr').getAttribute('src') !== state.joinQr) $('qr').src = state.joinQr;
    $('join-url').textContent = state.joinUrl;
    $('room-code').textContent = state.roomCode;
    const ns = $('net-status');
    ns.dataset.s = state.netStatus;
    ns.textContent = state.netStatus === 'online' ? '✓ 已連線，可以加入' : state.netStatus === 'error' ? state.netError : '連線中…';
    $('qr-card').classList.toggle('dim', state.netStatus !== 'online');
    const ps = state.players;
    $('player-count').textContent = `${ps.length} 人`;
    $('lobby-players').innerHTML = ps.length
      ? ps.map((p) => `<li style="--c:${p.color}"><span class="dot" aria-hidden="true"></span>${esc(p.name)}<button data-kick="${esc(p.id)}" data-name="${esc(p.name)}" aria-label="把 ${esc(p.name)} 移出遊戲">✕</button></li>`).join('')
      : '<li class="empty">還沒有人加入。用手機掃描上面的 QR Code 就能加入。</li>';
    const btn = $('start-btn');
    btn.disabled = ps.length === 0;
    btn.textContent = ps.length ? `開始遊戲：${genreOf(s.genre).name}` : '開始遊戲';
    const err = $('lobby-error');
    err.hidden = !state.error;
    err.textContent = state.error;

    // 記住大廳設定，下次打開沿用（自選音樂的檔案不會保留，所以不記這個曲風）
    const keep = { ...s };
    if (keep.genre === 'local') keep.genre = (store.json(SETTINGS_KEY) || {}).genre || 'mandopop';
    store.set(SETTINGS_KEY, JSON.stringify(keep));
    // 選好曲風就先在背景抓歌
    const pk = `${s.genre}:${s.rounds}`;
    if (pk !== prepKey) {
      prepKey = pk;
      clearTimeout(prepTimer);
      prepTimer = setTimeout(() => Songs.prepare(s.genre, s.rounds), 700);
    }
  }
  const SETTINGS_KEY = 'gsp-settings';
  let prepKey = '';
  let prepTimer = 0;

  // ---------- 準備中：看得到進度，順便給提示 ----------
  const TIPS = [
    () => '越早搶答，答對時加的分越多。',
    () => '答錯會扣 50 分，而且這題不能再搶，沒把握可以先等一下。',
    () => `按 ${keyName(keymap.pause)} 或 Esc 可以暫停，暫停選單裡可以調音量和文字大小。`,
    () => '遊戲進行中也能加入：按上方的「加入代碼」就會顯示 QR Code。',
    () => '在「更多設定」可以把作答時間調長，或打開歌手提示。',
  ];
  let tipShown = '';
  function renderLoading(entering) {
    const L = state.loading;
    const known = !!(L && L.total);
    $('loading-bar').hidden = !known; // 不知道要多久時只轉黑膠（不確定進度），知道時才顯示進度條
    if (known) {
      const f = L.done / L.total;
      $('loading-fill').style.transform = `scaleX(${f})`;
      $('loading-bar').setAttribute('aria-valuenow', String(Math.round(f * 100)));
      $('loading-count').textContent = `已找到 ${L.done} / ${L.total} 位歌手的歌`;
    } else $('loading-count').textContent = '';
    if (entering || !tipShown) {
      tipShown = TIPS[Math.floor(Math.random() * TIPS.length)]();
      $('loading-tip').textContent = `小提示：${tipShown}`;
    }
  }

  function renderScorebar() {
    const locked = new Set(state.lockedOut);
    $('scorebar').innerHTML = state.players.map((p, i) => {
      const prev = prevScores.get(p.id);
      const bump = prev !== undefined && p.score > prev;
      const tag = !p.connected ? '離線' : locked.has(p.id) ? '✕ 這題已答錯' : '';
      const cls = [locked.has(p.id) ? 'locked' : '', p.connected ? '' : 'offline', bump ? 'bump' : ''].join(' ');
      return `<li class="${cls}" style="--c:${p.color}"><span class="rank">第 ${i + 1}</span><span class="name">${esc(p.name)}</span><span class="score">${p.score}</span>${tag ? `<span class="tag">${tag}</span>` : ''}</li>`;
    }).join('');
    prevScores = new Map(state.players.map((p) => [p.id, p.score]));
  }

  function renderStage() {
    const s = state;
    $('round-no').textContent = s.round;
    $('round-total').textContent = s.totalRounds;
    $('genre-chip').textContent = genreOf(s.settings.genre).name;

    $('pause-btn').disabled = !canPause() && !s.paused;
    $('pause-btn').innerHTML = `${s.paused ? '繼續' : '暫停'}${kb('pause')}`;
    $('pause-btn').title = '也可以按 Esc';
    $('paused-overlay').hidden = !s.paused;
    // 暫停選單蓋住整個畫面：後面的東西暫時不能被點到或用 Tab、手把移過去
    for (const el of [document.querySelector('.stage-head'), $('scorebar'), document.querySelector('.deck'), $('reveal'), $('buzz-overlay'), $('countdown')]) el.inert = !!s.paused;
    $('paused-why').textContent = autoPaused ? '切換到別的視窗時，遊戲自動暫停了。' : '';
    $('stage-code').textContent = s.roomCode;
    $('invite-key').textContent = keyName(keymap.invite);
    $('judge-yes').innerHTML = `✓ 答對${kb('yes')}`;
    $('judge-no').innerHTML = `✕ 答錯${kb('no')}`;

    $('record').classList.toggle('playing', ['playing', 'answering'].includes(s.phase) && !s.paused);
    $('record').classList.toggle('paused', s.phase === 'answering');
    $('eq').classList.toggle('on', s.phase === 'playing' && !s.paused);
    $('countdown').hidden = s.phase !== 'countdown' || s.paused;
    document.querySelector('.deck').style.visibility = s.phase === 'reveal' ? 'hidden' : '';

    const msg = $('stage-msg');
    const sub = $('stage-sub');
    if (s.phase === 'countdown') { msg.textContent = '準備…'; sub.textContent = ''; }
    else if (s.phase === 'playing') {
      msg.textContent = '知道歌名就按手機上的「搶答」';
      sub.textContent = s.lockedOut.length ? `已有 ${s.lockedOut.length} 人答錯，這題不能再搶` : '';
    } else { msg.textContent = ''; sub.textContent = ''; }

    // 搶答
    const ov = $('buzz-overlay');
    const showBuzz = s.phase === 'answering' && s.buzzer;
    ov.hidden = !showBuzz;
    if (showBuzz) {
      ov.style.setProperty('--c', s.buzzer.color);
      $('buzz-name').textContent = s.buzzer.name;
      const judge = s.settings.mode === 'judge';
      const res = s.lastResult;
      $('buzz-sub').textContent = judge ? '請大聲說出歌名' : '正在手機上作答…';
      $('answer-ring').hidden = judge || !!res;
      $('judge-btns').hidden = !judge || !!res;
      const r = $('buzz-result');
      r.hidden = !res;
      if (res) {
        r.textContent = res.type === 'timeout' ? '✕ 時間到，扣 50 分' : '✕ 答錯了，扣 50 分';
        $('buzz-sub').textContent = '音樂馬上繼續，其他人可以搶答';
      }
    }

    // 公布
    const rv = $('reveal');
    rv.hidden = s.phase !== 'reveal';
    if (s.phase === 'reveal' && s.reveal) {
      const r = s.reveal;
      const img = $('reveal-art');
      if (r.artwork) {
        if (img.getAttribute('src') !== r.artwork) img.src = r.artwork;
        img.hidden = false;
        img.alt = `${r.title} 的專輯封面`;
        img.onerror = () => { img.hidden = true; $('reveal-art-ph').hidden = false; };
      } else { img.removeAttribute('src'); img.hidden = true; }
      $('reveal-art-ph').hidden = !img.hidden;
      $('reveal-title').textContent = r.title;
      $('reveal-artist').textContent = r.artist || '';
      const who = $('reveal-who');
      if (r.winner) {
        who.className = 'reveal-who win';
        who.style.setProperty('--c', r.winner.color);
        who.textContent = `✓ ${r.winner.name} 答對了，加 ${r.points} 分`;
      } else {
        who.className = 'reveal-who';
        who.textContent = '這題沒有人答對';
      }
      $('next-label').textContent = s.round >= s.totalRounds ? '看排名' : '下一題';
      $('next-key').innerHTML = kb('next');
    }
    $('skip-btn').innerHTML = `${s.phase === 'reveal' ? '下一題' : '跳過這題'}${kb('skip')}`;
    $('pm-skip').innerHTML = $('skip-btn').innerHTML;
    $('pm-invite').innerHTML = `加入代碼${kb('invite')}`;
    renderScorebar();
  }

  function renderGameover() {
    const ps = state.players;
    // 同分同名次；最高分不只一人就是平手
    const rank = (p) => 1 + ps.filter((q) => q.score > p.score || (q.score === p.score && q.correct > p.correct)).length;
    const tops = ps.filter((p) => rank(p) === 1);
    $('champion').textContent = tops.length > 1 ? `${tops.map((p) => p.name).join('、')} 平手` : (tops[0] ? tops[0].name : '');
    $('final-list').innerHTML = ps.map((p) => `
      <li style="--c:${p.color}">
        <span class="pos">${rank(p)}${rank(p) === 1 ? '<small> 冠軍</small>' : ''}</span><span class="name">${esc(p.name)}</span>
        <span class="meta">答對 ${p.correct} 題</span><span class="score">${p.score} 分</span>
      </li>`).join('');
  }

  function render(old) {
    const s = state;
    const phase = s.phase;
    // 偏好設定只有一份：暫停時搬進暫停選單，其他時候放在大廳的「更多設定」
    const prefsHome = s.paused && phase !== 'lobby' ? $('prefs-pause') : $('prefs-home');
    if ($('prefs').parentElement !== prefsHome) prefsHome.appendChild($('prefs'));

    if (phase === 'lobby') { showScreen('lobby'); renderLobby(); }
    else if (phase === 'loading') { showScreen('loading'); renderLoading(prevPhase !== 'loading'); }
    else if (phase === 'gameover') { showScreen('gameover'); renderGameover(); }
    else { showScreen('stage'); renderStage(); }

    if (phase !== prevPhase) {
      if (phase === 'answering') sfx.buzz();
      if (phase === 'reveal' && s.reveal && s.reveal.winner) sfx.correct();
    }
    const lr = s.lastResult;
    const lrKey = lr ? `${s.round}-${lr.playerId}-${lr.type}` : '';
    if (lr && lrKey !== prevLastResultKey && lr.type !== 'correct') sfx.wrong();
    prevLastResultKey = lrKey;

    // 通知不會自己計時消失；但它說的事情過去了（遊戲狀態改變）就收起來，不留過時的訊息
    if (s.message && (!old || old.message !== s.message)) notify(s.message);
    else if (!s.message && old && old.message) $('notice').hidden = true;

    // 焦點跟著畫面走，鍵盤和手把不會迷路
    const was = old || {};
    if (s.paused && !was.paused) $('resume-btn').focus({ preventScroll: true });
    else if (!s.paused && was.paused && phase !== 'lobby') $('pause-btn').focus({ preventScroll: true });
    else if (phase === 'reveal' && was.phase !== 'reveal') $('next-btn').focus({ preventScroll: true });
    else if (phase === 'gameover' && was.phase !== 'gameover') $('again-btn').focus({ preventScroll: true });

    // 存檔：重新整理或關掉再開，可以從同一題接著玩
    const snap = engine.snapshot();
    if (snap) store.set(SAVE_KEY, JSON.stringify(snap)); else if (phase === 'lobby') store.remove(SAVE_KEY);
    updateMediaMeta();
    prevPhase = phase;
    syncAudio();
    startTicker();
  }

  // ---------- 計時（只在需要時更新） ----------
  let lastCount = -1;
  let lastHintShown = false;
  function startTicker() {
    cancelAnimationFrame(rafId);
    const loop = () => {
      if (!state) return;
      const s = state;
      const t = now();
      if (s.phase === 'countdown' && !s.paused) {
        const n = Math.max(1, Math.ceil((s.phaseEndsAt - t) / 1000));
        if (n !== lastCount) { lastCount = n; $('countdown').innerHTML = `<span>${n}</span>`; sfx.tick(); }
      } else lastCount = -1;

      let played = s.playedMs;
      if (s.phase === 'playing' && !s.paused) played += t - s.serverNow;
      const frac = s.phase === 'countdown' ? 1 : Math.max(0, 1 - played / s.clipMs);
      const shownFrac = s.phase === 'reveal' ? 0 : frac;
      $('timebar-fill').style.transform = `scaleX(${shownFrac})`;
      $('timebar').setAttribute('aria-valuenow', String(Math.round(shownFrac * 100)));

      // 提示：播放超過一半時顯示歌手
      const showHint = !!s.hintArtist && ['playing', 'answering'].includes(s.phase) && played >= s.clipMs / 2;
      if (showHint !== lastHintShown) {
        lastHintShown = showHint;
        $('hint').hidden = !showHint;
        $('hint').textContent = showHint ? `提示：歌手是 ${s.hintArtist}` : '';
      }

      if (s.phase === 'answering' && s.answerDeadline) {
        const left = Math.max(0, s.answerDeadline - t);
        $('answer-sec').textContent = Math.ceil(left / 1000);
        $('answer-ring').style.setProperty('--p', (left / s.answerMs).toFixed(3));
      }
      if (s.phase === 'reveal') {
        $('next-sec').textContent = s.phaseEndsAt && !s.paused ? `（${Math.max(0, Math.ceil((s.phaseEndsAt - t) / 1000))}）` : '';
      }
      const animating = ['countdown', 'playing', 'answering', 'reveal'].includes(s.phase);
      if (animating) rafId = requestAnimationFrame(loop);
    };
    loop();
  }

  // ---------- 開啟：先接回上一局；沒有的話套用上次的大廳設定 ----------
  const SAVE_KEY = 'gsp-save';
  const restored = engine.restore(store.json(SAVE_KEY));
  if (!restored) {
    store.remove(SAVE_KEY);
    const saved = store.json(SETTINGS_KEY);
    if (saved) engine.host('settings', saved);
  }
  startPeer();
  engine.host('refresh');
})();
