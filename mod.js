// 主持人手機：設定遊戲、在音樂播的時候就看到答案、判定對錯、控制流程
(() => {
  const $ = (id) => document.getElementById(id);
  const { store, esc, fmt, icon } = UI;
  // 標題在「，」和空格處分段，每段不拆開：不會出現「秒」「答對」單獨掉到下一行
  // （名字和後面的話之間也可以換行）
  const nb = (x) => `<span class="nb">${esc(x)}</span>`;
  const phrase = (t) => String(t).split(/(?<=，)/).map((p, i) => {
    const k = i === 0 ? p.indexOf(' ') : -1;
    return k > 0 ? `${nb(p.slice(0, k))} ${nb(p.slice(k + 1))}` : nb(p);
  }).join('');
  UI.bindAppearance();

  const params = UI.params;
  const room = UI.cleanCode(params.get('room'));
  const key = String(params.get('key') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
  let myId = store.get('gsp-mod-id', '');
  if (!myId) { myId = 'm' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36); store.set('gsp-mod-id', myId); }

  let state = null;
  let accepted = false; // 大螢幕認得這組主持人連結
  let clockOffset = 0;
  let prevPhase = '';
  let concealed = store.get('gsp-mod-hide', '0') === '1';

  const canVibrate = typeof navigator.vibrate === 'function';
  const buzzFeel = () => { if (canVibrate) { try { navigator.vibrate([40, 30, 40]); } catch (e) { /* */ } } };

  function show(view) {
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === view));
  }
  // 連線畫面：大字狀態＋一行灰字（分段的地方用陣列，每段不拆開換行）
  function connectState(title, sub = [], retry = false) {
    show('v-connect');
    $('actions').hidden = true;
    $('c-title').textContent = title;
    $('c-sub').innerHTML = sub.map((t) => `<span class="nb">${esc(t)}</span>`).join('');
    $('c-sub').hidden = !sub.length;
    $('c-retry').hidden = !retry;
  }
  const RESCAN = ['要再主持', '請掃描大螢幕上的主持人 QR Code'];

  // ---------- 連線 ----------
  const net = UI.client({
    room: () => room,
    onOpen: () => net.send({ t: 'modJoin', key, id: myId }),
    onData,
    onOffline: (off) => { $('offline').hidden = !off || !accepted; },
    onUnavailable: () => {
      if (accepted) return false; // 大螢幕可能只是重新整理，繼續重連
      connectState('找不到大螢幕', ['確認大螢幕的畫面還開著'], true);
      return true;
    },
  });
  $('c-retry').addEventListener('click', () => {
    connectState('連線中…');
    net.connect();
  });

  function onData(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.t === 'modResult') {
      if (msg.ok) { accepted = true; if (state) render(); return; }
      net.stop();
      connectState('連結已失效', ['在大螢幕按「主持人連結」', '再掃描一次']);
    } else if (msg.t === 'mod') {
      clockOffset = msg.s.serverNow - Date.now();
      state = msg.s;
      if (accepted) render();
    } else if (msg.t === 'kicked') {
      accepted = false;
      net.stop();
      const m = msg.msg || '';
      if (m.includes('新的主持人連結')) connectState('連結已更新', ['請掃描大螢幕上新的主持人 QR Code']);
      else if (m.includes('另一支手機')) connectState('已經不是主持人', ['另一支手機接手主持了']);
      else connectState('已經不是主持人', RESCAN);
    }
  }

  const cmd = (action, payload) => net.send({ t: 'cmd', action, payload });

  // ---------- 設定 ----------
  const NUM_KEYS = new Set(['rounds', 'clipSeconds', 'answerSeconds']);
  document.querySelectorAll('#m-setup .seg[data-key]').forEach((seg) => {
    seg.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b || !state) return;
      const k = seg.dataset.key;
      cmd('settings', { ...state.settings, [k]: NUM_KEYS.has(k) ? Number(b.dataset.v) : b.dataset.v });
    });
  });
  $('genres').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-id]');
    if (b && state) cmd('settings', { ...state.settings, genre: b.dataset.id });
  });
  $('set-btn').addEventListener('click', () => $('m-setup').showModal());
  $('p-btn').addEventListener('click', () => $('m-players').showModal());
  $('players').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-kick]');
    if (!b) return;
    const yes = await UI.confirm({ title: `要把「${b.dataset.name}」移出這局嗎？`, body: '對方可以重新輸入暱稱再加入', ok: '移出', cancel: '取消', danger: true });
    if (yes) cmd('kick', b.dataset.kick);
  });

  // ---------- 答案：可以遮起來，不讓旁邊的人看到 ----------
  function renderConceal() {
    $('ans-toggle').setAttribute('aria-pressed', String(concealed));
    $('ans-toggle').textContent = concealed ? '顯示答案' : '遮住答案';
    // 遮住時答案變模糊、卡片高度不變；點模糊的地方就顯示
    const body = $('ans-body');
    body.classList.toggle('is-hidden', concealed);
    if (concealed) { body.setAttribute('role', 'button'); body.tabIndex = 0; body.setAttribute('aria-label', '顯示答案'); }
    else { body.removeAttribute('role'); body.removeAttribute('tabindex'); body.removeAttribute('aria-label'); }
    [...body.children].forEach((c) => c.toggleAttribute('aria-hidden', concealed));
  }
  function setConceal(v) {
    concealed = v;
    store.set('gsp-mod-hide', concealed ? '1' : '0');
    renderConceal();
  }
  $('ans-toggle').addEventListener('click', () => setConceal(!concealed));
  $('ans-body').addEventListener('click', () => { if (concealed) setConceal(false); });
  $('ans-body').addEventListener('keydown', (e) => {
    if (concealed && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); setConceal(false); }
  });
  renderConceal();

  // ---------- 判定 ----------
  $('j-title').addEventListener('click', () => cmd('judge', 'title'));
  $('j-both').addEventListener('click', () => cmd('judge', 'both'));
  $('j-artist').addEventListener('click', () => cmd('judge', 'artist'));
  $('j-wrong').addEventListener('click', () => cmd('judge', 'wrong'));
  $('j-late').addEventListener('click', () => cmd('judge', 'timeout'));
  $('lock-btn').addEventListener('click', () => cmd('lock'));

  // ---------- 改判：判錯了換成另一種判定，分數自動補差額 ----------
  const JUDGE_LABEL = { title: '歌名對', both: '歌名和歌手都對', artist: '只對歌手', wrong: '答錯' };
  const JUDGE_SAID = { title: '答對歌名', both: '歌名和歌手都答對', artist: '只對歌手', wrong: '答錯了' };
  const ptsText = (v) => (v > 0 ? `+${fmt(v)}` : v < 0 ? `-${fmt(-v)}` : '±0');
  function renderRejudge() {
    const je = state && state.judgeEdit;
    if (!je) { if ($('m-rejudge').open) $('m-rejudge').close(); return; }
    $('rj-q').textContent = `${je.name} 的答案其實是`;
    $('rj-list').innerHTML = je.options.map((o) => {
      const cls = o.kind === 'wrong' ? 'btn-no' : o.kind === 'artist' ? 'btn-yes btn-part' : 'btn-yes';
      const now = o.kind === je.kind;
      return `<button class="${cls}" type="button" data-kind="${o.kind}"${now ? ' aria-current="true"' : ''}><span>${JUDGE_LABEL[o.kind]}</span><small>${now ? '目前・' : ''}${ptsText(o.points)}</small></button>`;
    }).join('');
  }
  $('rejudge-btn').addEventListener('click', () => { renderRejudge(); if (state && state.judgeEdit) $('m-rejudge').showModal(); });
  $('rj-list').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-kind]');
    if (!b || b.hasAttribute('aria-current')) return;
    cmd('rejudge', b.dataset.kind);
    $('m-rejudge').close();
  });

  // ---------- 手動調整分數：點分數列表的玩家 ----------
  let adj = null; // { id, orig }
  function renderAdjust() {
    if (!adj || !state) return;
    const p = state.players.find((x) => x.id === adj.id);
    if (!p) { $('m-adjust').close(); return; }
    $('adj-who').textContent = p.name;
    $('adj-who').style.setProperty('--c', p.color);
    $('adj-score').innerHTML = `${fmt(p.score)}<small> 分</small>`;
    const d = p.score - adj.orig;
    $('adj-delta').textContent = d ? `比原本 ${d > 0 ? '+' : '-'}${fmt(Math.abs(d))} 分` : '\u00a0'; // 沒改時不寫字，留一行高度不讓版面跳
    $('adj-reset').hidden = !d;
  }
  function openAdjust(id) {
    const p = state && state.players.find((x) => x.id === id);
    if (!p) return;
    adj = { id, orig: p.score };
    renderAdjust();
    $('m-adjust').showModal();
  }
  const onScoreClick = (e) => { const b = e.target.closest('button[data-adj]'); if (b) openAdjust(b.dataset.adj); };
  $('scores').addEventListener('click', onScoreClick);
  $('o-list').addEventListener('click', onScoreClick);
  document.querySelector('.adj-steps').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-d]');
    if (b && adj) cmd('adjust', { id: adj.id, delta: Number(b.dataset.d) });
  });
  $('adj-reset').addEventListener('click', () => {
    const p = adj && state && state.players.find((x) => x.id === adj.id);
    if (p && p.score !== adj.orig) cmd('adjust', { id: adj.id, delta: adj.orig - p.score });
  });
  $('m-adjust').addEventListener('close', () => { adj = null; });

  // ---------- 邀請玩家：QR Code、分享連結、叫大螢幕打開邀請畫面 ----------
  let qrFor = '';
  const canShare = typeof navigator.share === 'function';
  $('inv-share').textContent = canShare ? '分享連結' : '複製連結';
  $('invite-btn').addEventListener('click', () => {
    if (!state || !state.joinUrl) return;
    if (qrFor !== state.joinUrl) {
      qrFor = state.joinUrl;
      try { const q = qrcode(0, 'M'); q.addData(qrFor); q.make(); $('inv-qr').src = q.createDataURL(10, 2); } catch (e) { /* */ }
    }
    $('inv-share').textContent = canShare ? '分享連結' : '複製連結';
    $('menu').close();
    document.body.classList.add('inviting'); // 後面的答案先遮住，別人過來掃描也看不到
    $('m-invite').showModal();
  });
  $('m-invite').addEventListener('close', () => document.body.classList.remove('inviting'));
  $('inv-share').addEventListener('click', async () => {
    if (!qrFor) return;
    if (canShare) { try { await navigator.share({ title: '猜歌名', text: '一起來猜歌名', url: qrFor }); } catch (e) { /* 取消分享 */ } return; }
    try { await navigator.clipboard.writeText(qrFor); $('inv-share').textContent = '已複製連結'; } catch (e) { /* */ }
  });
  $('inv-tv').addEventListener('click', () => { cmd('invite'); $('m-invite').close(); });

  // ---------- 動作列 ----------
  async function confirmEnd() {
    const yes = await UI.confirm({ title: '要結束這局嗎？', body: '大螢幕會直接顯示目前的排名', ok: '結束遊戲', cancel: '繼續玩', danger: true });
    if (yes) cmd('end');
  }
  $('a-pause').addEventListener('click', () => { if (state) cmd(state.paused ? 'resume' : 'pause'); });
  $('a-skip').addEventListener('click', () => cmd('skip'));
  $('a-end').addEventListener('click', confirmEnd);
  $('a-main').addEventListener('click', () => {
    if (!state) return;
    const act = $('a-main').dataset.act;
    if (act === 'start') cmd('start', state.settings);
    else if (act === 'resume') cmd('resume');
    else if (act === 'next') cmd('skip');
    else if (act === 'lobby') cmd('lobby');
    else if (act === 'skipFx') cmd('skipFx');
  });

  // ---------- 選單 ----------
  $('menu-btn').addEventListener('click', () => $('menu').showModal());
  // 對話框收起來時焦點回到原本的按鈕：用手點的就不要留下金色焦點框（用鍵盤操作才留著）
  let byKey = false;
  addEventListener('keydown', () => { byKey = true; }, true);
  addEventListener('pointerdown', () => { byKey = false; }, true);
  document.querySelectorAll('dialog').forEach((d) => d.addEventListener('close', () => {
    if (!byKey) requestAnimationFrame(() => { const a = document.activeElement; if (a && a !== document.body && !a.closest('dialog')) a.blur(); });
  }));
  $('leave-btn').addEventListener('click', async () => {
    const yes = await UI.confirm({ title: '要放棄主持嗎？', body: '遊戲會繼續，大螢幕上也能控制。要再當主持人，掃描大螢幕上的主持人 QR Code。', ok: '放棄主持', cancel: '取消', danger: true });
    if (!yes) return;
    $('menu').close();
    net.send({ t: 'leave' });
    accepted = false;
    setTimeout(() => net.stop(), 300);
    connectState('已放棄主持', RESCAN);
  });

  // ---------- 畫面 ----------
  const genreOf = (id) => ((state && state.genres) || []).find((g) => g.id === id) || { name: String(id).replace(/^(search:|album:\d+:)/, '') };
  const inRound = (p) => ['countdown', 'playing', 'answering', 'reveal'].includes(p);
  const bonusNow = (s) => Math.round(50 * Math.max(0, 1 - s.playedMs / s.clipMs));

  function renderLobby(s) {
    const st = s.settings;
    // 曲風沒變時只換選中的那個，不重建按鈕（按鈕的動態才會接著做完）
    const gEl = $('genres'), gKey = s.genres.map((g) => `${g.id}\u0000${g.name}`).join('\u0001');
    if (gEl.dataset.key !== gKey) {
      gEl.dataset.key = gKey;
      gEl.innerHTML = s.genres.map((g) => `<button data-id="${esc(g.id)}" aria-pressed="false"><span class="g-name${/^[\x20-\x7e]+$/.test(g.name) ? ' latin' : ''}">${esc(g.name)}</span></button>`).join('');
    }
    gEl.querySelectorAll('button').forEach((b) => {
      const on = String(b.dataset.id === st.genre);
      if (b.getAttribute('aria-pressed') !== on) b.setAttribute('aria-pressed', on);
    });
    document.querySelectorAll('#m-setup .seg[data-key]').forEach((seg) => {
      const val = String(st[seg.dataset.key]);
      seg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === val)));
    });
    const ps = s.players;
    $('p-count').textContent = `${ps.length} 組`;
    // 玩家：玩家色的小圓點＋名字
    const pnHtml = ps.length ? ps.map((p) => `<li style="--c:${p.color}"><i aria-hidden="true"></i><span>${esc(p.name)}</span></li>`).join('') : '<li class="empty">還沒有人加入</li>';
    if ($('p-names').dataset.h !== pnHtml) { $('p-names').dataset.h = pnHtml; $('p-names').innerHTML = pnHtml; }
    // 遊戲設定：數字三格＋文字兩格（像玩家側欄的分數格）
    const cell = (k, v, u = '', w = false) => `<div${w ? ' class="w"' : ''}><dt>${k}</dt><dd>${v}${u ? `<small>${u}</small>` : ''}</dd></div>`;
    $('set-sum').innerHTML = cell('題數', st.rounds, '題') + cell('每題播放', st.clipSeconds, '秒') + cell('作答時限', st.answerSeconds, '秒')
      + cell('播放段落', { hook: '精華段落', start: '從頭播', random: '隨機段落' }[st.clipFrom] || '', '', true)
      + cell('作答方式', st.mode === 'choice' ? '手機四選一' : '口頭回答', '', true);
    // 玩家沒變就不重畫名牌（改曲風等設定時，流光才不會閃一下從頭跑）
    const plHtml = ps.length
      ? ps.map((p, i) => `<li class="pcap" style="--c:${p.color};--d:${-i * 1.3}s"><span class="p-name">${esc(p.name)}</span><button class="kick" data-kick="${esc(p.id)}" data-name="${esc(p.name)}" aria-label="把 ${esc(p.name)} 移出遊戲">移出</button></li>`).join('')
      : '<li class="empty">還沒有人加入</li>';
    if ($('players').dataset.h !== plHtml) { $('players').dataset.h = plHtml; $('players').innerHTML = plHtml; }
    $('l-error').hidden = !s.error;
    $('l-error').textContent = s.error;
  }

  function renderScores(listEl, s, final = false) {
    const locked = new Set(s.lockedOut || []);
    const rank = (p) => 1 + s.players.filter((q) => q.score > p.score).length;
    listEl.innerHTML = s.players.map((p, i) => {
      const tag = !p.connected ? '離線' : '';
      const out = !final && locked.has(p.id); // 這題答錯了：整列暗掉，不寫字
      return `<li class="pcap${out ? ' out' : ''}" style="--c:${p.color};--d:${-i * 1.3}s"><button type="button" data-adj="${esc(p.id)}" aria-haspopup="dialog" aria-label="第 ${rank(p)}，${esc(p.name)}，${fmt(p.score)} 分${out ? '，這題已答錯' : ''}。調整分數"><span class="pos">第 ${rank(p)}</span><span class="p-name">${esc(p.name)}</span>${tag ? `<span class="tag">${tag}</span>` : ''}<span class="score">${fmt(p.score)} 分</span>${icon('caret')}</button></li>`;
    }).join('');
  }

  function renderRound(s) {
    const a = s.answer;
    if (a) UI.preloadGlyphs([a.title, a.fullTitle, a.artist, ...(a.choices || [])].join(''));
    if (a) {
      $('ans-title').textContent = a.title;
      $('ans-artist').textContent = a.artist || '';
      const choice = s.settings.mode === 'choice';
      $('ans-choices').hidden = !choice;
      if (choice) {
        const wrong = new Set(s.wrongChoices || []);
        $('ans-choices').innerHTML = (a.choices || []).map((c, i) => {
          const right = i === a.correctIndex;
          const mark = right ? '<span class="mk-t">正確答案</span>' : wrong.has(i) ? '<span class="mk-t">有人選錯</span>' : '';
          return `<li class="${right ? 'right' : wrong.has(i) ? 'out' : ''}"><span class="k" aria-hidden="true">${'ABCD'[i]}</span><span class="c-text">${esc(c)}</span>${mark}</li>`;
        }).join('');
      }
    }
    const phase = s.phase;
    const r = s.lastResult;
    let title = '';
    let sub = '';
    let tone = '';
    if (s.paused) title = '已暫停';
    else if (phase === 'countdown') title = '準備播放…';
    else if (phase === 'playing') title = '播放中';
     else if (phase === 'answering' && s.buzzer) {
      if (r && r.type === 'artistEarly') { title = `${s.buzzer.name} 只對歌手`; sub = '±0'; }
      else if (r && r.type !== 'correct') { title = `${s.buzzer.name} ${r.type === 'timeout' ? '超過時間' : '答錯了'}`; tone = 'bad'; sub = r.points ? `-${fmt(-r.points)}` : ''; }
      else if (s.settings.mode === 'judge') {
        // 標題只寫誰搶到（不會每秒變長變短），秒數放在下面那一行
        title = s.answerExpired ? `${s.buzzer.name} 時間到` : `${s.buzzer.name} 搶到了`;
        if (!s.answerExpired) sub = s.answerLocked ? '已鎖定' : null;
      }
      else { title = `${s.buzzer.name} 搶到了`; if (s.answerDeadline) sub = null; }
    } else if (phase === 'reveal') {
      const rv = s.reveal || {};
      if (rv.winner) {
        const what = rv.kind === 'both' ? '歌名和歌手都答對' : rv.kind === 'title' ? '答對歌名' : rv.kind === 'artist' ? '答對歌手' : '回答正確';
        title = `${rv.winner.name} ${what}`; tone = 'good';
      } else { title = '無人答對'; sub = ''; }
    }
    $('r-phase').innerHTML = phrase(title);
    $('r-phase').className = 'r-phase' + (tone ? ' ' + tone : '');
    // sub === null：這一行是作答倒數，由 leftSub() 寫（tick 每秒更新）
    $('r-sub').classList.toggle('count', sub === null || sub === '已鎖定');
    if (sub === null) leftSub(s); else $('r-sub').textContent = sub;

    const judging = phase === 'answering' && s.settings.mode === 'judge' && s.buzzer && !r && !s.paused;
    $('judge').hidden = !judging;
    if (judging) {
      const b = bonusNow(s);
      $('j-q').textContent = `${s.buzzer.name} 的答案是`;
      const k = s.heatScale || 1; // 白熱化階段：這題分數放大
      $('j-title-pts').textContent = ptsText(Math.round((100 + b) * k));
      $('j-both-pts').textContent = ptsText(Math.round((150 + b) * k));
      $('j-artist-pts').textContent = ptsText(s.buzzArtistOk ? Math.round(50 * k) : 0);
      $('j-wrong-pts').textContent = ptsText(-Math.round(50 * k));
      $('j-late-pts').textContent = ptsText(-Math.round(50 * k));
    }
    // 時間到：「答錯」旁邊多一顆「超過時間」（玩家真的沒說才按）
    $('j-late').hidden = !(judging && s.answerExpired);
    if (judging) {
    }
    // 鎖定倒數：玩家說完了，先停住時間再慢慢判定
    $('lock-btn').hidden = !judging || !!s.answerLocked;
    const je = s.judgeEdit;
    $('rejudge-btn').hidden = !je || judging || s.settings.mode !== 'judge';
    if (je && je.changed && !judging) {
      // 公布答案後改成沒答對：標題跟著改（答對的情況上面已經依 reveal 寫好）
      if (phase === 'reveal' && !(s.reveal && s.reveal.winner)) {
        const bad = je.kind === 'wrong';
        $('r-phase').innerHTML = phrase(`${je.name} ${JUDGE_SAID[je.kind]}`);
        $('r-phase').className = 'r-phase' + (bad ? ' bad' : '');
      }
      $('r-sub').textContent = `已改判 ${ptsText(je.points)}`;
    }
    if ($('m-rejudge').open) renderRejudge();
    renderScores($('scores'), s);
  }

  function renderActions(s) {
    const bar = $('actions');
    const main = $('a-main');
    const set = (act, label, disabled = false, ghost = false) => { main.dataset.act = act; main.textContent = label; main.disabled = disabled; main.hidden = false; main.className = ghost ? 'btn-ghost' : 'btn-primary'; };
    $('a-pause').hidden = true;
    $('a-skip').hidden = true;
    $('a-end').hidden = true;
    main.hidden = true;
    bar.hidden = false;
    if (s.phase === 'lobby') set('start', s.players.length ? '開始遊戲' : '等玩家加入', !s.players.length);
    else if (s.phase === 'loading') bar.hidden = true;
    else if (s.phase === 'gameover') { if (s.finalFx) set('skipFx', '跳過動畫', false, true); else set('lobby', '再玩一局'); }
    else if (s.paused) {
      set('resume', '繼續遊戲');
      $('a-skip').hidden = false;
      $('a-end').hidden = false;
    } else {
      $('a-pause').hidden = false;
      $('a-end').hidden = false;
      if (s.phase === 'reveal') set('next', s.round >= s.totalRounds ? '看排名' : '下一題');
      else $('a-skip').hidden = false;
    }
    $('a-pause').textContent = '暫停';
    $('a-skip').textContent = '跳過這題';
    fitBars();
  }
  // 兩條浮動的玻璃列加起來超過畫面的 35%，就改成跟著內容捲動
  function fitBars() {
    const used = document.querySelector('.bar').offsetHeight + ($('actions').hidden ? 0 : $('actions').offsetHeight);
    document.body.classList.toggle('big-text', used > innerHeight * 0.35);
    fitLobby();
  }
  addEventListener('resize', fitBars);
  // 大廳要一頁放得下、不被「開始遊戲」蓋住：放不下就一級一級收（mod.css 的 lb-tight → lb-tighter），
  // 字非常大還是放不下才讓大廳內容自己捲（lb-scroll）
  const LB_LEVELS = ['lb-tight', 'lb-tighter', 'lb-scroll'];
  function fitLobby() {
    const v = $('v-lobby'), cl = document.body.classList;
    LB_LEVELS.forEach((c) => cl.remove(c));
    if (!v.classList.contains('active') || cl.contains('big-text')) return;
    const over = () => v.scrollHeight > v.clientHeight + 1;
    for (const c of LB_LEVELS) { if (!over()) break; cl.add(c); }
  }
  if (document.fonts) document.fonts.ready.then(fitBars);

  function render() {
    const s = state;
    if (!s) return;
    $('offline').hidden = true;
    if (s.phase === 'lobby') { show('v-lobby'); renderLobby(s); fitLobby(); }
    else if (s.phase === 'loading') {
      show('v-loading');
      const L = s.loading;
      const known = !!(L && L.total);
      const f = known ? L.done / L.total : 0;
      $('ld-bar').style.setProperty('--ld-p', f.toFixed(3));
      $('ld-bar').setAttribute('aria-valuenow', String(Math.round(f * 100)));
      $('ld-count').innerHTML = known ? `${L.done}<small>/ ${L.total}</small>` : '';
      $('ld-genre').textContent = genreOf(s.settings.genre).name;
    } else if (s.phase === 'gameover') {
      show('v-over');
      const top = s.players.filter((p) => p.score === (s.players[0] || {}).score);
      $('o-champ').textContent = !s.players.length ? '' : top.length > 1 ? `${top.map((p) => p.name).join('、')} 平手` : `冠軍是 ${top[0].name}！`;
      renderScores($('o-list'), s, true);
    } else { show('v-round'); renderRound(s); }
    renderActions(s);
    fitJudge();
    if (!s.judgeEdit && $('m-rejudge').open) $('m-rejudge').close();
    if ($('m-adjust').open) renderAdjust();

    // 有人搶到、要你判定時，手機震一下
    if (s.phase === 'answering' && prevPhase !== 'answering' && s.settings.mode === 'judge') buzzFeel();
    prevPhase = s.phase;
  }

  // 判定鈕放不下（標題換行、名字很長、字放大）就改排 2×2，不被下面的動作列蓋住
  function fitJudge() {
    const b = document.body;
    b.classList.remove('j-tight');
    if ($('judge').hidden || b.classList.contains('big-text') || !$('v-round').classList.contains('active')) return;
    const act = $('actions');
    const limit = act.hidden ? innerHeight : act.getBoundingClientRect().top;
    const last = Math.max(...[...$('judge').querySelectorAll('button:not([hidden])')].map((x) => x.getBoundingClientRect().bottom));
    if (last > limit - 4 || document.scrollingElement.scrollHeight > innerHeight + 1) b.classList.add('j-tight');
  }
  addEventListener('resize', fitJudge);
  if (document.fonts) document.fonts.ready.then(fitJudge);
  const answerLeft = (s) => Math.max(0, Math.ceil((s.answerLocked ? s.answerLeftMs : s.answerDeadline - (Date.now() + clockOffset)) / 1000));
  // 播放進度條
  // 搶到後的作答倒數：「剩 N 秒」，只有數字變，寬度不跳（tabular-nums）
  function leftSub(s) {
    const el = $('r-sub');
    const n = String(answerLeft(s));
    if (el.dataset.left === n && el.firstElementChild) return;
    el.dataset.left = n;
    el.innerHTML = `剩 <b>${n}</b> 秒`;
  }
  function tick() {
    const s = state;
    if (s && inRound(s.phase)) {
      let played = s.playedMs;
      if (s.phase === 'playing' && !s.paused) played += Date.now() + clockOffset - s.serverNow;
      const frac = s.phase === 'countdown' ? 1 : s.phase === 'reveal' ? 0 : Math.max(0, 1 - played / s.clipMs);
      $('r-fill').style.transform = `scaleX(${frac})`;
      $('r-bar').setAttribute('aria-valuenow', String(Math.round(frac * 100)));
      if (s.phase === 'answering' && s.buzzer && !s.lastResult && !s.paused && !s.answerLocked && !s.answerExpired
        && (s.settings.mode === 'judge' || s.answerDeadline)) leftSub(s);
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  // 清單內捲動時，下面還有內容就把底部淡出，被切到一半的那列看起來是「還有更多」而不是破圖
  const moreFade = (el) => {
    if (!el) return;
    const f = () => el.classList.toggle('more', el.scrollHeight - el.scrollTop - el.clientHeight > 2);
    el.addEventListener('scroll', f, { passive: true });
    new ResizeObserver(f).observe(el);
    new MutationObserver(f).observe(el, { childList: true, subtree: true });
    f();
  };
  ['scores', 'o-list', 'players', 'v-lobby'].forEach((id) => moreFade($(id)));

  // ---------- 開始 ----------
  if (!room || !key) {
    connectState('掃描主持人 QR Code', ['在大螢幕按「主持人連結」', '用手機相機掃描']);
  } else {
    net.connect();
  }
})();
