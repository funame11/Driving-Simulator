"""場所が分かる手がかり（店や施設の名前、町名、路線の番号、案内標識、街路樹）をまとめて names.bin に書く。build.py と walls.py のあとに使う"""
import glob,gzip,hashlib,json,struct,math,pickle,re,sys,time,urllib.request,collections
from concurrent.futures import ProcessPoolExecutor,ThreadPoolExecutor
import cv2,numpy as np
from shapely import STRtree
from shapely.geometry import Point,LineString
from geo import *
import photo
TILE=256
UA={'User-Agent':'driving-map-tool/1.0'}
CITY={'13121':'足立区','13122':'葛飾区','13118':'荒川区','13107':'墨田区','11221':'草加市','11222':'越谷市','11234':'八潮市','11237':'三郷市','11243':'吉川市','11465':'松伏町','12208':'野田市','12220':'流山市'}
# 路線ごとの、おもな行き先。[(向き, 地名)…]。向きは道が進む方角
DEST={'日光街道':dict(N='草加',S='上野'),'草加バイパス':dict(N='越谷',S='上野'),'東埼玉道路':dict(N='松伏',S='八潮'),'環七通り':dict(W='西新井',E='亀有'),'国道298号':dict(W='川口',E='三郷'),
 '平方東京線':dict(N='越谷',S='綾瀬'),'平方東京線（区道）':dict(N='草加',S='綾瀬'),'墨堤通り':dict(W='千住大橋',E='向島'),'川の手通り':dict(N='大谷田',S='向島'),'江北橋通り':dict(W='江北',E='亀有'),
 '平和橋通り':dict(W='千住新橋',E='立石'),'越谷八潮線':dict(N='越谷',S='八潮'),'松戸草加線':dict(W='草加',E='松戸'),'草加八潮三郷線':dict(W='草加',E='三郷'),'八潮三郷線':dict(W='八潮',E='三郷'),
 '越谷流山線':dict(W='越谷',E='流山'),'葛飾吉川松伏線':dict(N='松伏',S='吉川'),'越谷野田線':dict(W='越谷',E='野田'),'松戸野田線':dict(N='野田',S='松戸'),'柿木町蒲生線':dict(W='蒲生',E='柿木'),
 '草加流山線':dict(W='草加',E='流山'),'王子金町市川線':dict(W='王子',E='金町'),'千住小松川葛西沖線':dict(W='千住',E='小松川'),'花畑大橋通り':dict(N='花畑',S='五反野'),'三郷八潮東西線':dict(W='八潮',E='三郷')}
# 名前を出す施設。番号はゲームの側の色分けと、店先の種類
CAT=dict(convenience=1,supermarket=2,department_store=2,mall=2,variety_store=2,chemist=3,pharmacy=3,drugstore=3,restaurant=4,fast_food=5,cafe=6,pub=7,bar=7,biergarten=7,izakaya=7,bank=8,post_office=9,doctors=10,clinic=10,dentist=11,hospital=10,
 veterinary=10,fuel=12,car=13,car_repair=13,car_parts=13,tyres=13,motorcycle=13,bicycle=13,clothes=14,shoes=14,laundry=15,dry_cleaning=15,hairdresser=16,beauty=16,bakery=17,pastry=17,confectionery=17,books=18,stationery=18,electronics=19,mobile_phone=19,
 school=20,kindergarten=20,university=20,college=20,library=20,townhall=20,police=21,fire_station=22,community_centre=20,public_building=20,theatre=20,museum=20,sports_centre=23,fitness_centre=23,karaoke_box=24,hotel=25,hostel=25,doityourself=2,hardware=2,furniture=2,
 florist=26,garden_centre=26,estate_agent=27,insurance=27,prep_school=28,cram_school=28,language_school=28,driving_school=28,music_school=28)
SKIP={'parking','bicycle_parking','bicycle_rental','motorcycle_parking','car_sharing','vending_machine','bench','toilets','place_of_worship','social_facility','childcare','love_hotel','stripclub','brothel','gambling','adult_gaming_centre','erotic','atm','shelter','waste_disposal','smoking_area','letter_box','post_box','telephone','drinking_water','fountain','charging_station','taxi','grave_yard','massage','vacant','marketplace','recycling','information','pawnbroker','funeral_hall','crematorium'}
LEAD=[1,2,12,5,4,3,8,9,20,10,11,13]
def name(t):
    n=(t.get('name') or t.get('brand') or '').strip();b=t.get('brand','')
    if b and n.startswith(b):n=b
    n=re.sub(r'[（(].*?[）)]','',n);p=re.split(r'[ 　]',n)
    if len(p)>1 and p[-1].endswith('店') and len(p[0])>1:n=p[0]
    n=n.strip();return n if 1<len(n)<=16 else ''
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
def heading(u):return ('E' if u[0]>0 else 'W') if abs(u[0])>abs(u[1]) else ('S' if u[1]>0 else 'N')
def guides(E,N,ref,L,et):
    """信号のある交差点の手前に出す、案内標識。[道, 端, [[曲がる向き, 道の名前, 番号, 行き先]…]]"""
    arms=collections.defaultdict(list)
    for i,e in enumerate(E):
        arms[e['a']].append((i,0));arms[e['b']].append((i,1))
    C=collections.defaultdict(set)                       # 近くの信号は、まとめて1つの交差点とみる
    for i,n in enumerate(N):C[n['c'] if n['signal'] else ('x',i)].add(i)
    out=lambda i,end:(lambda P:(P[min(8,len(P)-1)]-P[0])/max(1e-6,np.hypot(*(P[min(8,len(P)-1)]-P[0]))))(E[i]['C'] if end==0 else E[i]['C'][::-1]);o=[]
    put=[]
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
        bare=lambda t:re.sub(r'[一二三四五六七八九十]+丁目$','',t.split('|')[-1]).replace('大字','');t=bare(L[et[j][-1 if f==0 else 0]]);return t if t and t!=bare(here) and len(t)<7 else ''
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
                    turn=0 if abs(c)<.5 and d>0 else 1 if c>0 else -1;nm='' if '市道' in a['name'] else a['name']
                    far=a['C'][-1]-a['C'][0] if f==0 else a['C'][0]-a['C'][-1];k=DEST.get(a['name'],{});h=heading(far);to=k.get(h) or lead(j,f);best=(bool(to),bool(ref[j]),a['len'])
                    if not(nm or ref[j]):continue
                    if turn not in A or best>A[turn][0]:A[turn]=(best,[turn,nm,ref[j],to])
            if len(A)<2 and not (A and 0 not in A):continue
            if not (ref[i] or any(v[1][2] for v in A.values())) or not any(v[1][3] for v in A.values()):continue
            q=e['line'].interpolate(max(e['len']*.4,e['len']-98) if end else min(e['len']*.6,98));w=math.atan2(*go)
            if any((q.x-x)**2+(q.y-z)**2<80**2 and math.cos(w-v)>.7 for x,z,v in put):continue
            put.append((q.x,q.y,w));o.append([i,end,[A[t][1] for t in(-1,0,1) if t in A]])
    return o
def places(B,nd,wy,E):
    """名前のある施設を、建物に割り当てる。{区画: [[建物の番号, 正面, 名前, 種類, …]]}"""
    P=[]
    def add(x,z,t,area=0):
        v=next((t[k] for k in('shop','amenity','office','tourism','leisure','healthcare','craft') if k in t),None)
        if v is None or v in SKIP or any(q in t for q in('disused','abandoned')) or t.get('operational_status')=='closed':return
        n=name(t);c=CAT.get(v,40 if 'shop' in t else 30 if 'office' in t or 'craft' in t else 0)
        if n and c:P.append((x,z,n,c,area))
    for x,z,t in nd.values():
        if len(t)>1:add(x,z,t)
    for t,ns in wy.values():
        q=[nd[n][:2] for n in ns if n in nd]
        if len(q)>3 and any(k in t for k in('shop','amenity','office','tourism','leisure','healthcare')):
            p=np.array(q);w,h=np.ptp(p,0);
            if w*h<9000:add(*p.mean(0),t,w*h)
    big=STRtree([e['line'] for e in E]);T=STRtree([b['g'] for b in B]);idx={};c=collections.Counter()
    for i,b in enumerate(B):k=(int(b['x']//TILE),int(b['z']//TILE));idx[i]=(k,c[k]);c[k]+=1
    H=collections.defaultdict(list)
    for x,z,n,k,a in P:
        p=Point(x,z);i=int(T.nearest(p));b=B[i]
        if b['g'].distance(p)>9 or b['g'].area<18 or b['kind']==2:continue
        if big.query(b['g'].buffer(70),'intersects').size==0:continue
        if n not in [q[0] for q in H[i]]:H[i].append((n,k))
    out=collections.defaultdict(list);tot=0
    for i,l in H.items():
        b=B[i];g=b['g'].centroid;e=E[int(big.nearest(g))]['line'];q=e.interpolate(e.project(g));f=b['front']
        if b['g'].distance(q)<32:f=round((math.atan2(q.x-g.x,q.y-g.y)-b['rot'])/(math.pi/2))%4
        l.sort(key=lambda q:LEAD.index(q[1]) if q[1] in LEAD else 50);l=l[:9];tot+=len(l);(i_,j_),n=idx[i];out[f'{i_},{j_}'].append([n,int(f),*[v for q in l for v in q]])
    print('名前',tot,'建物',len(H));return out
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
    r=refs(E,wy);L,et=towns(E);print('町名',len(L),round(time.time()-t0,1));G=guides(E,N,r,L,et);print('案内標識',len(G))
    P=places(B,nd,wy,[e for e in E if e['big']]);print(round(time.time()-t0,1));shade=[LineString(np.c_[o['x'],o['z']]).buffer(o['w']/2+2) for o in S['over'] if o['k'] in 'mrf'];TR=trees(E,shade)
    with ProcessPoolExecutor(3) as ex:SM=list(ex.map(smeared,sorted(glob.glob(out+'/*.wall.bin'))))
    print('写真をやめる建物',sum(len(q[1]) for q in SM),'/',sum(q[2] for q in SM))
    j=json.dumps(dict(plain={k:v for k,v,_ in SM},towns=L,et=et,ref=r,guide=G,places=P,trees=TR),ensure_ascii=False,separators=(',',':')).encode();z=gzip.compress(j,9,mtime=0);open(out+'/names.bin','wb').write(z)
    ix=json.loads(gzip.open(out+'/index.bin').read());ix['v']=ix['v'].split('.')[0]+'.'+hashlib.sha256(z).hexdigest()[:4];assert len(ix['edges'])==len(E)
    open(out+'/index.bin','wb').write(gzip.compress(json.dumps(ix,ensure_ascii=False,separators=(',',':')).encode(),9,mtime=0));print(len(j),len(z),round(time.time()-t0,1),'s')
