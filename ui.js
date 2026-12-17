// 三個畫面（大螢幕、玩家手機、主持人手機）共用的小工具：
// 偏好設定、外觀（跟隨系統／淺色／深色）、確認對話框、數字格式、手機連線
window.UI = (() => {
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* */ } },
    remove(k) { try { localStorage.removeItem(k); } catch (e) { /* */ } },
    json(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } },
  };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // 1,000 以上加千分位逗號；負數用連字號（-50）
  const fmt = (n) => Number(n || 0).toLocaleString('en-US');

  // ---------- 圖示：Phosphor Icons 2.1（MIT License, Copyright (c) 2023 Phosphor Icons） ----------
  // 路徑直接取自 @phosphor-icons/core 的 SVG，沒有自己畫。用法：UI.icon('check')
  const ICON_PATHS = {
    up: 'M215.39,163.06A8,8,0,0,1,208,168H48a8,8,0,0,1-5.66-13.66l80-80a8,8,0,0,1,11.32,0l80,80A8,8,0,0,1,215.39,163.06Z',
    down: 'M213.66,101.66l-80,80a8,8,0,0,1-11.32,0l-80-80A8,8,0,0,1,48,88H208a8,8,0,0,1,5.66,13.66Z',
    check: 'M232.49,80.49l-128,128a12,12,0,0,1-17,0l-56-56a12,12,0,1,1,17-17L96,183,215.51,63.51a12,12,0,0,1,17,17Z',
    x: 'M208.49,191.51a12,12,0,0,1-17,17L128,145,64.49,208.49a12,12,0,0,1-17-17L111,128,47.51,64.49a12,12,0,0,1,17-17L128,111l63.51-63.52a12,12,0,0,1,17,17L145,128Z',
    star: 'M234.29,114.85l-45,38.83L203,211.75a16.4,16.4,0,0,1-24.5,17.82L128,198.49,77.47,229.57A16.4,16.4,0,0,1,53,211.75l13.76-58.07-45-38.83A16.46,16.46,0,0,1,31.08,86l59-4.76,22.76-55.08a16.36,16.36,0,0,1,30.27,0l22.75,55.08,59,4.76a16.46,16.46,0,0,1,9.37,28.86Z',
    bell: 'M24,180H232a12,12,0,0,0,0-24h-4.09A100.16,100.16,0,0,0,140,60.72V44h12a12,12,0,0,0,0-24H104a12,12,0,0,0,0,24h12V60.72A100.16,100.16,0,0,0,28.09,156H24a12,12,0,0,0,0,24ZM128,84a76.09,76.09,0,0,1,75.89,72H52.11A76.09,76.09,0,0,1,128,84ZM244,208a12,12,0,0,1-12,12H24a12,12,0,0,1,0-24H232A12,12,0,0,1,244,208Z', // call-bell（櫃檯服務鈴）
    warn: 'M128,20A108,108,0,1,0,236,128,108.12,108.12,0,0,0,128,20Zm0,192a84,84,0,1,1,84-84A84.09,84.09,0,0,1,128,212Zm-12-80V80a12,12,0,0,1,24,0v52a12,12,0,0,1-24,0Zm28,40a16,16,0,1,1-16-16A16,16,0,0,1,144,172Z',
    speak: 'M152.5,164.53a72,72,0,1,0-89,0,124.08,124.08,0,0,0-48.69,35.75,12,12,0,0,0,18.38,15.44C46.88,199.42,71,180,108,180s61.12,19.42,74.81,35.72a12,12,0,1,0,18.38-15.44A124,124,0,0,0,152.5,164.53ZM60,108a48,48,0,1,1,48,48A48.05,48.05,0,0,1,60,108Zm192,0a143.09,143.09,0,0,1-11.61,56.73,12,12,0,1,1-22-9.46,120.48,120.48,0,0,0,0-94.54,12,12,0,1,1,22-9.46A143.09,143.09,0,0,1,252,108ZM207,64.76a108.26,108.26,0,0,1,0,86.48,12,12,0,0,1-22-9.62,84.35,84.35,0,0,0,0-67.24,12,12,0,1,1,22-9.62Z',
    hand: 'M188,84a32,32,0,0,0-8,1V60a32,32,0,0,0-43.21-30A32,32,0,0,0,76,44v1A32,32,0,0,0,36,76v76a92,92,0,0,0,184,0V116A32,32,0,0,0,188,84Zm8,68a68,68,0,0,1-136,0V76a8,8,0,0,1,16,0v40a12,12,0,0,0,24,0V44a8,8,0,0,1,16,0v64a12,12,0,0,0,24,0V60a8,8,0,0,1,16,0v65.4A52.09,52.09,0,0,0,116,176a12,12,0,0,0,24,0,28,28,0,0,1,28-28,12,12,0,0,0,12-12V116a8,8,0,0,1,16,0Z',
    sidebar: 'M216,36H40A20,20,0,0,0,20,56V200a20,20,0,0,0,20,20H216a20,20,0,0,0,20-20V56A20,20,0,0,0,216,36ZM44,60H76V196H44ZM212,196H100V60H212Z',
    play: 'M234.49,111.07,90.41,22.94A20,20,0,0,0,60,39.87V216.13a20,20,0,0,0,30.41,16.93l144.08-88.13a19.82,19.82,0,0,0,0-33.86ZM84,208.85V47.15L216.16,128Z', // Phosphor play（bold）
    pause: 'M216,48V208a16,16,0,0,1-16,16H160a16,16,0,0,1-16-16V48a16,16,0,0,1,16-16h40A16,16,0,0,1,216,48ZM96,32H56A16,16,0,0,0,40,48V208a16,16,0,0,0,16,16H96a16,16,0,0,0,16-16V48A16,16,0,0,0,96,32Z',
    caret: 'M184.49,136.49l-80,80a12,12,0,0,1-17-17L159,128,87.51,56.49a12,12,0,1,1,17-17l80,80A12,12,0,0,1,184.49,136.49Z',
    lock: 'M208,76H180V56A52,52,0,0,0,76,56V76H48A20,20,0,0,0,28,96V208a20,20,0,0,0,20,20H208a20,20,0,0,0,20-20V96A20,20,0,0,0,208,76ZM100,56a28,28,0,0,1,56,0V76H100ZM204,204H52V100H204Zm-60-52a16,16,0,1,1-16-16A16,16,0,0,1,144,152Z',
    music: 'M212.92,17.71a7.89,7.89,0,0,0-6.86-1.46l-128,32A8,8,0,0,0,72,56V166.1A36,36,0,1,0,88,196V102.25l112-28V134.1A36,36,0,1,0,216,164V24A8,8,0,0,0,212.92,17.71Z',
  };
  (function injectSprite() {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
    svg.innerHTML = Object.entries(ICON_PATHS)
      .map(([k, d]) => `<symbol id="i-${k}" viewBox="0 0 256 256"><path fill="currentColor" d="${d}"/></symbol>`).join('');
    const put = () => document.body.prepend(svg);
    if (document.body) put(); else document.addEventListener('DOMContentLoaded', put);
  })();
  const icon = (name, cls = '') => `<svg class="ic${cls ? ' ' + cls : ''}" aria-hidden="true" focusable="false"><use href="#i-${name}"/></svg>`;

  // ---------- 外觀：每個人都能在自己的裝置上選 ----------
  // 淺色模式暫時藏起來：全部固定用深色，外觀選項也不顯示。
  // 淺色的配色和程式都還在，要恢復時把這裡改成 true，並把三個頁面 <head> 裡的 L=false 改成 L=true
  const LIGHT_MODE = false;
  if (LIGHT_MODE) document.documentElement.classList.add('light-ok');
  const THEME_KEY = 'gsp-theme';
  const mq = window.matchMedia ? matchMedia('(prefers-color-scheme: light)') : null;
  let themePref = store.get(THEME_KEY, 'system');
  if (!['system', 'light', 'dark'].includes(themePref)) themePref = 'system';
  const resolvedTheme = () => (!LIGHT_MODE ? 'dark' : themePref === 'system' ? (mq && mq.matches ? 'light' : 'dark') : themePref);
  function applyTheme() {
    const root = document.documentElement;
    root.dataset.theme = resolvedTheme();
    // 讓瀏覽器的網址列、捲軸和表單控制項跟著變
    let meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) { meta = document.createElement('meta'); meta.name = 'theme-color'; document.head.appendChild(meta); }
    meta.content = getComputedStyle(root).getPropertyValue('--bg').trim() || '#0b0708';
    document.querySelectorAll('[data-appearance]').forEach((seg) => {
      seg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === themePref)));
    });
  }
  if (mq) {
    const onChange = () => { if (themePref === 'system') applyTheme(); };
    if (mq.addEventListener) mq.addEventListener('change', onChange); else mq.addListener(onChange);
  }
  function bindAppearance(root = document) {
    root.querySelectorAll('[data-appearance]').forEach((seg) => {
      if (seg.__bound) return;
      seg.__bound = true;
      seg.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-v]');
        if (!b) return;
        themePref = b.dataset.v;
        store.set(THEME_KEY, themePref);
        applyTheme();
      });
    });
    applyTheme();
  }

  // ---------- 確認對話框：頁面裡的 <dialog>，不用瀏覽器的 confirm()（confirm() 會讓全螢幕跳出來） ----------
  let dlgSeq = 0;
  function confirmDialog({ title, body = '', ok = '確定', cancel = '取消', danger = false }) {
    return new Promise((resolve) => {
      const id = `cf${++dlgSeq}`;
      const d = document.createElement('dialog');
      d.className = 'confirm sheet';
      d.setAttribute('aria-labelledby', `${id}-t`);
      if (body) d.setAttribute('aria-describedby', `${id}-b`);
      d.innerHTML = `<h2 id="${id}-t">${esc(title)}</h2>${body ? `<p id="${id}-b">${esc(body)}</p>` : ''}
        <div class="confirm-actions">
          <button type="button" class="btn-ghost" value="cancel">${esc(cancel)}</button>
          <button type="button" class="${danger ? 'btn-danger' : 'btn-primary'}" value="ok">${esc(ok)}</button>
        </div>`;
      const prev = document.activeElement;
      d.addEventListener('click', (e) => {
        const b = e.target.closest('button[value]');
        if (b) d.close(b.value);
      });
      d.addEventListener('close', () => {
        resolve(d.returnValue === 'ok');
        d.remove();
        if (prev && prev.focus && document.contains(prev)) prev.focus({ preventScroll: true });
      });
      // 放在全螢幕的元素裡面，才不會被擋住
      (document.fullscreenElement && document.fullscreenElement !== document.documentElement ? document.fullscreenElement : document.body).appendChild(d);
      d.showModal();
      // 會刪東西或結束的動作，預設停在「取消」
      d.querySelector(danger ? 'button[value=cancel]' : 'button[value=ok]').focus();
    });
  }

  // ---------- PeerJS 設定（測試時可以用 ?peer=host:port 指到自架伺服器） ----------
  const params = new URLSearchParams(location.search);
  const peerParam = params.get('peer');
  const peerOpts = { debug: 1 };
  if (peerParam) {
    const [h, port] = peerParam.split(':');
    Object.assign(peerOpts, { host: h, port: Number(port) || 9000, path: '/', secure: location.protocol === 'https:' });
  }
  const cleanCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);

  // ---------- 手機連到大螢幕：斷線自動重連、心跳 ----------
  // opts: room(), onOpen(), onData(msg), onOffline(isOffline), onUnavailable() → true 表示不要再重試
  function client(opts) {
    let peer = null;
    let conn = null;
    let want = false;
    let retryTimer = 0;
    let openTimer = 0;
    let lastHeard = 0;
    let delay = 1500;
    const send = (msg) => { try { if (conn && conn.open) conn.send(msg); } catch (e) { /* */ } };
    function cleanup() {
      clearTimeout(retryTimer);
      clearTimeout(openTimer);
      if (conn) { if (conn.removeAllListeners) conn.removeAllListeners(); try { conn.close(); } catch (e) { /* */ } }
      if (peer) { if (peer.removeAllListeners) peer.removeAllListeners(); try { peer.destroy(); } catch (e) { /* */ } }
      conn = null;
      peer = null;
    }
    function connect() {
      cleanup();
      want = true;
      peer = new Peer(peerOpts);
      openTimer = setTimeout(lost, 12000);
      peer.on('open', () => {
        conn = peer.connect(`gsp-${opts.room()}`, { serialization: 'json', reliable: true });
        conn.on('open', () => {
          clearTimeout(openTimer);
          delay = 1500;
          lastHeard = Date.now();
          opts.onOffline(false);
          opts.onOpen();
        });
        conn.on('data', (msg) => { lastHeard = Date.now(); opts.onData(msg); });
        conn.on('close', lost);
        conn.on('error', lost);
      });
      peer.on('error', (err) => {
        if (err && err.type === 'peer-unavailable' && opts.onUnavailable && opts.onUnavailable()) { stop(); return; }
        lost();
      });
    }
    function lost() {
      if (!want) return;
      cleanup();
      opts.onOffline(true);
      retryTimer = setTimeout(connect, delay);
      delay = Math.min(delay * 1.5, 6000);
    }
    function stop() { want = false; cleanup(); }
    setInterval(() => {
      if (!conn || !conn.open) return;
      send({ t: 'ping' });
      if (Date.now() - lastHeard > 12000) lost();
    }, 3000);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && want && (!conn || !conn.open)) { delay = 500; lost(); }
    });
    return { connect, stop, send, isOpen: () => !!(conn && conn.open), wanted: () => want };
  }

  // 字型只會下載畫面上用到的字的那幾段（fonts/swei.css）。歌名、歌手事先知道時先叫瀏覽器載好，公布答案時字已經在了。
  // 回傳的 Promise 在字都載好（或載入失敗）時完成，開局前可以等它，播放中就不會中途換字型
  // 直接載入會用到的 FontFace：跟畫面一樣照字型清單順序（Outfit UI → Swei Marker → Swei Marker Rare）找第一個涵蓋這個字的檔。
  // 不用 document.fonts.load：它會把同 family 裡 unicode-range 範圍有碰到的檔全部下載（Rare 分段檔的範圍很寬）
  const FONT_ORDER = ['Outfit UI', 'Swei Marker', 'Swei Marker Rare'];
  let faceIndex = null;
  function buildFaceIndex() {
    faceIndex = [];
    if (!document.fonts || !document.fonts.forEach) return;
    document.fonts.forEach((f) => {
      const fam = f.family.replace(/["']/g, '');
      const order = FONT_ORDER.indexOf(fam);
      if (order < 0) return;
      const ranges = String(f.unicodeRange || 'U+0-10FFFF').split(',').map((r) => {
        const [x, y] = r.trim().replace(/^U\+/i, '').split('-');
        return [parseInt(x, 16), parseInt(y || x, 16)];
      });
      faceIndex.push({ f, order, weight: String(f.weight), ranges });
    });
    faceIndex.sort((p, q) => p.order - q.order);
  }
  const fontsAsked = new Map();
  function preloadGlyphs(text) {
    if (!document.fonts || !window.FontFace) return Promise.resolve();
    if (!faceIndex || !faceIndex.length) buildFaceIndex();
    const chars = [...new Set(String(text || ''))].filter((c) => c.trim());
    const fresh = chars.filter((c) => !fontsAsked.has(c));
    if (fresh.length) {
      const faces = new Set();
      for (const c of fresh) {
        const cp = c.codePointAt(0);
        for (const w of ['400', '700', '900']) {
          const hit = faceIndex.find((x) => x.weight === w && x.ranges.some(([lo, hi]) => cp >= lo && cp <= hi));
          if (hit) faces.add(hit.f);
        }
      }
      const p = Promise.all([...faces].map((f) => f.load().catch(() => {})));
      fresh.forEach((c) => fontsAsked.set(c, p));
    }
    return Promise.all([...new Set(chars.map((c) => fontsAsked.get(c)))]);
  }
  // 歌名、歌手的常用字檔（fonts/swei-hot.js 列出每檔的代表字）：網頁閒下來時先下載，之後的歌名幾乎都不用再等
  function warmFonts() {
    const go = () => preloadGlyphs(window.SWEI_HOT || '');
    if (document.readyState === 'complete') (window.requestIdleCallback || setTimeout)(go, { timeout: 2000 });
    else addEventListener('load', () => (window.requestIdleCallback || setTimeout)(go, { timeout: 2000 }), { once: true });
  }
  warmFonts();

  // 名字很長時：字縮小到放得下（最多 data-lines 行，預設 2），整個名字都看得到，不截斷也不超出名牌。
  // 畫面大小改變、字型載入完成時從原本字級重新量
  function fitText(el) {
    if (!el || !el.isConnected) return;
    el.style.fontSize = ''; el.style.overflowWrap = '';
    const lines = Number(el.dataset.lines) || 2;
    const min = Number(el.dataset.min) || 0.55;
    const over = () => {
      const cs = getComputedStyle(el);
      const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.2;
      const box = el.parentElement;
      return el.scrollWidth > el.clientWidth + 1 || el.offsetHeight > lh * lines + 1
        || (box && el.offsetHeight > box.clientHeight + 1 && getComputedStyle(box).display === 'flex');
    };
    if (!el.offsetHeight) return;
    // 先不拆英文單字（Christopher 不要斷成 Christo／pher），縮到最小還放不下才允許任意斷行
    el.style.overflowWrap = 'normal';
    const base = parseFloat(getComputedStyle(el).fontSize);
    // 可以排兩行的名字：先試著縮一點排成一行（「張三丰太極」不要斷成「張三丰太／極」），不行才換行
    if (lines > 1) {
      const oneLine = () => el.scrollWidth > el.clientWidth + 1 || el.offsetHeight > (parseFloat(getComputedStyle(el).lineHeight) || base * 1.2) * 1.5;
      let k = 1;
      while (oneLine() && k > 0.7) { k = Math.round((k - 0.05) * 100) / 100; el.style.fontSize = base * k + 'px'; }
      if (!oneLine()) return;
      el.style.fontSize = '';
    }
    for (let k = 1; over() && k > min; ) { k = Math.round((k - 0.05) * 100) / 100; el.style.fontSize = base * k + 'px'; }
    if (el.scrollWidth > el.clientWidth + 1) el.style.overflowWrap = 'anywhere';
  }
  function fitAll(root = document) { root.querySelectorAll('.fit').forEach(fitText); }
  let fitRaf = 0;
  const refit = () => { cancelAnimationFrame(fitRaf); fitRaf = requestAnimationFrame(() => fitAll()); };
  addEventListener('resize', refit);
  if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', refit);

  // ---------- 焦點框：用鍵盤（Tab、方向鍵）或手把移動焦點後才顯示，滑鼠或手指一點就收起來 ----------
  const NAV_KEYS = new Set(['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
  const kbNav = (on = true) => document.documentElement.classList.toggle('kb-nav', on);
  addEventListener('keydown', (e) => { if (NAV_KEYS.has(e.key) && e.target.type !== 'range') kbNav(); }, true);
  addEventListener('pointerdown', () => kbNav(false), true);

  return { kbNav, store, esc, fmt, icon, applyTheme, bindAppearance, confirm: confirmDialog, client, peerOpts, peerParam, params, cleanCode, preloadGlyphs, fitText, fitAll };
})();
