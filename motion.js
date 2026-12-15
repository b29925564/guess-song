/* 按鈕動態（主機、玩家、主持人三個畫面共用）
   手感參考卡牌遊戲：按鈕有重量、會彈。每個按鈕的位移、縮放、旋轉都是彈簧，朝目標彈過去，會稍微超過再回來。
   - 進場：一個畫面出現時，曲風像發牌一樣從下方帶著角度一張張飛進來，其他按鈕從上方落下
   - 平常：曲風很輕地漂浮、搖擺
   - 滑過（滑鼠）或用鍵盤、手把選到：放大、浮起、搖晃一下；滑鼠滑過時朝游標傾斜
   - 按住：壓扁一點、亮一下；放開時彈回來
   - 選中曲風：跳一下、搖晃，周圍噴出金粉，金邊的流光從這裡開始繞
   - 開始遊戲、再玩一局、加入遊戲：整個畫面震一下並噴出金粉
   只動直接放在背景上的按鈕（和液態玻璃同一批），對話框裡的按鈕維持原本的按壓效果。
   液態玻璃（bg.js）用 Motion.of(el) 讀每個按鈕現在的旋轉、縮放、浮起量，玻璃跟著一起變形。
   減少動態效果（系統設定或主機上的設定）：完全不動，按壓只改亮度（common.css） */
(() => {
  const root = document.documentElement;
  const lessMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const still = () => lessMotion.matches || root.classList.contains('rm');
  const SEL = '.btn-primary, .btn-ghost, .genre, .m-genres button';
  const BIG = '#start-btn, #again-btn, #a-main, #join-btn';   // 按下去整個畫面震一下的「大動作」
  const K = 380, C = 20;   // 彈簧的硬度和阻尼（阻尼比約 0.5）

  const isTile = (el) => el.classList.contains('genre') || (el.parentElement && el.parentElement.classList.contains('m-genres'));
  const keyOf = (el) => el.id ? '#' + el.id : el.dataset.id ? 'g:' + el.dataset.id : null;
  const pressed = (el) => el.getAttribute('aria-pressed') === 'true';
  const onBackground = (el) => (window.BG && BG.onBackground ? BG.onBackground(el) : !el.closest('dialog'));

  const state = new Map();   // 按鈕 → 彈簧狀態
  let ptrX = -1e4, ptrY = -1e4, raf = 0, lastT = 0, lastHeavy = 0, shakeAt = -1e4, shakeEl = null;

  function fresh(el) {
    return { el, tile: isTile(el), x: 0, y: 0, s: 1, r: 0, vx: 0, vy: 0, vs: 0, vr: 0,
      hover: 0, mouse: false, h: 0, press: false, flash: 0, phase: Math.random() * 6.283,
      picked: pressed(el), flowAt: 0, enterAt: 0, at: '' };
  }
  const wiggle = (m, amt) => { m.vr += (Math.random() < 0.5 ? -1 : 1) * amt; };

  // 選中曲風：跳一下、搖晃、噴金粉，金邊的流光從這一刻開始繞
  function picked(m) {
    m.flowAt = performance.now();
    m.vs += 3.2; wiggle(m, 260); burst(m.el, 18);
    go();
  }

  // 找出要動的按鈕；新出現的一批（換畫面）用發牌進場，重畫的同一個按鈕（同 id、同曲風）沿用原本的狀態
  function refresh() {
    refreshQueued = false;
    if (still()) { clear(); return; }
    const next = [...document.querySelectorAll(SEL)].filter((el) => el.getClientRects().length && onBackground(el));
    const gone = new Map();
    for (const [el, m] of state) if (!next.includes(el)) {
      state.delete(el); el.classList.remove('mo'); el.style.transform = '';
      const k = keyOf(el); if (k) gone.set(k, m);
    }
    const added = [];
    for (const el of next) {
      let m = state.get(el);
      if (m) { if (m.tile && pressed(el) && !m.picked) picked(m); m.picked = pressed(el); continue; }
      const old = gone.get(keyOf(el));
      if (old) {   // 同一個按鈕被重畫：沿用位置和速度
        m = Object.assign(old, { el, hover: 0, press: false, at: '' });
        if (m.tile && pressed(el) && !m.picked) picked(m);
        m.picked = pressed(el);
      } else { m = fresh(el); added.push(m); }
      state.set(el, m);
      el.classList.add('mo');
    }
    // 一次出現三個以上：發牌。只出現一兩個：從小一點彈出來
    const now = performance.now(), vh = innerHeight;
    added.forEach((m, i) => {
      if (added.length >= 3) {
        m.y = m.tile ? vh * 0.7 : -vh * 0.25; m.x = (Math.random() - 0.5) * 60;
        m.r = (Math.random() - 0.5) * 24; m.s = 0.85; m.enterAt = now + i * 45;
      } else m.s = 0.86;
    });
    // 發牌時卡片從畫面外飛進來，會讓頁面暫時變長（出現捲軸、版面跳一下），所以這段時間把頁面裁切起來。
    // 頁面本來就比畫面長、或已經捲下去時（例如字放到很大）不裁，免得捲動位置跑掉
    if (added.length >= 3 && scrollY === 0 && root.scrollHeight <= innerHeight + 1) {
      root.classList.add('dealing');
      clearTimeout(dealTimer);
      dealTimer = setTimeout(() => root.classList.remove('dealing'), added.length * 45 + 1200);
    }
    go();
  }
  let refreshQueued = false, dealTimer = 0;
  const queue = () => { if (!refreshQueued) { refreshQueued = true; requestAnimationFrame(refresh); } };

  function clear() {
    for (const [el] of state) { el.classList.remove('mo'); el.style.transform = ''; }
    state.clear();
    if (shakeEl) { shakeEl.style.transform = ''; shakeEl = null; }
    parts = []; if (fx) fx.hidden = true;
  }

  // ---------- 金粉噴發（一張蓋在最上面、不擋點擊的畫布，用完就藏起來） ----------
  let fx = null, g2 = null, parts = [];
  function burst(el, n) {
    if (still()) return;
    if (!fx) {
      fx = document.createElement('canvas');
      fx.setAttribute('aria-hidden', 'true');
      fx.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:2147483000';
      document.body.append(fx); g2 = fx.getContext('2d');
    }
    fx.hidden = false;
    const b = el.getBoundingClientRect(), cx = b.left + b.width / 2, cy = b.top + b.height / 2;
    for (let k = 0; k < n; k++) {
      const a = Math.random() * 6.283, sp = 180 + Math.random() * 320;
      parts.push({ x: cx + Math.cos(a) * b.width * 0.45, y: cy + Math.sin(a) * b.height * 0.45,
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 120, life: 0, max: 0.55 + Math.random() * 0.4,
        sz: 2.5 + Math.random() * 3.5, tw: Math.random() * 6 });
    }
  }
  function drawParts(dt) {
    if (!fx || fx.hidden) return;
    const d = devicePixelRatio || 1, W = Math.round(fx.clientWidth * d), H = Math.round(fx.clientHeight * d);
    if (fx.width !== W || fx.height !== H) { fx.width = W; fx.height = H; }
    g2.clearRect(0, 0, W, H);
    parts = parts.filter((p) => (p.life += dt) < p.max);
    if (!parts.length) { fx.hidden = true; return; }
    for (const p of parts) {
      p.vy += 520 * dt; p.vx *= 0.985; p.x += p.vx * dt; p.y += p.vy * dt;
      const k = 1 - p.life / p.max, tw = 0.6 + 0.4 * Math.sin(p.life * 30 + p.tw);
      g2.fillStyle = `rgba(255,${200 + 40 * tw | 0},${120 + 60 * tw | 0},${(k * tw).toFixed(3)})`;
      const r0 = (p.sz * k + 0.5) * d, l0 = r0 * (2.2 + 1.6 * tw), x = p.x * d, y = p.y * d;
      // 小圓點加四道細光芒，和背景的金粉一樣
      g2.beginPath(); g2.arc(x, y, r0 * 0.6, 0, 6.283); g2.fill();
      g2.fillRect(x - l0, y - r0 * 0.18, l0 * 2, r0 * 0.36); g2.fillRect(x - r0 * 0.18, y - l0, r0 * 0.36, l0 * 2);
    }
  }

  // ---------- 每一格 ----------
  function go() { if (!raf && !document.hidden && state.size) raf = requestAnimationFrame(frame); }
  function frame(now) {
    raf = 0;
    if (still() || document.hidden) { lastT = 0; return; }
    const dt = lastT ? Math.min(0.034, (now - lastT) / 1000) : 1 / 60;
    // 只剩曲風在漂浮時用 30 fps（省電）；有東西在彈、在噴金粉時每格都算
    if (now - lastHeavy > 400 && lastT && now - lastT < 32) { raf = requestAnimationFrame(frame); return; }
    lastT = now;
    const t = now / 1000;
    let heavy = parts.length > 0 || now - shakeAt < 350, sway = false;
    for (const m of state.values()) {
      const el = m.el, active = now >= m.enterAt;
      m.h += (m.hover - m.h) * Math.min(1, dt * 14);
      let ts = 1 + (m.tile ? 0.045 : 0.06) * m.h, ty = -4 * m.h, tr = 0, tx = 0;
      if (m.mouse && m.hover) {   // 朝游標傾斜、移一點
        const b = el.getBoundingClientRect();
        const fx_ = Math.max(-1.2, Math.min(1.2, (ptrX - (b.left + b.width / 2)) / (b.width / 2)));
        const fy_ = Math.max(-1.2, Math.min(1.2, (ptrY - (b.top + b.height / 2)) / (b.height / 2)));
        tr = fx_ * (m.tile ? 2.2 : 3) * m.h; tx = fx_ * 3 * m.h; ty += fy_ * 2 * m.h;
      }
      if (m.press) { ts = 0.94; ty = 1; }
      if (m.tile) { sway = true; tr += Math.sin(t * 0.9 + m.phase) * 0.7; ty += Math.sin(t * 1.3 + m.phase * 1.7) * 2; }
      if (!active) { ts = m.s; tx = m.x; ty = m.y; tr = m.r; }
      m.vx += (K * (tx - m.x) - C * m.vx) * dt; m.x += m.vx * dt;
      m.vy += (K * (ty - m.y) - C * m.vy) * dt; m.y += m.vy * dt;
      m.vs += (K * (ts - m.s) - C * m.vs) * dt; m.s += m.vs * dt;
      m.vr += (K * (tr - m.r) - C * 1.1 * m.vr) * dt; m.r += m.vr * dt;
      m.flash = Math.max(0, m.flash - dt * 5);
      if (!active || m.flash > 0 || Math.abs(m.h - m.hover) > 0.01 || Math.abs(m.vx) + Math.abs(m.vy) > 8 || Math.abs(m.vr) > 4 || Math.abs(m.vs) > 0.05) heavy = true;
      const rest = !m.tile && !m.hover && !m.press && Math.abs(m.x) + Math.abs(m.y) < 0.02 && Math.abs(m.r) < 0.01 && Math.abs(m.s - 1) < 0.0005
        && Math.abs(m.vx) + Math.abs(m.vy) + Math.abs(m.vr) < 0.05 && Math.abs(m.vs) < 0.001;
      const tf = rest ? '' : `translate(${m.x.toFixed(2)}px,${m.y.toFixed(2)}px) rotate(${m.r.toFixed(3)}deg) scale(${m.s.toFixed(4)})`;
      if (tf !== m.at) { el.style.transform = tf; m.at = tf; }
      if (rest) { m.x = m.y = m.r = m.vx = m.vy = m.vr = m.vs = 0; m.s = 1; }
      else sway = true;
    }
    // 畫面震一下（約 0.35 秒，越來越小）
    if (shakeEl) {
      const st = (now - shakeAt) / 1000;
      if (st < 0.35) { const a = (1 - st / 0.35) * 6; shakeEl.style.transform = `translate(${(Math.sin(st * 90) * a).toFixed(2)}px,${(Math.cos(st * 73) * a * 0.6).toFixed(2)}px)`; }
      else { shakeEl.style.transform = ''; shakeEl = null; }
    }
    drawParts(dt);
    if (heavy) lastHeavy = now;
    // 有東西在彈時，玻璃當下跟著重畫（不會慢一格）；只剩曲風在漂浮時交給背景自己 30 fps 的重畫，不多花力氣
    if (heavy && window.BG && BG.paint) BG.paint(now);
    if (sway || heavy || shakeEl || parts.length) raf = requestAnimationFrame(frame);
  }

  // ---------- 互動 ----------
  const pick = (e) => { const el = e.target.closest ? e.target.closest('.mo') : null; return el && !el.disabled ? state.get(el) : null; };
  addEventListener('pointermove', (e) => { ptrX = e.clientX; ptrY = e.clientY; }, { passive: true });
  addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return;
    const m = pick(e); if (!m || m.hover) return;
    m.hover = 1; m.mouse = true; wiggle(m, 90); ptrX = e.clientX; ptrY = e.clientY; go();
  });
  addEventListener('pointerout', (e) => {
    const m = pick(e); if (!m || (e.relatedTarget && m.el.contains(e.relatedTarget))) return;
    if (m.mouse) { m.hover = 0; m.mouse = false; } m.press = false; go();
  });
  addEventListener('pointerdown', (e) => { const m = pick(e); if (m) { m.press = true; m.flash = 1; go(); } });
  const release = () => { for (const m of state.values()) if (m.press) { m.press = false; m.vs += 2.2; } go(); };
  addEventListener('pointerup', release); addEventListener('pointercancel', release);
  // 鍵盤、手把選到：和滑過一樣浮起來
  document.addEventListener('focusin', (e) => {
    const m = pick(e); if (!m || !m.el.matches(':focus-visible')) return;
    m.hover = 1; wiggle(m, 60); go();
  });
  document.addEventListener('focusout', (e) => { const m = pick(e); if (m && !m.mouse) { m.hover = 0; go(); } });
  document.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) { const m = pick(e); if (m) { m.press = true; m.flash = 1; go(); } }
  });
  document.addEventListener('keyup', (e) => { if (e.key === 'Enter' || e.key === ' ') release(); });
  // 按下去之後：大動作震畫面、噴金粉；曲風的效果由 aria-pressed 變成 true 觸發（遙控選的也會有）；其他按鈕彈一下
  document.addEventListener('click', (e) => {
    const m = pick(e); if (!m || still()) return;
    if (m.el.matches(BIG)) {
      m.vs += 2.5; burst(m.el, 26);
      shakeEl = document.querySelector('main'); shakeAt = performance.now();
    } else if (!m.tile) { m.vs += 1.6; wiggle(m, 120); }
    go();
  });

  function start() {
    // 換畫面、重畫曲風、選中曲風…都重新找一次（不看 style，避免自己改 transform 又觸發自己）
    new MutationObserver(queue).observe(document.body, { subtree: true, childList: true, attributes: true,
      attributeFilter: ['hidden', 'class', 'open', 'disabled', 'aria-pressed'] });
    new MutationObserver(queue).observe(root, { attributes: true, attributeFilter: ['class'] });
    lessMotion.addEventListener('change', queue);
    document.addEventListener('visibilitychange', () => { lastT = 0; go(); });
    addEventListener('resize', queue);
    queue();
  }
  window.Motion = { of: (el) => state.get(el) };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
