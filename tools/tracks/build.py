import json, csv, re, urllib.request, time
D='/mnt/project-files/tracklist-data/'
L=lambda p: json.load(open(D+p))
def clean(t):
    t=str(t).strip()
    t=re.sub(r'\s*[\(\[（]\s*(feat|ft|with)\b[^\)\]）]*[\)\]）]','',t,flags=re.I)
    t=re.sub(r'\s+(feat|ft)\.?\s.*$','',t,flags=re.I)
    t=re.sub(r'\s+-\s+.*$','',t)
    return t.strip()
G={}
G['mandopop']=[(s['t'],s['a'],s['id']) for s in json.load(open('mandopop.json'))['songs']]
G['classic']=[(s['t'],s['a'],s['id']) for s in json.load(open('classic.json'))['songs']]
G['western']=[(x['title'],x['artist'],x['itunes_id']) for x in L('english/英文歌曲-500.json')]
G['kpop']=[(x['Spotify歌名'] or x['歌名'],x['Spotify歌手'] or x['歌手'],x['trackId']) for x in L('kmusic/K-Music-200.json')]
G['jpop']=[(r['歌名（日本原名）'],r['歌手（日本原名）'],int(r['iTunes trackId'])) for r in csv.DictReader(open(D+'jmusic/J-Music-200.csv',encoding='utf-8-sig'))]
G['rock']=[(x['title'],x['band'],x['itunes_id']) for x in L('band/團體歌曲-200.json')]
G['taigi']=[(x['title'],x['artist'],x['itunes_id']) for x in L('taiwanese/台語金曲-100.json')]
G['xmas']=[(x['title'],x['artist'],x['itunes_tw_id']) for x in L('christmas/christmas_50.json')]
# 英文歌曲改依「台灣熟悉度」排：有台灣 Spotify 累計就用它；台灣榜沒有的 2017 前老歌用全球播放×中位比例×0.7，2017 後的×0.1（台灣榜開始後還沒上榜＝台灣冷門）
try:
    order={i:n for n,i in enumerate(json.load(open('/mnt/project-files/tracklist-data/game/en_order.json')))}
    G['western'].sort(key=lambda x: order.get(x[2],9999))
except FileNotFoundError: pass
# 線上確認台灣區還有試聽
ids=sorted({i for v in G.values() for _,_,i in v})
ok={}
for k in range(0,len(ids),150):
    b=ids[k:k+150]
    for n in range(5):
        try: d=json.load(urllib.request.urlopen('https://itunes.apple.com/lookup?country=TW&id='+','.join(map(str,b)),timeout=30)); break
        except Exception as e: time.sleep(3)
    for r in d['results']:
        if r.get('previewUrl'): ok[r['trackId']]=1
    time.sleep(0.5)
out={}; rep={}
for g,v in G.items():
    seen=set(); lst=[]
    for t,a,i in v:
        if i in seen: continue
        seen.add(i); lst.append([clean(t),str(a).strip(),int(i)])
    out[g]=lst
    rep[g]=(len(v),len(lst),sum(1 for x in lst if x[2] in ok),[x[:2] for x in lst if x[2] not in ok])
for g,r in rep.items(): print(g,'listed',r[0],'unique',r[1],'preview_ok',r[2],'missing',r[3][:10])
js='// 由 tools 產生：八類定案歌單（歌名、歌手、iTunes 台灣區 trackId）。順序＝原排名，遊戲裡隨機抽\nwindow.TRACKS = {\n'+',\n'.join(f'  {g}: '+json.dumps(v,ensure_ascii=False,separators=(',',':')) for g,v in out.items())+'\n};\n'
open('/home/user/guess-song/tracks.js','w').write(js)
json.dump(rep,open('report.json','w'),ensure_ascii=False)
