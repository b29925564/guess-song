#!/usr/bin/env python3
"""把獅尾麥克黑體（Swei Marker Sans CJK TC，SIL OFL 1.1）切成網頁用的小檔。

- swei-<字重>-ui.woff2：遊戲介面寫死的字（html/js/css 裡出現的字＋ASCII＋常用標點），網頁一打開就預先下載
- swei-<字重>-NN.woff2：其餘的字，依 Unicode 順序每 800 字一段，瀏覽器只下載畫面上用到的那幾段（歌名、玩家名字）
- swei.css：@font-face。介面檔排在最後：同一字重的 unicode-range 重疊時，瀏覽器先找最後寫的那個，
  所以介面用字只用介面檔，其他字才去找分段檔

改了介面文字之後重跑：python3 tools/build-fonts.py（需要 pip install fonttools brotli）
新字沒重跑也會正常顯示，只是從分段檔載入。
"""
import glob, os, urllib.request
from concurrent.futures import ProcessPoolExecutor
from fontTools.ttLib import TTFont
from fontTools import subset

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'fonts')
SRC = 'https://raw.githubusercontent.com/max32002/swei-marker-sans/master/WebFont/CJK%20TC/SweiMarkerSansCJKtc-{}.woff2'
WEIGHTS = {400: 'Regular', 700: 'Bold', 900: 'Black'}
CHUNK = 800
CACHE = os.environ.get('SWEI_CACHE', '/tmp')

def source(w):
    # 先把 woff2 解壓成 otf：之後每段切檔不用再解壓，快很多
    otf = os.path.join(CACHE, f'sm-{WEIGHTS[w]}.otf')
    if os.path.exists(otf): return otf
    p = os.path.join(CACHE, f'sm-{WEIGHTS[w]}.woff2')
    if not os.path.exists(p) or os.path.getsize(p) < 1_000_000:
        urllib.request.urlretrieve(SRC.format(WEIGHTS[w]), p)
    f = TTFont(p); f.flavor = None; f.save(otf)
    return otf

def ui_chars():
    cs = set(chr(i) for i in range(0x20, 0x7f))
    cs |= set('　、。，．：；？！「」『』（）《》〈〉【】…‧・—–～＋－×÷％／＝★☆♪✓✕·•→←↑↓')
    for f in glob.glob(os.path.join(ROOT, '*.html')) + glob.glob(os.path.join(ROOT, '*.js')) + glob.glob(os.path.join(ROOT, '*.css')):
        cs |= {c for c in open(f, encoding='utf8').read() if ord(c) >= 0x20}
    return {ord(c) for c in cs}

def ranges(cps):
    cps = sorted(cps); out = []; i = 0
    while i < len(cps):
        j = i
        while j + 1 < len(cps) and cps[j + 1] == cps[j] + 1: j += 1
        out.append(f'U+{cps[i]:X}' if i == j else f'U+{cps[i]:X}-{cps[j]:X}'); i = j + 1
    return ', '.join(out)

def make(args):
    src, cps, dst = args
    f = TTFont(src)
    opt = subset.Options(); opt.flavor = 'woff2'; opt.hinting = False
    opt.layout_features = ['*']; opt.name_IDs = ['*']; opt.notdef_outline = True
    s = subset.Subsetter(opt); s.populate(unicodes=cps); s.subset(f)
    f.flavor = 'woff2'; f.save(dst)
    return dst

def main():
    os.makedirs(OUT, exist_ok=True)
    for f in glob.glob(os.path.join(OUT, 'swei-*.woff2')): os.remove(f)
    ui = ui_chars(); jobs = []; css = ['/* 獅尾麥克黑體 Swei Marker Sans CJK TC（SIL OFL 1.1，見 fonts/OFL.txt）。由 tools/build-fonts.py 產生，不要手改 */']
    for w in WEIGHTS:
        src = source(w)
        cmap = set(TTFont(src).getBestCmap())
        u = sorted(ui & cmap); allc = sorted(cmap)
        parts = [(f'{n:02d}', allc[i:i + CHUNK]) for n, i in enumerate(range(0, len(allc), CHUNK))] + [('ui', u)]
        for name, cps in parts:
            fn = f'swei-{w}-{name}.woff2'
            jobs.append((src, cps, os.path.join(OUT, fn)))
            # 分段檔用頭到尾一整段範圍（CSS 才不會太長）；介面檔列出實際的字
            rng = ranges(cps) if name == 'ui' else (f'U+{cps[0]:X}-{cps[-1]:X}' if len(cps) > 1 else f'U+{cps[0]:X}')
            css.append("@font-face{font-family:'Swei Marker';font-style:normal;font-weight:%d;font-display:swap;src:url(%s) format('woff2');unicode-range:%s}" % (w, fn, rng))
    with ProcessPoolExecutor() as ex:
        for d in ex.map(make, jobs): print(os.path.basename(d), os.path.getsize(d))
    open(os.path.join(OUT, 'swei.css'), 'w', encoding='utf8').write('\n'.join(css) + '\n')

if __name__ == '__main__':
    main()
