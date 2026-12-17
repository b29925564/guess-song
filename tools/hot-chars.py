#!/usr/bin/env python3
"""統計曲目資料裡歌名、歌手用到的漢字和假名，依出現次數排好寫進 fonts/hot-chars.txt（給 build-fonts.py 切常用字檔）。

用法：python3 tools/hot-chars.py <曲目資料資料夾>（例如專案的 tracklist-data/）
"""
import collections, glob, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def wanted(o):
    return 0x3040 <= o <= 0x30ff or 0x3400 <= o <= 0x9fff or 0xf900 <= o <= 0xfaff or o >= 0x20000

def main(src):
    cnt = collections.Counter()
    for f in glob.glob(os.path.join(src, '**', '*'), recursive=True):
        if not re.search(r'\.(json|jsonl|csv|md|txt)$', f): continue
        cnt.update(c for c in open(f, encoding='utf8', errors='ignore').read() if wanted(ord(c)))
    text = ''.join(c for c, _ in cnt.most_common())
    with open(os.path.join(ROOT, 'fonts', 'hot-chars.txt'), 'w', encoding='utf8') as f:
        f.write('\n'.join(text[i:i + 100] for i in range(0, len(text), 100)) + '\n')
    print(len(text), 'chars')

if __name__ == '__main__':
    main(sys.argv[1])
