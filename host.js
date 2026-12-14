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
  };
  let sfxOn = store.get('gsp-sfx', '1') === '1';
  let volume = Number(store.get('gsp-volume', '1'));
  let textScale = store.get('gsp-ts', '1');

  function applyTextScale() {
    document.documentElement.style.setProperty('--ts', textScale);
    $('text-size').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === textScale)));
  }
  $('text-size').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    textScale = b.dataset.v;
    store.set('gsp-ts', textScale);
    applyTextScale();
  });
  applyTextScale();

  function applySound() {
    audio.volume = Math.max(0, Math.min(1, volume));
    $('volume').value = String(volume);
    $('volume').setAttribute('aria-valuetext', `${Math.round(volume * 100)}%`);
    $('sfx-btn').setAttribute('aria-pressed', String(sfxOn));
    $('sfx-btn').textContent = sfxOn ? '音效：開' : '音效：關';
  }
  $('volume').addEventListener('input', (e) => { volume = Number(e.target.value); store.set('gsp-volume', String(volume)); applySound(); });
  $('sfx-btn').addEventListener('click', () => { sfxOn = !sfxOn; store.set('gsp-sfx', sfxOn ? '1' : '0'); applySound(); });
  applySound();

  // ---------- 音效（一定搭配畫面上的文字與手機震動） ----------
  let actx = null;
  function ensureCtx() {
    if (!actx) {
      const C = window.AudioContext || window.webkitAudioContext;
      if (C) actx = new C();
    }
    if (actx && actx.state === 'suspended') actx.resume();
  }
  function tone(freqs, dur = 0.12, type = 'square', vol = 0.12) {
    if (!actx || !sfxOn) return;
    let t = actx.currentTime;
    for (const f of freqs) {
      const o = actx.createOscillator();
      const g = actx.createGain();
      o.type = type; o.frequency.value = f;
      g.gain.setValueAtTime(vol * Math.max(0.2, volume), t);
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

  function togglePause() {
    if (!state) return;
    socket.emit(state.paused ? 'host:resume' : 'host:pause');
  }

  // 鍵盤快捷鍵：焦點在按鈕或輸入框時不攔截，避免蓋掉系統與瀏覽器的按鍵行為
  document.addEventListener('keydown', (e) => {
    if (!state || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target.closest && e.target.closest('button, input, select, textarea, a')) return;
    const k = e.key.toLowerCase();
    if (state.phase === 'answering' && state.settings.mode === 'judge' && !state.lastResult) {
      if (k === 'y') socket.emit('host:judge', true);
      if (k === 'n') socket.emit('host:judge', false);
    }
    if (k === 'p' && ['countdown', 'playing', 'reveal'].includes(state.phase)) togglePause();
    if (k === 's' && ['countdown', 'playing', 'answering', 'reveal'].includes(state.phase)) socket.emit('host:skip');
    if ((k === 'enter' || k === ' ') && state.phase === 'reveal') { e.preventDefault(); socket.emit('host:skip'); }
  });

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
      if (t > 6) audio.volume = Math.max(0, volume * (1 - (t - 6) / 3));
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

    const canPause = ['countdown', 'playing', 'reveal'].includes(s.phase);
    $('pause-btn').disabled = !canPause && !s.paused;
    $('pause-btn').textContent = s.paused ? '繼續' : '暫停';
    $('paused-overlay').hidden = !s.paused;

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
    }
    $('skip-btn').textContent = s.phase === 'reveal' ? '下一題' : '跳過這題';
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
    if (phase === 'lobby') { showScreen('lobby'); renderLobby(); }
    else if (phase === 'loading') showScreen('loading');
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

    if (s.message && (!old || old.message !== s.message)) notify(s.message);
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

  startPeer();
  engine.host('refresh');
})();
