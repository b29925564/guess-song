// 開發者模式：大螢幕網址加 ?dev 才會出現，一般玩家看不到。
// 在大螢幕這台電腦上加「電腦玩家」，不用手機就能測多人：會自己搶答，四選一模式自己作答（口頭回答模式由主持人判定）。
// 電腦玩家直接接在遊戲引擎上（不經過網路），對引擎來說就和一支真的手機一樣。
window.DevMode = (() => {
  const on = new URLSearchParams(location.search).has('dev');
  if (!on) return { on: false, init() {} };

  const SS_KEY = 'gsp-dev-bots';
  const MAX_PLAYERS = 10;
  const BUZZ_CHANCE = 0.6;   // 每段播放有多少機率會搶
  const CORRECT_CHANCE = 0.55; // 四選一答對的機率
  const rand = (a, b) => a + Math.random() * (b - a);
  const bots = new Map(); // id -> bot

  let engine = null;
  let correctIndex = () => -1;
  let lastState = null;

  function makeBot(n) {
    const id = `bot${n}`;
    const bot = { id, n, name: `電腦 ${n}`, timers: new Set(), playKey: '', answerKey: '' };
    const later = (ms, fn) => { const t = setTimeout(() => { bot.timers.delete(t); fn(); }, ms); bot.timers.add(t); return t; };
    const clear = () => { bot.timers.forEach(clearTimeout); bot.timers.clear(); };
    bot.conn = {
      open: true,
      // 引擎在 broadcast 裡同步呼叫 send：一律延後處理，避免在引擎更新到一半時又送訊息回去
      send(msg) { if (bot.conn.open) setTimeout(() => onMessage(msg), 0); },
      close() { stop(); },
    };
    const toEngine = (msg) => { if (bot.conn.open) engine.playerMessage(bot.conn, msg); };
    function stop() {
      if (!bot.conn.open) return;
      bot.conn.open = false;
      clear();
      clearInterval(bot.ping);
      bots.delete(id);
      save();
      renderPanel();
    }
    bot.stop = stop;
    bot.leave = () => { toEngine({ t: 'leave' }); stop(); };

    function onMessage(msg) {
      if (msg.t === 'kicked') { stop(); return; }
      if (msg.t === 'joinResult' && !msg.ok) { stop(); return; }
      if (msg.t !== 'state') return;
      const s = msg.s;
      // 搶答：每一段播放（開始播、答錯後接著播、暫停後繼續）重新決定要不要搶、什麼時候搶
      if (s.phase === 'playing' && !s.paused && !s.locked) {
        const key = `${s.round}-${s.phaseEndsAt}`;
        if (key !== bot.playKey) {
          bot.playKey = key;
          clear();
          const left = s.phaseEndsAt - s.serverNow;
          if (left > 2000 && Math.random() < BUZZ_CHANCE) {
            // 偏向早一點搶，但不會一開始就搶
            const ms = 1200 + (left - 1800) * Math.pow(Math.random(), 1.6);
            bot.buzzTimer = later(ms, () => toEngine({ t: 'buzz' }));
          }
        }
      } else {
        clearTimeout(bot.buzzTimer); // 別人搶到、公布答案或暫停：這段播放不搶了
        if (s.paused) bot.playKey = '';
      }
      // 四選一：搶到後想一下再選
      if (s.myTurn && Array.isArray(s.choices)) {
        const key = `${s.round}-${s.answerDeadline}`;
        if (key !== bot.answerKey) {
          bot.answerKey = key;
          later(rand(800, Math.min(3000, Math.max(900, s.answerMs - 1500))), () => {
            const right = correctIndex();
            const wrong = s.choices.map((_, i) => i).filter((i) => i !== right && !(s.wrongChoices || []).includes(i));
            const pick = right >= 0 && (Math.random() < CORRECT_CHANCE || !wrong.length) ? right : wrong[Math.floor(Math.random() * wrong.length)];
            if (pick !== undefined) toEngine({ t: 'answer', choice: pick });
          });
        }
      }
    }

    bot.start = () => {
      bots.set(id, bot);
      toEngine({ t: 'join', id, name: bot.name });
      // 心跳：引擎 12 秒沒收到訊息會當成離線
      bot.ping = setInterval(() => toEngine({ t: 'ping' }), 3000);
      save();
      renderPanel();
    };
    return bot;
  }

  function save() {
    try { sessionStorage.setItem(SS_KEY, JSON.stringify([...bots.keys()].map((k) => Number(k.slice(3))))); } catch (e) { /* */ }
  }

  // 名字被真的玩家用掉、或人數已滿就不加
  function addBot() {
    const ps = (lastState && lastState.players) || [];
    if (ps.length >= MAX_PLAYERS) return;
    const names = new Set(ps.map((p) => p.name));
    let n = 1;
    while (bots.has(`bot${n}`) || names.has(`電腦 ${n}`)) n += 1;
    makeBot(n).start();
  }
  function removeBot() {
    const last = [...bots.values()].sort((a, b) => b.n - a.n)[0];
    if (last) last.leave();
  }

  // ---------- 面板：左下角，只有開發者模式看得到 ----------
  let panel = null;
  function buildPanel() {
    const css = document.createElement('style');
    css.textContent = `
      #dev-panel { position: fixed; z-index: 2147483000; left: max(0.75rem, env(safe-area-inset-left)); bottom: max(0.75rem, env(safe-area-inset-bottom));
        display: flex; align-items: center; gap: 0.25rem; padding: 0.25rem 0.25rem 0.25rem 1rem; border-radius: 999px;
        background: var(--card); border: 2px solid var(--line); color: var(--text); font-size: 1rem; font-weight: 700;
        -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px); }
      #dev-panel .dev-label { white-space: nowrap; color: var(--muted); }
      #dev-panel .dev-count { min-width: 1.5em; text-align: center; font-variant-numeric: tabular-nums; }
      #dev-panel button { width: 2.75rem; height: 2.75rem; border-radius: 50%; border: 0; background: transparent; color: var(--text);
        font: inherit; font-size: 1.4rem; line-height: 1; cursor: pointer; display: grid; place-items: center; }
      #dev-panel button:hover:not(:disabled) { background: var(--surface-2, rgba(255,255,255,.08)); }
      #dev-panel button:disabled { opacity: 0.38; cursor: default; }
      #dev-panel button:focus-visible { outline: 2px solid var(--text); outline-offset: -2px; }`;
    document.head.appendChild(css);
    panel = document.createElement('div');
    panel.id = 'dev-panel';
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-label', '開發者模式：電腦玩家');
    panel.innerHTML = `<span class="dev-label">電腦玩家</span>
      <button type="button" data-dev="-" aria-label="減少一位電腦玩家">−</button>
      <span class="dev-count" aria-live="polite">0</span>
      <button type="button" data-dev="+" aria-label="增加一位電腦玩家">+</button>`;
    panel.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-dev]');
      if (!b) return;
      if (b.dataset.dev === '+') addBot(); else removeBot();
      b.blur(); // 不讓焦點留在按鈕上：大螢幕的空白鍵／方向鍵快捷鍵照常可用
    });
    document.body.appendChild(panel);
  }
  function renderPanel() {
    if (!panel) return;
    const full = ((lastState && lastState.players) || []).length >= MAX_PLAYERS;
    panel.querySelector('.dev-count').textContent = bots.size;
    panel.querySelector('[data-dev="-"]').disabled = !bots.size;
    panel.querySelector('[data-dev="+"]').disabled = full;
  }

  function init(eng, opts = {}) {
    engine = eng;
    if (opts.correctIndex) correctIndex = opts.correctIndex;
    buildPanel();
    // 大螢幕重新整理：把剛才的電腦玩家接回來（同一個 id，分數會接上）
    let saved = [];
    try { saved = JSON.parse(sessionStorage.getItem(SS_KEY) || '[]'); } catch (e) { /* */ }
    setTimeout(() => saved.filter((n) => Number.isInteger(n) && n > 0).forEach((n) => makeBot(n).start()), 300);
    renderPanel();
  }

  // host.js 每次收到新狀態都會通知
  function onState(s) { lastState = s; renderPanel(); }

  return { on: true, init, onState };
})();
