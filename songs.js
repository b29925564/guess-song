// 歌曲來源（全部在主機瀏覽器裡執行）：
// 1. 內建曲風：iTunes Search API 的 30 秒官方試聽片段（JSONP，不需要伺服器）
// 2. 自選音樂：主機從電腦選一個資料夾或多個音樂檔，檔名「歌手 - 歌名.mp3」
// 3. 搜尋：在自選音樂輸入歌手或類型關鍵字，用 iTunes 搜尋結果隨機出題（曲風 id 是「search:關鍵字」）
window.Songs = (() => {
  const GENRES = {
    // 聖誕歌曲：用歌名或專輯關鍵字搜尋（同一首歌的不同版本會被去重，只留一個）
    xmas: { name: '聖誕歌曲', desc: 'Last Christmas、Jingle Bells、聖誕結…', color: '#f6c453', query: true,
      artists: ['Last Christmas', 'All I Want for Christmas Is You', 'Jingle Bell Rock', 'Santa Claus Is Coming to Town',
        'Let It Snow', 'White Christmas', 'Feliz Navidad', 'Rockin Around the Christmas Tree', 'Winter Wonderland',
        'Michael Bublé Christmas', 'Mariah Carey Christmas', 'Ariana Grande Christmas', '聖誕結', '聖誕快樂', '聖誕節',
        'Christmas Pentatonix', 'Sia Everyday Is Christmas', 'Snowman Sia'] },
    mandopop: { name: '華語流行', desc: '周杰倫、五月天、鄧紫棋…', color: '#ff5a5f',
      artists: ['周杰倫', '五月天', '林俊傑', '蔡依林', '鄧紫棋', '田馥甄', '陳奕迅', '孫燕姿',
        '王力宏', '張惠妹', '告五人', '盧廣仲', '李榮浩', '楊丞琳', '蕭敬騰', '徐佳瑩', '韋禮安', '周興哲'] },
    classic: { name: '華語經典', desc: '鄧麗君、張學友、王菲…', color: '#f4a261',
      artists: ['鄧麗君', '張學友', '劉德華', '王菲', '張雨生', '齊秦', '李宗盛', '周華健',
        '任賢齊', '梁靜茹', '伍佰', '張信哲', '莫文蔚', '劉若英', '陶喆', '梁詠琪'] },
    taigi: { name: '台語金曲', desc: '江蕙、伍佰、茄子蛋…', color: '#e9c46a',
      artists: ['江蕙', '伍佰', '茄子蛋', '蕭煌奇', '黃乙玲', '陳雷', '施文彬', '蔡秋鳳', '陳盈潔', '葉啟田', '詹雅雯', '洪榮宏'] },
    kpop: { name: 'K-Music', desc: 'BTS、BLACKPINK、TWICE…', color: '#ff7eb6',
      artists: ['BTS', 'BLACKPINK', 'TWICE', 'NewJeans', 'IVE', 'aespa', 'SEVENTEEN', 'Stray Kids',
        'LE SSERAFIM', 'BIGBANG', 'IU', 'Red Velvet', 'EXO', 'ITZY'] },
    jpop: { name: 'J-Music', desc: 'YOASOBI、米津玄師、Ado…', color: '#9b8cff',
      artists: ['YOASOBI', '米津玄師', 'Official髭男dism', 'King Gnu', 'Ado', 'あいみょん',
        'Mrs. GREEN APPLE', 'LiSA', 'back number', '優里', 'Aimer', 'RADWIMPS'] },
    western: { name: '英文歌曲', desc: 'Taylor Swift、Bruno Mars…', color: '#4cc9f0',
      artists: ['Taylor Swift', 'Ed Sheeran', 'Bruno Mars', 'Ariana Grande', 'Billie Eilish', 'The Weeknd',
        'Dua Lipa', 'Justin Bieber', 'Maroon 5', 'Lady Gaga', 'Olivia Rodrigo', 'Harry Styles', 'Adele', 'Katy Perry'] },
    rock: { name: '團體歌曲', desc: 'Coldplay、Queen、Linkin Park…', color: '#52b788',
      artists: ['Coldplay', 'Queen', 'Linkin Park', 'Imagine Dragons', 'OneRepublic', 'Green Day',
        'Bon Jovi', 'The Beatles', 'Oasis', 'Nirvana', "Guns N' Roses", 'The Killers'] },
    mix: { name: '大亂鬥', desc: '所有曲風隨機混合', color: '#ffffff', artists: null },
  };
  // 大亂鬥混合一般流行曲風（聖誕歌曲另外選）
  const BUILTIN_IDS = Object.keys(GENRES).filter((id) => id !== 'mix' && id !== 'xmas');
  const AUDIO_EXT = /\.(mp3|m4a|aac|ogg|oga|wav|flac|webm|opus)$/i;

  let localSongs = []; // 主機選的音樂檔
  let searched = null; // { q, songs }：最近一次關鍵字搜尋的結果
  const SEARCH = 'search:';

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
  const cache = new Map();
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

  // 同一位歌手只查一次：快取的是 Promise，查詢中也能共用；失敗就從快取拿掉，下次再查
  function searchItunes(artist) {
    if (!cache.has(artist)) {
      const p = fetchArtist(artist);
      cache.set(artist, p);
      p.catch(() => cache.delete(artist));
    }
    return cache.get(artist);
  }
  async function fetchArtist(artist) {
    const isQuery = Object.values(GENRES).some((g) => g.query && g.artists.includes(artist));
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(artist)}&country=TW&media=music&entity=song&limit=40`;
    const data = await jsonp(url);
    const all = (data.results || []).filter((r) => r.previewUrl && r.trackName && r.kind === 'song');
    const want = normArtist(artist);
    let matched = isQuery ? all : all.filter((r) => normArtist(r.artistName).includes(want));
    if (matched.length < 3) matched = all;
    const songs = matched.map((r) => ({
      title: r.trackName,
      answer: cleanTitle(r.trackName),
      artist: r.artistName,
      artwork: (r.artworkUrl100 || '').replace(/100x100bb/, '600x600bb'),
      audioUrl: r.previewUrl,
    }));
    return songs;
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
    // 關鍵字是歌手名字（例如「五月天」）：只留這位歌手的歌，不混進歌名剛好有這幾個字的別人的歌
    const want = normArtist(q);
    const own = res.filter((r) => normArtist(r.artistName).includes(want));
    if (own.length >= 10) res = own;
    return dedupe(res.map((r) => ({
      title: r.trackName,
      answer: cleanTitle(r.trackName),
      artist: r.artistName,
      artwork: (r.artworkUrl100 || '').replace(/100x100bb/, '600x600bb'),
      audioUrl: r.previewUrl,
    })));
  }
  async function search(q) {
    q = String(q || '').trim().replace(/\s+/g, ' ').slice(0, 30);
    if (!q) return { id: '', count: 0 };
    const songs = await fetchQuery(q);
    if (songs.length) searched = { q, songs };
    return { id: SEARCH + q, count: songs.length };
  }
  const isCustom = (id) => id === 'local' || String(id).startsWith(SEARCH);

  function listGenres() {
    const list = Object.entries(GENRES).map(([id, g]) => ({ id, name: g.name, desc: g.desc, color: g.color }));
    if (localSongs.length) list.push({ id: 'local', name: '自選音樂', desc: `電腦裡的 ${localSongs.length} 首歌`, color: '' });
    if (searched) list.push({ id: SEARCH + searched.q, name: searched.q, desc: `搜尋到 ${searched.songs.length} 首歌`, color: '' });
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

  function interleaveByArtist(songs) {
    const groups = new Map();
    for (const s of shuffle(songs)) {
      const k = normArtist(s.artist);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(s);
    }
    const lists = shuffle([...groups.values()]);
    const out = [];
    let added = true;
    while (added) {
      added = false;
      for (const l of lists) if (l.length) { out.push(l.shift()); added = true; }
    }
    return out;
  }

  function pickArtists(genreId, roundCount) {
    const ids = genreId === 'mix' ? BUILTIN_IDS : [genreId];
    const artists = shuffle(ids.flatMap((id) => GENRES[id].artists));
    return artists.slice(0, Math.min(artists.length, Math.max(6, Math.ceil(roundCount / 2) + 2)));
  }

  // 在大廳選好曲風時就先在背景抓歌，按「開始遊戲」後可以馬上開始（HIG：盡快進入遊戲）
  let prepared = null; // { key, artists }
  function prepare(genreId, roundCount) {
    if (genreId === 'local' || !GENRES[genreId]) return;
    const key = `${genreId}:${roundCount}`;
    if (prepared && prepared.key === key) return;
    const artists = pickArtists(genreId, roundCount);
    prepared = { key, artists };
    artists.forEach((a) => searchItunes(a).catch(() => {}));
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
    } else {
      if (!GENRES[genreId]) throw new Error('請先選一個曲風');
      const key = `${genreId}:${roundCount}`;
      const artists = prepared && prepared.key === key ? prepared.artists : pickArtists(genreId, roundCount);
      prepared = null; // 下一局換一批歌手
      let done = 0;
      onProgress(0, artists.length);
      const results = await Promise.allSettled(artists.map((a) => searchItunes(a).finally(() => onProgress(++done, artists.length))));
      const ok = results.filter((r) => r.status === 'fulfilled');
      if (!ok.length) {
        throw new Error('無法從 iTunes 取得歌曲。請確認這台電腦有連上網路，或按「選擇音樂檔」改用電腦裡的歌。');
      }
      pool = ok.flatMap((r) => r.value.slice(0, 8));
    }
    pool = dedupe(pool);
    if (pool.length < 4) throw new Error(`目前只有 ${pool.length} 首不同的歌。請再多選幾首，至少要 4 首。`);

    // 搜尋的歌就從結果裡純隨機抽；內建曲風則把不同歌手錯開
    const picked = (String(genreId).startsWith(SEARCH) ? shuffle(pool) : interleaveByArtist(pool)).slice(0, roundCount);
    if (picked.length < roundCount) warning = `歌曲數量不足，本局只有 ${picked.length} 題`;

    const rounds = picked.map((song) => {
      const others = shuffle(pool.filter((s) => normKey(s.answer) !== normKey(song.answer)));
      const same = others.filter((s) => normArtist(s.artist) === normArtist(song.artist)).slice(0, 1);
      const distract = [...same, ...others.filter((s) => !same.includes(s))].slice(0, 3);
      const choices = shuffle([song.answer, ...distract.map((s) => s.answer)]);
      return { ...song, choices, correctIndex: choices.indexOf(song.answer) };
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

  return { listGenres, buildGame, setLocalFiles, prepare, search, isCustom };
})();
