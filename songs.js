// 歌曲來源（全部在主機瀏覽器裡執行）：
// 1. 內建曲風：tracks.js 的定案歌單隨機抽，試聽用 iTunes 台灣區 30 秒官方片段（JSONP，不需要伺服器）
// 2. 自選音樂：主機從電腦選一個資料夾或多個音樂檔，檔名「歌手 - 歌名.mp3」
// 3. 搜尋：在自選音樂輸入歌手或類型關鍵字，用 iTunes 搜尋結果隨機出題（曲風 id 是「search:關鍵字」）
window.Songs = (() => {
  // 內建曲風：題庫是 tracks.js 的定案歌單（歌名、歌手、iTunes 台灣區 trackId），開局時隨機抽，再向 iTunes 拿最新的 30 秒試聽
  const GENRES = {
    xmas: { name: '聖誕歌曲', desc: 'Last Christmas、Jingle Bells、聖誕結…', color: '#f6c453' },
    mandopop: { name: '華語流行', desc: '周杰倫、五月天、鄧紫棋…', color: '#ff5a5f' },
    classic: { name: '華語經典', desc: '鄧麗君、張學友、王菲…', color: '#f4a261' },
    taigi: { name: '台語金曲', desc: '江蕙、伍佰、茄子蛋…', color: '#e9c46a' },
    kpop: { name: 'K-Music', desc: 'BTS、BLACKPINK、TWICE…', color: '#ff7eb6' },
    jpop: { name: 'J-Music', desc: 'YOASOBI、米津玄師、Ado…', color: '#9b8cff' },
    western: { name: '英文歌曲', desc: 'Taylor Swift、Bruno Mars…', color: '#4cc9f0' },
    rock: { name: '團體歌曲', desc: 'Coldplay、Queen、Linkin Park…', color: '#52b788' },
    mix: { name: '大亂鬥', desc: '八類歌單平均混合', color: '#ffffff' },
  };
  // 大亂鬥：八類都抽
  const BUILTIN_IDS = Object.keys(GENRES).filter((id) => id !== 'mix');
  const TRACKS = window.TRACKS || {};
  const AUDIO_EXT = /\.(mp3|m4a|aac|ogg|oga|wav|flac|webm|opus)$/i;

  let localSongs = []; // 主機選的音樂檔
  let searched = null; // { q, songs }：最近一次關鍵字搜尋的結果
  let albumPick = null; // { id, name, songs }：選了只用某一張專輯
  const SEARCH = 'search:';
  const ALBUM = 'album:'; // 專輯的曲風 id 是「album:專輯編號:專輯名稱」

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function cleanTitle(title) {
    return String(title)
      .replace(/\s*[\(\[（【][^)\]）】]*(feat|ft\.|with|remaster|live|version|ver\.|edit|mix|from|電視劇|電影|主題曲|片尾曲|插曲|\bop\b|\bed\b)[^)\]）】]*[\)\]）】]/gi, '')
      .replace(/\s+-\s+(remaster|live|single|radio|.*version|.*edit).*$/i, '')
      .trim() || String(title).trim();
  }
  const normKey = (s) => cleanTitle(s).toLowerCase().replace(/[\s\-_'’"“”.,!?！？、，。:：]/g, '');
  const normArtist = (s) => String(s).toLowerCase().replace(/[\s'’.]/g, '');

  // ---------- iTunes（JSONP：靜態網頁也能用） ----------
  let cbSeq = 0;
  function jsonp(url, timeout = 9000) {
    return new Promise((resolve, reject) => {
      const name = `__itunes_cb_${Date.now()}_${cbSeq++}`;
      const s = document.createElement('script');
      const done = (err, data) => {
        clearTimeout(timer);
        delete window[name];
        s.remove();
        err ? reject(err) : resolve(data);
      };
      const timer = setTimeout(() => done(new Error('連線逾時')), timeout);
      window[name] = (data) => done(null, data);
      s.onerror = () => done(new Error('無法連線'));
      s.src = `${url}&callback=${name}`;
      document.head.appendChild(s);
    });
  }

  // ---------- 定案歌單 ----------
  // 每首歌：{ title, answer, artist, id, cat }。題目跟選項都用歌單上的歌名、歌手（iTunes 台灣區會把歌名翻成別的寫法）
  const listCache = {};
  function trackList(cat) {
    if (!listCache[cat]) {
      listCache[cat] = (TRACKS[cat] || []).map(([title, artist, id], i) => ({ title, answer: cleanTitle(title), artist, id, cat, rank: i + 1 }));
    }
    return listCache[cat];
  }
  // 歌單是依熱門程度排的：越前面越容易被抽到（權重 1/名次^0.75，500 首的歌單前 100 名約占六成、最後 100 名約 7%），不會整局都是冷門歌
  function weightedShuffle(list) {
    return list.map((s) => [Math.pow(Math.random(), Math.pow(s.rank, 0.75)), s]).sort((a, b) => b[0] - a[0]).map((x) => x[1]);
  }
  // 出過的歌記在這台電腦（localStorage），重新整理或隔天再玩也會先抽還沒出過的。
  // 每類記到歌單的一半就把最舊的忘掉，熱門歌隔一陣子才會再出現
  const PLAYED_KEY = 'gsp-played';
  let playedLog = {};
  try { playedLog = JSON.parse(localStorage.getItem(PLAYED_KEY)) || {}; } catch (e) { playedLog = {}; }
  const played = new Set(Object.values(playedLog).flat());
  function remember(songs) {
    for (const s of songs) {
      const log = (playedLog[s.cat] = (playedLog[s.cat] || []).filter((id) => id !== s.id));
      log.push(s.id);
      const keep = Math.floor(trackList(s.cat).length / 2);
      while (log.length > keep) played.delete(log.shift());
      played.add(s.id);
    }
    try { localStorage.setItem(PLAYED_KEY, JSON.stringify(playedLog)); } catch (e) {}
  }

  // 依題數決定每一類要幾首。大亂鬥：每類先各 floor(N/8) 首，餘數 N%8 題隨機分給不同類別各多 1 首
  function quotas(genreId, roundCount) {
    if (genreId !== 'mix') return { [genreId]: roundCount };
    const n = BUILTIN_IDS.length, q = {};
    BUILTIN_IDS.forEach((id) => { q[id] = Math.floor(roundCount / n); });
    shuffle(BUILTIN_IDS).slice(0, roundCount % n).forEach((id) => { q[id]++; });
    return q;
  }

  // 一次問 iTunes 一批 trackId：拿到試聽網址和封面；台灣區沒有試聽的就不收
  async function lookupBatch(songs) {
    const url = `https://itunes.apple.com/lookup?id=${songs.map((s) => s.id).join(',')}&country=TW&entity=song`;
    const data = await jsonp(url, 12000);
    const byId = new Map((data.results || []).filter((r) => r.previewUrl).map((r) => [r.trackId, r]));
    return songs.filter((s) => byId.has(s.id)).map((s) => {
      const r = byId.get(s.id);
      return { ...s, artwork: (r.artworkUrl100 || '').replace(/100x100bb/, '600x600bb'), audioUrl: r.previewUrl };
    });
  }

  // 從一類的歌單隨機抽 want 首能播的：先抽這次還沒出過的，抓不到試聽就換下一首
  async function drawFrom(cat, want, taken) {
    const all = trackList(cat).filter((s) => !taken.has(normKey(s.answer)));
    const fresh = weightedShuffle(all.filter((s) => !played.has(s.id)));
    const queue = [...fresh, ...weightedShuffle(all.filter((s) => played.has(s.id)))];
    const got = [];
    while (got.length < want && queue.length) {
      const batch = queue.splice(0, Math.min(150, want - got.length + 4));
      const ok = await lookupBatch(batch);
      for (const s of ok) {
        if (got.length >= want || taken.has(normKey(s.answer))) continue;
        taken.add(normKey(s.answer));
        got.push(s);
      }
    }
    return got;
  }

  async function drawBuiltin(genreId, roundCount) {
    const q = quotas(genreId, roundCount);
    const taken = new Set();
    const cats = Object.keys(q).filter((c) => q[c] > 0);
    const out = [];
    for (const c of cats) out.push(...await drawFrom(c, q[c], taken)); // 依序抽：大亂鬥兩類有同一首歌時不會抽到兩次
    // 某一類抓不夠（網路斷斷續續）：從其他類補
    if (out.length < roundCount && genreId === 'mix') {
      for (const c of shuffle(BUILTIN_IDS)) {
        if (out.length >= roundCount) break;
        out.push(...await drawFrom(c, roundCount - out.length, taken));
      }
    }
    return shuffle(out);
  }

  // ---------- 自選音樂 ----------
  function setLocalFiles(fileList) {
    localSongs.forEach((s) => URL.revokeObjectURL(s.audioUrl));
    localSongs = [...fileList]
      .filter((f) => AUDIO_EXT.test(f.name) || (f.type || '').startsWith('audio/'))
      .map((f) => {
        const base = f.name.replace(/\.[^.]+$/, '');
        const m = base.match(/^(.+?)\s+-\s+(.+)$/);
        const title = (m ? m[2] : base).trim();
        return {
          title,
          answer: cleanTitle(title),
          artist: m ? m[1].trim() : '',
          artwork: '',
          audioUrl: URL.createObjectURL(f),
          local: true,
        };
      });
    return localSongs.length;
  }

  // ---------- 關鍵字搜尋 ----------
  // 歌手、類型、歌名都可以：iTunes 一次最多給 200 首，去掉重複的歌名後就是這個關鍵字的題庫
  async function fetchQuery(q) {
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&country=TW&media=music&entity=song&limit=200`;
    const data = await jsonp(url, 12000);
    let res = (data.results || []).filter((r) => r.previewUrl && r.trackName && r.kind === 'song');
    const albums = matchAlbums(q, res);
    // 關鍵字是歌手名字（例如「五月天」）：只留這位歌手的歌，不混進歌名剛好有這幾個字的別人的歌
    const want = normArtist(q);
    const own = res.filter((r) => normArtist(r.artistName).includes(want));
    if (own.length >= 10) res = own;
    const songs = dedupe(res.map(toSong));
    songs.albums = albums;
    return songs;
  }
  const toSong = (r) => ({
    title: r.trackName,
    answer: cleanTitle(r.trackName),
    artist: r.artistName,
    artwork: (r.artworkUrl100 || '').replace(/100x100bb/, '600x600bb'),
    audioUrl: r.previewUrl,
  });

  // 專輯：搜尋結果裡專輯名稱對上關鍵字的（「brat」→ BRAT；「charli xcx brat」也算），同名同歌手的版本只留一張
  const albumName = (n) => String(n).replace(/\s+-\s+(EP|Single)$/i, '').trim();
  const normAlbum = (s) => albumName(s).toLowerCase().replace(/[\s\-_'’"“”.,!?！？、，。:：()（）\[\]]/g, '');
  function matchAlbums(q, res) {
    const nq = normAlbum(q);
    const map = new Map();
    for (const r of res) {
      if (!r.collectionId || !r.collectionName) continue;
      const n = normAlbum(r.collectionName), ar = normAlbum(r.artistName);
      if (n.length < 2 || (r.trackCount || 0) < 5) continue; // 單曲、太短的 EP 湊不成一局
      // 關鍵字裡有歌手名字（「charli xcx brat」「五月天 自傳」）：拿掉歌手後剩下的字拿來比專輯名稱
      const rest = ar && nq.includes(ar) ? nq.replace(ar, '') : '';
      const both = !!rest && n.includes(rest);
      if (!both && !n.includes(nq)) continue;
      const k = n + '\u0000' + ar;
      const a = map.get(k) || { id: r.collectionId, name: albumName(r.collectionName), artist: r.artistName,
        tracks: r.trackCount || 0, art: r.artworkUrl100 || '', hits: 0, both, exact: n === (both ? rest : nq) };
      a.hits++;
      map.set(k, a);
    }
    return [...map.values()].sort((x, y) => y.both - x.both || y.exact - x.exact || y.hits - x.hits).slice(0, 4);
  }
  // 選一張專輯：拿整張專輯的歌（每首都有試聽片段的才算）
  async function fetchAlbum(id) {
    const data = await jsonp(`https://itunes.apple.com/lookup?id=${encodeURIComponent(id)}&entity=song&country=TW&limit=200`, 12000);
    return dedupe((data.results || []).filter((r) => r.wrapperType === 'track' && r.previewUrl && r.trackName).map(toSong));
  }
  async function pickAlbum(a) {
    const songs = await fetchAlbum(a.id);
    const id = `${ALBUM}${a.id}:${a.name}`;
    if (songs.length) albumPick = { id, name: a.name, songs };
    return { id, count: songs.length };
  }

  async function search(q) {
    q = String(q || '').trim().replace(/\s+/g, ' ').slice(0, 30);
    if (!q) return { id: '', count: 0, albums: [] };
    const songs = await fetchQuery(q);
    if (songs.length) searched = { q, songs };
    return { id: SEARCH + q, count: songs.length, albums: songs.albums || [] };
  }
  const isCustom = (id) => id === 'local' || String(id).startsWith(SEARCH) || String(id).startsWith(ALBUM);
  const customName = (id) => String(id).replace(/^search:/, '').replace(/^album:\d+:/, '');

  function listGenres() {
    const list = Object.entries(GENRES).map(([id, g]) => ({ id, name: g.name, desc: g.desc, color: g.color }));
    if (localSongs.length) list.push({ id: 'local', name: '自選音樂', desc: `電腦裡的 ${localSongs.length} 首歌`, color: '' });
    if (searched) list.push({ id: SEARCH + searched.q, name: searched.q, desc: `搜尋到 ${searched.songs.length} 首歌`, color: '' });
    if (albumPick) list.push({ id: albumPick.id, name: albumPick.name, desc: `專輯 ${albumPick.songs.length} 首歌`, color: '' });
    return list;
  }

  function dedupe(songs) {
    const seen = new Set();
    return songs.filter((s) => {
      const k = normKey(s.answer);
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }

  // 在大廳選好曲風時就先在背景抽歌、拿試聽網址，按「開始遊戲」後可以馬上開始（HIG：盡快進入遊戲）
  let prepared = null; // { key, promise }
  function prepare(genreId, roundCount) {
    if (!GENRES[genreId]) return;
    const key = `${genreId}:${roundCount}`;
    if (prepared && prepared.key === key) return;
    const promise = drawBuiltin(genreId, roundCount);
    promise.catch(() => {});
    prepared = { key, promise };
  }

  // ---------- 從哪裡開始播 ----------
  // 精華段落：副歌通常是整首最大聲、最密的地方。解碼整首歌，算每 0.5 秒的音量，
  // 找出「播放秒數」長度內平均音量最大的一段（避開前 8% 和最後 10%），再往前退 1 秒，從段落交界開始
  async function findHook(url, clip) {
    try {
      const buf = await (await fetch(url)).arrayBuffer();
      const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      const audio = await new Ctx(1, 22050, 22050).decodeAudioData(buf);
      const data = audio.getChannelData(0);
      const step = Math.floor(audio.sampleRate / 2); // 0.5 秒一格
      const rms = [];
      for (let i = 0; i + step <= data.length; i += step) {
        let sum = 0;
        for (let j = i; j < i + step; j += 8) sum += data[j] * data[j];
        rms.push(Math.sqrt(sum / (step / 8)));
      }
      const win = Math.max(1, Math.round(clip * 2));
      const lo = Math.floor(rms.length * 0.08), hi = Math.floor(rms.length * 0.9) - win;
      if (hi <= lo) return 0;
      const sums = [];
      let acc = 0;
      for (let i = lo; i < lo + win; i++) acc += rms[i];
      sums[lo] = acc;
      for (let i = lo + 1; i <= hi; i++) { acc += rms[i + win - 1] - rms[i - 1]; sums[i] = acc; }
      let at = lo;
      for (let i = lo; i <= hi; i++) if (sums[i] > sums[at]) at = i;
      // 一樣大聲的幾個起點裡取最早的，才會從段落開頭播
      while (at > lo && sums[at - 1] >= sums[at] * 0.97) at--;
      return Math.max(0, (at / 2 - 1) / audio.duration);
    } catch (e) {
      return 0.25; // 解不出來（格式不支援等）：大約四分之一處，通常已經進到主歌或副歌
    }
  }
  // 回傳整首歌的比例（0～1）。主機播放時會再確保剩下的長度夠播完
  async function startOf(song, from, clip) {
    if (from === 'start') return 0;
    if (!song.local) return from === 'random' ? Math.random() * Math.max(0, 1 - clip / 30) : 0; // 30 秒試聽片段
    if (from === 'random') return 0.08 + Math.random() * 0.7;
    return findHook(song.audioUrl, clip);
  }

  async function buildGame(genreId, roundCount, onProgress = () => {}, play = { from: 'hook', clip: 30 }) {
    let pool = [];
    let warning = '';
    if (genreId === 'local') {
      pool = localSongs.slice();
    } else if (String(genreId).startsWith(SEARCH)) {
      const q = genreId.slice(SEARCH.length);
      if (!searched || searched.q !== q) {
        try { searched = { q, songs: await fetchQuery(q) }; } catch (e) {
          throw new Error('無法從 iTunes 搜尋歌曲。請確認這台電腦有連上網路。');
        }
      }
      pool = searched.songs.slice();
    } else if (String(genreId).startsWith(ALBUM)) {
      if (!albumPick || albumPick.id !== genreId) {
        const [, aid, ...rest] = genreId.split(':');
        try { albumPick = { id: genreId, name: rest.join(':'), songs: await fetchAlbum(aid) }; } catch (e) {
          throw new Error('無法從 iTunes 取得這張專輯。請確認這台電腦有連上網路。');
        }
      }
      pool = albumPick.songs.slice();
    } else {
      if (!GENRES[genreId]) throw new Error('請先選一個曲風');
      const key = `${genreId}:${roundCount}`;
      const promise = prepared && prepared.key === key ? prepared.promise : drawBuiltin(genreId, roundCount);
      prepared = null; // 下一局重抽
      onProgress(0, 1);
      let picked;
      try { picked = await promise; } catch (e) { picked = []; }
      if (!picked.length) {
        throw new Error('無法從 iTunes 取得歌曲。請確認這台電腦有連上網路，或按「選擇音樂檔」改用電腦裡的歌。');
      }
      onProgress(1, 1);
      remember(picked);
      if (picked.length < roundCount) warning = `歌曲數量不足，本局只有 ${picked.length} 題`;
      return finish(picked, (song) => trackList(song.cat), genreId, play, onProgress, warning);
    }
    pool = dedupe(pool);
    if (pool.length < 4) throw new Error(`目前只有 ${pool.length} 首不同的歌。請再多選幾首，至少要 4 首。`);

    // 自選音樂、搜尋的歌就從結果裡純隨機抽
    const picked = shuffle(pool).slice(0, roundCount);
    if (picked.length < roundCount) warning = `歌曲數量不足，本局只有 ${picked.length} 題`;
    return finish(picked, () => pool, genreId, play, onProgress, warning);
  }

  // 每題四個選項：答案＋三首同類別的歌名（有同歌手的歌就放一首，比較難猜）
  async function finish(picked, poolOf, genreId, play, onProgress, warning) {
    const rounds = picked.map((song) => {
      const others = shuffle(poolOf(song).filter((s) => normKey(s.answer) !== normKey(song.answer)));
      const same = others.filter((s) => normArtist(s.artist) === normArtist(song.artist)).slice(0, 1);
      const distract = [...same, ...others.filter((s) => !same.includes(s))].slice(0, 3);
      const choices = shuffle([song.answer, ...distract.map((s) => s.answer)]);
      const { id, cat, rank, ...rest } = song;
      return { ...rest, choices, correctIndex: choices.indexOf(song.answer) };
    });
    // 自選音樂的精華段落要解碼整首歌：一首一首來，避免同時佔用太多記憶體
    let done = 0;
    const needWork = genreId === 'local' && play.from === 'hook';
    if (needWork) onProgress(0, rounds.length);
    for (const r of rounds) {
      r.startFraction = await startOf(r, play.from, play.clip);
      if (needWork) onProgress(++done, rounds.length);
    }
    return { rounds, warning };
  }

  return { listGenres, buildGame, setLocalFiles, prepare, search, pickAlbum, isCustom, customName };
})();
