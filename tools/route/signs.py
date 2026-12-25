"""場所が分かる手がかり（店や施設の名前、町名、路線の番号、案内標識、街路樹）をまとめて names.bin に書く。build.py と walls.py のあとに使う"""
import glob,gzip,hashlib,json,struct,math,pickle,re,sys,time,urllib.request,collections
from concurrent.futures import ProcessPoolExecutor,ThreadPoolExecutor
import cv2,numpy as np
from shapely import STRtree
from shapely.geometry import Point,LineString
from geo import *
from area import AREA
from dest import Dest,stem
from overture import load
import places
import photo
TILE=256
UA={'User-Agent':'driving-map-tool/1.0'}
def cities():
    """市区町村の番号と名前。国土地理院の一覧から"""
    t=get('https://maps.gsi.go.jp/js/muni.js','muni.js').decode();o={}
    for m in re.finditer(r"MUNI_ARRAY\[\"(\d+)\"\] = '\d+,[^,]*,\d+,([^']*)'",t):o[m[1].zfill(5)]=o[m[1]]=re.sub(r'^.*　(?=.*区$)|^.*郡','',m[2]).replace('　','')
    return o
CITY=cities();places.FAR|={re.sub(r'[市区町村]$','',v.split('市')[-1] or v) for v in CITY.values()}-{''}
def town(ll):
    p=f'{D}/town/{ll[0]:.4f}_{ll[1]:.4f}.json'
    if not os.path.exists(p):
        for n in range(4):
            try:b=urllib.request.urlopen(urllib.request.Request(f'https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress?lat={ll[1]:.5f}&lon={ll[0]:.5f}',headers=UA),timeout=20).read();open(p,'wb').write(b);break
            except Exception:time.sleep(1+n)
        else:return ''
    r=json.load(open(p)).get('results') or {};return CITY.get(r.get('muniCd',''),'')+'|'+r.get('lv01Nm','').replace('－','')
def towns(E):
    """道の 200 m ごとの町名"""
    os.makedirs(D+'/town',exist_ok=True);q=[];o=[]
    for e in E:
        n=max(1,round(e['len']/200));o.append((len(q),n))
        for i in range(n):
            x,z=e['line'].interpolate((i+.5)/n,normalized=True).coords[0];q.append((LON0+x/KE,LAT0-z/KN))
    with ThreadPoolExecutor(4) as ex:T=list(ex.map(town,q))
    L=sorted(set(T));k={v:i for i,v in enumerate(L)};return L,[[k[v] for v in T[a:a+n]] for a,n in o]
def refs(E,wy):
    """国道は n、都道や県道は p を頭に付けた番号"""
    o=[]
    for e in E:
        t=wy[e['way']][0] if e['way'] in wy else {};r=[v for v in t.get('ref','').split(';') if v.isdigit()];o.append((('n' if e['hw'].startswith('trunk') else 'p')+r[0]) if r and e['hw'].split('_')[0] in('trunk','primary','secondary') else '')
    return o
def route(e,t):
    """Overture の道を引くための、道の呼び名。番号、名前の順"""
    r=[v for v in t.get('ref','').split(';') if v.isdigit()];p=('JP:national:',) if e['hw'].startswith('trunk') else ('JP:prefectural:tokyo:','JP:prefectural:saitama:','JP:prefectural:chiba:','JP:prefectural:')
    return [q+v for v in r for q in p]+([e['name']] if e['name'] else [])
def gaps(E,B,N,named,G,r,L,et):
    """自動で埋まらなかった所を数える。範囲を広げたときに、抜けを見落とさないため"""
    T=STRtree([e['line'] for e in E if e['big']]);shop=[i for i,b in enumerate(B) if b['kind'] in(3,4,5,6) and T.query(b['g'],'dwithin',22).size];P=[b['g'].centroid for i,b in enumerate(B) if i in named];Q=STRtree(P);far=tot=0
    for e in E:
        if e['big']:
            for s in range(100,int(e['len']),200):tot+=1;far+=Q.query(e['line'].interpolate(s),'dwithin',100).size==0
    sig=[n for n in N if n['signal']];o=dict(大通りに面した店や会社=len(shop),そのうち名前なし=sum(i not in named for i in shop),大通り200mごとの地点=tot,周り100mに名前がない=far,信号のある交差点=len(sig),そのうち名前なし_=sum(not n.get('name') for n in sig),
     案内標識の行き先=sum(len(g[2]) for g in G),そのうち空欄=sum(not v[3] for g in G for v in g[2]),町名のない道=sum(any(not L[t].split('|')[-1] for t in v) for v in et))
    print('抜けの検査',o);json.dump(o,open(D+'/gaps.json','w'),ensure_ascii=False)
def guides(E,N,ref,L,et,way):
    """信号のある交差点の手前に出す、案内標識。[道, 端, [[曲がる向き, 道の名前, 番号, 行き先]…]]"""
    arms=collections.defaultdict(list)
    for i,e in enumerate(E):
        arms[e['a']].append((i,0));arms[e['b']].append((i,1))
    C=collections.defaultdict(set)                       # 近くの信号は、まとめて1つの交差点とみる
    for i,n in enumerate(N):C[n['c'] if n['signal'] else ('x',i)].add(i)
    out=lambda i,end:(lambda P:(P[min(8,len(P)-1)]-P[0])/max(1e-6,np.hypot(*(P[min(8,len(P)-1)]-P[0]))))(E[i]['C'] if end==0 else E[i]['C'][::-1]);o=[]
    put=[];D2=Dest(AREA);bare=lambda t:stem(t.split('|')[-1])
    def lead(j,f):
        """その道をまっすぐ 1.5 km ほど行った先の町名"""
        here=L[et[j][0 if f==0 else -1]];d=0;seen={j}
        while d<1500:
            a=E[j];d+=a['len'];nd=a['b'] if f==0 else a['a'];go=-out(j,1-f);b=None
            for q,g in arms[nd]:
                if q in seen or E[q]['ow'] and g==1:continue
                c=float(go@out(q,g))+.4*(E[q]['name']==a['name'] and bool(a['name']))+.2*bool(E[q]['big'])
                if c>.75 and (b is None or c>b[0]):b=(c,q,g)
            if b is None:break
            _,j,f=b;seen.add(j)
        t=bare(L[et[j][-1 if f==0 else 0]]);return t if t and t!=bare(here) and len(t)<7 else ''
    for i,e in enumerate(E):
        if not e['big'] or 'link' in e['hw']:continue
        for end in((1,) if e['ow'] else (0,1)):
            nd=e['b'] if end else e['a'];n=N[nd]
            if not n['signal'] or e['len']<110:continue
            go=-out(i,end);A={}
            for m in C[n['c']]:
                for j,f in arms[m]:
                    a=E[j]
                    if j==i or a['ow'] and f==1 or a['inner'] or 'link' in a['hw'] or (E[j]['b'] if f==0 else E[j]['a']) in C[n['c']]:continue
                    v=out(j,f);c=go[0]*v[1]-go[1]*v[0];d=go@v
                    if d<-.8:continue
                    turn=0 if abs(c)<.5 and d>0 else 1 if c>0 else -1;nm='' if re.search(r'市道|緑道|遊歩道|サイクリング',a['name']) else a['name']
                    far=a['C'][-1]-a['C'][0] if f==0 else a['C'][0]-a['C'][-1];best=(bool(ref[j]),a['len'])
                    if not(nm or ref[j]):continue
                    if turn not in A or best>A[turn][0]:A[turn]=(best,[turn,nm,ref[j],''],j,f)
            if len(A)<2 and not (A and 0 not in A):continue
            used={bare(L[et[i][-1 if end else 0]])}
            for t in(0,-1,1):                    # まっすぐの行き先から決める。1枚の中で、同じ行き先は2度書かない
                if t not in A:continue
                _,row,j,f=A[t];a=E[j];P=a['C'] if f==0 else a['C'][::-1];go2=P[-1]-P[0];go2=go2/max(1e-6,np.hypot(*go2))
                row[3]=next(iter(D2.look(way(j),*P[0],go2,used)),'') or lead(j,f)
                if row[3] in used:row[3]=''
                used.add(row[3])
            if not (ref[i] or any(v[1][2] for v in A.values())):continue
            q=e['line'].interpolate(max(e['len']*.4,e['len']-98) if end else min(e['len']*.6,98));w=math.atan2(*go)
            if any((q.x-x)**2+(q.y-z)**2<80**2 and math.cos(w-v)>.7 for x,z,v in put):continue
            if not any(v[1][3] for v in A.values()):continue
            put.append((q.x,q.y,w));o.append([i,end,[A[t][1] for t in(-1,0,1) if t in A]])
    return o
def trees(E,shade):
    """幹線の歩道に写っている、街路樹。[x, z, 大きさ]"""
    out=collections.defaultdict(list);tot=0;sh=STRtree(shade);last=[]
    for e in E:
        if not e['big'] or e['len']<40:continue
        s=np.arange(8,e['len']-8,1.0);C=np.array([e['line'].interpolate(v).coords[0] for v in s])
        if len(C)<6:continue
        d=np.gradient(C,axis=0);d/=np.maximum(np.hypot(*d.T),1e-6)[:,None];n=np.c_[d[:,1],-d[:,0]];es=np.asarray(e['s']);car=np.interp(s,es,e['car'])/2;L=np.interp(s,es,e['W'][:,0]-e['off']);R=np.interp(s,es,e['W'][:,1]+e['off'])
        for g,w in((1,L),(-1,R)):
            wide=w-car
            if np.median(wide)<2:continue
            off=np.linspace(.5,2.6,5)[None]*np.ones((len(s),1));q=C[:,None]+n[:,None]*(car[:,None]+off)[...,None]*g
            im=photo.sample(q[...,0],q[...,1]).astype(float);ex=(2*im[...,1]-im[...,0]-im[...,2]).mean(1);ex=np.convolve(ex,np.ones(5)/5,'same');lit=im.mean((1,2))
            t=-99
            for m in np.argsort(-ex):
                if ex[m]<11 or wide[m]<2 or any(a<=s[m]<=b for a,b in e['bridge']):continue
                x,z=C[m]+n[m]*(car[m]+.95)*g
                if any((x-a)**2+(z-b)**2<49 for a,b in last[-400:]):continue
                if sh.query(Point(x,z),'dwithin',1.5).size:continue
                last.append((x,z));out[f'{int(x//TILE)},{int(z//TILE)}'].append([round(float(x),1),round(float(z),1),round(float(min(1.05,.62+ex[m]/80)),2)]);tot+=1
    print('街路樹',tot);return out
def smeared(p):
    """写真の壁のうち、手前の建物が写り込んだり、ななめに引き伸ばされたりしたもの。まともな壁は、縦と横の線ばかりになる。24 m より低い建物は、写り込みが多いので使わない"""
    b=gzip.open(p).read();n=struct.unpack('<I',b[:4])[0];h=json.loads(b[4:4+n])['arrays'];K=dict(i2='<i2',u2='<u2',i1='i1',u1='u1')
    g=lambda k:np.frombuffer(b,K[h[k][0]],h[k][2],4+n+h[k][1]);G=cv2.GaussianBlur(cv2.imread(p.replace('.bin','.webp'),0).astype(np.float32),(0,0),1);H,W=G.shape
    x,y=cv2.Sobel(G,5,1,0),cv2.Sobel(G,5,0,1);m=np.hypot(x,y);a=np.degrees(np.arctan2(y,x))%90;d=(a>18)&(a<72);U=g('U').reshape(-1,2)/65535*[W,H];I=g('I').reshape(-1,3);c=np.r_[0,np.cumsum(g('count'))];Y=g('P').reshape(-1,3)[:,1];o=[]
    for i,w in enumerate(g('own')):
        M=np.zeros((H,W),np.uint8);cv2.fillPoly(M,[np.int32(q) for q in U[I[(I[:,0]>=c[i])&(I[:,0]<c[i+1])]]],1);k=(cv2.erode(M,np.ones((5,5),np.uint8))>0)&(m>25);t=m[k].sum()
        n_,C=cv2.connectedComponents(M);A=np.bincount(C.ravel(),minlength=n_);g_=np.bincount(C[k],m[k],n_);d_=np.bincount(C[k],(m*d)[k],n_)
        if Y[c[i]:c[i+1]].max()<2400 or t==0 or d_.sum()/t>.315 or any(A[j]>.12*A[1:].sum() and d_[j]>.38*g_[j] for j in range(1,n_)):o.append(int(w))
    q=os.path.basename(p).split('.')[0].split('_');return ','.join(q),o,len(c)-1
if __name__=='__main__':
    out=sys.argv[1];t0=time.time();S=pickle.load(open(D+'/state.pkl','rb'));nd,wy=pickle.load(open(D+'/osm.pkl','rb'));E,N,B=S['E'],S['N'],S['B'];print('load',round(time.time()-t0,1),len(E),len(B))
    V=load(AREA);r=refs(E,wy);L,et=towns(E);print('町名',len(L),round(time.time()-t0,1));G=guides(E,N,r,L,et,lambda j:route(E[j],wy[E[j]['way']][0] if E[j]['way'] in wy else {}));print('案内標識',len(G))
    P,named=places.assign(B,[e for e in E if e['big']],places.osm(nd,wy),places.more(V['places'],{stem(re.sub(r'(?<=..)[市区町村駅]$','',t['name'])) for k in('towns','stations') for t in V[k]}),V['stations']);gaps(E,B,N,named,G,r,L,et);print(round(time.time()-t0,1));shade=[LineString(np.c_[o['x'],o['z']]).buffer(o['w']/2+2) for o in S['over'] if o['k'] in 'mrf'];TR=trees(E,shade)
    with ProcessPoolExecutor(3) as ex:SM=list(ex.map(smeared,sorted(glob.glob(out+'/*.wall.bin'))))
    print('写真をやめる建物',sum(len(q[1]) for q in SM),'/',sum(q[2] for q in SM))
    j=json.dumps(dict(plain={k:v for k,v,_ in SM},towns=L,et=et,ref=r,guide=G,places=P,trees=TR),ensure_ascii=False,separators=(',',':')).encode();z=gzip.compress(j,9,mtime=0);open(out+'/names.bin','wb').write(z)
    ix=json.loads(gzip.open(out+'/index.bin').read());ix['v']=ix['v'].split('.')[0]+'.'+hashlib.sha256(z).hexdigest()[:4];assert len(ix['edges'])==len(E)
    open(out+'/index.bin','wb').write(gzip.compress(json.dumps(ix,ensure_ascii=False,separators=(',',':')).encode(),9,mtime=0));print(len(j),len(z),round(time.time()-t0,1),'s')
