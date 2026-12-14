// 遊戲引擎：在主機瀏覽器裡執行，玩家手機透過 WebRTC（PeerJS）連進來
window.GameEngine = (() => {
  const COUNTDOWN_MS = 3000;
  const WRONG_PAUSE_MS = 1800;
  const REVEAL_MS = 8000;
  const STALE_MS = 12000; // 這麼久沒收到手機訊息就視為離線
  const MAX_PLAYERS = 10;
  // 玩家代表色：避開黃（主要動作）、綠（答對）、紅（答錯），一個顏色只代表一件事。
  // 每個顏色上的深色字對比都 ≥ 7:1，畫面上也一定和玩家名字一起出現，不單靠顏色辨識。
  const PLAYER_COLORS = ['#5cc8ff', '#b4a5ff', '#ff8fc4', '#ffa65c', '#3fd4c2', '#e2b8ff',
    '#a8d4ec', '#f2b680', '#d7a3b4', '#b9c7a0'];

  function create({ onHostState, extraHostState }) {
    const game = {
      phase: 'lobby',
      settings: { genre: 'mandopop', rounds: 10, mode: 'choice', clipSeconds: 30, answerSeconds: 10, hint: 'off', autoNext: 'off' },
      paused: false,
      players: new Map(), // id -> { id, name, color, score, correct, conn, connected, lastSeen }
      rounds: [],
      roundIndex: -1,
      lockedOut: new Set(),
      wrongChoices: new Set(),
      buzz: null,
      lastResult: null,
      playedMs: 0,
      playStartedAt: 0,
      phaseEndsAt: 0,
      message: '',
      error: '',
      timer: null,
      roundWinner: null,
      roundPoints: 0,
    };

    const clearTimer = () => { if (game.timer) clearTimeout(game.timer); game.timer = null; };
    const after = (ms, fn) => { clearTimer(); game.timer = setTimeout(() => { game.timer = null; fn(); }, ms); };
    const clipMs = () => game.settings.clipSeconds * 1000;
    const answerMs = () => game.settings.answerSeconds * 1000;
    const current = () => game.rounds[game.roundIndex] || null;
    const playersArr = () => [...game.players.values()];

    function send(conn, msg) {
      try { if (conn && conn.open) conn.send(msg); } catch (e) { /* ignore */ }
    }

    function rankings() {
      return playersArr()
        .map((p) => ({ id: p.id, name: p.name, color: p.color, score: p.score, correct: p.correct, connected: p.connected }))
        .sort((a, b) => b.score - a.score || b.correct - a.correct);
    }

    function publicState() {
      const song = current();
      const revealing = game.phase === 'reveal' || game.phase === 'gameover';
      const buzzer = game.buzz ? game.players.get(game.buzz.playerId) : null;
      return {
        phase: game.phase,
        paused: game.paused,
        settings: { ...game.settings },
        round: game.roundIndex + 1,
        totalRounds: game.rounds.length,
        players: rankings(),
        lockedOut: [...game.lockedOut],
        buzzer: buzzer ? { id: buzzer.id, name: buzzer.name, color: buzzer.color } : null,
        answerDeadline: game.buzz ? game.buzz.deadline : 0,
        lastResult: game.lastResult,
        phaseEndsAt: game.phaseEndsAt,
        playedMs: game.playedMs + (game.phase === 'playing' ? Date.now() - game.playStartedAt : 0),
        clipMs: clipMs(),
        answerMs: answerMs(),
        serverNow: Date.now(),
        message: game.message,
        error: game.error,
        reveal: revealing && song ? {
          title: song.title, answer: song.answer, artist: song.artist, artwork: song.artwork,
          winner: game.roundWinner, points: game.roundPoints,
        } : null,
      };
    }

    function hostState() {
      const song = current();
      const next = game.rounds[game.roundIndex + 1];
      return {
        ...publicState(),
        ...extraHostState(),
        genres: Songs.listGenres(),
        audio: song ? { url: song.audioUrl, startFraction: song.startFraction } : null,
        hintArtist: song && game.settings.hint === 'on' ? song.artist : '',
        nextAudio: next ? { url: next.audioUrl } : null,
      };
    }

    function playerState(p, base) {
      const song = current();
      const isAnswering = game.phase === 'answering' && game.buzz && game.buzz.playerId === p.id && !game.lastResult;
      return {
        ...base,
        me: { id: p.id, name: p.name, color: p.color, score: p.score, rank: 1 + base.players.filter((r) => r.score > p.score || (r.score === p.score && r.correct > p.correct)).length },
        locked: game.lockedOut.has(p.id),
        myTurn: isAnswering,
        choices: isAnswering && game.settings.mode === 'choice' && song ? song.choices : null,
        wrongChoices: [...game.wrongChoices],
      };
    }

    function broadcast() {
      onHostState(hostState());
      const base = publicState();
      for (const p of game.players.values()) {
        if (p.connected) send(p.conn, { t: 'state', s: playerState(p, base) });
      }
    }

    // ---------- 流程 ----------
    function applySettings(s) {
      if (!s) return;
      const g = game.settings;
      if (typeof s.genre === 'string') g.genre = s.genre;
      if ([5, 10, 15, 20].includes(Number(s.rounds))) g.rounds = Number(s.rounds);
      if (['choice', 'judge'].includes(s.mode)) g.mode = s.mode;
      if ([10, 15, 20, 30].includes(Number(s.clipSeconds))) g.clipSeconds = Number(s.clipSeconds);
      if ([10, 20, 30].includes(Number(s.answerSeconds))) g.answerSeconds = Number(s.answerSeconds);
      if (['on', 'off'].includes(s.hint)) g.hint = s.hint;
      if (['on', 'off'].includes(s.autoNext)) g.autoNext = s.autoNext;
    }

    async function startGame(settings) {
      if (game.phase !== 'lobby' && game.phase !== 'gameover') return;
      applySettings(settings);
      if (!game.players.size) { game.error = '還沒有玩家。請先用手機掃描 QR Code 加入，再開始遊戲。'; broadcast(); return; }
      game.phase = 'loading';
      game.error = '';
      game.message = '';
      broadcast();
      try {
        const { rounds, warning } = await Songs.buildGame(game.settings.genre, game.settings.rounds);
        game.rounds = rounds;
        game.message = warning;
      } catch (err) {
        game.phase = 'lobby';
        game.error = err.message;
        broadcast();
        return;
      }
      for (const p of game.players.values()) { p.score = 0; p.correct = 0; }
      game.roundIndex = -1;
      nextRound();
    }

    function nextRound() {
      clearTimer();
      game.paused = false;
      game.roundIndex += 1;
      game.lockedOut = new Set();
      game.wrongChoices = new Set();
      game.buzz = null;
      game.lastResult = null;
      game.roundWinner = null;
      game.roundPoints = 0;
      game.playedMs = 0;
      if (game.roundIndex >= game.rounds.length) {
        game.phase = 'gameover';
        game.phaseEndsAt = 0;
        broadcast();
        return;
      }
      game.phase = 'countdown';
      game.phaseEndsAt = Date.now() + COUNTDOWN_MS;
      broadcast();
      after(COUNTDOWN_MS, startPlaying);
    }

    function startPlaying() {
      game.phase = 'playing';
      game.buzz = null;
      game.lastResult = null;
      game.playStartedAt = Date.now();
      game.phaseEndsAt = Date.now() + (clipMs() - game.playedMs);
      broadcast();
      after(Math.max(0, clipMs() - game.playedMs), () => reveal(null, 0));
    }

    function pausePlaying() {
      if (game.phase === 'playing') game.playedMs += Date.now() - game.playStartedAt;
    }

    function handleBuzz(playerId) {
      const p = game.players.get(playerId);
      if (!p || game.phase !== 'playing' || game.paused || game.lockedOut.has(playerId)) return false;
      pausePlaying();
      clearTimer();
      game.phase = 'answering';
      game.lastResult = null;
      const judge = game.settings.mode === 'judge';
      game.buzz = { playerId, deadline: judge ? 0 : Date.now() + answerMs() };
      game.phaseEndsAt = game.buzz.deadline;
      broadcast();
      if (!judge) after(answerMs(), () => resolveAnswer(playerId, false, null, true));
      return true;
    }

    function resolveAnswer(playerId, correct, choice, timeout = false) {
      if (game.phase !== 'answering' || !game.buzz || game.buzz.playerId !== playerId || game.lastResult) return;
      clearTimer();
      const p = game.players.get(playerId);
      if (correct) {
        const bonus = Math.round(50 * Math.max(0, 1 - game.playedMs / clipMs()));
        const points = 100 + bonus;
        if (p) { p.score += points; p.correct += 1; }
        game.lastResult = { type: 'correct', playerId, points, choice };
        reveal(p ? { id: p.id, name: p.name, color: p.color } : null, points);
        return;
      }
      if (p) p.score -= 50;
      if (choice !== null && choice !== undefined) game.wrongChoices.add(choice);
      game.lockedOut.add(playerId);
      game.lastResult = { type: timeout ? 'timeout' : 'wrong', playerId, points: -50, choice };
      broadcast();
      const stillIn = playersArr().filter((x) => x.connected && !game.lockedOut.has(x.id));
      const choicesLeft = game.settings.mode !== 'choice' || game.wrongChoices.size < 3;
      if (!stillIn.length || !choicesLeft || game.playedMs >= clipMs() - 500) after(WRONG_PAUSE_MS, () => reveal(null, 0));
      else after(WRONG_PAUSE_MS, startPlaying);
    }

    function reveal(winner, points) {
      clearTimer();
      pausePlaying();
      game.phase = 'reveal';
      game.paused = false;
      game.roundWinner = winner;
      game.roundPoints = points;
      // 預設不自動跳下一題，等主持人按（HIG：避免計時自動消失的畫面）
      const auto = game.settings.autoNext === 'on';
      game.phaseEndsAt = auto ? Date.now() + REVEAL_MS : 0;
      broadcast();
      if (auto) after(REVEAL_MS, nextRound);
    }

    function skipBrokenSong() {
      const song = current();
      if (!song) return;
      game.rounds.splice(game.roundIndex, 1);
      game.roundIndex -= 1;
      game.message = `「${song.title}」無法播放，已換下一首。`;
      nextRound();
    }

    function backToLobby() {
      clearTimer();
      Object.assign(game, { phase: 'lobby', paused: false, rounds: [], roundIndex: -1, buzz: null, lastResult: null, message: '', error: '' });
      for (const [id, p] of game.players) {
        p.score = 0; p.correct = 0;
        if (!p.connected) game.players.delete(id);
      }
      broadcast();
    }

    function nextColor() {
      const used = new Set(playersArr().map((p) => p.color));
      return PLAYER_COLORS.find((c) => !used.has(c)) || PLAYER_COLORS[game.players.size % PLAYER_COLORS.length];
    }

    function markOffline(p) {
      if (!p.connected) return;
      p.connected = false;
      p.conn = null;
      if (game.phase === 'lobby') game.players.delete(p.id);
      if (game.phase === 'answering' && game.buzz && game.buzz.playerId === p.id && !game.lastResult) {
        resolveAnswer(p.id, false, null, true);
      }
      broadcast();
    }

    // 手機睡眠時連線常常不會正常關閉：用心跳偵測
    setInterval(() => {
      const now = Date.now();
      for (const p of playersArr()) if (p.connected && now - p.lastSeen > STALE_MS) markOffline(p);
    }, 2000);

    // 暫停：倒數、播放、自動下一題都可以暫停；有人作答時不暫停
    function pause() {
      if (game.paused || !['countdown', 'playing', 'reveal'].includes(game.phase)) return;
      if (game.phase === 'playing') pausePlaying();
      clearTimer();
      game.paused = true;
      broadcast();
    }
    function resume() {
      if (!game.paused) return;
      game.paused = false;
      if (game.phase === 'countdown') {
        game.phaseEndsAt = Date.now() + COUNTDOWN_MS;
        broadcast();
        after(COUNTDOWN_MS, startPlaying);
      } else if (game.phase === 'playing') {
        startPlaying();
      } else if (game.phase === 'reveal') {
        reveal(game.roundWinner, game.roundPoints);
      }
    }

    // ---------- 對外介面 ----------
    function host(action, payload) {
      switch (action) {
        case 'start': startGame(payload); break;
        case 'settings':
          if (game.phase === 'lobby') { applySettings(payload); game.error = ''; broadcast(); }
          break;
        case 'judge':
          if (game.settings.mode === 'judge' && game.buzz) resolveAnswer(game.buzz.playerId, !!payload, null);
          break;
        case 'skip':
          game.paused = false;
          if (game.phase === 'reveal') nextRound();
          else if (['countdown', 'playing', 'answering'].includes(game.phase)) reveal(null, 0);
          break;
        case 'audioEnded': if (game.phase === 'playing') reveal(null, 0); break;
        case 'audioError': if (['countdown', 'playing'].includes(game.phase)) skipBrokenSong(); break;
        case 'end': clearTimer(); game.paused = false; game.phase = 'gameover'; broadcast(); break;
        case 'lobby': backToLobby(); break;
        case 'kick': {
          const p = game.players.get(payload);
          if (p) { send(p.conn, { t: 'kicked' }); game.players.delete(payload); broadcast(); }
          break;
        }
        case 'pause': pause(); break;
        case 'resume': resume(); break;
        case 'refresh': broadcast(); break;
        default: break;
      }
    }

    function playerMessage(conn, msg) {
      if (!msg || typeof msg !== 'object') return;
      const pid = conn.__pid;
      const p = pid && game.players.get(pid);
      if (p && p.conn === conn) p.lastSeen = Date.now();

      switch (msg.t) {
        case 'join': {
          const id = String(msg.id || '').slice(0, 40);
          const name = String(msg.name || '').trim().slice(0, 12);
          const reply = (ok, error) => send(conn, { t: 'joinResult', ok, error });
          if (!id) return reply(false, '這支手機無法辨識，請重新整理頁面再加入。');
          let pl = game.players.get(id);
          if (!pl) {
            if (!name) return reply(false, '請輸入暱稱。');
            if (game.players.size >= MAX_PLAYERS) return reply(false, `這一局已經 ${MAX_PLAYERS} 人了，請等下一局再加入。`);
            if (playersArr().some((x) => x.name === name)) return reply(false, '這個暱稱已有人使用，請換一個。');
            pl = { id, name, color: nextColor(), score: 0, correct: 0, conn: null, connected: false, lastSeen: 0 };
            game.players.set(id, pl);
          }
          if (pl.conn && pl.conn !== conn) { send(pl.conn, { t: 'kicked', msg: '你已在另一個分頁加入遊戲，這個分頁已中斷連線。' }); try { pl.conn.close(); } catch (e) { /* */ } }
          pl.conn = conn;
          pl.connected = true;
          pl.lastSeen = Date.now();
          conn.__pid = id;
          reply(true);
          broadcast();
          break;
        }
        case 'buzz': {
          if (!p || p.conn !== conn) return;
          const ok = handleBuzz(pid);
          send(conn, { t: 'buzzResult', ok });
          break;
        }
        case 'answer': {
          const song = current();
          if (!p || p.conn !== conn || !song || game.settings.mode !== 'choice') return;
          const idx = Number(msg.choice);
          if (!Number.isInteger(idx) || idx < 0 || idx >= song.choices.length || game.wrongChoices.has(idx)) return;
          resolveAnswer(pid, idx === song.correctIndex, idx);
          break;
        }
        case 'leave':
          if (p && p.conn === conn) { game.players.delete(pid); broadcast(); }
          break;
        case 'ping':
          if (p && p.conn === conn && !p.connected) { p.connected = true; broadcast(); }
          send(conn, { t: 'pong' });
          break;
        default: break;
      }
    }

    function connectionClosed(conn) {
      const p = conn.__pid && game.players.get(conn.__pid);
      if (p && p.conn === conn) markOffline(p);
    }

    return { host, playerMessage, connectionClosed, broadcast };
  }

  return { create };
})();
