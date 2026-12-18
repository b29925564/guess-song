import json, re, csv, sys, time, urllib.request, urllib.parse
D='/mnt/project-files/tracklist-data/'
def norm(s): 
    s=str(s)
    for _ in range(3): s=re.sub(r'[\(\[（【][^\(\[（【\)\]）】]*[\)\]）】]','',s)
    s=re.sub(r'\s+-\s+.*$','',s); s=re.sub(r'\s+(feat|ft)\.?\s.*$','',s,flags=re.I); s=s.replace('采','彩').replace('麽','麼')
    return re.sub(r"[\s\-_'’\"“”.,!?！？、，。:：&]",'',s).lower()
BAD=re.compile(r'live|現場|演唱會|remix|伴奏|instrumental|karaoke|demo|版\)|版\]|version|acoustic|加速|dj',re.I)
cache={}
OKRELAX={'黑色柳丁','明天會更好'}
for line in open(D+'itunes_tw_spotify_chinese.jsonl'):
    r=json.loads(line)
    for x in r.get('res') or []:
        if 'id' in x: cache.setdefault(norm(x['t']),[]).append(x)
sc_path='/home/user/work/search_cache.json'
try: sc=json.load(open(sc_path))
except: sc={}
def search(term):
    if term in sc: return sc[term]
    url='https://itunes.apple.com/search?'+urllib.parse.urlencode({'term':term,'country':'TW','media':'music','entity':'song','limit':25})
    for i in range(5):
        try:
            d=json.load(urllib.request.urlopen(url,timeout=20)); break
        except Exception as e: time.sleep(3*(i+1))
    else: return []
    res=[{'a':r['artistName'],'t':r['trackName'],'d':r.get('releaseDate',''),'id':r['trackId'],'p':bool(r.get('previewUrl')),'c':r.get('collectionName','')} for r in d.get('results',[]) if r.get('kind')=='song']
    sc[term]=res; json.dump(sc,open(sc_path,'w'),ensure_ascii=False); time.sleep(0.3)
    return res
def pick(cands,title,artists):
    nt=norm(title); na=[norm(a) for a in artists if a]
    ok=[x for x in cands if norm(x['t'])==nt and x.get('p',True) and not BAD.search(x['t']+' '+x.get('c',''))]
    am=[x for x in ok if any(a and (a in norm(x['a']) or norm(x['a']) in a) for a in na)]
    if not am: return None
    am.sort(key=lambda x:x.get('d','9'))
    return am[0]
def resolve(rows):
    out=[];miss=[]
    for title,artist,alts in rows:
        x=pick(cache.get(norm(title),[]),title,[artist]+alts)
        if not x: x=pick(search(f'{artist} {title}'),title,[artist]+alts)
        if not x: x=pick(search(title),title,[artist]+alts)
        relaxed=False
        if not x:
            c=[y for y in search(title) if norm(y['t'])==norm(title) and y['p'] and not BAD.search(y['t']+' '+y['c'])]
            if c: x=c[0]; relaxed=True
        if relaxed and title not in OKRELAX: print('REJECT',title,artist,'->',x['a'],x['t']); x=None
        if x: out.append({'t':title,'a':('群星' if title=='明天會更好' else x['a']) if relaxed else artist,'id':x['id']})
        else: miss.append((title,artist))
    return out,miss
which=sys.argv[1]
if which=='mandopop':
    rows=[(x['title'],x['artist'],[]) for x in json.load(open(D+'mandopop/華語流行-500首.json'))]
else:
    rows=[(x['title'],x['itartist'],x.get('artists',[])) for x in json.load(open(D+'mandarin-classic/華語經典500-定案.json'))]
out,miss=resolve(rows)
json.dump({'songs':out,'miss':miss},open(f'/home/user/work/{which}.json','w'),ensure_ascii=False)
print(which,len(out),'miss',len(miss)); print(miss[:40])
