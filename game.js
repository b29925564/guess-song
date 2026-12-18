// 遊戲引擎：在主機瀏覽器裡執行，玩家手機透過 WebRTC（PeerJS）連進來
window.GameEngine = (() => {
  const COUNTDOWN_MS = 3000;
  const WRONG_PAUSE_MS = 1800;
  const REVEAL_MS = 8000;
  const STALE_MS = 12000; // 這麼久沒收到手機訊息就視為離線
  const MAX_PLAYERS = 10;
  // 玩家代表色（「糖果」色系，2026-12 使用者選定）：OKLCH 亮度都約 0.80、彩度約 0.15，十個色相平均分開；
  // 不混黑、不混灰，流光邊框才不會髒。黃、萊姆、珊瑚和主要動作／答對／答錯的顏色相近，
  // 所以玩家色只用在名牌的邊框和選色色塊，不填滿大面積；答對答錯另外有圖示和文字，不單靠顏色。
  // 每個顏色上的深色字對比都 ≥ 7:1，畫面上也一定和玩家名字一起出現，不單靠顏色辨識。
  const PLAYER_COLORS = ['#6cc9fd', '#bcb2fd', '#fe98ca', '#fea572', '#2cdcaf', '#e89cf9',
    '#f5d64a', '#fda1a0', '#98bffe', '#92d36c'];
  // 給螢幕閱讀器與語音控制用的顏色名稱（玩家可以自己選顏色）
  const COLOR_NAMES = ['天藍', '紫', '粉紅', '橘', '薄荷', '紫紅', '黃', '珊瑚', '藍', '萊姆'];
  const SAVE_MAX_AGE = 3 * 60 * 60 * 1000;

  // 主持人判定的結果：只答對歌名、歌名和歌手都對、只對歌手、答錯
  const BOTH_BONUS = 50;
  // 最後 5 秒開放只猜歌手（只在口頭回答）：在這段時間搶到、說對歌手 +50；
  // 更早搶到只說對歌手不加不扣，這題不能再搶
  const ARTIST_WINDOW_MS = 5000;
  const ARTIST_POINTS = 50;
  // 白熱化階段：最後一題開始時，只要有人和第一名差不到 200 分，這題所有得分和扣分都放大，
  // 最高 300 分（口頭回答 ×1.5：150＋搶快 75＋連歌手 75；四選一 ×2：200＋搶快 100）。
  // 倒數前電視先秀「目前排名」聚光燈（4.8 秒：差不到 200 分的人亮著、括號寫 < 200），
  // 再依序秀出「白熱化階段」和「最後一題最高 300 分」（1.8 秒），所以這題倒數多 6.6 秒
  const HEAT_GAP = 200;
  const HEAT_MAX = 300;
  const HEAT_SPOT_MS = 4800;
  const HEAT_INTRO_MS = HEAT_SPOT_MS + 1800;
  // 開場：按下開始遊戲後，電視上選到的曲風字飛到畫面中間（0.75 秒）、停 0.8 秒、再飛進左上角的曲風膠囊（0.7 秒），
  // 落定後才數 3、2、1。載入歌曲的時間算在裡面：第一題的倒數至少多 1.5 秒（停留＋飛走），載入很快時再補到從按下起 2.25 秒
  const GENRE_INTRO_MS = 2250;
  const GENRE_INTRO_MIN = 1500;
  // 主持人手機可以下的指令（和大螢幕上的按鈕一樣）
  const MOD_ACTIONS = new Set(['start', 'settings', 'judge', 'skip', 'end', 'lobby', 'kick', 'pause', 'resume', 'rejudge', 'adjust', 'invite', 'lock', 'skipFx']);
  const JUDGE_KINDS = ['title', 'both', 'artist', 'wrong'];

  function create({ onHostState, extraHostState, modKey = () => '', onInvite = () => {} }) {
    const game = {
      phase: 'lobby',
      settings: { genre: 'xmas', rounds: 10, mode: 'choice', clipSeconds: 30, clipFrom: 'hook', answerSeconds: 10, hint: 'off', autoNext: 'off' },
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
      introMs: 0,       // 第一題開場曲風飛入動畫佔用的倒數時間
      introFrom: 0,
      message: '',
      error: '',
      timer: null,
      roundWinner: null,
      roundPoints: 0,
      loadProgress: null, // { done, total }
      roundKind: null, // 'title' | 'both' | 'artist'：主持人判定時答對了哪些
      mod: null, // 主持人手機 { id, conn, lastSeen }
      lastJudge: null, // 這一題主持人最後一次判定 { playerId, kind, points, playedMs, artistOk, changed }：判錯了可以改判
    };

    const clearTimer = () => { if (game.timer) clearTimeout(game.timer); game.timer = null; game.timerFn = null; };
    // 記下計時器什麼時候到、到了要做什麼，暫停時才能保留剩下的時間
    const after = (ms, fn) => {
      clearTimer();
      game.timerEndsAt = Date.now() + ms;
      game.timerFn = fn;
      game.timer = setTimeout(() => { game.timer = null; game.timerFn = null; fn(); }, ms);
    };
    const clipMs = () => game.settings.clipSeconds * 1000;
    const answerMs = () => game.settings.answerSeconds * 1000;
    const current = () => game.rounds[game.roundIndex] || null;
    const playersArr = () => [...game.players.values()];
    const heatScale = () => (game.heat ? (game.settings.mode === 'judge' ? 1.5 : 2) : 1);
    const pts = (n) => Math.round(n * heatScale());
    const countdownMs = () => COUNTDOWN_MS + (game.heat ? HEAT_INTRO_MS : 0) + game.introMs;
    function heatTriggered() {
      const ps = rankings();
      return ps.length >= 2 && ps[0].score - ps[1].score < HEAT_GAP;
    }

    function send(conn, msg) {
      try { if (conn && conn.open) conn.send(msg); } catch (e) { /* ignore */ }
    }

    function rankings() {
      return playersArr()
        .map((p) => ({ id: p.id, name: p.name, color: p.color, score: p.score, correct: p.correct, connected: p.connected }))
        .sort((a, b) => b.score - a.score);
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
        // 主持人按了鎖定：倒數停在 answerLeftMs
        answerLocked: !!(game.buzz && game.buzz.locked),
        answerExpired: !!(game.buzz && game.buzz.expired),
        answerLeftMs: game.buzz && game.buzz.locked ? game.buzz.leftMs : 0,
        // 口頭回答時，最後幾毫秒開放只猜歌手；buzzArtistOk＝這次搶答是不是在這段時間內
        artistWindowMs: game.settings.mode === 'judge' ? ARTIST_WINDOW_MS : 0,
        buzzArtistOk: !!(game.buzz && game.buzz.artistOk),
        lastResult: game.lastResult,
        // 白熱化階段：heatScale 是這題分數的倍數（文字裡的 +50、扣 50 都要乘上它）
        heat: !!game.heat, heatMax: HEAT_MAX, heatScale: heatScale(), heatIntroMs: game.heat ? HEAT_INTRO_MS : 0, heatSpotMs: game.heat ? HEAT_SPOT_MS : 0, heatGap: HEAT_GAP,
        introMs: game.phase === 'countdown' ? game.introMs : 0,
        phaseEndsAt: game.phaseEndsAt,
        // 暫停時 pausePlaying() 已經把這段算進 playedMs 了，不能再加一次（不然暫停中讀秒會往前跳）
        playedMs: game.playedMs + (game.phase === 'playing' && !game.paused ? Date.now() - game.playStartedAt : 0),
        clipMs: clipMs(),
        answerMs: answerMs(),
        serverNow: Date.now(),
        message: game.message,
        error: game.error,
        loading: game.phase === 'loading' ? game.loadProgress : null,
        palette: PLAYER_COLORS.map((c, i) => ({ color: c, name: COLOR_NAMES[i] })),
        hasMod: !!game.mod,
        // 電視結算的揭曉動畫正在播：主持人手機顯示「跳過動畫」；fxSkip 每按一次跳過就加一，電視看到變了就跳到結果
        finalFx: game.phase === 'gameover' && !!game.finalFx, fxSkip: game.fxSkip || 0,
        reveal: revealing && song ? {
          title: song.title, answer: song.answer, artist: song.artist, artwork: song.artwork,
          winner: game.roundWinner, points: game.roundPoints, kind: game.roundKind,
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
        me: { id: p.id, name: p.name, color: p.color, score: p.score, rank: 1 + base.players.filter((r) => r.score > p.score).length },
        locked: game.lockedOut.has(p.id),
        myTurn: isAnswering,
        choices: isAnswering && game.settings.mode === 'choice' && song ? song.choices : null,
        wrongChoices: [...game.wrongChoices],
        genreName: game.phase === 'loading' ? (Songs.listGenres().find((g) => g.id === game.settings.genre) || { name: String(game.settings.genre).replace(/^(search:|album:\d+:)/, '') }).name : '',
      };
    }

    // 主持人手機：在音樂播的時候就看得到答案，才能馬上判定
    function modState(base) {
      const song = current();
      const inRound = ['countdown', 'playing', 'answering', 'reveal'].includes(game.phase);
      return {
        ...base,
        genres: Songs.listGenres(),
        answer: inRound && song ? {
          title: song.answer, fullTitle: song.title, artist: song.artist,
          choices: song.choices, correctIndex: song.correctIndex,
        } : null,
        judgeEdit: judgeEditState(),
        ...extraHostState(true),
      };
    }

    function broadcast() {
      onHostState(hostState());
      const base = publicState();
      for (const p of game.players.values()) {
        if (p.connected) send(p.conn, { t: 'state', s: playerState(p, base) });
      }
      if (game.mod) send(game.mod.conn, { t: 'mod', s: modState(base) });
    }

    // ---------- 流程 ----------
    function applySettings(s) {
      if (!s) return;
      const g = game.settings;
      if (typeof s.genre === 'string') g.genre = s.genre;
      if ([5, 10, 15, 20].includes(Number(s.rounds))) g.rounds = Number(s.rounds);
      if (['choice', 'judge'].includes(s.mode)) g.mode = s.mode;
      if ([10, 15, 20, 30].includes(Number(s.clipSeconds))) g.clipSeconds = Number(s.clipSeconds);
      if (['hook', 'start', 'random'].includes(s.clipFrom)) g.clipFrom = s.clipFrom;
      if ([5, 10, 20, 30].includes(Number(s.answerSeconds))) g.answerSeconds = Number(s.answerSeconds);
      if (['on', 'off'].includes(s.hint)) g.hint = s.hint;
      if (['on', 'off'].includes(s.autoNext)) g.autoNext = s.autoNext;
    }

    async function startGame(settings) {
      if (game.phase !== 'lobby' && game.phase !== 'gameover') return;
      applySettings(settings);
      if (!game.players.size) { game.error = '還沒有玩家。請先用手機掃描 QR Code 加入，再開始遊戲。'; broadcast(); return; }
      game.phase = 'loading';
      game.introFrom = Date.now();
      game.error = '';
      game.message = '';
      game.loadProgress = null;
      broadcast();
      try {
        const { rounds, warning } = await Songs.buildGame(game.settings.genre, game.settings.rounds, (done, total) => {
          game.loadProgress = { done, total };
          if (game.phase === 'loading') broadcast();
        }, { from: game.settings.clipFrom, clip: game.settings.clipSeconds });
        game.rounds = rounds;
        game.message = warning;
        // 開局前先等歌名、歌手、選項會用到的字載好（最多等 8 秒），播放中才不會中途換字型
        const glyphs = UI.preloadGlyphs(rounds.map((r) => [r.title, r.answer, r.artist, ...(r.choices || [])].join('')).join(''));
        await Promise.race([glyphs, new Promise((r) => setTimeout(r, 8000))]);
      } catch (err) {
        if (game.phase !== 'loading') return;
        game.phase = 'lobby';
        game.error = err.message;
        broadcast();
        return;
      }
      if (game.phase !== 'loading') return; // 載入到一半被結束或回大廳了：不要又自己開始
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
      game.roundKind = null;
      game.lastJudge = null;
      game.playedMs = 0;
      game.heat = game.roundIndex === game.rounds.length - 1 && game.rounds.length > 1 && heatTriggered();
      if (game.roundIndex >= game.rounds.length) {
        game.phase = 'gameover';
        game.phaseEndsAt = 0;
        broadcast();
        return;
      }
      game.introMs = game.roundIndex === 0 && game.introFrom ? Math.max(GENRE_INTRO_MIN, game.introFrom + GENRE_INTRO_MS - Date.now()) : 0;
      game.introFrom = 0;
      game.phase = 'countdown';
      const ms = countdownMs();
      game.phaseEndsAt = Date.now() + ms;
      broadcast();
      after(ms, startPlaying);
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
      // 兩種模式都有作答時限；口頭回答時主持人可以「鎖定」讓倒數停住再慢慢判定
      game.buzz = { playerId, deadline: Date.now() + answerMs(), locked: false, leftMs: 0, artistOk: judge && game.playedMs >= clipMs() - ARTIST_WINDOW_MS };
      game.phaseEndsAt = game.buzz.deadline;
      broadcast();
      // 口頭回答時間到不自動判定：倒數停在 0（和鎖定一樣），交給主持人判。玩家在時間內說完就照答案判，真的沒說才判「超過時間」
      after(answerMs(), () => (judge ? expireAnswer(playerId) : resolveAnswer(playerId, false, null, true)));
      return true;
    }

    function resolveAnswer(playerId, correct, choice, timeout = false, kind = null) {
      if (game.paused) return;
      if (game.phase !== 'answering' || !game.buzz || game.buzz.playerId !== playerId || game.lastResult) return;
      clearTimer();
      const p = game.players.get(playerId);
      if (correct && kind === 'artist') {
        if (game.buzz.artistOk) {
          const ap = pts(ARTIST_POINTS);
          if (p) p.score += ap; // 只對歌手不算進「答對幾題」
          game.lastResult = { type: 'correct', playerId, points: ap, choice, kind };
          noteJudge(playerId, 'artist', ap);
          reveal(p ? { id: p.id, name: p.name, color: p.color } : null, ap, kind);
          return;
        }
        // 還沒到最後 5 秒：不加不扣，這題不能再搶
        game.lockedOut.add(playerId);
        game.lastResult = { type: 'artistEarly', playerId, points: 0, choice };
        noteJudge(playerId, 'artist', 0);
        broadcast();
        continueAfterMiss();
        return;
      }
      if (correct) {
        const points = judgePoints(kind === 'both' ? 'both' : 'title', game.playedMs, false);
        if (p) { p.score += points; p.correct += 1; }
        game.lastResult = { type: 'correct', playerId, points, choice, kind };
        if (kind) noteJudge(playerId, kind, points);
        reveal(p ? { id: p.id, name: p.name, color: p.color } : null, points, kind);
        return;
      }
      // 答錯和超過時間都扣 50（兩種模式一樣；2026-12 使用者改：口頭回答超過時間也扣）
      const lost = -pts(50);
      if (p) p.score += lost;
      if (choice !== null && choice !== undefined) game.wrongChoices.add(choice);
      game.lockedOut.add(playerId);
      game.lastResult = { type: timeout ? 'timeout' : 'wrong', playerId, points: lost, choice };
      noteJudge(playerId, 'wrong', lost); // 口頭模式超過時間也能改判（主持人按錯時補救）
      broadcast();
      continueAfterMiss();
    }

    // 這次沒答對：還有人能搶、音樂還有剩就繼續播，不然公布答案
    function continueAfterMiss() {
      const stillIn = playersArr().filter((x) => x.connected && !game.lockedOut.has(x.id));
      const choicesLeft = game.settings.mode !== 'choice' || game.wrongChoices.size < 3;
      if (!stillIn.length || !choicesLeft || game.playedMs >= clipMs() - 500) after(WRONG_PAUSE_MS, () => reveal(null, 0));
      else after(WRONG_PAUSE_MS, startPlaying);
    }

    // ---------- 改判、手動調整分數（主持人判錯時補救） ----------
    // 主持人判定的分數：resolveAnswer 和改判共用，改判時用當初搶答的時間點重算
    function judgePoints(kind, playedMs, artistOk) {
      if (kind === 'wrong') return -pts(50);
      if (kind === 'artist') return artistOk ? pts(ARTIST_POINTS) : 0;
      const bonus = Math.round(50 * Math.max(0, 1 - playedMs / clipMs()));
      return pts(100 + bonus + (kind === 'both' ? BOTH_BONUS : 0));
    }
    const judgeWins = (kind, artistOk) => kind === 'title' || kind === 'both' || (kind === 'artist' && artistOk);
    const judgeCounts = (kind) => (kind === 'title' || kind === 'both' ? 1 : 0); // 只對歌手不算進「答對幾題」
    function noteJudge(playerId, kind, points) {
      if (game.settings.mode !== 'judge' || !game.buzz) return;
      game.lastJudge = { playerId, kind, points, playedMs: game.playedMs, artistOk: !!game.buzz.artistOk, changed: false };
    }
    function judgeEditState() {
      const j = game.lastJudge;
      if (!j || !['playing', 'answering', 'reveal'].includes(game.phase)) return null;
      const p = game.players.get(j.playerId);
      return {
        playerId: j.playerId, name: p ? p.name : '', kind: j.kind, points: j.points, changed: j.changed,
        options: JUDGE_KINDS.map((k) => ({ kind: k, points: judgePoints(k, j.playedMs, j.artistOk) })),
      };
    }
    function rejudge(kind) {
      const j = game.lastJudge;
      if (!j || !JUDGE_KINDS.includes(kind) || kind === j.kind || !judgeEditState()) return;
      const p = game.players.get(j.playerId);
      const points = judgePoints(kind, j.playedMs, j.artistOk);
      const won = judgeWins(kind, j.artistOk);
      if (p) { p.score += points - j.points; p.correct += judgeCounts(kind) - judgeCounts(j.kind); }
      Object.assign(j, { kind, points, changed: true });
      const winner = won && p ? { id: p.id, name: p.name, color: p.color } : null;
      if (game.phase === 'reveal') {
        // 已經公布答案：只改這題的結果和分數，不倒回去讓別人再搶
        game.roundWinner = winner;
        game.roundPoints = won ? points : 0;
        game.roundKind = won ? kind : null;
        broadcast();
      } else if (won) {
        // 原本判答錯、音樂繼續在放：改成答對，這題直接結束公布答案
        game.paused = false;
        game.pausedFn = null;
        game.lastResult = { type: 'correct', playerId: j.playerId, points, choice: null, kind };
        reveal(winner, points, kind);
      } else {
        broadcast();
      }
    }
    // 鎖定作答時間：玩家說完了，倒數停住，讓主持人慢慢判定
    function lockAnswer() {
      const b = game.buzz;
      if (game.phase !== 'answering' || !b || b.locked || game.lastResult || game.paused || game.settings.mode !== 'judge') return;
      clearTimer();
      b.locked = true;
      b.leftMs = Math.max(0, b.deadline - Date.now());
      broadcast();
    }
    function expireAnswer(playerId) {
      const b = game.buzz;
      if (game.phase !== 'answering' || !b || b.playerId !== playerId || game.lastResult || game.paused) return;
      clearTimer();
      b.locked = true;
      b.expired = true;
      b.leftMs = 0;
      broadcast();
    }
    function adjustScore(payload) {
      const p = payload && game.players.get(payload.id);
      const delta = Math.round(Number(payload && payload.delta));
      if (!p || !delta || Math.abs(delta) > 5000 || ['lobby', 'loading'].includes(game.phase)) return;
      p.score += delta;
      broadcast();
    }

    function reveal(winner, points, kind = null) {
      clearTimer();
      pausePlaying();
      game.phase = 'reveal';
      game.paused = false;
      game.message = ''; // 「某首歌無法播放」只跟那一題有關
      game.roundWinner = winner;
      game.roundPoints = points;
      game.roundKind = winner ? kind : null;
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
      game.message = `「${song.title}」無法播放，已換下一首`;
      nextRound();
    }

    function backToLobby() {
      clearTimer();
      Object.assign(game, { phase: 'lobby', finalFx: false, heat: false, paused: false, rounds: [], roundIndex: -1, buzz: null, lastResult: null, lastJudge: null, message: '', error: '' });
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

    // stale＝只是太久沒收到心跳（手機切到別的 App、螢幕關了）：連線先留著，手機一回來送心跳就接回去，不用等它自己重連
    function markOffline(p, stale = false) {
      if (!p.connected) return;
      p.connected = false;
      if (!stale) p.conn = null;
      if (game.phase === 'lobby') game.players.delete(p.id);
      // 四選一要用手機作答，手機離線就當超過時間；口頭回答是用說的，手機斷線不影響，照常交給主持人判
      if (game.phase === 'answering' && game.settings.mode !== 'judge' && game.buzz && game.buzz.playerId === p.id && !game.lastResult) {
        resolveAnswer(p.id, false, null, true);
      }
      broadcast();
    }

    // 手機睡眠時連線常常不會正常關閉：用心跳偵測
    setInterval(() => {
      const now = Date.now();
      for (const p of playersArr()) if (p.connected && now - p.lastSeen > STALE_MS) markOffline(p, true);
      if (game.mod && now - game.mod.lastSeen > STALE_MS) { game.mod = null; broadcast(); }
    }, 2000);

    // 暫停：整個回合任何時候都能暫停（倒數、播放、作答中、答錯後的停頓、公布答案）
    function pause() {
      if (game.paused || !['countdown', 'playing', 'answering', 'reveal'].includes(game.phase)) return;
      if (game.phase === 'playing') pausePlaying();
      game.pausedLeft = game.timer ? Math.max(0, game.timerEndsAt - Date.now()) : 0;
      game.pausedFn = game.phase === 'answering' ? game.timerFn : null;
      clearTimer();
      game.paused = true;
      broadcast();
    }
    function resume() {
      if (!game.paused) return;
      game.paused = false;
      game.message = ''; // 「已接上剛才的遊戲」這類通知，在繼續遊戲後就過時了
      if (game.phase === 'countdown') {
        game.introMs = 0; // 開場暫停過：繼續時直接數 3、2、1，不再飛一次
        game.phaseEndsAt = Date.now() + countdownMs();
        broadcast();
        after(countdownMs(), startPlaying);
      } else if (game.phase === 'playing') {
        startPlaying();
      } else if (game.phase === 'reveal') {
        reveal(game.roundWinner, game.roundPoints, game.roundKind);
      } else if (game.phase === 'answering') {
        // 作答時間、答錯後的停頓都從暫停的地方接著算
        if (game.buzz && game.buzz.deadline && !game.lastResult && !game.buzz.locked) {
          game.buzz.deadline = Date.now() + game.pausedLeft;
          game.phaseEndsAt = game.buzz.deadline;
        }
        broadcast();
        if (game.pausedFn) after(game.pausedLeft, game.pausedFn);
      }
      game.pausedFn = null;
    }

    // ---------- 對外介面 ----------
    function host(action, payload) {
      switch (action) {
        case 'start': startGame(payload); break;
        case 'settings':
          if (game.phase === 'lobby') { applySettings(payload); game.error = ''; broadcast(); }
          break;
        case 'judge': {
          // 'title' 答對歌名、'both' 歌名和歌手都對、'artist' 只對歌手、'wrong' 答錯（舊版的 true／false 也接受）
          const v = payload === true ? 'title' : payload === false ? 'wrong' : payload;
          if (game.settings.mode === 'judge' && game.buzz && !game.paused && v === 'timeout') {
            resolveAnswer(game.buzz.playerId, false, null, true); // 真的沒在時間內說出答案
          } else if (game.settings.mode === 'judge' && game.buzz && !game.paused && ['title', 'both', 'artist', 'wrong'].includes(v)) {
            resolveAnswer(game.buzz.playerId, v !== 'wrong', null, false, v === 'wrong' ? null : v);
          }
          break;
        }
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
        case 'fx': if (!!payload !== !!game.finalFx) { game.finalFx = !!payload && game.phase === 'gameover'; broadcast(); } break;
        case 'skipFx': if (game.phase === 'gameover' && game.finalFx) { game.finalFx = false; game.fxSkip = (game.fxSkip || 0) + 1; broadcast(); } break;
        case 'pause': pause(); break;
        case 'resume': resume(); break;
        case 'rejudge': rejudge(payload); break;
        case 'adjust': adjustScore(payload); break;
        case 'lock': lockAnswer(); break;
        case 'invite': onInvite(); break;
        case 'refresh': broadcast(); break;
        case 'dropMod': // 換一組主持人連結：原本的主持人手機斷線
          if (game.mod) { send(game.mod.conn, { t: 'kicked', msg: '大螢幕換了一組新的主持人連結。要繼續當主持人，請重新掃描大螢幕上的主持人 QR Code' }); game.mod = null; broadcast(); }
          break;
        default: break;
      }
    }

    function playerMessage(conn, msg) {
      if (!msg || typeof msg !== 'object') return;
      const pid = conn.__pid;
      const p = pid && game.players.get(pid);
      if (p && p.conn === conn) p.lastSeen = Date.now();
      const isMod = !!(game.mod && game.mod.conn === conn);
      if (isMod) game.mod.lastSeen = Date.now();

      switch (msg.t) {
        case 'modJoin': {
          const key = modKey();
          if (!key || String(msg.key || '') !== key) {
            send(conn, { t: 'modResult', ok: false, error: '這個主持人連結已經失效。請在大螢幕上按「主持人連結」，再掃描一次。' });
            return;
          }
          // 一次只有一位主持人：新的手機接手，舊的那支會看到說明
          if (game.mod && game.mod.conn !== conn) {
            send(game.mod.conn, { t: 'kicked', msg: '另一支手機接手當主持人了' });
            try { game.mod.conn.close(); } catch (e) { /* */ }
          }
          game.mod = { id: String(msg.id || '').slice(0, 40), conn, lastSeen: Date.now() };
          conn.__mod = true;
          send(conn, { t: 'modResult', ok: true });
          broadcast();
          return;
        }
        case 'cmd':
          if (isMod && MOD_ACTIONS.has(msg.action)) host(msg.action, msg.payload);
          return;
        case 'join': {
          const id = String(msg.id || '').slice(0, 40);
          const name = String(msg.name || '').trim().slice(0, 12);
          const reply = (ok, error) => send(conn, { t: 'joinResult', ok, error });
          if (!id) return reply(false, '這支手機無法辨識，請重新整理頁面再加入');
          let pl = game.players.get(id);
          if (!pl) {
            if (!name) return reply(false, '請輸入暱稱');
            if (game.players.size >= MAX_PLAYERS) return reply(false, `這一局已經 ${MAX_PLAYERS} 組了，請等下一局再加入`);
            if (playersArr().some((x) => x.name === name)) return reply(false, '此暱稱已被使用');
            pl = { id, name, color: nextColor(), score: 0, correct: 0, conn: null, connected: false, lastSeen: 0 };
            game.players.set(id, pl);
          }
          if (pl.conn && pl.conn !== conn) { send(pl.conn, { t: 'kicked', msg: '你已在另一個分頁加入遊戲，這個分頁已中斷連線' }); try { pl.conn.close(); } catch (e) { /* */ } }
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
        case 'lock': {
          // 搶到的人自己按「鎖定」（口頭回答）：效果和主持人鎖定一樣
          if (!p || p.conn !== conn || !game.buzz || game.buzz.playerId !== pid) return;
          lockAnswer();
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
          if (isMod) { game.mod = null; broadcast(); return; }
          // 遊戲中離開：保留分數，用同一支手機回來就能接著玩（大廳裡離開就直接移除）
          if (p && p.conn === conn) {
            if (game.phase === 'lobby') { game.players.delete(pid); broadcast(); } else markOffline(p);
          }
          break;
        case 'color': {
          if (!p || p.conn !== conn || !['lobby', 'gameover'].includes(game.phase)) return;
          const c = String(msg.color || '');
          if (PLAYER_COLORS.includes(c) && !playersArr().some((x) => x !== p && x.color === c)) { p.color = c; broadcast(); }
          break;
        }
        case 'ping':
          if (p && p.conn === conn && !p.connected) { p.connected = true; broadcast(); }
          if (isMod || (p && p.conn === conn)) send(conn, { t: 'pong' });
          break;
        default: break;
      }
    }

    function connectionClosed(conn) {
      if (game.mod && game.mod.conn === conn) { game.mod = null; broadcast(); return; }
      const p = conn.__pid && game.players.get(conn.__pid);
      if (p && p.conn === conn) markOffline(p);
    }

    // ---------- 存檔：主機重新整理或關掉再開，可以從同一題接著玩 ----------
    function snapshot() {
      if (!['countdown', 'playing', 'answering', 'reveal', 'gameover'].includes(game.phase)) return null;
      return {
        savedAt: Date.now(),
        phase: game.phase === 'gameover' ? 'gameover' : 'round',
        settings: { ...game.settings },
        // 自選音樂的檔案重新整理後就讀不到了，不存題目
        rounds: game.settings.genre === 'local' ? [] : game.rounds,
        roundIndex: game.roundIndex,
        // 正在公布答案時，下次從下一題開始
        resumeAt: game.phase === 'reveal' ? game.roundIndex + 1 : game.roundIndex,
        players: playersArr().map((p) => ({ id: p.id, name: p.name, color: p.color, score: p.score, correct: p.correct })),
      };
    }

    function restore(snap) {
      if (!snap || Date.now() - snap.savedAt > SAVE_MAX_AGE || !Array.isArray(snap.players) || !snap.players.length) return false;
      applySettings(snap.settings);
      game.players = new Map(snap.players.map((p) => [p.id, { ...p, conn: null, connected: false, lastSeen: 0 }]));
      const canContinue = snap.phase === 'round' && snap.rounds.length && snap.resumeAt < snap.rounds.length;
      if (!canContinue) {
        game.rounds = snap.rounds || [];
        game.roundIndex = snap.roundIndex;
        game.phase = 'gameover';
        game.message = snap.phase === 'round'
          ? '自選音樂在重新整理後要重新選擇檔案，這局先顯示目前的排名'
          : '';
        broadcast();
        return true;
      }
      game.rounds = snap.rounds;
      game.roundIndex = snap.resumeAt - 1;
      nextRound(); // 從保存的那一題重新倒數
      clearTimer();
      game.paused = true;
      game.message = `已接上剛才的遊戲，從第 ${snap.resumeAt + 1} 題開始。玩家的手機會自動連回來，準備好就按「繼續遊戲」。`;
      broadcast();
      return true;
    }

    // 開發者模式的電腦玩家用：這一題四選一的正確選項
    const devCorrectIndex = () => { const song = current(); return song && Number.isInteger(song.correctIndex) ? song.correctIndex : -1; };

    return { host, playerMessage, connectionClosed, broadcast, snapshot, restore, devCorrectIndex };
  }

  return { create };
})();
