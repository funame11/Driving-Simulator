"""沿道を 256 m 四方の区画に分けて書き出す。使い方: python3 build.py ../../public/route"""
import sys,json,hashlib,gzip,os,struct,pickle,time,cv2,shapely,photo
import numpy as np,mapbox_earcut as earcut
from concurrent.futures import ProcessPoolExecutor
from shapely.geometry import box,Polygon,Point,LineString,MultiPolygon
from shapely.ops import unary_union
from shapely.strtree import STRtree
from geo import *
from landmark import WHOLE
from area import *
from height import heights,rings,STEP
import net
from graph import clearance,flyover
from over import structures
from cycle import cycles
def pack(arrays,meta={}):
    head={};blob=b''
    for k,a in arrays.items():
        a=np.ascontiguousarray(a);t={'uint8':'u1','int8':'i1','uint16':'u2','int16':'i2','uint32':'u4','int32':'i4'}[a.dtype.name];pad=-len(blob)%4;blob+=b'\0'*pad;head[k]=[t,len(blob),int(a.size)];blob+=a.tobytes()
    h=json.dumps(dict(**meta,arrays=head),ensure_ascii=False,separators=(',',':')).encode();h+=b' '*(-len(h)%4)
    return gzip.compress(struct.pack('<I',len(h))+h+blob,9,mtime=0)
polys=lambda g:[p for p in getattr(g,'geoms',[g]) if p.geom_type=='Polygon' and p.area>.02]
def mesh(g,ox,oz,fine,sharp=()):
    """面を升目で切ってから三角に分ける。座標は区画の角から [cm]"""
    V=[];I=[];n=0
    if g.is_empty:return np.zeros((0,2),np.int16),np.zeros(0,np.uint16)
    x0,z0,x1,z1=g.bounds;C=[]
    for i in range(int((x0-ox)//8),int((x1-ox)//8)+1):
        for j in range(int((z0-oz)//8),int((z1-oz)//8)+1):
            if not(0<=i<32 and 0<=j<32):continue
            if (i,j) in sharp:C+=[box(ox+i*8+a,oz+j*8+b,ox+i*8+a+1,oz+j*8+b+1) for a in range(8) for b in range(8)]
            elif fine[j,i]:C+=[box(ox+i*8+a,oz+j*8+b,ox+i*8+a+4,oz+j*8+b+4) for a in(0,4) for b in(0,4)]
            else:
                # 細かい升目ととなり合う辺には、まん中に点を足してすき間を防ぐ
                a,b=ox+i*8,oz+j*8;f=lambda u,v:0<=u<32 and 0<=v<32 and fine[v,u];p=[(a,b)]
                if f(i,j-1):p.append((a+4,b))
                p.append((a+8,b))
                if f(i+1,j):p.append((a+8,b+4))
                p.append((a+8,b+8))
                if f(i,j+1):p.append((a+4,b+8))
                p.append((a,b+8))
                if f(i-1,j):p.append((a,b+4))
                C.append(Polygon(p))
    C=np.array(C);shapely.prepare(g);inn=shapely.contains_properly(g,C);hit=~inn&shapely.intersects(g,C);out=list(C[inn])+[p for q in shapely.intersection(g,C[hit]) for p in polys(q)]
    for p in out:
        r=[np.array(p.exterior.coords)[:-1]]+[np.array(h.coords)[:-1] for h in p.interiors];v=np.concatenate(r);t=earcut.triangulate_float64(v,np.cumsum([len(q) for q in r]).astype(np.uint32))
        if len(t)==0:continue
        a=np.int32(np.round((v-[ox,oz])*100));t=t.reshape(-1,3);u=a[t[:,1]]-a[t[:,0]];w=a[t[:,2]]-a[t[:,0]];cr=u[:,0].astype(np.int64)*w[:,1]-u[:,1].astype(np.int64)*w[:,0];t=t[cr!=0];cr=cr[cr!=0]
        t=np.where((cr>0)[:,None],t[:,::-1],t);V.append(a);I.append(t.ravel()+n);n+=len(a)
    V=np.concatenate(V) if V else np.zeros((0,2),int);I=np.concatenate(I) if I else np.zeros(0,int)
    u,ix=np.unique(V,axis=0,return_inverse=True);I=ix.ravel()[I]
    return u.astype(np.int16),I.astype(np.uint16 if len(u)<65536 else np.uint32)
def rects(P,rot,most):
    """建物の輪郭を、向きをそろえた長方形に分ける"""
    c,s=math.cos(rot),math.sin(rot);p=np.array(P.simplify(.35).exterior.coords)[:-1];q=np.c_[p[:,0]*c-p[:,1]*s,p[:,0]*s+p[:,1]*c];Q=Polygon(q).buffer(0)
    def snap(v):
        v=np.sort(v);o=[v[0]]
        for x in v[1:]:
            if x-o[-1]>.7:o.append(x)
        o[-1]=v[-1] if v[-1]-o[-1]<.7 else o[-1];return o
    xs,ys=snap(q[:,0]),snap(q[:,1]);out=[]
    if len(xs)>14 or len(ys)>14 or len(xs)<2 or len(ys)<2:b=Q.bounds;return [b]
    M=np.array([[Q.intersection(box(a,b,a2,b2)).area/((a2-a)*(b2-b))>.55 for a,a2 in zip(xs,xs[1:])] for b,b2 in zip(ys,ys[1:])]);A0=M.sum()
    while M.any() and len(out)<most:
        best=None
        for j in range(M.shape[0]):
            for i in range(M.shape[1]):
                if not M[j,i]:continue
                w=M.shape[1]
                for j2 in range(j,M.shape[0]):
                    k=i
                    while k<w and M[j2,k]:k+=1
                    w=k
                    if w<=i:break
                    a=(xs[w]-xs[i])*(ys[j2+1]-ys[j])
                    if best is None or a>best[0]:best=(a,i,j,w,j2+1)
        a,i,j,w,k=best
        if out and a<3:break
        out.append((xs[i],ys[j],xs[w],ys[k]));M[j:k,i:w]=False
    return out or [Q.bounds]
def clear(rs,rot,R):
    """四角くした分だけ道路にはみ出したところを引っこめる"""
    c,s=math.cos(rot),math.sin(rot);out=[];shapely.prepare(R)
    for x0,y0,x1,y1 in rs:
        for _ in range(40):
            f=lambda a,b,a2,b2:Polygon([(x*c+y*s,-x*s+y*c) for x,y in((a,b),(a2,b),(a2,b2),(a,b2))])
            q=f(x0,y0,x1,y1);ok=not R.intersects(q);g=None if ok else q.intersection(R)
            if ok or g.area<.05:ok=True;break
            if x1-x0<2 or y1-y0<2:break
            p=np.array(g.centroid.coords[0]);u,v=p[0]*c-p[1]*s,p[0]*s+p[1]*c;d=[u-x0,x1-u,v-y0,y1-v];k=int(np.argmin(d))
            if k==0:x0+=.5
            elif k==1:x1-=.5
            elif k==2:y0+=.5
            else:y1-=.5
        if ok:out.append((x0,y0,x1,y1))
    return out or rs[:1]
SIGN=dict(convenience='コンビニ',supermarket='スーパー',chemist='薬局',clothes='衣料品',mall='ショッピング',variety_store='雑貨',car='自動車',car_repair='自動車整備',electronics='家電',second_hand='リサイクル',optician='メガネ',hairdresser='美容室',laundry='コインランドリー',dry_cleaning='クリーニング',baby_goods='ベビー用品',confectionery='菓子',fast_food='お弁当',restaurant='レストラン',cafe='喫茶',fuel='ガソリン',bank='銀行',clinic='医院',dentist='歯科',doityourself='ホームセンター',bakery='パン')
def survey(P):
    """PLATEAU の建物を、外形の重なりで対応づける → 建物ごとの (高さ, 階数, 用途)"""
    out=[None]*len(P)
    if not os.path.exists(D+'/plateau.pkl'):return out
    q=[b for b in pickle.load(open(D+'/plateau.pkl','rb')) if b[2]>1.5 and b[3]>1.5];c=np.array([b[:4] for b in q]);bx=shapely.box(c[:,0]-c[:,2]/2,c[:,1]-c[:,3]/2,c[:,0]+c[:,2]/2,c[:,1]+c[:,3]/2);t=STRtree(bx);m=shapely.envelope(np.array(P))
    i,j=t.query(m,'intersects');A=shapely.area(shapely.intersection(m[i],bx[j]));io=A/(shapely.area(m[i])+shapely.area(bx[j])-A);best=np.zeros(len(P))
    for a,b,v in zip(i,j,io):
        if v>max(.35,best[a]):
            best[a]=v;at=q[b][6]['attributes'];h=at.get('bldg:measuredHeight') or 0;n=at.get('bldg:storeysAboveGround') or 0;out[a]=(h if 2<=h<=120 else 0,n if 1<=n<=40 else 0,at.get('bldg:usage') or '')
    print('plateau',sum(v is not None for v in out),'/',len(P));return out
def use(k,a,sl,v):
    """実際の高さ・階数・用途から、建て方を決める"""
    h,n,u=v;n=n or max(1,round((h-.8)/3.05)) if h else n or 2;home=u in('住宅','共同住宅','店舗等併用共同住宅','店舗等併用住宅','作業所併用住宅')
    if k in('canopy','station'):return k,n
    if a<24:return 'shed',1
    if home or k in('house','flat') and u in('','不明','その他'):
        if '共同住宅' in u or k=='flat' and u!='住宅':
            if n>=2 and a>60:return 'flat',n
        if a>420 and n>=3:return 'flat',n
        if n<=2 and a<330:return ('store' if u.startswith('店舗') and a>45 else 'house'),1 if h and h<4.9 else 2
        return ('store' if u.startswith('店舗') else 'block'),n
    if u=='文教厚生施設':return ('school' if a>260 else 'block'),n
    if u in('業務施設','官公庁施設','宿泊施設'):return ('block' if n>=2 or a<260 else 'works'),n
    if u in('商業施設','商業系複合施設'):return ('store' if n>=3 else 'shop'),n
    if u in('工場','運輸倉庫施設','農林漁業用施設','供給処理施設'):return 'works',1
    return ('block' if n>=3 and k!='works' else k),n
def label(t,k):
    # 実在の店名は使わず、業種だけを書く
    if k=='station':return (t.get('name') or '').removesuffix('駅')+'駅'
    for q in('shop','amenity'):
        if t.get(q) in SIGN:return SIGN[t[q]]
    return ''
KIND=dict(house=0,shed=1,canopy=2,flat=3,shop=4,works=5,school=6,station=7,block=8,store=9)
def shape(r):
    """建物を1棟ずつ、種類と長方形に直す"""
    rest,tag,sv,inner,RC,to,bt,bs,et,es,pk=(BX[k] for k in('rest','tag','sv','inner','RC','to','bt','bs','et','es','pk'));out=[]
    for (g,code),t,pv in zip(rest[r[0]:r[1]],tag[r[0]:r[1]],sv[r[0]:r[1]]):
        a=g.area;c=g.representative_point()
        if a<5 or not inner.contains(c):continue
        loc=RC.get((int(c.x//TILE),int(c.y//TILE)))
        if loc is None or WHOLE.contains(c):continue
        # 道にかかるところは切り取る。地図にない新しい道に大きくかかるのは、もうない建物
        if BX['new'].intersects(g) and BX['new'].intersection(g).area>a*.25:continue
        if loc.intersects(g) or BX['cv'].intersects(g):
            g=max(polys(g.difference(shapely.clip_by_rect(loc,*g.buffer(1).bounds).buffer(.12)).difference(shapely.clip_by_rect(BX['cv'],*g.buffer(2).bounds).buffer(.6)).buffer(-.6).buffer(.6,join_style=2)),key=lambda q:q.area,default=None)
            if g is None or g.area<min(14,a*.6):continue
            g=Polygon(g.exterior);a=g.area;c=g.representative_point()
        m=g.minimum_rotated_rectangle;p=np.array(m.exterior.coords);u,v=p[1]-p[0],p[2]-p[1];lu,lv=np.hypot(*u),np.hypot(*v)
        if lv>lu:u,lu,lv=v,lv,lu
        rot=-math.atan2(u[1],u[0]);sl=lu/max(lv,.5);dm=to(c,bt,bs).length;b=t.get('building','');lvls=t.get('building:levels','');lvls=int(lvls) if lvls.isdigit() else 0
        if t.get('building')=='train_station' or t.get('railway')=='station':k='station'
        elif code in(3111,3112):k='canopy'
        elif 'school' in(b,t.get('amenity')):k='school'
        elif a<24:k='shed'
        elif b in('retail','commercial','supermarket') or 'shop' in t or t.get('amenity') in('fast_food','restaurant','cafe','fuel','bank','clinic','dentist'):k='shop'
        elif b=='apartments' or code in(3102,3103) and a>140:k='flat'
        elif b in('industrial','warehouse','factory'):k='works'
        elif a<=210:k='flat' if sl>2.3 and a>95 else 'house'
        elif a<=420:k='flat' if sl>2.2 and a<360 else 'works' if dm>45 else 'shop'
        else:k='shop' if dm<90 and (pk.distance(c)<40) else 'works'
        fl=lvls or dict(house=2,shed=1,canopy=1,flat=2 if code==3101 else 3+int(a)%3,shop=1,works=1,school=3,station=2)[k]
        if pv:k,fl=use(k,a,sl,pv)
        # 正面は、いちばん近い道路の側
        near=to(c,et,es) if dm>60 or k in('house','flat','shed','block') else to(c,bt,bs);q=np.array(near.coords);d=q[1]-q[0];face=math.atan2(d[0],d[1])
        f=int(round((face-rot)/(math.pi/2)))%4
        most=1 if k in('shed','canopy') else 3 if k in('house','flat','block','store') else 6
        rs=clear(rects(g,rot,most),rot,loc)
        # 長方形にしたときに、車の通り道へはみ出した分は置かない
        cc,ss=math.cos(rot),math.sin(rot);turn=lambda q:Polygon([(u*cc+w*ss,-u*ss+w*cc) for u,w in((q[0],q[1]),(q[2],q[1]),(q[2],q[3]),(q[0],q[3]))]);rs=[q for q in rs if not turn(q).intersects(BX['lane'])]
        if not rs:continue
        out.append(dict(x=c.x,z=c.y,rot=rot,rects=rs,kind=KIND[k],floors=fl,front=f,g=g,near=float(near.length),tall=pv[0] if pv else 0,name=label(t,k)))
    roofs(out);return out
def buildings(F,nd,wy,R,E,parking):
    lines=[]    # 地図の升目の境
    x0,z0,x1,z1=AREA.buffer(60).bounds;A=merc(*lonlat(x0,z0),16);B=merc(*lonlat(x1,z1),16)
    for X in range(int(A[0]),int(B[0])+2):lines.append(LineString([xz(*unmerc(X,A[1]-1,16)),xz(*unmerc(X,B[1]+1,16))]))
    for Y in range(int(A[1]),int(B[1])+2):lines.append(LineString([xz(*unmerc(A[0]-1,Y,16)),xz(*unmerc(B[0]+1,Y,16))]))
    inner=AREA.buffer(20);shapely.prepare(inner);lines=unary_union(lines).buffer(.15);shapely.prepare(lines);cut=[];rest=[]
    for g,p in F['B']:(cut if lines.intersects(g) else rest).append((g,p['vt_code']))
    for code in {c for _,c in cut}:rest+=[(p,code) for p in polys(unary_union([g.buffer(.12,join_style=2) for g,c in cut if c==code]).buffer(-.12,join_style=2))]
    P=[g for g,_ in rest];tree=STRtree(P);tag=[{} for _ in P]
    for w,(t,ns) in wy.items():
        if not('building' in t or 'shop' in t or 'amenity' in t):continue
        p=[nd[i][:2] for i in ns if i in nd]
        if len(p)<4 or not AREA.intersects(Point(p[0])):continue
        q=Polygon(p).buffer(0)
        for i in tree.query(q):
            if q.is_valid and P[i].representative_point().within(q) and ('building' in t or q.area<P[i].area*3):tag[i]={**tag[i],**t}
    for i,(x,z,t) in nd.items():
        if ('shop' in t or 'amenity' in t and t['amenity'] in('fast_food','restaurant','cafe','fuel')) and AREA.contains(Point(x,z)):
            for j in tree.query(Point(x,z),'within'):tag[j]={**t,**tag[j]}
    RC=cells(R);seg=lambda ls:[LineString(c[i:i+9]) for l in ls for c in(np.array(l.coords),) for i in range(0,len(c)-1,8)]
    ring=[LineString(r.coords) for p in polys(R) for r in [p.exterior,*p.interiors]];es,bs=seg(ring),seg([e['line'] for e in E if e['big']]);et,bt=STRtree(es),STRtree(bs)
    def to(c,t,s):return shapely.shortest_line(c,s[t.nearest(c)])
    pk=unary_union(parking) if parking else Polygon()
    global BX
    cv=F['cv'];shapely.prepare(cv);shapely.prepare(F['lane']);shapely.prepare(F['new']);BX=dict(new=F['new'],cv=cv,lane=F['lane'],rest=rest,sv=survey(P),tag=tag,inner=inner,RC=RC,to=to,bt=bt,bs=bs,et=et,es=es,pk=pk);n=len(rest);k=n//32+1
    with ProcessPoolExecutor(4) as ex:out=[b for q in ex.map(shape,[(a,min(n,a+k)) for a in range(0,n,k)]) for b in q]
    return out
def roofs(B):
    """屋根の色を写真から読み取る"""
    for b in B:
        g=b['g'].buffer(-1);g=g if g.area>4 else b['g'];x0,z0,x1,z1=g.bounds;xs=np.arange(x0+.25,x1,.5);zs=np.arange(z0+.25,z1,.5)
        X,Z=np.meshgrid(xs,zs);im=photo.sample(X,Z);m=rings(np.zeros(X.shape,np.uint8),g,x0,z0,2,1)>0
        c=np.median(im[m],0) if m.any() else np.array([120,120,120]);b['roof']=np.clip((c-38)*1.42,22,245)[::-1]
def veg(im):
    f=im.astype(np.float32);b,g,r=[cv2.GaussianBlur(f[...,i],(0,0),1.2) for i in range(3)];ex=2*g-r-b;L=(r+g+b)/3;sd=np.sqrt(np.maximum(cv2.GaussianBlur(L*L,(0,0),4)-cv2.GaussianBlur(L,(0,0),4)**2,0))
    return ex,L,sd
S={}
def polys(g):return [p for p in getattr(g,'geoms',[g]) if p.geom_type=='Polygon' and not p.is_empty]
def carriage(e):
    C=e['C'];d=np.gradient(C,axis=0);d/=np.hypot(*d.T)[:,None];n=np.c_[d[:,1],-d[:,0]]*e['car'][:,None]/2;return Polygon(np.r_[C+n,(C-n)[::-1]]).buffer(0)
def lanes(E,N):
    """ゲームと同じ計算で、車線の線を求める"""
    import subprocess;a,b=D+'/edges.json',D+'/lanes.json';json.dump(dict(edges=edges(E),nodes=points(N)),open(a,'w'))
    subprocess.run(['node',os.path.dirname(os.path.abspath(__file__))+'/lanes.mjs',a,b],check=True);return [LineString(p) for p in json.load(open(b))]
def block(q):
    """1 km 四方ずつ、車道・車線・歩道の面を作る。まわりも少し入れて計算してから、升目の分だけを切り取る"""
    P=60;own=box(q[0]*BAND,q[1]*BAND,(q[0]+1)*BAND,(q[1]+1)*BAND);pad=own.buffer(P*2,join_style=2);b=pad.bounds;K=BL
    R=shapely.clip_by_rect(near(K['RB'],b[1],b[3]),*b)
    if R.is_empty:return None
    R=R.buffer(0);hit=lambda t:t.query(pad,'intersects');E=[K['E'][i] for i in hit(K['et'])];N=[K['N'][i] for i in hit(K['nt'])];ln=[K['ln'][i] for i in hit(K['lt'])];bg=K['bg'][hit(K['gt'])]
    if E:
        nc=unary_union([Point(n['x'],n['z']).buffer(34) for n in N if not n['end']]);mr=unary_union([e['line'] for e in E]).buffer(9).intersection(nc.buffer(20)).intersection(R);solid=unary_union(bg[shapely.dwithin(nc,bg,1)]).buffer(.6) if len(bg) and not nc.is_empty else Polygon()
        R=unary_union([R,mr.buffer(9).buffer(-9).intersection(nc).difference(solid)]).buffer(.01)
    lane=unary_union([l.buffer(1.8) for l in ln]);cv=unary_union([l.buffer(1.45) for l in ln]+[carriage(e) for e in E]);R=unary_union([R,cv]).buffer(.01);W=Polygon();tr=[]
    if E:
        W,tr=net.areas(R,E,N,[K['CL'][i] for i in hit(K['ct'])]);W=unary_union([p for p in polys(W) if not p.intersects(cv)]+[p for p in polys(unary_union([p for p in polys(W) if p.intersects(cv)]).difference(cv).buffer(-.35).buffer(.35)) if p.area>5])
    c=lambda g:shapely.clip_by_rect(g,*own.bounds);inside=lambda t:q[0]*BAND<=t[0]<(q[0]+1)*BAND and q[1]*BAND<=t[1]<(q[1]+1)*BAND
    return c(R),c(lane),c(cv),c(W),[t for t in tr if inside(t)]
def surfaces(R,E,nodes,F,ln):
    global BL
    arms={}
    for e in E:
        for i in{e['a'],e['b']}:arms.setdefault(i,[]).append(e)
    N=[{**n,'id':i,'arms':arms.get(i,[])} for i,n in enumerate(nodes)];bg=np.array([g for g,_ in F['B']]);BL=dict(RB=bands(R,140),E=E,et=STRtree([e['line'] for e in E]),N=N,nt=STRtree([Point(n['x'],n['z']) for n in N]),ln=ln,lt=STRtree(ln),bg=bg,gt=STRtree(bg),CL=F['CL'],ct=STRtree([g for g,_ in F['CL']]))
    x0,z0,x1,z1=R.bounds;Q=[(i,j) for i in range(int(x0//BAND),int(x1//BAND)+1) for j in range(int(z0//BAND),int(z1//BAND)+1) if AREA.buffer(80).intersects(box(i*BAND,j*BAND,(i+1)*BAND,(j+1)*BAND))]
    with ProcessPoolExecutor(4) as ex:out=[r for r in ex.map(block,Q) if r]
    # 升目の境で切れた面は、ほんの少し広げてつなぐ
    join=lambda k:unary_union([p.buffer(.004,join_style=2) for r in out for p in polys(r[k])])
    return join(0),join(1),join(2),unary_union([p for r in out for p in polys(r[3])]),[t for r in out for t in r[4]]
def base():
    F=pickle.load(open(D+'/faces.pkl','rb'));R=F['R'];nodes,E,(nd,wy)=net.network(R)
    # 地図では交差点の角がとがっているので、左折できるだけ丸く広げる（すみ切り）
    # 車線の通るところは、必ず車道にする（分離帯の先や歩道の角が、曲がる車の通り道に出ないように）
    net.ready(E);F['B'];R,F['lane'],F['cv'],W_,tr=surfaces(R,E,nodes,F,lanes(E,nodes));F['R']=R;cv=F['cv']
    Tset=set(TILES);inn=lambda i:i in nd and (int(nd[i][0]//TILE),int(nd[i][1]//TILE)) in Tset
    way={e['way'] for e in E}|flyover(nd,wy);br=[]
    for w,(t,ns) in wy.items():
        if 'highway' in t and t.get('bridge') not in(None,'no') and w not in way and t['highway'] not in('footway','steps','motorway','motorway_link','construction') and all(inn(i) for i in ns):
            p=[nd[i][:2] for i in ns]
            if any(e['line'].distance(LineString(p).centroid)<9 for e in E):continue
            br.append((p,4.0 if t['highway'] in('path','cycleway','track','service') else 6.5))
    HT=heights(E,nodes,R,F['CL'],F['W'],br,clearance(nd,wy))
    pickle.dump((F,R,nodes,E,W_,tr,br,HT),open(D+'/base.pkl','wb'))
def fill():
    F,R,nodes,E,W_,tr,br,HT=pickle.load(open(D+'/base.pkl','rb'));nd,wy=net.load()
    Tset=set(TILES);inn=lambda i:i in nd and (int(nd[i][0]//TILE),int(nd[i][1]//TILE)) in Tset
    ar=lambda f:[Polygon([nd[i][:2] for i in ns]).buffer(0) for t,ns in wy.values() if f(t) and len(ns)>3 and all(i in nd for i in ns) and AREA.intersects(Point(nd[ns[0]][:2]))]
    parking=ar(lambda t:t.get('amenity')=='parking' and t.get('parking') not in('multi-storey','rooftop','underground'));solar=ar(lambda t:t.get('power')=='plant' or t.get('generator:source')=='solar')
    B=buildings(F,nd,wy,R,E,parking);sch=ar(lambda t:t.get('amenity')=='school')
    for b in B:
        if b['g'].area>140 and any(p.contains(Point(b['x'],b['z'])) for p in sch):b['kind']=KIND['school'];b['floors']=b['floors'] if b['tall'] else 3 if b['g'].area<1400 else 2
    deck=[];G_=HT['G'].astype(np.float32)
    for e in E:
        for a,b in e['bridge']:
            i=np.where((e['s']>=a-2)&(e['s']<=b+2))[0]
            # 橋のたもとで地面と高さがそろうところは、橋の下の地面を敷かない（路面から突き出るため）
            cc=e['C'][i];gg=cv2.remap(G_,((cc[:,0]-HT['X0'])/STEP).astype(np.float32)[None],((cc[:,1]-HT['Z0'])/STEP).astype(np.float32)[None],cv2.INTER_LINEAR)[0];j=np.where(e['h'][i]-gg>.7)[0]
            if len(j)<2:continue
            i=i[j[0]:j[-1]+1]
            h=e['W'].sum(1)[i][:,None]/2+.6;c=(e['C']-e['n']*0)[i];deck.append(Polygon(np.r_[c+e['n'][i]*(h+2.5),(c-e['n'][i]*(h+2.5))[::-1]]).buffer(0))
    for p,w in br:deck.append(LineString(p).buffer(w/2+1,cap_style=2))
    deck=unary_union(deck) if deck else Polygon()
    rail=[np.array([nd[i][:2] for i in ns if i in nd]) for t,ns in wy.values() if t.get('railway')=='rail' and t.get('bridge') in(None,'no') and t.get('tunnel') in(None,'no') and sum(inn(i) for i in ns)>1]
    pts=[(x,z,t) for i,(x,z,t) in nd.items() if t.get('highway') in('bus_stop','crossing') and inn(i)]
    # 幹線の橋の下をくぐる道は、橋の道路とつながらないように切り離し、地面の絵にだけ残す
    kk=1/STEP;G=HT['G'];gz=lambda P:cv2.remap(G_,((P[:,0]-HT['X0'])*kk).astype(np.float32)[None],((P[:,1]-HT['Z0'])*kk).astype(np.float32)[None],cv2.INTER_LINEAR)[0];main=unary_union([e['line'].buffer(float(np.median(e['W'].sum(1)))/2+.6,cap_style=2) for e in E]+[Point(n['x'],n['z']).buffer(24) for n in nodes if not n['end']]);cut=[]
    for e in E:
        for a,b in e['bridge']:
            i=np.where((e['s']>=a-2)&(e['s']<=b+2))[0]
            if len(i)<2:continue
            half=e['W'].sum(1)[i][:,None]/2+9;c=e['C'][i];n=e['n'][i];up=np.minimum(e['h'][i]-gz(c+n*half),e['h'][i]-gz(c-n*half));j=np.where(up>1.2)[0]
            if len(j)<2:continue
            c,n,half=c[j[0]:j[-1]+1],n[j[0]:j[-1]+1],half[j[0]:j[-1]+1]+1;cut.append(Polygon(np.r_[c+n*half,(c-n*half)[::-1]]).buffer(0))
    cut=unary_union(cut).difference(main) if cut else Polygon();cut=cut.buffer(-.3).buffer(.3);under=R.intersection(unary_union([cut,main.intersection(cut.buffer(12))]) if not cut.is_empty else cut)
    R=R.difference(cut);R=unary_union([p for p in polys(R) if p.area>8]);W_=W_.difference(cut);tr=[t for t in tr if not cut.buffer(2).contains(Point(t[0],t[1]))];print('underpass',round(under.area))
    over=structures(nd,wy,E,HT,R.difference(W_));S.update(over=over,under=under,R=R,E=E,N=nodes,walk=W_,tr=tr,W=F['W'],H=HT,B=B,park=parking,solar=solar,deck=deck,CL=F['CL'],br=br,rail=rail,pts=pts)
    print({k:sum(b['kind']==v for b in B) for k,v in KIND.items()},'rects',sum(len(b['rects']) for b in B),'parking',len(parking),'solar',len(solar),'deck',len(br));return S
def local(ij):
    """区画を作るのに使う分だけを切り出す"""
    i,j=ij;o={'H':S['H']};c=box(i*TILE,j*TILE,(i+1)*TILE,(j+1)*TILE).buffer(30)
    for k in('R','walk','deck','under','shade'):o[k]=S['_'+k].get(ij,Polygon())
    o['B']=[b for a in(-1,0,1) for q in(-1,0,1) for b in S['_B'].get((i+a,j+q),())]
    for k in('park','solar'):o[k]=[p for p in S[k] if p.intersects(c)]
    o['mid']=[(e['line'],float(e['car'].min())/2-.4) for e in S['E'] if e['line'].intersects(c)]
    w=[(p,l) for p,l in zip(S['W'],S['H']['wl']) if p.intersects(c)];o['W']=[p.intersection(c) for p,_ in w];o['H']={**S['H'],'wl':[l for _,l in w]};return o
def tile(ij):
    S=local(ij);i,j=ij;ox,oz=i*TILE,j*TILE;cell=box(ox,oz,ox+TILE,oz+TILE);H=S['H'];rnd=np.random.default_rng(abs(i*7919+j*104729)+5)
    a,b=int((ox-H['X0'])/STEP),int((oz-H['Z0'])/STEP);h=H['H'][b:b+129,a:a+129];g=H['G'][b:b+129,a:a+129];o={}
    q=lambda m:np.int16(np.round(m*100));h=h[::2,::2];g=g[::2,::2];o['H']=q(h).ravel();o['G']=q(g).ravel()
    # 道のある升目と、起伏の大きい升目は 4 m、ほかは 8 m に分ける
    R0=S['R'].intersection(cell.buffer(1));shapely.prepare(R0);fine=shapely.intersects(R0,shapely.box(*[v.astype(float) for v in np.meshgrid(ox+np.arange(32)*8,oz+np.arange(32)*8)],*[v.astype(float) for v in np.meshgrid(ox+8+np.arange(32)*8,oz+8+np.arange(32)*8)]))
    for m in(h,g):
        a=m[:-2:2,:-2:2];b=m[:-2:2,2::2];c=m[2::2,:-2:2];d=m[2::2,2::2]
        fine|=np.max([abs(m[1::2,1::2]-(a+b+c+d)/4),abs(m[:-2:2,1::2]-(a+b)/2),abs(m[2::2,1::2]-(c+d)/2),abs(m[1::2,:-2:2]-(a+c)/2),abs(m[1::2,2::2]-(b+d)/2)],0)>.1
    sh=H['sharp'];cl={(u,v):sh[k_] for u in range(32) for v in range(32) if (k_:=(i*32+u,j*32+v)) in sh}
    for u in range(32):
        for v in range(32):fine[v,u]|=any((i*32+u+a,j*32+v+b) in sh for a in(-1,0,1) for b in(-1,0,1))
    o['fine']=np.packbits(fine.ravel());o['sharp']=np.uint16([v*32+u for u,v in cl]);o['sharpH']=q(np.array([c[0] for c in cl.values()])).ravel();o['sharpG']=q(np.array([c[1] for c in cl.values()])).ravel()
    R=S['R'].intersection(cell);walk=S['walk'].intersection(cell);deck=S['deck'].intersection(cell);wat=[(p,l) for p,l in zip(S['W'],H['wl']) if l is not None and p.intersects(cell)]
    road=shapely.set_precision(R.difference(walk),.01);ground=shapely.set_precision(cell.difference(R.difference(deck)),.01)
    for k,G in(('road',road),('walk',shapely.set_precision(walk,.01)),('land',ground)):v,t=mesh(G,ox,oz,fine,cl);o[k+'V'],o[k+'I']=v.ravel(),t
    # 縁石：車道の縁（区画の境は除く）。進む向きの左が車道
    cs=[]
    for p in polys(road):
        p=shapely.geometry.polygon.orient(p.simplify(.02),1.0)
        for r in [p.exterior,*p.interiors]:
            c=np.array(r.coords)-[ox,oz]
            for A,B in zip(c,c[1:]):
                if any(abs(A[k]-w)<.02 and abs(B[k]-w)<.02 for k in(0,1) for w in(0,TILE)):continue
                n=max(1,int(np.hypot(*(B-A))//6)+0)
                for m in range(n):cs.append(np.r_[A+(B-A)*m/n,A+(B-A)*(m+1)/n])
    o['curb']=np.int16(np.round(np.array(cs).reshape(-1)*100)) if cs else np.zeros(0,np.int16)
    V=[];lv=[]
    for p,l in wat:
        v,t=mesh(p.intersection(cell),ox,oz,np.zeros((32,32),bool))
        if len(t):V.append(v[t].reshape(-1,2));lv.append((len(t),round(l*100)))
    o['watV']=np.concatenate(V).ravel() if V else np.zeros(0,np.int16);o['watL']=np.int16(np.array(lv).ravel()) if lv else np.zeros(0,np.int16)
    # 路面の種類（1 m ごと）と、歩道の縁までの距離
    pa=2;n=TILE+1+2*pa;C=np.zeros((n,n),np.uint8);X,Z=np.meshgrid(ox-pa+np.arange(n),oz-pa+np.arange(n));big=box(ox-6,oz-6,ox+TILE+6,oz+TILE+6)
    im=photo.sample(X.astype(float),Z.astype(float));ex,L,_=veg(cv2.GaussianBlur(im,(0,0),1));C[ex>7]=0;C[ex<=7]=3
    rings(C,S['R'].intersection(big),ox-pa,oz-pa,1,1);k=4;w=rings(np.zeros((n*k,n*k),np.uint8),S['walk'].intersection(big),ox-pa-.375,oz-pa-.375,k,1)
    sd=cv2.distanceTransform(w,cv2.DIST_L2,5)-cv2.distanceTransform(1-w,cv2.DIST_L2,5);sd=np.clip(sd[1::k,1::k]/k*32,-127,127) if w.any() else np.full((n,n),-127);C[(sd>0)]=2
    o['kind']=C[pa:-pa,pa:-pa].ravel();o['curbD']=np.int8(np.round(sd[pa:-pa,pa:-pa])).ravel()
    # 建物
    bs=[b for b in S['B'] if ox<=b['x']<ox+TILE and oz<=b['z']<oz+TILE];A=[];RC=[]
    for b in bs:
        c,s=math.cos(b['rot']),math.sin(b['rot']);r0=b['rects'];A.append([round((b['x']-ox)*100),round((b['z']-oz)*100),round(b['rot']*5000),b['kind']+b['floors']*16,b['front']+len(r0)*8,*[int(v) for v in b['roof']],round(b['tall']*10)])
        cx,cz=b['x']*c-b['z']*s,b['x']*s+b['z']*c
        for x0,y0,x1,y1 in r0:RC.append([round(((x0+x1)/2-cx)*50),round(((y0+y1)/2-cz)*50),round((x1-x0)*50),round((y1-y0)*50)])
    o['bldg']=np.int16(np.array(A).ravel()) if A else np.zeros(0,np.int16);o['rect']=np.int16(np.array(RC).ravel()) if RC else np.zeros(0,np.int16);names={i:b['name'] for i,b in enumerate(bs) if b['name']}
    # 木：写真の茂みに、大きいものから置く
    k=2;n=TILE*k;X,Z=np.meshgrid(ox+(np.arange(n)+.5)/k,oz+(np.arange(n)+.5)/k);im=photo.sample(X,Z);ex,L,sd_=veg(im);T=((ex>5)&(L<116)&(sd_>4.2)|(ex>4)&(L<98)).astype(np.uint8)
    no=np.zeros((n,n),np.uint8);near=[b['g'].buffer(.6) for b in S['B'] if b['g'].intersects(cell.buffer(2))];rings(no,unary_union(near+[S['R'].intersection(cell.buffer(4)).buffer(.6)]+[p.intersection(cell.buffer(4)).buffer(1) for p,_ in wat]+[p.intersection(cell).buffer(1) for p in S['solar']]+[S['deck'].intersection(cell).buffer(1),S['shade'].intersection(cell.buffer(4))]),ox,oz,k,1)
    T[no>0]=0;T=cv2.morphologyEx(T,cv2.MORPH_OPEN,np.ones((3,3),np.uint8));dt=cv2.distanceTransform(T,cv2.DIST_L2,5)/k;tr=[];cand=np.argwhere(dt>.7);cand=cand[rnd.permutation(len(cand))];occ=np.zeros((n,n),np.float32)
    for lim,rad in((3.2,3.0),(1.7,1.9),(.7,1.05)):
        for y,x in cand:
            if dt[y,x]<lim or occ[y,x]:continue
            r=rad*rnd.uniform(.85,1.2);cv2.circle(occ,(int(x),int(y)),int(r*k*1.75),1,-1);c=im[max(0,y-2):y+3,max(0,x-2):x+3].reshape(-1,3).mean(0);tr.append([x/k*100,y/k*100,r*20,min(255,c[1]),min(3,dt[y,x])*40])
    o['tree']=np.int16(np.array(tr).ravel()) if tr else np.zeros(0,np.int16)
    # 塀・生け垣・柵
    fe=[];ed=S['R'].boundary.intersection(cell);bt=[b for b in S['B'] if b['g'].distance(cell)<14 and b['kind'] in(0,3)];st=STRtree([b['g'] for b in bt]) if bt else None;wu=unary_union([p.intersection(cell.buffer(12)) for p,_ in wat]) if wat else Polygon();pu=unary_union([p for p in S['park'] if p.intersects(cell.buffer(3))]) if S['park'] else Polygon();Rb=S['R'].intersection(cell.buffer(6));shapely.prepare(Rb);shapely.prepare(S['deck'])
    for l in getattr(ed,'geoms',[ed]):
        if l.geom_type!='LineString' or l.length<2:continue
        l=l.simplify(.15);m=max(1,round(l.length/2.4));P=[np.array(l.interpolate(t,normalized=True).coords[0]) for t in np.linspace(0,1,m+1)]
        for A,B in zip(P,P[1:]):
            u=B-A;d=np.hypot(*u)
            if d<.8:continue
            nn=np.array([u[1],-u[0]])/d;c=(A+B)/2
            if Rb.contains(Point(c+nn*.5)):nn=-nn
            if Rb.contains(Point(c+nn*.5)) or S['deck'].intersects(Point(c)) or any(l.distance(Point(c))<w_ for l,w_ in S['mid']):continue      # 道の切れ目は、ふさがない
            kind=0;p=Point(c)
            if not wu.is_empty and wu.distance(p)<7:kind=4
            elif st is not None and pu.distance(p)>1.5:
                ix=st.nearest(p);b=bt[ix];dist=b['g'].distance(p);sd0=int(abs(b['x']*13+b['z']*7))
                if 1.1<dist<8 and np.dot(np.array([b['x'],b['z']])-c,nn)>0:
                    # 家ごとに塀の種類を決め、駐車場と玄関の前はあける
                    typ=[1,1,2,3,3,0,0,2][sd0%8];al=np.array([math.cos(b['rot']),-math.sin(b['rot'])]);al=al if abs(al@u)/d>.7 else np.array([-al[1],al[0]]);off=(c-[b['x'],b['z']])@al*(1 if (sd0//8)%2 else -1)
                    if typ and off<1.2:kind=typ
            if kind:
                A2,B2=A+nn*.25-[ox,oz],B+nn*.25-[ox,oz];fe.append([*np.round(A2*100),*np.round(B2*100),kind])
    o['fence']=np.int16(np.clip(np.array(fe),-32000,32000).ravel()) if fe else np.zeros(0,np.int16)
    # 駐車場の枠と車
    lot=[];cars=[]
    for p in S['park']:
        if not p.intersects(cell):continue
        q=p.difference(S['R'].intersection(p.buffer(3)).buffer(.5))
        if q.is_empty or q.area<60:continue
        bb=[b['g'].buffer(1.2) for b in S['B'] if b['g'].intersects(q)];q=q.difference(unary_union(bb)) if bb else q
        m=p.minimum_rotated_rectangle;c=np.array(m.exterior.coords);u,v=c[1]-c[0],c[2]-c[1];lu,lv=np.hypot(*u),np.hypot(*v)
        if lv>lu:u,v,lu,lv=v,u,lv,lu
        u=u/lu;v=v/lv;o0=c.mean(0)-u*lu/2-v*lv/2;r2=np.random.default_rng(int(p.area*7));q=q.buffer(-.3);shapely.prepare(q);full=.25+.5*r2.random()
        rows=[];y=.6;first=True
        while y+5<lv:
            rows.append((y,1));y+=5
            if y+6+5>lv:break
            y+=6;rows.append((y,-1));y+=5
        for y,dr in rows:
            for x in np.arange(1.5,lu-2.6,2.5):
                a0=o0+u*x+v*y;ctr=a0+u*1.25+v*2.5;ok=q.contains(Polygon([a0,a0+u*2.5,a0+u*2.5+v*5,a0+v*5]));z=r2.random();t=r2.integers(0,255)
                if not ok or not(ox<=ctr[0]<ox+TILE and oz<=ctr[1]<oz+TILE):continue
                lot.append([*np.round((ctr-[ox,oz])*100),round(math.atan2(v[0],v[1])*5000)])
                if z<full:cars.append([*np.round((ctr+v*r2.normal(0,.15)-[ox,oz])*100),round((math.atan2(v[0],v[1])+(math.pi if r2.random()<.3 else 0)+(math.pi if dr<0 else 0))*5000)%31416-15708,t])
    o['stall']=np.int16(np.array(lot).ravel()) if lot else np.zeros(0,np.int16)
    # 家の前の車
    for b in bs:
        if b['kind']!=0 or rnd.random()>.5 or not 5.2<b['near']<13:continue
        q=np.array(shapely.shortest_line(Point(b['x'],b['z']),S['R'].intersection(b['g'].buffer(16)).boundary).coords);d=q[1]-q[0];l=np.hypot(*d);d=d/max(l,.1);sd0=int(abs(b['x']*13+b['z']*7));sg=1 if (sd0//8)%2 else -1
        al=np.array([d[1],-d[0]]);c=q[1]-d*2.7+al*sg*min(2.6,b['near']*.3)
        P=LineString([c-d*2.1,c+d*2.1]).buffer(.95,cap_style=2)
        if any(P.intersects(w['g']) for w in bs) or P.intersects(S['R'].intersection(P.buffer(2))) or not cell.contains(Point(c)):continue
        cars.append([*np.round((c-[ox,oz])*100),round(math.atan2(d[0],d[1])*5000),int(rnd.integers(0,255))])
    o['car']=np.int16(np.array(cars).ravel()) if cars else np.zeros(0,np.int16)
    # 太陽光パネル
    so=[]
    for p in S['solar']:
        q=p.buffer(-3)
        if q.is_empty or not q.intersects(cell):continue
        shapely.prepare(q)
        for z in np.arange(math.floor(oz/4.5)*4.5,oz+TILE,4.5):
            if z<oz:continue
            for x in np.arange(ox,ox+TILE,8):
                if q.contains(box(x,z,x+7.6,z+2.6)):so.append([round((x-ox)*100),round((z-oz)*100)])
    o['solar']=np.int16(np.array(so).ravel()) if so else np.zeros(0,np.int16)
    # 地面の写真：駐車場の車と白線は消し、もやを取る
    n=512;X,Z=np.meshgrid(ox+(np.arange(n)+.5)/2,oz+(np.arange(n)+.5)/2);im=photo.sample(X,Z)
    pm=rings(np.zeros((n,n),np.uint8),unary_union([p.intersection(cell).buffer(.5) for p in S['park']]) if S['park'] else Polygon(),ox,oz,2,1)
    if pm.any():md=cv2.GaussianBlur(cv2.medianBlur(cv2.medianBlur(im,31),31),(0,0),2);f=cv2.GaussianBlur(pm.astype(np.float32),(0,0),1.5)[...,None];im=np.uint8(im*(1-f)+md*f)
    v=(im.astype(np.float32)-[52,50,42])*[1.28,1.36,1.42];ex=(2*v[...,1]-v[...,0]-v[...,2])[...,None];v=np.where(ex>8,v*[.80,1.0,.98]+[0,3,2],v)
    # 写真の中の明るい土やコンクリートは、日なたで白くとばないように暗くそろえる
    l=v.mean(-1,keepdims=True);v=(l+(v-l)*np.where(ex>8,1,.4));v*=np.where(l>70,(70+(np.maximum(l,70)-70)*.55)/np.maximum(l,70),1)
    # 駐車場と、橋の下の道は舗装の色
    for g,a,w in((unary_union([p.intersection(cell) for p in S['park']]) if S['park'] else Polygon(),(84,85,86),.75),(S['shade'].intersection(cell),(92,94,92),.93),(S['under'].intersection(cell),(74,75,76),.95)):
        m=rings(np.zeros((n,n),np.uint8),g,ox,oz,2,1).astype(np.float32)
        if m.any():m=cv2.GaussianBlur(m,(0,0),.8)[...,None]*w;v=v*(1-m)+np.array(a)*m
    im=np.uint8(np.clip(v,6,235))
    ok,wb=cv2.imencode('.webp',im,[cv2.IMWRITE_WEBP_QUALITY,68])
    return ij,pack(o,dict(unit=.01,names=names)),wb.tobytes(),{k:len(v) for k,v in o.items()}
def signals():
    """信号機の柱：交差点を渡った先の、左の歩道の角"""
    bt=STRtree([b['g'] for b in S['B']]);out=[]
    for i,n in enumerate(S['N']):
        if not n['signal']:continue
        c=Point(n['x'],n['z']).buffer(75);u,v=int(n['x']//TILE),int(n['z']//TILE);near=lambda k:unary_union([S['_'+k][q].intersection(c) for q in[(u+a,v+b) for a in(-1,0,1) for b in(-1,0,1)] if q in S['_'+k]])
        W_=near('walk');road=near('R').difference(W_);shapely.prepare(road);shapely.prepare(W_)
        for k,e in enumerate(S['E']):
            for end in(0,1):
                if e['b' if end else 'a']!=i or e['ow'] and not end or e['inner'] or e['len']-sum(v for v,q in zip(e['stop'],(e['a'],e['b'])) if not S['N'][q]['end'])<14:continue
                C=e['C'] if end else e['C'][::-1];p=C[-1];q=C[max(0,len(C)-7)];d=(p-q)/np.hypot(*(p-q));l=np.array([d[1],-d[0]]);half=float(np.median(e['car']))/2;best=None;loc=road.intersection(Point(p).buffer(45))
                cand=[(a,b) for a in np.arange(-2,30,1.0) for b in np.arange(2,16,.5)]
                for turn in(0,1,2):
                    # 渡った先になければ、もっと先、それもなければ停止線のわきに立てる
                    if turn==1:cand=[(a,b) for a in np.arange(-2,64,1.5) for b in np.arange(1,26,.75)]
                    if turn==2:cand=[(a,b) for a in np.arange(-34,-2,1.5) for b in np.arange(1,26,.75)]
                    if best is not None:break
                    for a,b in cand:
                        c=p+d*a+l*b;P=Point(c)
                        if road.contains(P):continue
                        g=loc.distance(P)
                        if not .45<g<1.6 or len(bt.query(P.buffer(.5),'intersects')):continue
                        v=abs(b-half-1.3)*1.2+abs(a-13)*.35+(0 if W_.contains(P) else 1.5)+abs(g-.7)
                        if best is None or v<best[0]:best=(v,c,b)
                if best is None:print('no pole',i,k,np.round(p));continue
                out.append([k,end,round(float(best[1][0]),2),round(float(best[1][1]),2),round(float(best[2]),1)])
    return out
# 出発する場所：七光台駅からの道のり [m] と向き（1 綾瀬へ、-1 七光台へ）
SPAWNS=[('綾瀬駅の前',26990,-1),('環七通りの手前',25330,-1),('首都高の下',22130,-1),('八潮の街',20330,-1),('外環の交差点の手前',15560,-1),('レイクタウンの手前',12850,-1),('東埼玉道路の新しい橋',8790,-1),
 ('野田橋の松伏側',4540,-1),('野田橋の手前',3810,1),('つつみ野の交差点の手前',3080,1),('清水公園の近くの橋',1385,1),('七光台駅の前',174,1)]
# 足立区の東側：東経・北緯と、向き（北から時計まわりの角度）。いちばん近い、同じ向きの幹線に置く
TOWN=[('北千住駅の近く（国道4号）',139.7998,35.7497,10),('梅島の環七の手前（国道4号）',139.8035,35.7685,0),('青井駅の近く',139.8203,35.7717,0),('六町駅の近く',139.8217,35.7853,0),
 ('保木間（国道4号）',139.8020,35.7975,180),('花畑',139.8170,35.8050,90),('大谷田（環七通り）',139.8420,35.7775,270)]
def spawns():
    out=[]
    for name,s,d in [*SPAWNS,*((n,(lo,la),h) for n,lo,la,h in TOWN)]:
        if isinstance(s,tuple):p=Point(xz(*s));u=np.array([math.sin(math.radians(d)),-math.cos(math.radians(d))])
        else:
            if not SPAN[0]<=s<=SPAN[1]:continue
            p=LINE.interpolate(s-SPAN[0]);q=LINE.interpolate(s-SPAN[0]+3*d);u=np.array([q.x-p.x,q.y-p.y]);u/=np.hypot(*u)
        best=None;far=60 if not isinstance(s,tuple) else 400
        for i,e in enumerate(S['E']):
            r=np.hypot(*(e['C']-[p.x,p.y]).T)
            if far>60:r=np.where((e['s']<35)|(e['s']>e['len']-35),1e9,r)
            k=int(np.argmin(r))
            if r[k]>far or far>60 and (not e['big'] or e['len']<90 or 'link' in e['hw']):continue
            a,b=e['C'][max(0,k-1)],e['C'][min(len(e['C'])-1,k+1)];c=(b-a)@u/np.hypot(*(b-a))
            if abs(c)<(.8 if far==60 else .7) or e['ow'] and c<0:continue
            if best is None or r[k]<best[0]:best=(r[k],i,float(e['s'][k]),1 if c>0 else 0)
        out.append([name,best[1],round(best[2] if name!='七光台駅の前' else 24,1),best[3]]);print('spawn',name,best)
    return out
def decks(E,HT):
    """橋の上では、道の幅を、高さが車道とそろっている所までにする。手すりを、橋の外に浮かせないため"""
    H=HT['H'][::2,::2];sh=HT['sharp']     # 区画と同じ、4 m の升目
    def at(x,z):
        c=sh.get((int(x//8),int(z//8)))
        if c is not None:return float(c[0][int(z%8+.5),int(x%8+.5)])
        u,v=(x-HT['X0'])/4,(z-HT['Z0'])/4;i,j=int(u),int(v);a,b=u-i,v-j;return float((H[j,i]*(1-a)+H[j,i+1]*a)*(1-b)+(H[j+1,i]*(1-a)+H[j+1,i+1]*a)*b)
    for e in E:
        L=e['W'][:,0]-e['off'];R=e['W'][:,1]+e['off'];e['LR']=[L.copy(),R.copy()]
        if not e['bridge']:continue
        d=np.gradient(e['C'],axis=0);d/=np.maximum(np.hypot(*d.T),1e-6)[:,None];n=np.c_[d[:,1],-d[:,0]]
        for s0,s1 in e['bridge']:
            I=np.where((e['s']>=s0-6)&(e['s']<=s1+6))[0]
            for k,g in((0,1),(1,-1)):
                w=e['LR'][k][I].copy();lo=e['car'][I]/2+.6
                for m,i in enumerate(I):
                    y=at(*e['C'][i])
                    while w[m]>lo[m] and y-at(*(e['C'][i]+n[i]*(w[m]+.15)*g))>.3:w[m]-=.2
                if (w>e['LR'][k][I]-.1).all():continue
                q=7;f=np.array([w[max(0,m-q):m+q+1].min() for m in range(len(w))]);e['LR'][k][I]=np.array([f[max(0,m-q):m+q+1].mean() for m in range(len(w))])
def edges(E):
    o=[];cm=lambda a:[round(float(v)*100) for v in a];dl=lambda a:[a[0]]+[b-c for c,b in zip(a,a[1:])]
    # 橋の手すりの位置をまだ決めていないうちは、道の面の端を使う
    side=lambda e,k:e['LR'][k] if 'LR' in e else e['W'][:,k]
    for e in E:o.append(dict(a=e['a'],b=e['b'],name=e['name'],x=dl(cm(e['C'][:,0])),z=dl(cm(e['C'][:,1])),h=dl(cm(e['h'] if 'h' in e else e['s']*0)),car=[round(float(v)*20) for v in e['car']],L=[round(float(v)*20) for v in side(e,0)],R=[round(float(v)*20) for v in side(e,1)],lw=e['lw'],sh=e['sh'],two=bool(e['two']),pk=e['pk'],taper=e['taper'],stop=[round(float(v),1) for v in e['stop']],flare=e['flare'],bridge=[[round(float(q),1) for q in b] for b in e['bridge']],limit=e['limit'],big=e['big'],both=e['both'],n=e['nl'],ow=int(e['ow']),inner=int(e['inner'])))
    return o
points=lambda N:[dict(x=round(n['x'],2),z=round(n['z'],2),h=round(float(n.get('h',0)),2),signal=n['signal'],end=n['end'],c=n['c'],**({'name':n['name']} if n.get('name') else {})) for n in N]
def index():
    decks(S['E'],S['H'])
    return dict(cyc=cycles(S['E'],*net.load()),nodes=points(S['N']),edges=edges(S['E']),tiles=TILES,tile=TILE,
      side=[[round(float(v),2) for v in t] for t in S['tr']],rail=[np.round(r,2).tolist() for r in S['rail']],bridges=[[np.round(np.array(p),2).tolist(),w] for p,w in S['br']],over=S['over'],spawns=spawns(),signals=signals(),stops=[[round(x,1),round(z,1),t['highway'],t.get('name','')] for x,z,t in S['pts']])
if __name__=='__main__':
    out=sys.argv[1];os.makedirs(out,exist_ok=True);t0=time.time()
    if '--fill' not in sys.argv and '--tiles' not in sys.argv and '--index' not in sys.argv:base();print('base',round(time.time()-t0,1))
    if '--tiles' in sys.argv or '--index' in sys.argv:S.update(pickle.load(open(D+'/state.pkl','rb')))
    else:fill();pickle.dump(S,open(D+'/state.pkl','wb'));print('fill',round(time.time()-t0,1))
    S['shade']=unary_union([LineString(np.c_[o['x'],o['z']]).buffer(o['w']/2+3,cap_style=2) for o in S['over'] if o['k'] in 'mr'] or [Polygon()])     # 高架の下
    for k in('R','walk','deck','under','shade'):S['_'+k]=cells(S[k])
    S['_B']={}
    for b in S['B']:S['_B'].setdefault((int(b['x']//TILE),int(b['z']//TILE)),[]).append(b)
    print('split',round(time.time()-t0,1))
    # 出発地点などの一覧は、時間のかかる区画の書き出しより先に作る。--index なら、区画はいまのファイルのまま一覧だけを書き直す
    sz=[0,0];tot={};ver=hashlib.sha1();IX=index();old='--index' in sys.argv
    with ProcessPoolExecutor(4) as ex:
        for (i,j),b,w,c in (((i,j),open(f'{out}/{i}_{j}.bin','rb').read(),open(f'{out}/{i}_{j}.webp','rb').read(),{}) for i,j in TILES) if old else ex.map(tile,TILES,chunksize=2):
            if not old:open(f'{out}/{i}_{j}.bin','wb').write(b);open(f'{out}/{i}_{j}.webp','wb').write(w)
            ver.update(b);ver.update(w);sz[0]+=len(b);sz[1]+=len(w)
            for k,v in c.items():tot[k]=max(tot.get(k,0),v)
    print('tiles',round(time.time()-t0,1));ix=gzip.compress(json.dumps(dict(v=ver.hexdigest()[:8],**IX),ensure_ascii=False,separators=(',',':')).encode(),9,mtime=0);open(out+'/index.bin','wb').write(ix)
    print('bin',sz[0],'webp',sz[1],'index',len(ix),'max',tot,round(time.time()-t0,1),'s')
