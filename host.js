(() => {
  const $ = (id) => document.getElementById(id);
  // ---------- 房間 & 連線（PeerJS / WebRTC） ----------
  const { peerOpts, peerParam } = UI; // 測試用：?peer=host:port 指到自架 PeerJS 伺服器
  const store = UI.store;
  const esc = UI.esc;
  const fmt = UI.fmt;
  const icon = UI.icon;
  const MAX_PLAYERS = 10; // 和 game.js 的人數上限一樣
  const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const newCode = () => Array.from({ length: 5 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
  let roomCode = '';
  try { roomCode = localStorage.getItem('gsp-room') || ''; } catch (e) { /* */ }
  if (!/^[A-Z0-9]{5}$/.test(roomCode)) roomCode = newCode();
  let netStatus = 'connecting'; // connecting | online | error
  let netError = '';
  let joinUrl = '';
  let joinQr = '';
  // 主持人連結帶一組只有這台電腦知道的鑰匙，玩家猜不到
  const newKey = () => Array.from({ length: 10 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
  let modKey = store.get('gsp-modkey', '');
  if (!/^[A-Z0-9]{10}$/.test(modKey)) { modKey = newKey(); store.set('gsp-modkey', modKey); }
  let modUrl = '';
  let modQr = '';

  function pageUrl(page, extra = {}) {
    const u = new URL(page, location.href);
    u.search = '';
    u.hash = '';
    u.searchParams.set('room', roomCode);
    for (const [k, v] of Object.entries(extra)) u.searchParams.set(k, v);
    if (peerParam) u.searchParams.set('peer', peerParam);
    return u.toString();
  }
  function qrOf(text) {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    return qr.createDataURL(10, 2);
  }
  function makeJoinInfo() {
    joinUrl = pageUrl('play.html');
    joinQr = qrOf(joinUrl);
    modUrl = pageUrl('mod.html', { key: modKey });
    modQr = qrOf(modUrl);
  }

  const engine = GameEngine.create({
    onHostState: (s) => {
      clockOffset = 0;
      const old = state;
      state = s;
      render(old);
      if (window.DevMode && DevMode.on) DevMode.onState(s);
    },
    // 傳給主持人手機的不包含 QR Code 圖片（太大，手機也用不到）
    extraHostState: (forMod) => (forMod ? { joinUrl } : { joinUrl, joinQr, modUrl, modQr, netStatus, netError }),
    modKey: () => modKey,
    // 主持人手機按「顯示在大螢幕」：打開邀請畫面
    onInvite: () => { if (state && state.phase !== 'loading') openInvite(); },
  });
  // 開發者模式（網址加 ?dev）：左下角可以加電腦玩家
  if (window.DevMode && DevMode.on) DevMode.init(engine, { correctIndex: engine.devCorrectIndex });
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
        netError = '連線伺服器失敗，請確認這台電腦有網路，稍後會自動重試';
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
  UI.bindAppearance(); // 外觀：跟隨系統、淺色、深色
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
    document.documentElement.dataset.ts = textScale;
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

  // 主持人按鈕（暫停、跳過、結束、判定、下一題）：預設顯示；主持人手機一連上就自動隱藏，
  // 之後在這裡切回顯示也照辦；主持人離線時自動顯示回來，電視上才有按鈕能操作。快捷鍵和手把不受影響
  let hostCtrl = 'show'; // 每次打開都從顯示開始，不沿用上次（不然沒有主持人時按鈕也可能是藏著的）
  let ctrlModSeen = false;
  function applyHostCtrl() {
    document.documentElement.classList.toggle('no-host-ctrl', hostCtrl === 'hide');
    pressSeg($('host-ctrl'), hostCtrl);
  }
  $('host-ctrl').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    hostCtrl = b.dataset.v;
    applyHostCtrl();
    if (state) render(state);
  });
  applyHostCtrl();

  const pct = (v) => `${Math.round(v * 100)}%`;
  function applySound() {
    audio.volume = Math.max(0, Math.min(1, musicVol));
    $('music-vol').value = String(musicVol);
    $('music-vol').setAttribute('aria-valuetext', pct(musicVol));
    $('sfx-vol').value = String(sfxVol);
    $('sfx-vol').setAttribute('aria-valuetext', sfxVol > 0 ? pct(sfxVol) : '沒有音效');
    // 金色填色的長度（common.css 的 .range 用 --v 畫填色和流光）
    $('music-vol').style.setProperty('--v', pct(musicVol));
    $('sfx-vol').style.setProperty('--v', pct(sfxVol));
  }
  $('music-vol').addEventListener('input', (e) => { musicVol = Number(e.target.value); store.set('gsp-volume', String(musicVol)); applySound(); });
  $('sfx-vol').addEventListener('input', (e) => { sfxVol = Number(e.target.value); store.set('gsp-sfx-vol', String(sfxVol)); applySound(); });
  $('sfx-vol').addEventListener('change', () => { ensureCtx(); sfx.correct(); }); // 放開時播一聲，聽得出大小
  // 滑條不分格（step="any"），拖起來是連續的；方向鍵仍一次調 5%，方便用鍵盤或遙控器
  for (const id of ['music-vol', 'sfx-vol']) {
    const el = $(id);
    el.addEventListener('keydown', (e) => {
      const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
      if (!d) return;
      e.preventDefault();
      el.value = String(Math.max(0, Math.min(1, Math.round((Number(el.value) + d * 0.05) * 20) / 20)));
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }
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

  // ---------- 快捷鍵：單鍵、可以重新指定（Esc 固定留給離開全螢幕） ----------
  const KEY_ACTIONS = [
    ['pause', '暫停或繼續', 'p'],
    ['skip', '跳過這題', 's'],
    ['next', '下一題', 'Enter'],
    ['yes', '判定歌名對', 'y'],
    ['both', '判定歌名和歌手都對', 'b'],
    ['artist', '判定只對歌手', 'a'],
    ['no', '判定答錯', 'n'],
    ['lock', '鎖定倒數（時間到後判超過時間）', 'l'],
    ['invite', '加入遊戲', 'i'],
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
        <button class="key-btn" id="kb-${id}" data-act="${id}" aria-labelledby="km-${id} kb-${id}" aria-pressed="${capturing === id}">${capturing === id ? '請按新的按鍵' : kb(id)}</button></li>`).join('');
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
  // 確認都用頁面裡的對話框：瀏覽器的 confirm() 會讓全螢幕跳出來
  async function confirmKick(id, name) {
    const yes = await UI.confirm({ title: `要把「${name}」移出這局嗎？`, body: '對方可以重新輸入暱稱再加入', ok: '移出', cancel: '取消', danger: true });
    if (yes) socket.emit('host:kick', id);
  }
  async function confirmEnd() {
    const yes = await UI.confirm({ title: '要結束這局嗎？', body: '會直接顯示目前的排名', ok: '結束遊戲', cancel: '繼續玩', danger: true });
    if (yes) socket.emit('host:end');
  }
  $('lobby-players').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-kick]');
    if (b) confirmKick(b.dataset.kick, b.dataset.name);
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
  $('end-btn').addEventListener('click', confirmEnd);
  $('again-btn').addEventListener('click', () => socket.emit('host:lobby'));
  $('fo-skip').addEventListener('click', () => socket.emit('host:skipFx'));
  $('judge-yes').addEventListener('click', () => socket.emit('host:judge', 'title'));
  $('judge-both').addEventListener('click', () => socket.emit('host:judge', 'both'));
  $('judge-artist').addEventListener('click', () => socket.emit('host:judge', 'artist'));
  $('judge-no').addEventListener('click', () => socket.emit('host:judge', 'wrong'));
  $('judge-lock').addEventListener('click', () => socket.emit('host:lock'));
  $('judge-late').addEventListener('click', () => socket.emit('host:judge', 'timeout'));
  $('unlock-btn').addEventListener('click', () => { ensureCtx(); $('unlock').hidden = true; syncAudio(true); });
  $('invite-btn').addEventListener('click', openInvite);
  // 暫停選單蓋住整個畫面，所以必要的動作在選單裡也都有
  $('pm-invite').addEventListener('click', openInvite);
  // 遊戲設定、偏好設定開成對話框，不把大廳撐長；關掉後焦點回到開它的按鈕（瀏覽器會自動做）
  $('setup-btn').addEventListener('click', () => { if (!openDialog()) $('setup-dialog').showModal(); });
  $('prefs-btn').addEventListener('click', () => { if (!openDialog()) $('prefs-dialog').showModal(); });
  $('pm-prefs').addEventListener('click', () => { if (!openDialog()) $('prefs-dialog').showModal(); });
  $('pm-skip').addEventListener('click', () => { autoPaused = false; socket.emit('host:skip'); });
  $('pm-end').addEventListener('click', confirmEnd);

  // ---------- 主持人手機 ----------
  $('mod-btn').addEventListener('click', () => {
    $('mod-qr').src = modQr;
    resetModCopy();
    if (!$('mod-dialog').open) $('mod-dialog').showModal();
  });
  // 網址太長不好打、放在電視上全場都看得到，所以不顯示網址，只給複製按鈕
  let modCopyTimer = 0;
  function resetModCopy() {
    clearTimeout(modCopyTimer);
    $('mod-copy').textContent = '複製連結';
    $('invite-copy').textContent = '複製連結';
  }
  async function copyModUrl(btn) {
    let ok = false;
    try { await navigator.clipboard.writeText(modUrl); ok = true; } catch (e) {
      const t = document.createElement('textarea');
      t.value = modUrl; t.setAttribute('readonly', ''); t.style.cssText = 'position:fixed;opacity:0';
      btn.closest('dialog').append(t); t.select();
      try { ok = document.execCommand('copy'); } catch (e2) { /* */ }
      t.remove();
    }
    btn.textContent = ok ? '已複製連結' : '無法複製連結';
    clearTimeout(modCopyTimer);
    modCopyTimer = setTimeout(resetModCopy, 2000);
  }
  $('mod-copy').addEventListener('click', () => copyModUrl($('mod-copy')));
  $('invite-copy').addEventListener('click', () => copyModUrl($('invite-copy')));
  $('mod-reset').addEventListener('click', async () => {
    const yes = await UI.confirm({ title: '要更新主持人連結嗎？', body: '目前的主持人手機會中斷連線，要重新掃描新的 QR Code', ok: '更新連結', cancel: '取消' });
    if (!yes) return;
    modKey = newKey();
    store.set('gsp-modkey', modKey);
    makeJoinInfo();
    $('mod-qr').src = modQr;
    resetModCopy();
    engine.host('dropMod');
  });

  // 主持人從手機開始遊戲時，這台電腦沒有人按過按鈕，瀏覽器可能不讓音樂自動播放：
  // 在這台電腦上第一次按任何東西時就先解鎖聲音
  const firstGesture = () => {
    ensureCtx();
    unlockAudio();
    document.removeEventListener('pointerdown', firstGesture, true);
    document.removeEventListener('keydown', firstGesture, true);
  };
  document.addEventListener('pointerdown', firstGesture, true);
  document.addEventListener('keydown', firstGesture, true);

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
  const openDialog = () => document.querySelector('dialog[open]');

  // ---------- 邀請：遊戲中也看得到加入代碼 ----------
  // 主持人不在線上時多一個「玩家｜主持人」切換，放棄主持或斷線的主持人可以在遊戲中重新連上；每次打開都先停在玩家
  let inviteWho = 'player';
  function setInviteWho(v) {
    inviteWho = v;
    $('invite-who').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === v)));
    const mod = v === 'mod';
    $('invite-qr').src = mod ? modQr : state.joinQr;
    $('invite-qr').alt = mod ? '主持人連結的 QR Code' : '玩家加入遊戲的 QR Code';
    $('invite-copy').hidden = !mod;
    resetModCopy();
  }
  function syncInviteWho() {
    if (!state) return;
    const canMod = !state.hasMod;
    $('invite-who').hidden = !canMod;
    if (!canMod && inviteWho !== 'player') setInviteWho('player');
  }
  $('invite-who').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b && b.dataset.v !== inviteWho) setInviteWho(b.dataset.v);
  });
  function openInvite() {
    if (!state) return;
    if (!$('invite').open) {
      setInviteWho('player');
      syncInviteWho();
      $('invite').showModal();
    }
  }

  // ---------- 全螢幕：由玩家自己決定進出 ----------
  const fsSupported = !!(document.fullscreenEnabled && document.documentElement.requestFullscreen);
  async function toggleFullscreen() {
    if (!fsSupported) return;
    if (document.fullscreenElement) { document.exitFullscreen().catch(() => {}); return; }
    // Esc 照瀏覽器的慣例用來離開全螢幕，不鎖住
    try { await document.documentElement.requestFullscreen(); } catch (e) { /* 不支援就維持瀏覽器預設 */ }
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

  // ---------- 手把選單鍵：暫停或繼續（偏好設定不設快捷鍵，要自己點開）；返回鍵：關閉 ----------
  function menuAction() {
    if (!state) return;
    if (openDialog()) { openDialog().close(); return; }
    if (state.paused || canPause()) togglePause();
  }
  function backAction() {
    if (openDialog()) { openDialog().close(); return; }
    if (capturing) { const a = capturing; capturing = null; renderKeymap(); $(`kb-${a}`).focus(); return; }
    if (state && state.paused) { togglePause(); return; }
  }

  function runAction(act) {
    const s = state;
    if (!s) return false;
    const inRound = ['countdown', 'playing', 'answering', 'reveal'].includes(s.phase);
    const judging = s.phase === 'answering' && s.settings.mode === 'judge' && !s.lastResult && !s.paused;
    switch (act) {
      case 'pause': if (s.paused || canPause()) { togglePause(); return true; } return false;
      case 'skip': if (inRound) { socket.emit('host:skip'); return true; } if (s.phase === 'gameover' && FO.running()) { socket.emit('host:skipFx'); return true; } return false;
      case 'next': if (s.phase === 'reveal') { socket.emit('host:skip'); return true; } if (s.phase === 'gameover' && FO.running()) { socket.emit('host:skipFx'); return true; } return false;
      case 'yes': if (judging) { socket.emit('host:judge', 'title'); return true; } return false;
      case 'both': if (judging) { socket.emit('host:judge', 'both'); return true; } return false;
      case 'artist': if (judging) { socket.emit('host:judge', 'artist'); return true; } return false;
      case 'no': if (judging) { socket.emit('host:judge', 'wrong'); return true; } return false;
      case 'lock':
        if (judging && s.answerExpired) { socket.emit('host:judge', 'timeout'); return true; } // 時間到後同一顆鍵＝超過時間
        if (judging && !s.answerLocked) { socket.emit('host:lock'); return true; }
        return false;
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
    // Esc 只用來離開全螢幕（全螢幕時瀏覽器自己處理）；對話框開著時，Esc 照慣例關掉對話框
    if (e.key === 'Escape') {
      if (!openDialog() && document.fullscreenElement) document.exitFullscreen().catch(() => {});
      return;
    }
    const k = normKey(e);
    if ((k === 'Enter' || k === ' ') && t.closest && t.closest('button, summary, a, input')) return;
    if (t.type === 'range' && k.startsWith('Arrow')) return;
    // 暫停選單：上下方向鍵在選項之間移動（像遊戲選單）
    if ((k === 'ArrowDown' || k === 'ArrowUp') && !openDialog() && !$('paused-overlay').hidden) {
      const items = [...document.querySelectorAll('.pause-actions button')].filter((b) => !b.hidden && b.getClientRects().length);
      const i = items.indexOf(document.activeElement);
      const n = i < 0 ? 0 : (i + (k === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[n].focus({ preventScroll: true });
      e.preventDefault();
      return;
    }
    const act = Object.keys(keymap).find((a) => keymap[a] === k);
    if (act && !openDialog() && runAction(act)) e.preventDefault();
  });

  // ---------- 遊戲手把（Gamepad API）：鍵位照平台慣例 ----------
  // A 啟動、B 返回、方向鍵／左搖桿移動選取、選單鍵暫停；Home 鍵留給系統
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
    hint.innerHTML = `<span><b>${g.a}</b> 選擇</span><span><b>${g.b}</b> 返回</span><span><b>${g.menu}</b> 暫停</span><span><b>方向鍵</b> 移動</span>`;
  }
  function focusableEls() {
    const scope = openDialog() || document;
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
      cur.value = String(Math.max(0, Math.min(1, Number(cur.value) + dx * (Number(cur.step) || 0.05)))); // step="any" 時一次調 5%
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
      if (used) UI.kbNav();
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
      ? new MediaMetadata({ title: r.title, artist: r.artist || '', album: '猜歌名', artwork: r.artwork ? [{ src: r.artwork, sizes: '600x600' }] : [] })
      : new MediaMetadata({ title: s.round ? `第 ${s.round} 題` : '猜歌名', artist: '猜猜看是哪首歌', album: '猜歌名' });
  }

  // ---------- 自選音樂 ----------
  $('mine-btn').addEventListener('click', () => { if (!openDialog()) $('mine-dialog').showModal(); });
  $('pick-folder-btn').addEventListener('click', () => $('pick-folder').click());
  $('pick-files-btn').addEventListener('click', () => $('pick-files').click());
  function onPickFiles(e) {
    const n = Songs.setLocalFiles(e.target.files || []);
    e.target.value = '';
    // 結果寫在大廳曲風下面，先把對話框關掉才看得到
    if ($('mine-dialog').open) $('mine-dialog').close();
    const st = $('mine-status');
    if (!n) {
      st.className = 'mine-status error';
      st.textContent = '沒有找到音樂檔。請選 mp3、m4a、wav、ogg 或 flac 檔。';
      return;
    }
    st.className = 'mine-status';
    st.textContent = `已載入 ${n} 首歌，曲風已切換到「自選音樂」`;
    sendSettings({ genre: 'local' });
  }
  $('pick-folder').addEventListener('change', onPickFiles);
  $('pick-files').addEventListener('change', onPickFiles);
  // 搜尋：用關鍵字從 iTunes 找歌，搜到的歌夠這局的題數就切過去，不夠就請他換個關鍵字。
  // 專輯名稱對上關鍵字的專輯列在下面，點一張就只用那張；關鍵字同時有歌手和專輯名稱、只對上一張時直接選好
  let searchSeq = 0;
  let albumList = [];
  const mineMsg = (text, bad) => { $('mine-msg').className = bad ? 'mine-msg error' : 'mine-msg'; $('mine-msg').textContent = text; };
  const roundsNeed = () => (state && state.settings.rounds) || 10;
  function useCustom(id, statusText) {
    if ($('mine-dialog').open) $('mine-dialog').close();
    const st = $('mine-status');
    st.className = 'mine-status';
    st.textContent = statusText;
    sendSettings({ genre: id });
  }
  function renderAlbums(list) {
    albumList = list;
    $('mine-albums').innerHTML = list.map((a, i) => `<button class="btn-ghost mine-album" type="button" data-album="${i}">
      <img src="${esc(a.art)}" alt="" loading="lazy">
      <span class="ma-text"><span class="ma-name">${esc(a.name)}</span><span class="ma-sub">${esc(a.artist)} · ${a.tracks} 首</span></span>
    </button>`).join('');
    $('mine-albums').querySelectorAll('img').forEach((img) => img.addEventListener('error', () => { img.style.visibility = 'hidden'; }, { once: true }));
  }
  async function chooseAlbum(a) {
    const seq = ++searchSeq;
    mineMsg('載入專輯中…');
    try {
      const { id, count } = await Songs.pickAlbum(a);
      if (seq !== searchSeq) return;
      const need = roundsNeed();
      if (count < need) { mineMsg(`「${a.name}」只有 ${count} 首能播，不夠 ${need} 題，換一張或換個關鍵字`, true); return; }
      useCustom(id, `專輯「${a.name}」${count} 首歌`);
    } catch (err) {
      if (seq === searchSeq) mineMsg('無法連線到 iTunes，請確認這台電腦有連上網路', true);
    }
  }
  $('mine-albums').addEventListener('click', (e) => {
    const b = e.target.closest('[data-album]');
    if (b) chooseAlbum(albumList[Number(b.dataset.album)]);
  });
  $('mine-search').addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = $('mine-q').value.trim();
    if (!q) { $('mine-q').focus(); return; }
    const seq = ++searchSeq;
    mineMsg('搜尋中…');
    renderAlbums([]);
    $('mine-go').disabled = true;
    try {
      const { id, count, albums } = await Songs.search(q);
      if (seq !== searchSeq) return;
      $('mine-go').disabled = false;
      // 歌手＋專輯名稱剛好對上一張：直接選好
      const sure = albums.filter((a) => a.both && a.exact);
      if (sure.length === 1) { chooseAlbum(sure[0]); return; }
      const need = roundsNeed();
      renderAlbums(albums);
      if (count < need) {
        mineMsg(count ? `「${q}」只找到 ${count} 首，不夠 ${need} 題，換個關鍵字試試` : `找不到「${q}」的歌，換個關鍵字試試`, true);
        return;
      }
      if (!albums.length) { mineMsg(''); useCustom(id, `「${q}」找到 ${count} 首歌`); return; }
      // 有對上的專輯：先用全部結果，對話框留著讓他可以改選一張專輯
      sendSettings({ genre: id });
      $('mine-status').className = 'mine-status';
      $('mine-status').textContent = `「${q}」找到 ${count} 首歌`;
      mineMsg(`「${q}」找到 ${count} 首歌，也可以只用一張專輯`);
    } catch (err) {
      if (seq !== searchSeq) return;
      $('mine-go').disabled = false;
      mineMsg('無法連線到 iTunes，請確認這台電腦有連上網路', true);
    }
  });
  $('mine-dialog').addEventListener('close', () => { searchSeq++; $('mine-go').disabled = false; mineMsg(''); renderAlbums([]); });

  // 在使用者按下按鈕時先解鎖 audio，之後才能自動播放
  function unlockAudio() {
    if (!audio.paused) return; // 正在播題目就不要動它
    const p = audio.play();
    if (p) p.then(() => { if (!(state && state.phase === 'playing' && !state.paused)) audio.pause(); }).catch(() => {});
  }

  // ---------- 音樂播放 ----------
  audio.addEventListener('loadedmetadata', () => {
    // 從設定的位置開始，但要留夠「每題播放」的秒數，不會播到一半歌就結束
    if (pendingSeek > 0 && isFinite(audio.duration)) {
      const clip = (state && state.settings.clipSeconds) || 30;
      audio.currentTime = Math.max(0, Math.min(audio.duration * pendingSeek, audio.duration - clip - 0.5));
    }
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
      if (actx && actx.state === 'suspended') actx.resume(); // 音樂接在分析器上時，要靠 Web Audio 才出得了聲
      Viz.connect();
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


  // ---------- 音浪（跟著正在播的歌跳） ----------
  // 題目音樂接到 Web Audio 的分析器上，量 40 個頻段（低音在左）。
  // iTunes 試聽檔有開放跨網域讀取（audio 加了 crossorigin），本機檔案也可以。
  // 讀不到聲音資料（還沒解鎖聲音、瀏覽器不支援）時改用模擬的動畫，畫面一樣會動。
  // 減少動態效果：停在一個不動的樣子
  // live＝跟著播放的歌；準備歌曲畫面用同一套音浪，沒有聲音，一直用模擬的動畫
  const mkViz = (box, live) => {
    const N = 40;
    const IN = ['#3ec7c7', '#7fe07a', '#ffe14d', '#ffa23c', '#ff4d5e'];   // 內層：彩虹
    const OUT = ['#b45be0', '#7a62d0', '#4f63a8'];                       // 外層、倒影：紫到藍灰
    const cv = box.querySelector('canvas'), glow = box.querySelector('.viz-glow');
    const g = cv.getContext('2d');
    const cur = new Float32Array(N), peak = new Float32Array(N);
    let an = null, data = null, src = null, on = false, raf = 0, silentFor = 0, last = 0, t = 0;
    const still = () => document.documentElement.classList.contains('rm') || matchMedia('(prefers-reduced-motion: reduce)').matches;
    function connect() {
      if (src || !actx || actx.state !== 'running') return;
      try {
        src = actx.createMediaElementSource(audio);
        an = actx.createAnalyser(); an.fftSize = 4096; an.smoothingTimeConstant = 0.6;
        data = new Uint8Array(an.frequencyBinCount);
        src.connect(an); an.connect(actx.destination);
      } catch (e) { src = null; an = null; }
    }
    function measure(out) {
      const ny = actx.sampleRate / 2, n = data.length;
      an.getByteFrequencyData(data);
      let any = 0;
      for (let i = 0; i < N; i++) {
        const a = Math.floor(60 * Math.pow(200, i / N) / ny * n), b = Math.max(a + 1, Math.ceil(60 * Math.pow(200, (i + 1) / N) / ny * n));
        let s = 0;
        for (let k = a; k < b; k++) s += data[k];
        any += s;
        out[i] = Math.min(1, Math.pow(s / (b - a) / 255 * (1 + i * 0.03), 1.8) * 1.05);
      }
      return any > 0;
    }
    function fake(out, time) {
      for (let i = 0; i < N; i++) {
        const u = i / N, beat = Math.pow(Math.max(0, Math.sin(time * 7.3)), 6);
        out[i] = Math.max(0, 0.35 + 0.25 * Math.sin(time * 2.1 + u * 9) + 0.2 * Math.sin(time * 3.7 - u * 13) + beat * 0.4 * (1 - u) - u * 0.15);
      }
    }
    const v = new Float32Array(N);
    function grad(x0, x1, cols) { const r = g.createLinearGradient(x0, 0, x1, 0); cols.forEach((c, i) => r.addColorStop(i / (cols.length - 1), c)); return r; }
    function frame(now) {
      raf = 0;
      const dt = Math.min(0.05, (now - (last || now)) / 1000); last = now;
      const playing = live ? on && !audio.paused && state && state.phase === 'playing' && !state.paused : on;
      const rm = still();
      if (rm) { for (let i = 0; i < N; i++) v[i] = playing ? 0.35 + 0.15 * Math.sin(i * 0.7) : 0; }
      else if (!playing) v.fill(0);
      else if (live && an && measure(v)) silentFor = 0;
      else if ((silentFor += dt) > 1.2 || !an) { fake(v, now / 1000); }
      let moving = false;
      for (let i = 0; i < N; i++) {
        cur[i] = rm ? v[i] : v[i] > cur[i] ? v[i] : cur[i] * 0.8 + v[i] * 0.2;
        const tgt = Math.min(1, cur[i] * 1.1 + 0.1);
        peak[i] = rm ? tgt : tgt > peak[i] ? tgt : Math.max(0, peak[i] - 0.008);
        if (cur[i] > 0.002 || peak[i] > 0.11) moving = true;
      }
      const d = devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
      if (!W || !H) { if (on) raf = requestAnimationFrame(frame); return; }
      if (cv.width !== Math.round(W * d) || cv.height !== Math.round(H * d)) { cv.width = Math.round(W * d); cv.height = Math.round(H * d); }
      g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, W, H);
      const pad = 4, base = Math.round(H * 0.7), up = base - 6, dn = H - base - 4, step = (W - pad * 2) / N, bw = Math.max(3, step * 0.62);
      const gi = grad(pad, W - pad, IN), go = grad(pad, W - pad, OUT);
      for (let i = 0; i < N; i++) {
        const x = pad + step * i + (step - bw) / 2, ho = up * (0.06 + 0.94 * peak[i]), hi = up * (0.04 + 0.96 * cur[i]) * 0.78, hr = dn * (0.15 + 0.85 * peak[i]);
        g.globalAlpha = 0.55; g.fillStyle = go; g.fillRect(x, base - ho, bw, Math.max(0, ho - hi));
        g.globalAlpha = 0.78; g.fillStyle = gi; g.fillRect(x, base - hi, bw, hi);
        g.globalAlpha = 0.9; g.fillRect(x, base - hi, bw, 1.5); g.fillStyle = go; g.fillRect(x, base - ho, bw, 1.5);
        g.globalAlpha = 0.28; g.fillRect(x, base + 2, bw, hr);
      }
      // 絲緞光澤：斜斜的反光慢慢流過整排（只畫在柱子上）
      if (!rm) t += dt;
      g.globalAlpha = 1; g.globalCompositeOperation = 'source-atop';
      const sh = g.createLinearGradient(0, H, W, 0);
      for (let k = 0; k <= 24; k++) {
        const u = k / 24, w = Math.sin(u * Math.PI * 5 + t * 0.9) * 0.5 + Math.sin(u * Math.PI * 2.3 - t * 0.5) * 0.5;
        sh.addColorStop(u, w > 0 ? `rgba(255,236,190,${(w * w * 0.55).toFixed(3)})` : `rgba(0,0,0,${(w * w * 0.45).toFixed(3)})`);
      }
      g.fillStyle = sh; g.fillRect(0, 0, W, H);
      g.globalCompositeOperation = 'source-over';
      // 底下的金光：低音越重越亮、越大
      let lo = 0;
      for (let i = 0; i < 12; i++) lo = Math.max(lo, cur[i]);
      lo = Math.min(1, lo * 1.1);
      glow.style.opacity = playing ? (0.15 + 0.85 * lo).toFixed(3) : '0';
      glow.style.transform = `translate(-50%,-50%) scale(${(0.9 + 0.25 * lo).toFixed(3)})`;
      if (on || moving) raf = requestAnimationFrame(frame);
    }
    function run(show) {
      on = show;
      if (on && !raf) { last = 0; raf = requestAnimationFrame(frame); }
    }
    return { connect, run };
  };
  window.gameSfx = (n) => { ensureCtx(); if (sfx[n]) sfx[n](); }; // 遊戲規則動畫用同一套音效、同一個音效音量
  window.gameAudio = { ctx: () => { ensureCtx(); return actx; }, sfx: () => sfxVol, music: () => musicVol }; // 遊戲規則動畫自己合成的音效、講話聲、試聽音樂也跟著這兩個音量
  window.makeViz = (box) => mkViz(box, false); // 遊戲規則動畫（howto.js）用同一套音浪，模擬的動畫
  const Viz = mkViz($('viz'), true);
  const LoadViz = mkViz($('loading-viz'), false);

  // ---------- 畫面 ----------
  function showScreen(id) {
    document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === id));
  }
  const genreOf = (id) => (state.genres || []).find((g) => g.id === id) || { name: String(id).replace(/^(search:|album:\d+:)/, '') };

  function renderLobby() {
    const s = state.settings;
    // 曲風沒變時只換選中的那個，不重建按鈕（按鈕的動態才會接著做完，焦點也不會跑掉）
    // 自選音樂（電腦裡的歌、關鍵字搜尋）不另外加方塊：選中時改由「自選音樂」按鈕顯示選取框
    const tiles = state.genres.filter((g) => !Songs.isCustom(g.id));
    const gEl = $('genres'), gKey = tiles.map((g) => `${g.id}\u0000${g.name}`).join('\u0001');
    if (gEl.dataset.key !== gKey) {
      gEl.dataset.key = gKey;
      gEl.innerHTML = tiles.map((g) => `<button class="genre" aria-pressed="false" data-id="${esc(g.id)}">
        <span class="genre-name${/^[\x20-\x7e]+$/.test(g.name) ? ' latin' : ''}">${esc(g.name)}</span>
      </button>`).join('');
    }
    gEl.querySelectorAll('.genre').forEach((b) => {
      const on = String(b.dataset.id === s.genre);
      if (b.getAttribute('aria-pressed') !== on) b.setAttribute('aria-pressed', on);
    });
    const custom = Songs.isCustom(s.genre);
    if ($('mine-btn').classList.contains('picked') !== custom) $('mine-btn').classList.toggle('picked', custom);
    if (!custom && $('mine-status').textContent && !$('mine-status').classList.contains('error')) $('mine-status').textContent = '';
    document.querySelectorAll('.seg[data-key]').forEach((seg) => {
      const val = String(s[seg.dataset.key]);
      seg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === val)));
    });
    // 主持人狀態：寫在「主持人連結」按鈕上（連上後只剩文字，沒有勾勾和膠囊）；螢幕閱讀器用隱藏的 status 念一次（文字沒變就不重設）
    if ($('sum-who').dataset.mod !== String(state.hasMod)) {
      $('sum-who').dataset.mod = String(state.hasMod);
      $('sum-who').textContent = state.hasMod ? '主持人已連線，正在用手機設定' : '';
      $('mod-btn').textContent = state.hasMod ? '主持人已連線' : '主持人連結';
      $('mod-btn').classList.toggle('btn-plain', !!state.hasMod);
      $('mod-btn').classList.toggle('btn-ghost', !state.hasMod);
    }
    if (state.hasMod && !hadMod && $('setup-dialog').open) $('setup-dialog').close(); // 主持人接手後，由主持人的手機設定
    hadMod = state.hasMod;
    if ($('qr').getAttribute('src') !== state.joinQr) $('qr').src = state.joinQr;
    const ns = $('net-status');
    const nsHtml = state.netStatus === 'online' ? `${icon('check')}已連線，可以加入` : esc(state.netStatus === 'error' ? state.netError : '連線中…');
    if (ns.dataset.s !== state.netStatus || ns.dataset.h !== nsHtml) { ns.dataset.s = state.netStatus; ns.dataset.h = nsHtml; ns.innerHTML = nsHtml; }
    $('qr-card').classList.toggle('dim', state.netStatus !== 'online');
    const ps = state.players;
    $('player-count').textContent = `${ps.length} / ${MAX_PLAYERS} 組`;
    // 每位玩家一個名牌，沒人的位子用虛線框補滿到人數上限，一眼看出還能加幾個人
    // 玩家沒變就不重畫名牌（點曲風等其他設定時，流光才不會閃一下從頭跑）
    const lpHtml = ps.map((p, i) => `<li class="pcap" style="--c:${p.color};--d:${-i * 1.3}s"><span class="p-name fit">${esc(p.name)}</span><button data-kick="${esc(p.id)}" data-name="${esc(p.name)}" aria-label="把 ${esc(p.name)} 移出遊戲">${icon('x')}</button></li>`).join('')
      + '<li class="slot" aria-hidden="true"></li>'.repeat(Math.max(0, MAX_PLAYERS - ps.length));
    if (lpHtml !== lobbyPlayersHtml) { lobbyPlayersHtml = lpHtml; $('lobby-players').innerHTML = lpHtml; }
    UI.fitAll($('lobby-players'));
    const btn = $('start-btn');
    btn.disabled = ps.length === 0;
    const err = $('lobby-error');
    err.hidden = !state.error;
    err.textContent = state.error;

    // 記住大廳設定，下次打開沿用（自選音樂的檔案不會保留，所以不記這個曲風）
    const keep = { ...s };
    if (Songs.isCustom(keep.genre)) keep.genre = (store.json(SETTINGS_KEY) || {}).genre || 'xmas';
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
  let hadMod = false;
  let lobbyPlayersHtml = '';
  let prepKey = '';
  let prepTimer = 0;

  // ---------- 準備中：看得到進度 ----------
  function renderLoading(entering) {
    const L = state.loading;
    const known = !!(L && L.total);
    $('loading-bar').hidden = !known; // 不知道要多久時只有音浪（不確定進度），知道時才顯示進度條
    if (known) {
      const f = L.done / L.total;
      $('loading-fill').style.transform = `scaleX(${f})`;
      $('loading-bar').setAttribute('aria-valuenow', String(Math.round(f * 100)));
      $('loading-count').textContent = `準備進度 ${L.done} / ${L.total}`;
    } else $('loading-count').textContent = '';
  }

  function renderScorebar() {
    const locked = new Set(state.lockedOut);
    let rank = 0;
    $('scorebar').innerHTML = state.players.map((p, i, all) => {
      if (i === 0 || p.score !== all[i - 1].score) rank = i + 1; // 同分同名次（和主持人手機、結算一致）
      const prev = prevScores.get(p.id);
      const bump = prev !== undefined && p.score > prev;
      const tag = !p.connected ? '離線' : ''; // 這題答錯的人只暗掉，不另外寫字
      const cls = [locked.has(p.id) ? 'locked' : '', p.connected ? '' : 'is-off', bump ? 'bump' : ''].join(' ');
      return `<li class="pcap ${cls}" style="--c:${p.color};--d:${-i * 1.3}s"><span class="rank">第 ${rank}</span><span class="name">${esc(p.name)}</span><span class="score">${fmt(p.score)}</span>${tag ? `<span class="tag">${tag}</span>` : ''}</li>`;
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
    $('paused-overlay').hidden = !s.paused;
    // 暫停選單蓋住整個畫面：後面的東西暫時不能被點到或用 Tab、手把移過去
    for (const el of [document.querySelector('.stage-head'), $('scorebar'), document.querySelector('.deck'), $('reveal'), $('buzz-overlay'), $('countdown')]) el.inert = !!s.paused;
    $('invite-key').textContent = keyName(keymap.invite);
    $('judge-yes').innerHTML = `歌名對${kb('yes')}`;
    $('judge-both').innerHTML = `歌名和歌手都對${kb('both')}`;
    $('judge-artist').innerHTML = `只對歌手${kb('artist')}`;
    $('judge-no').innerHTML = `答錯${kb('no')}`;
    $('judge-lock').innerHTML = s.answerLocked ? `${icon('lock')}已鎖定` : `${icon('lock')}鎖定倒數${kb('lock')}`;
    $('judge-lock').disabled = !!s.answerLocked;
    // 時間到：鎖定鍵用不到了，同一個位置換成「超過時間」（玩家真的沒說才按）
    $('judge-lock').hidden = !!s.answerExpired;
    $('judge-late').hidden = !s.answerExpired;
    $('judge-late').innerHTML = `超過時間${kb('lock')}`;

    Viz.run(['countdown', 'playing', 'answering'].includes(s.phase));
    Spot.sync(s);
    $('countdown').hidden = s.phase !== 'countdown' || s.paused || (!!s.introMs && s.phaseEndsAt - now() > 3000); // 開場曲風飛入時還不出倒數
    document.querySelector('.deck').classList.toggle('waiting', s.phase === 'countdown');
    // 搶答、公布答案的面板是玻璃（透明），後面的音浪要藏起來，不然會透到玻璃上面
    document.querySelector('.deck').style.visibility = s.phase === 'reveal' || (s.phase === 'answering' && s.buzzer) ? 'hidden' : '';
    // 公布答案時看面板裡的排行榜，上面的分數列不先爆雷；整條拿掉，面板往上撐滿它的位置（上下留白才平均）
    $('scorebar').style.display = s.phase === 'reveal' ? 'none' : '';

    const msg = $('stage-msg');
    const sub = $('stage-sub');
    if (s.phase === 'countdown') { msg.textContent = '準備…'; sub.textContent = ''; }
    else if (s.phase === 'playing') {
      msg.textContent = ''; // 怎麼搶答玩家手機上就看得到，電視不用再講
      sub.textContent = '';
    } else { msg.textContent = ''; sub.textContent = ''; }

    // 搶答
    const ov = $('buzz-overlay');
    const showBuzz = s.phase === 'answering' && s.buzzer;
    ov.hidden = !showBuzz;
    if (showBuzz) {
      ov.style.setProperty('--c', s.buzzer.color);
      const bn = $('buzz-name'), bt = `${s.buzzer.name}的回答機會`;
      if (bn.textContent !== bt) { bn.textContent = bt; requestAnimationFrame(() => UI.fitText(bn)); }
      const judge = s.settings.mode === 'judge';
      const res = s.lastResult;
      const k = s.heatScale || 1;
      $('buzz-sub').textContent = ''; // 說明文字不寫：怎麼回答、鎖定了沒，畫面本身（倒數圈）看得出來
      $('answer-ring').hidden = !!res;
      $('answer-ring').classList.toggle('locked', !!s.answerLocked);
      if (s.answerLocked) {
        const left = Math.ceil(s.answerLeftMs / 1000);
        $('answer-sec').innerHTML = `${icon('lock')}${left}`;
        $('answer-ring').style.setProperty('--p', (s.answerLeftMs / s.answerMs).toFixed(3));
      }
      // 判定按鈕跟著「主持人按鈕」偏好走：主持人連線時預設收起，在電視上切回顯示也能判定
      const showCtrl = hostCtrl === 'show';
      $('judge-btns').hidden = !judge || !!res || !showCtrl;
      $('judge-wait').hidden = !judge || !!res || !s.hasMod || showCtrl;
      const r = $('buzz-result');
      r.hidden = !res;
      if (res) {
        r.classList.toggle('neutral', res.type === 'artistEarly');
        r.innerHTML = res.type === 'artistEarly' ? '只對歌手 ±0'
          : res.type === 'timeout' ? (res.points ? `超過時間 -${fmt(-res.points)}` : '超過時間') : `答錯 -${fmt(-res.points)}`;
        $('buzz-sub').textContent = '';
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
      // 面板外框：答對的人的玩家色流光（和搶答面板一樣）；沒人答對是一般的框
      rv.classList.toggle('pcap', !!r.winner);
      if (r.winner) rv.style.setProperty('--c', r.winner.color);
      if (r.winner) {
        who.className = 'reveal-who win pcap';
        who.style.setProperty('--c', r.winner.color);
        const what = r.kind === 'both' ? '歌名和歌手都答對' : r.kind === 'title' ? '答對歌名' : r.kind === 'artist' ? '答對歌手' : '回答正確';
        const sp = /[\x20-\x7e]$/.test(r.winner.name) ? ' ' : ''; // 英文名字後面空一格，中文直接接
        who.innerHTML = `<span>${esc(r.winner.name)}${sp}${what} <span class="pts">+${fmt(r.points)}</span></span>`;
      } else {
        who.className = 'reveal-who';
        who.textContent = '無人答對';
      }
      $('next-label').textContent = s.round >= s.totalRounds ? '看排名' : '下一題';
      $('next-key').innerHTML = kb('next');
    }
    $('skip-btn').innerHTML = `${s.phase === 'reveal' ? '下一題' : '跳過這題'}${kb('skip')}`;
    $('pm-skip').innerHTML = $('skip-btn').innerHTML;
    $('pm-invite').innerHTML = `加入遊戲${kb('invite')}`;
    $('resume-btn').innerHTML = `繼續遊戲${kb('pause')}`;
    renderScorebar();
  }

  // ---------- 開場：按下開始遊戲後，選到的曲風字浮到畫面中間給大家看，再飛進左上角的曲風膠囊，落定後才數 3、2、1 ----------
  // 時間由 game.js 的 GENRE_INTRO_MS 決定（第一題的倒數多出 state.introMs）：飛到中間 0.75 秒、停 0.8 秒、飛走 0.7 秒。
  // 字和黑幕是蓋在最上面的獨立元素（載入畫面、遊戲畫面換來換去時不會斷）；膠囊在字飛到之前先藏起來（玻璃才不會先出現）
  const GI = (() => {
    let fly = null, dim = null, out = false, timers = [];
    const reduce = () => document.documentElement.classList.contains('rm') || (motionPref === 'system' && matchMedia('(prefers-reduced-motion: reduce)').matches);
    const textBox = (el) => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect(); };
    const fs = (el) => parseFloat(getComputedStyle(el).fontSize);
    // 讓字的中心落在 (x, y)、縮放 k 倍
    const at = (x, y, k) => `translate(${(x - fly.offsetWidth / 2).toFixed(1)}px, ${(y - fly.offsetHeight / 2).toFixed(1)}px) scale(${k.toFixed(4)})`;
    function clear() {
      timers.forEach(clearTimeout); timers = [];
      if (fly) fly.remove();
      if (dim) dim.remove();
      fly = dim = null; out = false;
      $('genre-chip').hidden = false;
      $('genre-chip').classList.remove('gi-wait');
      $('loading').classList.remove('gi');
    }
    function start(name, src) {
      clear();
      dim = document.createElement('div'); dim.className = 'gi-dim';
      fly = document.createElement('div'); fly.className = 'gi-fly'; fly.setAttribute('aria-hidden', 'true'); fly.textContent = name;
      document.body.append(dim, fly);
      $('genre-chip').hidden = true;
      $('loading').classList.add('gi');
      const to = at(innerWidth / 2, innerHeight / 2, 1);
      fly.style.transform = to;
      if (src && src.getClientRects().length && !reduce()) {
        const b = textBox(src);
        fly.animate([{ transform: at(b.left + b.width / 2, b.top + b.height / 2, fs(src) / fs(fly)) }, { transform: to }], { duration: 750, easing: 'cubic-bezier(0.2, 0.9, 0.3, 1.15)' });
      } else fly.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, easing: 'ease-out' });
    }
    function toChip() {
      if (!fly || out) return;
      out = true;
      const c = $('genre-chip');
      // 膠囊藏著量不到位置：同一格裡先放出來量一下再藏回去（不會被畫出來）
      c.hidden = false; const tf = c.style.transform; c.style.transform = 'none';
      const b = textBox(c), k = fs(c) / fs(fly);
      c.style.transform = tf; c.hidden = true;
      dim.classList.add('off');
      if (reduce()) {
        fly.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 250, fill: 'forwards' });
        c.hidden = false;
        timers.push(setTimeout(clear, 250));
        return;
      }
      const from = fly.style.transform, to = at(b.left + b.width / 2, b.top + b.height / 2, k);
      fly.style.transform = to;
      fly.animate([{ transform: from }, { transform: to }], { duration: 700, easing: 'cubic-bezier(0.5, 0, 0.2, 1)' });
      // 字快到的時候膠囊彈出來接住（玻璃膠囊由 bg.js 的進場彈簧彈出；沒有玻璃時用 CSS）；字落定前膠囊裡的字先透明，不會疊成兩行
      timers.push(setTimeout(() => { c.hidden = false; c.classList.remove('gi-pop'); void c.offsetWidth; c.classList.add('gi-pop', 'gi-wait'); }, 500));
      timers.push(setTimeout(clear, 700));
    }
    return { start, toChip, clear, active: () => !!fly };
  })();

  // ---------- 公布答案的排行榜：答對的人分數往上數，超過別人時有跨越的動態 ----------
  // 超過 0～1 人：衝刺（越爬越快，跨過時被超的人壓扁、閃一下、兩人一起震）
  // 超過 2 人以上：蓄力浮起 → 一跳到位，被超的人一整塊滑下去 → 像石頭一樣重重落下，所有人一起震
  // ---------- 白熱化開場的「目前排名」聚光燈 ----------
  // 倒數一開始：黑幕 → 排行榜（公布答案同款名牌，前五名＋第 6 名漸淡）浮上來 → 1.3 秒時只留和第一名差不到 200 分的人亮著、
  // 其他人變暗，探照燈照向亮的那幾組 → 2.3 秒右邊畫出括號寫 < 200 → 聚光燈段結束前 0.5 秒排行榜淡出，接「白熱化階段」。
  // 進度跟著倒數剩下的時間算（tick(el)），重新整理或晚加入的電視會直接跳到該有的樣子
  const reduceMotion = () => document.documentElement.classList.contains('rm') || (motionPref === 'system' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  // 探照燈：final-fx.js 的同一支（結算冠軍用的），只打燈不噴彩屑。白熱化那題一亮起來就不關，直到結算接手
  const Spot = (() => {
    let on = false, tgt = null;
    const live = ['countdown', 'playing', 'answering', 'reveal', 'loading'];
    return {
      on() { if (on || !window.FinalFX || reduceMotion()) return; on = true; FinalFX.spot('#f6c453', () => tgt); },
      aim(el) { tgt = el; },
      top(v) { document.documentElement.classList.toggle('heat-top', !!v); },
      sync(s) {
        if (s.phase === 'gameover') { on = false; tgt = null; this.top(false); return; } // 結算的揭曉動畫會自己重開探照燈
        if (s.paused) this.top(false); // 暫停選單要蓋在燈上面；繼續後倒數會再把燈拉回黑幕上面
        if (s.heat && live.includes(s.phase)) { if (s.phase !== 'countdown') { this.top(false); tgt = null; this.on(); } return; }
        this.top(false); tgt = null;
        if (on) { on = false; FinalFX.stop(); }
      },
    };
  })();
  const HB = (() => {
    const box = $('heat-board'), ol = $('hb-lb'), brk = $('hb-brk');
    const V = 5;
    let key = '', nl = 0, step = 0;
    function start(s) {
      const ps = s.players || [], gap = s.heatGap || 200, top = ps.length ? ps[0].score : 0;
      const k = s.round + ':' + ps.map((p) => p.id + p.score).join();
      if (k === key) return;
      key = k; step = 0;
      nl = Math.min(V, ps.filter((p) => top - p.score < gap).length);
      const shown = ps.slice(0, ps.length > V ? V + 1 : V);
      let rank = 0;
      ol.innerHTML = shown.map((p, i) => {
        if (i === 0 || p.score !== shown[i - 1].score) rank = i + 1; // 同分同名次
        return `<li class="pcap${i === V ? ' fade' : ''}" style="--c:${p.color};--dl:${i * 0.08}s"${i === V ? ' aria-hidden="true"' : ''}><span class="rank">${rank}</span><span class="name"></span><span class="score">${fmt(p.score)}</span></li>`;
      }).join('');
      [...ol.children].forEach((li, i) => { li.querySelector('.name').textContent = shown[i].name; });
      box.className = 'heat-board'; brk.className = 'hb-brk'; brk.hidden = true;
      box.hidden = false;
    }
    function bracket() {
      const li = [...ol.children], w = ol.getBoundingClientRect(), a = li[0].getBoundingClientRect(), b = li[nl - 1].getBoundingClientRect();
      const em = parseFloat(getComputedStyle(box).fontSize), H = b.bottom - a.top, W = 0.7 * em, r = 0.35 * em;
      const sv = brk.querySelector('svg'), path = brk.querySelector('path');
      sv.setAttribute('width', W); sv.setAttribute('height', H); sv.setAttribute('viewBox', `0 0 ${W} ${H}`);
      path.setAttribute('d', `M0 0 H${W - r} Q${W} 0 ${W} ${r} V${H - r} Q${W} ${H} ${W - r} ${H} H0`);
      path.style.setProperty('--len', path.getTotalLength());
      Object.assign(brk.style, { top: `${a.top - w.top}px`, height: `${H}px` });
      brk.hidden = false;
      requestAnimationFrame(() => brk.classList.add('on'));
    }
    // 照著亮的那幾組：探照燈對準這一塊的中心
    const group = () => {
      const t = box.querySelector('.hb-tgt') || box.appendChild(Object.assign(document.createElement('span'), { className: 'hb-tgt' }));
      const li = [...ol.children], w = box.getBoundingClientRect(), a = li[0].getBoundingClientRect(), b = li[nl - 1].getBoundingClientRect();
      Object.assign(t.style, { position: 'absolute', left: `${a.left - w.left}px`, top: `${a.top - w.top}px`, width: `${a.width}px`, height: `${b.bottom - a.top}px` });
      return t;
    };
    function tick(el, spotMs) {
      if (box.hidden || !ol.children.length) return;
      if (step < 1 && el >= 0) { step = 1; box.classList.add('in'); }
      if (step < 2 && el >= 1300) {
        step = 2;
        box.classList.add('dim');
        [...ol.children].forEach((li, i) => { li.classList.toggle('lit', i < nl); li.classList.toggle('off', i >= nl); });
        Spot.top(true); Spot.aim(group()); Spot.on();
      }
      if (step < 3 && el >= 2300) { step = 3; if (nl) bracket(); }
      if (step < 4 && el >= spotMs - 500) { step = 4; box.classList.add('out'); }
      if (step < 5 && el >= spotMs) { step = 5; box.hidden = true; }
    }
    function stop() { key = ''; step = 0; box.hidden = true; box.className = 'heat-board'; }
    return { start, tick, stop };
  })();

  // 排行榜做成工廠：公布答案用 #lb，遊戲規則動畫（howto.js）用自己的一份
  const mkLB = (box, labelEl) => {
    const ROW = 3.1, GAP = 0.5; // 以 em 計，乘上 --k
    // 只完整顯示前 V 名；第 V+1 名起是往下漸淡的陰影（第 V+1 列只露出上面 FADE 比例，從 55% 淡到 0），一看就知道下面還有人
    const V = 5, FADE = 0.75;
    let rows = [], me = null, raf = 0, timers = [], passes = 0, start = {}, startPlace = {}, finalIdx = {}, k = 1, live = false, last = 0, bumped = [];
    const reduce = () => document.documentElement.classList.contains('rm') || (motionPref === 'system' && matchMedia('(prefers-reduced-motion: reduce)').matches);
    const later = (ms, f) => timers.push(setTimeout(f, ms));
    const remPx = () => parseFloat(getComputedStyle(document.documentElement).fontSize);
    const unit = () => (ROW + GAP) * k * remPx();
    function stop() {
      timers.forEach(clearTimeout); timers = [];
      cancelAnimationFrame(raf); raf = 0; live = false; last = 0;
    }
    // 人多或畫面矮：整個排行榜等比縮小到放得下（不捲動）。超過 V 組時多留一列給漸淡的陰影（被擠出前五的人會在那裡完整停一下）
    function fit() {
      const board = box.parentElement;
      const avail = board.clientHeight - labelEl.offsetHeight - parseFloat(getComputedStyle(board).rowGap || 0);
      const n = Math.max(1, Math.min(V, rows.length));
      const h = n * ROW + (n - 1) * GAP + (rows.length > V ? GAP + ROW + 0.4 : 0);
      k = Math.max(0.45, Math.min(1, avail / (h * remPx())));
      box.style.setProperty('--k', k.toFixed(3));
      box.style.height = `${h}em`;
      box.classList.toggle('has-more', rows.length > V);
      paint();
    }
    function paint() {
      const u = unit(), R = ROW * k * remPx();
      const S = (V - 1) * u + R, E = V * u + FADE * R; // 陰影從第 V 名的底線開始，到第 V+1 列的 FADE 處完全看不見
      for (const r of rows) {
        const jx = r.sh > 0.15 ? (Math.random() * 2 - 1) * r.sh : 0;
        const jy = r.sh > 0.15 ? (Math.random() * 2 - 1) * r.sh * 0.5 : 0;
        const top = r.y * u + jy;
        r.el.style.transform = `translate(${r.x + jx}px, ${top}px) rotate(${jx * 0.15}deg) scale(${r.s * (2 - r.sq)}, ${r.s * r.sq})`;
        // fm＝陰影遮罩的強度：0＝完整顯示（衝上來的人、剛被擠出前五還停著的人），1＝跟著位置漸淡
        const m = r.fm < 0.002 || top + R <= S ? 'none'
          : `linear-gradient(#000 ${S - top}px, rgba(0,0,0,${(1 - 0.45 * r.fm).toFixed(3)}) ${S - top}px, rgba(0,0,0,${(1 - r.fm).toFixed(3)}) ${E - top}px)`;
        if (m !== r.mask) { r.mask = m; r.el.style.webkitMaskImage = m; r.el.style.maskImage = m; }
      }
    }
    function spring(r, key, vkey, target, stiff, damp, dt) {
      r[vkey] += (-stiff * (r[key] - target) - damp * r[vkey]) * dt;
      r[key] += r[vkey] * dt;
    }
    function tick(t) {
      const frame = Math.min(0.1, (t - (last || t)) / 1000); last = t;
      // 固定小步長積分：重壓落地的彈簧很硬，一幀 33ms 直接算會發散（名牌飛出畫面消失），
      // 電視、慢的電腦掉幀時最明顯。切成 1/240 秒一步，幀率多少都穩定
      const n = Math.max(1, Math.ceil(frame * 240));
      for (let i = 0; i < n; i++) step(frame / n);
      paint();
      if (live) raf = requestAnimationFrame(tick);
    }
    function step(dt) {
      for (const r of rows) {
        spring(r, 'y', 'vy', r.ty, r.soft ? 200 : 170, r.soft ? 15 : 17, dt);
        // 落地後（heavy）：臨界阻尼，像石頭壓下去，不回彈
        if (r.heavy) { spring(r, 's', 'vs', r.ts, 1600, 80, dt); spring(r, 'sq', 'vsq', 1, 400, 40, dt); if (!r.soft) spring(r, 'y', 'vy', r.ty, 1600, 80, dt); }
        else { spring(r, 's', 'vs', r.ts, 260, 14, dt); spring(r, 'sq', 'vsq', 1, 420, 9, dt); }
        spring(r, 'x', 'vx', r.tx, 200, 18, dt);
        r.sh *= Math.pow(r.heavy ? 0.00002 : 0.0009, dt);
        r.fm += (r.fmT - r.fm) * Math.min(1, dt * 3.2);
      }
    }
    function flipRank(r, i) {
      const pos = r.el.querySelector('.rank');
      pos.textContent = place(r);
      if (!reduce() && i <= V) pos.animate([{ transform: 'rotateX(90deg)' }, { transform: 'none' }], { duration: 300, easing: 'cubic-bezier(0.22,1,0.36,1)' });
      r.rank = i;
      relabel();
    }
    // 從陰影裡往上爬的人，還沒進前五之前停在第 V+1 列（不會掉回陰影裡）
    function setRank(r, i) { flipRank(r, i); r.ty = r === me ? Math.min(i, V) : i; }
    const order = () => [...rows].sort((p, q) => q.shown - p.shown || finalIdx[p.id] - finalIdx[q.id]);
    const showScore = (r) => { r.el.querySelector('.score').textContent = fmt(Math.round(r.shown)); };
    function mark(r, n) {
      const mv = r.el.querySelector('.moved');
      const up = n > 0;
      mv.className = `moved ${up ? 'rise' : 'fall'} on`;
      mv.innerHTML = `${icon(up ? 'up' : 'down')}${Math.abs(n)}`;
      mv.setAttribute('aria-label', `${up ? '上升' : '下降'} ${Math.abs(n)} 名`);
    }
    // 顯示的名次＝同分同名次（r.rank 只是排在第幾列）；升降幾名也用顯示的名次算
    const place = (r) => 1 + rows.filter((q) => q.shown > r.shown).length;
    const relabel = () => rows.forEach((r) => { const el = r.el.querySelector('.rank'), t = String(place(r)); if (el.textContent !== t) el.textContent = t; });
    const markAll = () => rows.forEach((r) => { const d = startPlace[r.id] - place(r); if (d) mark(r, d); });
    // 被擠出前五：先完整停在第 V+1 名（看得到 ↓1），finish 之後才慢慢沉進陰影
    function bump(r) {
      if (bumped.includes(r)) return;
      bumped.push(r); r.fm = 0; r.fmT = 0; r.el.classList.add('bumped');
    }
    // 被超過：壓扁、閃一下、震；超越者也一起震（超越越多名越大）
    function passed(r) {
      passes++;
      const amp = 2 + passes * 3;
      r.vsq -= 3.6; r.sh = Math.max(r.sh, amp); me.sh = Math.max(me.sh, amp);
      r.el.animate([{ filter: 'brightness(1.6)' }, { filter: 'none' }], { duration: 350, easing: 'ease-out' });
    }
    function dash() {
      const t0 = performance.now(), dur = 1500, from = me.score, gain = me.final - me.score;
      const step = (now) => {
        if (!live) return;
        const t = Math.min(1, (now - t0) / dur);
        me.shown = from + gain * (t * t * (1.6 - 0.6 * t));
        showScore(me);
        order().forEach((r, i) => {
          if (r.rank === i) return;
          const down = r !== me && i > r.rank;
          setRank(r, i);
          // 只有原本看得到（前五）的人被超過時才有壓扁、震動；陰影裡的人安靜換位置
          if (down && start[r.id] < V) { passed(r); me.vy -= 4.5; me.vsq += 2.2; if (i >= V) bump(r); }
        });
        if (t < 1) return requestAnimationFrame(step);
        me.shown = me.final; showScore(me); relabel();
        me.ts = 1; me.tx = 0; me.vsq += 2.4; me.sh = Math.max(me.sh, 2 + passes * 3.5);
        finish();
      };
      requestAnimationFrame(step);
    }
    function leap() {
      const t0 = performance.now(), dur = 1100, from = me.score, gain = me.final - me.score;
      me.el.classList.add('high');
      const step = (now) => {
        if (!live) return;
        const t = Math.min(1, (now - t0) / dur);
        me.shown = from + gain * (1 - Math.pow(1 - t, 2));
        showScore(me);
        // 蓄力：越抖越大、越浮越高，落地才壓得重
        me.sh = Math.max(me.sh, 0.5 + t * 2.5); me.ts = 1.06 + t * 0.1;
        if (t < 1) return requestAnimationFrame(step);
        me.shown = me.final; showScore(me); relabel();
        const o = order();
        setRank(me, o.indexOf(me)); me.vy -= 3;
        // 被超越的人當成一整塊：同一刻一起滑下去，衝過頭再退回；原本的第 V 名被擠到第 V+1 名，先完整停著
        const hit = o.filter((r) => r !== me && o.indexOf(r) !== r.rank);
        passes = hit.filter((r) => start[r.id] < V).length;
        later(90, () => hit.forEach((r) => { const i = o.indexOf(r); r.soft = true; if (start[r.id] < V && i >= V) bump(r); setRank(r, i); }));
        later(700, land);
      };
      requestAnimationFrame(step);
    }
    function land() {
      me.el.classList.remove('high');
      me.heavy = true; me.ts = 1; me.tx = 0; me.sq = 0.88; me.vsq = 0; me.vs = 0; me.sh = 3 + passes * 4;
      for (const r of rows) if (r !== me && r.rank <= V) { r.heavy = true; r.sh = 1.5 + passes * 1.5; }
      finish();
    }
    // 加了分但還在前五之外：在第 V+1 列數完分、翻成新名次，停一下再沉回陰影
    function stay() {
      const t0 = performance.now(), dur = 900, from = me.score, gain = me.final - me.score;
      const step = (now) => {
        if (!live) return;
        const t = Math.min(1, (now - t0) / dur);
        me.shown = from + gain * (1 - Math.pow(1 - t, 2));
        showScore(me);
        if (t < 1) return requestAnimationFrame(step);
        me.shown = me.final; showScore(me); relabel();
        order().forEach((r, i) => { if (r.rank === i) return; if (r === me) flipRank(r, i); else setRank(r, i); });
        me.vsq += 2;
        later(500, () => { const g = me.el.querySelector('.gain'); g.classList.remove('on'); g.hidden = true; markAll(); });
        later(1900, () => { me.tx = 0; me.ts = 1; me.el.classList.remove('up'); me.ty = me.rank; me.fmT = 1; });
        later(3600, () => { live = false; });
      };
      requestAnimationFrame(step);
    }
    function finish() {
      later(700, () => {
        const g = me.el.querySelector('.gain');
        g.classList.remove('on'); g.hidden = true;
        markAll();
        me.el.classList.remove('up');
      });
      // 被擠出前五的人停 1.6 秒後沉進陰影
      later(2300, () => bumped.forEach((r) => { r.fmT = 1; r.heavy = false; r.soft = false; r.ty = r.rank; r.el.classList.remove('bumped'); }));
      later(bumped.length || rows.length > V ? 4200 : 2200, () => { live = false; });
    }
    // before：這題之前的分數（id → 分數，依當時名次排好）；s：公布答案的狀態
    function show(s, before) {
      stop();
      const players = s.players;
      finalIdx = Object.fromEntries(players.map((p, i) => [p.id, i]));
      const w = s.reveal && s.reveal.winner;
      const known = players.every((p) => before.has(p.id));
      const startOrder = known ? [...before.keys()].filter((id) => id in finalIdx) : players.map((p) => p.id);
      const byId = new Map(players.map((p) => [p.id, p]));
      const gainOf = (id) => byId.get(id).score - (known ? before.get(id) : byId.get(id).score);
      const animate = known && w && byId.has(w.id) && gainOf(w.id) > 0 && players.every((p) => p.id === w.id || gainOf(p.id) === 0);
      box.innerHTML = '';
      bumped = [];
      rows = startOrder.map((id, i) => {
        const p = byId.get(id);
        const was = animate ? before.get(id) : p.score;
        const li = document.createElement('li');
        li.className = 'pcap';
        li.style.setProperty('--c', p.color);
        li.style.setProperty('--d', `${-i * 1.3}s`);
        if (!p.connected) li.classList.add('is-off');
        const gain = animate && id === w.id ? `<span class="gain">+${fmt(p.score - was)}</span>` : '';
        li.innerHTML = `<span class="rank">${i + 1}</span><span class="name"></span>${gain}<span class="moved"></span><span class="score">${fmt(was)}</span>`;
        li.querySelector('.name').textContent = p.name;
        box.appendChild(li);
        return { id, el: li, score: was, final: p.score, shown: was, y: i, vy: 0, ty: i, s: 1, vs: 0, ts: 1, sq: 1, vsq: 0, x: 0, vx: 0, tx: 0, rank: i, sh: 0, fm: 1, fmT: 1, mask: '' };
      });
      start = Object.fromEntries(rows.map((r) => [r.id, r.rank]));
      relabel();
      startPlace = Object.fromEntries(rows.map((r) => [r.id, place(r)]));
      me = animate ? rows.find((r) => r.id === w.id) : null;
      passes = 0;
      fit();
      if (!me || reduce()) {
        // 沒有人加分、或減少動態：直接放到最後的名次
        if (me) { me.shown = me.final; showScore(me); me.el.querySelector('.gain').hidden = true; }
        order().forEach((r, i) => { r.rank = i; r.y = r.ty = i; });
        relabel(); markAll(); paint();
        return;
      }
      live = true;
      raf = requestAnimationFrame(tick);
      const from = start[me.id], to = finalIdx[me.id];
      // 這題會超過幾個看得到的人：原本在前五、在他前面、最後落到他後面的人
      const passCount = rows.filter((r) => r !== me && start[r.id] < Math.min(from, V) && finalIdx[r.id] > to).length;
      // 從陰影裡加分：先浮到第 V+1 列、完整顯示，左邊還是舊名次
      if (from >= V) later(450, () => { me.y = V + 0.4; me.ty = V; me.s = 0.92; me.fmT = 0; me.el.classList.add('up'); });
      later(from >= V ? 1150 : 500, () => { me.el.querySelector('.gain').classList.add('on'); me.el.classList.add('up'); me.ts = 1.05; me.tx = -6; });
      later(from >= V ? 1550 : 900, to >= V ? stay : passCount >= 2 ? leap : dash);
    }
    if (window.ResizeObserver) new ResizeObserver(() => { if (rows.length) fit(); }).observe(box.parentElement);
    return { show, stop, has: () => rows.length > 0 };
  };
  const LB = mkLB($('lb'), $('lb-label'));
  window.makeLB = mkLB;
  let lbBefore = new Map();
  let lbScoreKey = '';

  // ---------- 結算：從最後一名往上揭曉，冠軍最隆重 ----------
  // 每個名次先是虛線空位；第 4 名以後一個個滑進來、分數往上數；第 3 名掉下來果凍彈；第 2 名放大砸下、名單小震；
  // 冠軍的空位金框心跳一下，接著砸下：白光一閃、全畫面震、探照燈、黃金皇冠掉在名次上、彩屑、「恭喜 X！」一字一字跳出。
  // 「再玩一局」等冠軍出來後才出現。減少動態效果時直接顯示結果（皇冠靜止）
  const FO = (() => {
    let timers = [], key = '', running = false, crownEls = [];
    const later = (ms, f) => timers.push(setTimeout(f, ms));
    const reduce = () => document.documentElement.classList.contains('rm') || (motionPref === 'system' && matchMedia('(prefers-reduced-motion: reduce)').matches);
    function count(el, to, ms) {
      const t0 = performance.now();
      const f = (now) => {
        if (!el.isConnected) return;
        const t = Math.min(1, (now - t0) / ms);
        el.textContent = `${fmt(Math.round(to * (1 - Math.pow(1 - t, 3))))} 分`;
        if (t < 1) requestAnimationFrame(f);
      };
      requestAnimationFrame(f);
    }
    // 皇冠放在 body 上（名單會捲動、畫面會震，放在裡面會被切掉），位置跟著冠軍那一列
    function placeCrowns() {
      const rows = [...$('final-list').querySelectorAll('li.is-champ')];
      crownEls.forEach((c, i) => {
        const r = rows[i] && rows[i].getBoundingClientRect();
        if (!r) return;
        c.style.left = `${r.left}px`; c.style.top = `${r.top}px`;
      });
    }
    function clear() {
      timers.forEach(clearTimeout); timers = [];
      running = false;
      $('fo-skip').hidden = true;
      FinalFX.stop();
      crownEls.forEach((c) => c.remove()); crownEls = [];
      $('gameover').classList.remove('fo-run', 'fo-go1', 'fo-sh2');
      document.documentElement.classList.remove('fo-on');
    }
    // 跳過動畫（電視按鈕、S／Enter、主持人手機）：還沒出來的名次、分數、皇冠、標題一次到位；探照燈和彩屑照常
    function skip() {
      if (!running) return;
      timers.forEach(clearTimeout); timers = [];
      const ps = state.players, lis = [...$('final-list').children];
      lis.forEach((li, i) => {
        li.classList.remove('fo-hold', 'fo-wait', 'fo-in', 'fo-in1', 'fo-in2', 'fo-in3');
        if (ps[i]) li.querySelector('.score').textContent = `${fmt(ps[i].score)} 分`;
      });
      crownEls.forEach((c) => { c.classList.remove('drop'); c.classList.add('on'); });
      $('gameover').classList.remove('fo-sh2', 'fo-go1');
      FinalFX.champ();
      done();
    }
    function done() {
      running = false;
      setTimeout(() => socket.emit('host:fx', false), 0); // 不在 render 裡面直接改遊戲狀態（會重入 render）
      $('fo-skip').hidden = true;
      $('gameover').classList.remove('fo-run');
      document.documentElement.classList.remove('fo-on');
      // 字跳出來時放大過，中途若重新量過字級（字型載入、視窗改變）會被量小，結束後再量一次
      UI.fitText($('final-title'));
      if (state.phase === 'gameover') $('again-btn').focus({ preventScroll: true });
    }
    function render(entering) {
      const ps = state.players;
      // 只比分數：同分同名次；最高分不只一人就是平手
      const rank = (p) => 1 + ps.filter((q) => q.score > p.score).length;
      const k = ps.map((p) => `${p.id}:${p.score}:${p.name}:${p.color}`).join(',');
      if (!entering && k === key) {
        ps.forEach((p, i) => { const li = $('final-list').children[i]; if (li) li.classList.toggle('is-off', !p.connected); });
        return;
      }
      // 揭曉動畫播到一半分數變了（主持人調分）：直接換成結果，也要告訴遊戲動畫結束了，主持人手機才不會卡在「跳過動畫」
      if (running) setTimeout(() => socket.emit('host:fx', false), 0);
      clear();
      key = k;
      const tops = ps.filter((p) => rank(p) === 1);
      const title = $('final-title');
      const name = tops.length > 1 ? `${tops.map((p) => p.name).join('、')} 平手` : (tops[0] ? tops[0].name : '');
      // 標題一個字一個 span，冠軍出來時一字一字跳出
      const chars = (t, from) => [...t].map((c, i) => `<span class="ch" style="--i:${from + i}">${c === ' ' ? '&nbsp;' : esc(c)}</span>`).join('');
      title.innerHTML = `${chars('恭喜 ', 0)}<span id="champion">${chars(name, 3)}</span>${chars('！', 3 + [...name].length)}`;
      title.setAttribute('aria-label', `恭喜 ${name}！`);
      const list = $('final-list');
      list.innerHTML = ps.map((p, i) => `
        <li class="pcap${rank(p) === 1 ? ' is-champ' : ''}${p.connected ? '' : ' is-off'}" style="--c:${p.color};--d:${-i * 1.3}s">
          <span class="pos">${rank(p)}</span><span class="name fit">${esc(p.name)}</span><span class="score">${fmt(p.score)} 分</span>
        </li>`).join('');
      const lis = [...list.children];
      const still = !entering || reduce();
      crownEls = lis.filter((li) => li.classList.contains('is-champ')).map(() => {
        const c = document.createElement('div'); c.className = 'fo-crown'; c.setAttribute('aria-hidden', 'true');
        if (still) c.classList.add('on');
        document.body.appendChild(c); return c;
      });
      requestAnimationFrame(() => {
        UI.fitAll($('gameover'));
        // 名單放得下就不要捲軸（才不會切掉砸下來時放大的那一列）
        list.classList.toggle('fo-scroll', list.scrollHeight > list.clientHeight + 1);
        placeCrowns();
        FinalFX.crowns(crownEls, still);
      });
      if (still) { $('gameover').classList.add('fo-static'); return; }
      $('gameover').classList.remove('fo-static');
      $('gameover').classList.add('fo-run');
      document.documentElement.classList.add('fo-on');
      running = true;
      $('fo-skip').innerHTML = `跳過動畫${kb('skip')}`;
      $('fo-skip').hidden = false;
      setTimeout(() => { if (running) socket.emit('host:fx', true); }, 0);
      requestAnimationFrame(() => $('fo-skip').focus({ preventScroll: true }));
      lis.forEach((li) => { li.classList.add('fo-hold'); li.querySelector('.score').textContent = '0 分'; });
      const champ = tops[0] || ps[0];
      FinalFX.start(champ ? champ.color : '', () => list.querySelector('li.is-champ'));
      let t = 500;
      const rest = ps.map((p, i) => i).filter((i) => rank(ps[i]) > 1).reverse();
      for (const i of rest) {
        const r = rank(ps[i]), li = lis[i];
        const cls = r === 2 ? 'fo-in2' : r === 3 ? 'fo-in3' : 'fo-in';
        if (r <= 3) t += 250;
        later(t, () => {
          li.classList.remove('fo-hold'); li.classList.add(cls);
          if (r === 2) { $('gameover').classList.remove('fo-sh2'); void $('gameover').offsetWidth; $('gameover').classList.add('fo-sh2'); }
          count(li.querySelector('.score'), ps[i].score, r <= 3 ? 600 : 500);
        });
        t += r <= 3 ? 650 : (ps.length > 6 ? 260 : 420);
      }
      const champs = lis.filter((li) => li.classList.contains('is-champ'));
      t += 250;
      later(t, () => champs.forEach((li) => li.classList.add('fo-wait')));
      t += 1300;
      later(t, () => {
        champs.forEach((li) => { li.classList.remove('fo-hold', 'fo-wait'); li.classList.add('fo-in1'); count(li.querySelector('.score'), ps[lis.indexOf(li)].score, 900); });
        crownEls.forEach((c) => c.classList.add('drop'));
        $('gameover').classList.add('fo-go1');
        FinalFX.champ();
        sfx.correct();
      });
      later(t + Math.max(2000, 1500 + 70 * [...name].length), done);
    }
    window.addEventListener('resize', () => { if (crownEls.length) { placeCrowns(); FinalFX.redraw(); } });
    if (window.ResizeObserver) new ResizeObserver(() => { if (crownEls.length) placeCrowns(); }).observe($('final-list'));
    return { render, clear, skip, running: () => running };
  })();

  function renderGameover(entering) { FO.render(entering); }

  function render(old) {
    const s = state;
    const phase = s.phase;
    // 主持人連上就收起電視上的主持人按鈕，離線就放回來（只在連線狀態改變時動，中間可以手動切換）
    if (!!s.hasMod !== ctrlModSeen) {
      ctrlModSeen = !!s.hasMod;
      syncInviteWho();
      hostCtrl = ctrlModSeen ? 'hide' : 'show';
      applyHostCtrl();
    }

    // 開場曲風飛入：進入載入畫面的那一刻（大廳還在畫面上，量得到選到的曲風方塊）開始；離開倒數、暫停或沒有開場時間就直接收掉
    if (phase === 'loading' && prevPhase !== 'loading') {
      GI.start(genreOf(s.settings.genre).name, prevPhase === 'lobby' ? (document.querySelector('#genres .genre[aria-pressed="true"] .genre-name') || $('mine-btn')) : null);
    } else if (GI.active() && !(phase === 'loading' || (phase === 'countdown' && s.introMs && !s.paused))) GI.clear();
    LoadViz.run(phase === 'loading');
    if (phase !== 'gameover' && prevPhase === 'gameover') FO.clear();
    if (phase === 'gameover' && old && (s.fxSkip || 0) !== (old.fxSkip || 0)) FO.skip();
    if (phase === 'lobby') { showScreen('lobby'); renderLobby(); }
    else if (phase === 'loading') { showScreen('loading'); renderLoading(prevPhase !== 'loading'); }
    else if (phase === 'gameover') { showScreen('gameover'); renderGameover(prevPhase !== 'gameover'); }
    else { showScreen('stage'); renderStage(); }

    // 排行榜：剛進入公布答案時，從這題之前的分數動到現在；其他時候記下「這題之前」的分數
    if (phase === 'reveal') {
      const sk = s.players.map((p) => `${p.id}:${p.score}`).join(',');
      if (prevPhase !== 'reveal' || !LB.has()) LB.show(s, prevPhase && prevPhase !== 'reveal' ? lbBefore : new Map());
      else if (sk !== lbScoreKey) LB.show(s, new Map()); // 主持人改判或調整分數：直接換成新的名次
      lbScoreKey = sk;
    } else {
      LB.stop();
      lbBefore = new Map(s.players.map((p) => [p.id, p.score]));
    }

    if (phase !== prevPhase) {
      if (phase === 'answering') sfx.buzz();
      if (phase === 'reveal' && s.reveal && s.reveal.winner) sfx.correct();
    }
    const lr = s.lastResult;
    const lrKey = lr ? `${s.round}-${lr.playerId}-${lr.type}` : '';
    if (lr && lrKey !== prevLastResultKey && lr.type !== 'correct' && lr.type !== 'artistEarly') sfx.wrong();
    prevLastResultKey = lrKey;

    // 通知不會自己計時消失；但它說的事情過去了（遊戲狀態改變）就收起來，不留過時的訊息
    if (s.message && (!old || old.message !== s.message)) notify(s.message);
    else if (!s.message && old && old.message) $('notice').hidden = true;

    // 焦點跟著畫面走，鍵盤和手把不會迷路
    const was = old || {};
    if (s.paused && !was.paused) $('resume-btn').focus({ preventScroll: true });
    else if (!s.paused && was.paused && phase !== 'lobby' && hostCtrl === 'show') $('pause-btn').focus({ preventScroll: true });
    else if (phase === 'reveal' && was.phase !== 'reveal' && hostCtrl === 'show') $('next-btn').focus({ preventScroll: true });
    else if (phase === 'gameover' && was.phase !== 'gameover' && !FO.running()) $('again-btn').focus({ preventScroll: true });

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
  let lastAwSec = '';
  // 彈一下：有玻璃時讓玻璃一起彈（CSS 的縮放移不動玻璃），沒有玻璃時用 CSS
  function beat(el) {
    if (window.GlassFX && el.classList.contains('lg')) GlassFX.pulse(el);
    else { el.classList.remove('beat'); void el.offsetWidth; el.classList.add('beat'); }
  }
  function startTicker() {
    cancelAnimationFrame(rafId);
    const loop = () => {
      if (!state) return;
      const s = state;
      const t = now();
      const cd = $('countdown');
      if (s.phase === 'countdown' && !s.paused) {
        const left = s.phaseEndsAt - t;
        // 第一題的開場：曲風字還在中間或正飛向膠囊，倒數的黑幕和數字先不出來；最後 0.7 秒飛進膠囊
        const intro = !!s.introMs && left > 3000;
        if (cd.hidden !== intro) cd.hidden = intro;
        if (s.introMs && left <= 3700) GI.toChip();
        if (intro) { lastCount = -1; if (cd.innerHTML) cd.innerHTML = ''; }
        else if (s.heat) {
          // 白熱化階段：先秀排行榜聚光燈（HB），再出「白熱化階段」，0.9 秒後「最後一題最高 300 分」，再 0.9 秒才數 3、2、1。
          // 數字的位置一開始就留好（看不見的 3），字不會跟著往上跳。黑幕是獨立的 #heat-scrim，探照燈夾在黑幕和字中間
          const el = s.heatIntroMs + 3000 - left, spot = s.heatSpotMs || 0;
          if (!cd.classList.contains('heat')) { cd.classList.add('heat'); cd.innerHTML = ''; lastCount = -1; }
          $('heat-scrim').hidden = false;
          HB.start(s); HB.tick(el, spot);
          if (el >= spot && !cd.firstChild) {
            cd.innerHTML = `<p class="cd-t">白熱化階段</p><p class="cd-s">最後一題最高 <b>${fmt(s.heatMax)}</b> 分</p><p class="cd-n"><span class="ph" aria-hidden="true">3</span></p>`;
            Spot.top(true); Spot.aim(cd.querySelector('.cd-t')); Spot.on();
          }
          cd.classList.toggle('s-on', el - spot >= 900);
          if (left <= 3000) {
            const n = Math.max(1, Math.ceil(left / 1000));
            if (n !== lastCount && cd.querySelector('.cd-n')) { lastCount = n; cd.querySelector('.cd-n').innerHTML = `<span>${n}</span>`; sfx.tick(); }
          }
        } else {
          if (cd.classList.contains('heat')) { cd.classList.remove('heat', 's-on'); lastCount = -1; }
          if (!$('heat-scrim').hidden) { $('heat-scrim').hidden = true; HB.stop(); }
          const n = Math.max(1, Math.ceil(left / 1000));
          if (n !== lastCount) { lastCount = n; cd.innerHTML = `<span>${n}</span>`; sfx.tick(); }
        }
      } else {
        lastCount = -1;
        if (cd.classList.contains('heat')) { cd.classList.remove('heat', 's-on'); cd.innerHTML = ''; }
        if (!$('heat-scrim').hidden) { $('heat-scrim').hidden = true; HB.stop(); }
      }

      let played = s.playedMs;
      if (s.phase === 'playing' && !s.paused) played += t - s.serverNow;
      // 左上的讀秒圓形：只在播放中出現，最後 5 秒數字變紅、每秒彈一下
      const side = $('stage-side');
      const showSide = s.phase === 'playing';
      if (side.hidden === showSide) side.hidden = !showSide;
      // 圓形和直寫提示的下緣對齊音浪的基準線（音浪柱子的底，canvas 高度 70% 處）
      if (showSide) {
        const v = $('viz').getBoundingClientRect(), m = side.parentElement.getBoundingClientRect();
        const base = `${Math.round(v.top + v.height * 0.7 - m.top)}px`;
        if (side.style.getPropertyValue('--side-base') !== base) side.style.setProperty('--side-base', base);
      }
      const clipLeft = Math.max(0, s.clipMs - played);
      const sec = String(Math.ceil(clipLeft / 1000));
      const clock = $('clock');
      if ($('clock-sec').textContent !== sec) {
        $('clock-sec').textContent = sec;
        if (showSide && !s.paused && clipLeft > 0 && clipLeft <= 5000) beat(clock);
      }
      clock.classList.toggle('hot', clipLeft <= 5000);

      // 提示：播放超過一半時顯示歌手
      const showHint = !!s.hintArtist && ['playing', 'answering'].includes(s.phase) && played >= s.clipMs / 2;
      if (showHint !== lastHintShown) {
        lastHintShown = showHint;
        $('hint').hidden = !showHint;
        $('hint').textContent = showHint ? `${s.hintArtist}${/[\x20-\x7e]$/.test(s.hintArtist) ? ' ' : ''}的歌` : '';
      }

      // 最後 5 秒開放只猜歌手（口頭回答）：播放中顯示提示和倒數小圈
      const awLeft = s.clipMs - played;
      const showAw = !!s.artistWindowMs && s.phase === 'playing' && !s.paused && awLeft <= s.artistWindowMs && awLeft > 0;
      const aw = $('artist-window');
      if (aw.hidden === showAw) { aw.hidden = !showAw; if (showAw) beat(aw); }
      else if (showAw && $('clock-sec').textContent !== lastAwSec) beat(aw); // 和圓形同一拍
      lastAwSec = $('clock-sec').textContent;

      if (s.phase === 'answering' && s.answerDeadline && !s.answerLocked && !s.paused) {
        const left = Math.max(0, s.answerDeadline - t);
        $('answer-sec').textContent = Math.ceil(left / 1000);
        $('answer-ring').style.setProperty('--p', (left / s.answerMs).toFixed(3));
      }
      if (s.phase === 'reveal') {
        $('next-sec').textContent = s.phaseEndsAt && !s.paused ? ` · ${Math.max(0, Math.ceil((s.phaseEndsAt - t) / 1000))} 秒` : '';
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
