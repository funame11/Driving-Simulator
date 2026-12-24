# 写真から壁の色・仕上げ・窓の並びを読み取り、近くで描く壁のもとにする。写真は、遠くから見せるための粗いものだけを書き出す。
# pack.py が作った地面や標示のデータ（pack.bin）に足して、ginza.bin と ginza-*.webp にする
import pickle,numpy as np,cv2,json,struct,gzip,sys,os,time
from collections import defaultdict
from shapely.geometry import Polygon,box
from shapely.ops import unary_union
from shapely.prepared import prep
import shapely
O='../../.ginza/out/';OUT=sys.argv[1]+'/ginza.bin';t0=time.time()
if os.path.exists(O+'lite.pkl'):R,W,E=pickle.load(open(O+'lite.pkl','rb'))
else:
    R=pickle.load(open(O+'walls.pkl','rb'));Z=pickle.load(open(O+'walls_full.pkl','rb'));X={x[0]:x[1] for x in pickle.load(open(O+'fixed.pkl','rb'))};E=[]
    for r in R:
        im=r['im']
        if im is not None:q=im.reshape(-1,3).astype('f4');r['c']=np.median(q[q.sum(1)>=np.percentile(q.sum(1),45)],0);r['ar']=len(q)
        r.pop('im');r.pop('q',None)
    # 切り分ける前の、窓の写っている写真（縮めたもの）
    for i,z in enumerate(Z):
        im=X.get(i,z.get('im'))
        if im is None or abs(z['n'][1])>.5 or min(im.shape[:2])<4:continue
        h,w=im.shape[:2];f=min(1,200/max(h,w));E.append(dict(b=z['b'],n=z['n'],m=z['v'].mean(0),A=h*w,o=cv2.resize(im,(max(1,int(w*f)),max(1,int(h*f))),interpolation=cv2.INTER_AREA)))
    W=np.load(O+'winlist.npy');pickle.dump((R,W,E),open(O+'lite.pkl','wb'))
R=[r for r in R if np.abs(r['v']).max()<655];
# ---- 遠くから見たときの写真。1m あたり CAP 画素まで細かさを落とす ----
CAP=2.75;Z=[r for r in pickle.load(open(O+'walls.pkl','rb')) if np.abs(r['v']).max()<655];assert len(Z)==len(R)
for r,z in zip(R,Z):
    assert r['b']==z['b'] and len(r['v'])==len(z['v'])
    if z['im'] is None:continue
    a=z['im'][2:-2,2:-2];h,w=a.shape[:2];f=min(1,CAP*np.linalg.norm(np.ptp(r['v'],0))/np.hypot(h,w));r['ph']=cv2.resize(a,(max(1,round(w*f)),max(1,round(h*f))),interpolation=cv2.INTER_AREA).astype('f4');r['q']=z['q']
del Z
print('walls',len(R),time.time()-t0)
# ---- 同じ面をまとめる ----
G=[]
by=defaultdict(list)
for r in R:by[r['b']].append(r)
def area(r):
    a=r['v'][r['t']];return np.linalg.norm(np.cross(a[:,1]-a[:,0],a[:,2]-a[:,0]),axis=1).sum()/2
for b,L in by.items():
    gs=[]
    for r in sorted(L,key=lambda r:-area(r)):
        n=r['n'];r['A']=area(r)
        if abs(n[1])>.5:G.append(dict(b=b,roof=True,w=[r]));continue
        h=np.array([n[0],n[2]]);h/=np.linalg.norm(h);o=(r['v'][:,[0,2]]@h).mean()
        for g in gs:
            if g['n']@h>.995 and abs((r['v'][:,[0,2]]@g['n']).mean()-g['o'])<.5:g['w'].append(r);break
        else:gs.append(dict(b=b,roof=False,n=h,o=o,w=[r]))
    # 離れたところにある面は分ける
    for g in gs:
        t=np.array([g['n'][1],-g['n'][0]]);it=[]
        for r in g['w']:
            u=r['v'][:,[0,2]]@t;it.append([u.min(),u.max(),r])
        it.sort(key=lambda x:x[0]);cur=[it[0]];end=it[0][1]
        def out(c):
            G.append(dict(b=b,roof=False,n=g['n'],o=g['o'],t=t,u0=min(x[0] for x in c),u1=max(x[1] for x in c),w=[x[2] for x in c]))
        for x in it[1:]:
            if x[0]>end+.4:out(cur);cur=[]
            cur.append(x);end=max(end,x[1])
        out(cur)
print('faces',len(G),sum(not g['roof'] for g in G))
# ---- 方角ごとの明るさの差（影）をならす ----
def lum(c):return c@np.float32([.1,.6,.3])
B=16;bins=[[] for _ in range(B)]
for g in G:
    g['A']=sum(r['A'] for r in g['w']);cs=[(r['c'],r['ar']) for r in g['w'] if 'c' in r]
    g['c']=np.average([c for c,_ in cs],0,[a for _,a in cs]) if cs else None
    if not g['roof']:
        g['k']=int(np.round(np.arctan2(g['n'][1],g['n'][0])/2/np.pi*B))%B
        if g['c'] is not None and g['A']>40:bins[g['k']].append(g['c'])
med=np.array([np.median(x,0) if len(x)>12 else [np.nan]*3 for x in bins]);top=np.nanpercentile(med@np.float32([.1,.6,.3]),85);gain=np.where(np.isnan(med),1,(top*np.array([.955,1.,1.035])/med)**.9)
print('dir median',np.c_[med,gain].round(2))
# ---- 写真の色を整える（tools/ginza/pack.py と同じ考え方）。描く壁の色も、同じ色から取る ----
soft=np.where(np.isfinite(gain),gain,1)**.75
for g in G:
    for r in g['w']:
        if 'ph' in r:r['ph']=np.clip(r['ph']*(np.nanmean(soft,0) if g['roof'] else soft[g['k']]),0,255)
al=np.concatenate([r['ph'].reshape(-1,3)[::5] for r in R if 'ph' in r]);lo=np.percentile(al,1.5,0);hi=np.percentile(al,98.5,0);md=np.median(al,0)
L_=[(lo[c]*.82,hi[c]+6) for c in range(3)];mm=[(md[c]-L_[c][0])/(L_[c][1]-L_[c][0]) for c in range(3)];tg=np.mean(mm)
def grade(x):
    x=np.stack([np.clip((x[...,c]-L_[c][0])/(L_[c][1]-L_[c][0]),0,1.15)*(1+(tg/mm[c]-1)*.7) for c in range(3)],-1);m=x.mean(-1,keepdims=True)
    return np.clip(np.clip(m+(x-m)*1.25,0,1)**.92,.02,.98)
for r in R:
    if 'ph' in r:r['ph']=(grade(r['ph'])*255).astype('u1')
bc={}
for g in G:
    cs=[(np.median(r['ph'].reshape(-1,3),0),r['A']) for r in g['w'] if 'ph' in r]
    g['c']=np.average([c for c,_ in cs],0,[a for _,a in cs]) if cs else None
    if not g['roof'] and cs:bc.setdefault(g['b'],[]).append((g['A'],g['c']))
def srgb(c):return np.clip(np.float32(c)[::-1]/255,0,1)
wins=defaultdict(list)
wx=np.c_[W[:,0]+W[:,3]/2,W[:,1]+W[:,5]/2,W[:,2]+W[:,4]/2]
EB=defaultdict(list)
for e in E:EB[e['b']].append(e)
rows=[];walls=[];stat=defaultdict(int)
FIN=dict(stone=0,tile=1,concrete=2,metal=3,brick=4,glass=5,plaster=6,rib=7,lattice=8,panel=9)
LAND={863:'wako',1571:'mitsukoshi',1648:'place',1719:'sanai'}
for gi,g in enumerate(G):
    rs=np.random.default_rng(g['b']*7+1)
    if g['roof']:
        c=np.clip(srgb(g['c'] if g['c'] is not None else [120]*3),.05,.8);g.update(skin=c,fin=6,fh=0,y0=0,style='roof');continue
    y=np.concatenate([r['v'][:,1] for r in g['w']]);g['y0'],g['y1']=y.min(),y.max();wd=g['u1']-g['u0'];H=g['y1']-g['y0']
    A=sorted(bc.get(g['b'],[(1,np.array([150.]*3))]),key=lambda x:-x[0]);main=np.average([c for _,c in A[:6]],0,[a for a,_ in A[:6]])
    c=main if g['c'] is None else g['c'] if g['A']>25 else g['c']*.6+main*.4
    if LAND.get(g['b'])=='wako':c=main*1.1
    c=np.clip(srgb(c),.04,.93)
    # ---- 窓の並び ----
    cx=(g['u0']+g['u1'])/2;p=g['n']*g['o']+g['t']*cx;idx=np.where((abs(wx[:,0]-p[0])<wd/2+1.5)&(abs(wx[:,2]-p[1])<wd/2+1.5))[0] if wd>=2.4 else np.zeros(0,int);D=np.zeros((0,4))
    if len(idx):
        q=wx[idx];ok=(abs(q[:,[0,2]]@g['n']-g['o'])<.7)&(W[idx,12:14]@g['n']>.97);u=q[:,[0,2]]@g['t'];ok&=(u>g['u0'])&(u<g['u1'])&(q[:,1]>g['y0'])&(q[:,1]<g['y1']);idx=idx[ok]
        D=np.c_[u[ok],q[ok][:,1],np.hypot(W[idx,3],W[idx,4]),W[idx,5]]
    big=max((e for e in EB[g['b']] if e['n'][0]*g['n'][0]+e['n'][2]*g['n'][1]>.98 and abs(e['m'][[0,2]]@g['n']-g['o'])<.8 and g['u0']-1<e['m'][[0,2]]@g['t']<g['u1']+1),key=lambda e:e['A'],default=None);dark=0;hv=vv=0;con=0
    if big is not None:
        l=lum(big['o'].astype('f4')*gain[g['k']]);hi=max(np.percentile(l,88),1);dark=(l<hi*.5).mean();con=l.std()/hi;hv=(l.mean(1)-cv2.blur(l.mean(1)[:,None],(1,9))[:,0]).std()/hi;vv=(l.mean(0)-cv2.blur(l.mean(0)[:,None],(1,9))[:,0]).std()/hi
    fh=3.7;bay=0;ww=wh=0;sat=c.max()-c.min();L=c.mean();style='blank'
    def pitch(v,lo,hi,df):
        v=np.sort(v);v=[a.mean() for a in np.split(v,np.where(np.diff(v)>.5)[0]+1)];d=np.diff(v);d=d[(d>lo)&(d<hi)];return float(np.median(d)) if len(d) else df
    cov=(D[:,2]*D[:,3]).sum()/max(g['A'],1)
    if wd>=2.4 and H>=5:
        if len(D)>=3:
            ww,wh=max(.8,np.median(D[:,2])),max(1.1,np.median(D[:,3]));fh=pitch(D[:,1],2.6,5.4,3.7);bay=max(1.6,ww+.45,pitch(D[:,0],.9,9,max(ww*1.6,1.8)))
            style='ribbon' if ww>4 or ww/max(bay,.1)>.8 else 'punch'
        if len(D)<3 and (L<.2 or dark>.6 and L<.5):style='curtain'
        elif style=='blank' and len(D)<3:
            if hv>1.6*vv and hv>.045:style='ribbon'
            elif vv>1.6*hv and vv>.045:style='slit'
            elif con>.17 and wd>4:style='punch'
# 写真で窓の見えない壁は、そのまま窓なしにする
    land=LAND.get(g['b'])
    if land=='wako' and g['y0']>25:style='blank'
    if land and wd>=2.4 and H>=5 and land!='wako':
        if land=='sanai' and len(D)<3:style='curtain'
        if land=='place':style='lattice'
    if style=='punch' and not ww:ww,wh,bay=[(1.5,1.7,2.7),(1.1,1.9,1.9),(2.3,1.6,3.2),(1.7,1.7,2.1)][rs.integers(4)]
    # ---- 仕上げ ----
    if style=='lattice':fin='lattice'
    elif style=='curtain':fin='glass'
    elif land=='wako':fin='stone'
    elif L<.2:fin='metal'
    elif c[0]-c[2]>.16 and L<.62:fin='brick' if rs.random()<.6 else 'tile'
    elif style=='slit':fin='rib' if rs.random()<.7 else 'metal'
    elif c[0]-c[2]>.06:fin=['stone','tile','stone','plaster'][rs.integers(4)]
    elif L>.62:fin=['tile','metal','plaster','stone'][rs.integers(4)]
    else:fin=['concrete','metal','tile','stone'][rs.integers(4)]
    
    if style=='blank' and land!='wako' and g['A']>45 and H>9 and min(r['d'] for r in g['w'])<60:fin='rib' if vv>hv or rs.random()<.35 else 'panel'
    g.update(skin=c,fin=FIN[fin],fh=fh,style=style);stat[style]+=1;stat['f:'+fin]+=1
    if style in('blank','lattice') or g['b']==1571 and g['n']@[-.72,.7]>.98:continue
    # ---- 窓を並べる。壁の外にはみ出す窓は置かない ----
    P=[]
    for r in g['w']:
        u=r['v'][:,[0,2]]@g['t']
        for t in r['t']:
            q=Polygon(np.c_[u[t],r['v'][t,1]])
            if q.area>1e-4:P.append(q.buffer(.02,join_style='mitre'))
    if not P:continue
    U=shapely.union_all(P,grid_size=.001);U=U.buffer(.15,join_style='mitre').buffer(-.17,join_style='mitre').buffer(0)
    if not U.is_valid:U=U.simplify(.02).buffer(0)
    def free(x,y,w,h):
        if not len(D):return True
        ox=np.minimum(x+w,D[:,0]+D[:,2]/2)-np.maximum(x,D[:,0]-D[:,2]/2);oy=np.minimum(y+h,D[:,1]+D[:,3]/2)-np.maximum(y,D[:,1]-D[:,3]/2);return not((ox>-.15)&(oy>-.15)).any()
    base=4.6 if g['y0']<3 else g['y0']+.4
    # 階の高さは検出した窓に合わせる
    if len(D)>=3 and style=='punch':
        m=np.median((D[:,1]-base)%fh);y=base+m-wh/2
        if y<base:y+=fh
    else:
        y=base+{'ribbon':1.0,'curtain':.55,'slit':.5,'punch':.9}[style]
        n=max(1,round((g['y1']-1.0-base)/fh));fh=np.clip((g['y1']-1.0-base)/n,3.1,4.6);g['fh']=fh
    if style=='ribbon':wh=min(max(wh,1.6),fh-1.0) if wh else 1.8
    if style=='curtain':wh=fh-.75
    if style=='slit':wh=fh-.7;bay=1.8;ww=.8
    wh=min(wh,fh-.5)
    g['fy']=y
    tint=np.array([.20,.24,.27])*(.8+.5*rs.random())
    if len(idx) and len(D)>=3:tint=.5*tint+.5*np.clip(srgb(np.median(W[idx,6:9],0)),.1,.4)
    def clus(v,e):
        v=np.sort(v);return [a.mean() for a in np.split(v,np.where(np.diff(v)>e)[0]+1)]
    if land=='wako' and wd>3:
        n=max(1,round(wd/3.1))
        for i in range(n):
            ww2=wd/n-.7;x=g['u0']+(i+.5)*wd/n-ww2/2
            rows.append((gi,x,5.35,ww2,3.45,tint))
        base=10.4
    if len(D)>=3 and style=='punch':
        # 読み取れた窓の行と列を延ばし、抜けているところを埋める
        ys=clus(D[:,1],.6);xs=clus(D[:,0],.45)
        while ys[-1]+fh+wh/2<g['y1']-.6:ys.append(ys[-1]+fh)
        while ys[0]-fh-wh/2>base:ys.insert(0,ys[0]-fh)
        ys=[a for a in ys if a-wh/2>base-.2];keep=[ys[0]] if ys else []
        for a in ys[1:]:
            if a-keep[-1]>max(2.5,wh+.4):keep.append(a)
        while xs[-1]+bay+ww/2<g['u1']-.5:xs.append(xs[-1]+bay)
        while xs[0]-bay-ww/2>g['u0']+.5:xs.insert(0,xs[0]-bay)
        kx=[xs[0]]
        for a in xs[1:]:
            if a-kx[-1]>ww+.25:kx.append(a)
        pu=prep(U);g['fy']=(keep[0]-wh/2) if keep else base
        for yc in keep:
            for xc in kx:
                x,yy=xc-ww/2,yc-wh/2
                if free(x,yy,ww,wh) and pu.contains(box(x-.1,yy-.1,x+ww+.1,yy+wh+.1)):rows.append((gi,x,yy,ww,wh,tint))
        continue
    while y+wh<g['y1']-.35:
        if style in('ribbon','curtain','slit'):
            e={'ribbon':.5,'curtain':.06,'slit':.45}[style]
            S=U.intersection(box(g['u0']-1,y,g['u1']+1,y+wh))
            for s in(S.geoms if hasattr(S,'geoms') else [S]):
                if s.is_empty or s.geom_type!='Polygon':continue
                # 四角く取れる範囲だけ
                a,_,z,_=s.bounds;xs=sorted({a,z,*[round(v[0],2) for v in s.exterior.coords]});run=None;ps=prep(s.buffer(.03))
                for x0,x1 in zip(xs,xs[1:]):
                    if x1-x0<.02:continue
                    if ps.contains(box(x0,y+.03,x1,y+wh-.03)):
                        if run and abs(run[1]-x0)<.03:run[1]=x1
                        else:
                            if run and run[1]-run[0]-2*e>.8 and free(run[0]+e,y,run[1]-run[0]-2*e,wh):rows.append((gi,run[0]+e,y,run[1]-run[0]-2*e,wh,tint))
                            run=[x0,x1]
                if run and run[1]-run[0]-2*e>.8 and free(run[0]+e,y,run[1]-run[0]-2*e,wh):rows.append((gi,run[0]+e,y,run[1]-run[0]-2*e,wh,tint))
        else:
            w=min(ww,wd-.8);sp=max(bay,w+.35);n=max(1,int((wd-w-.7)/sp)+1);sp2=sp
            # 左右の余りが均等になるように置く。検出した位置があればそれに合わせる
            off=(wd-(n-1)*sp2)/2;pu=prep(U)
            for i in range(n):
                x=g['u0']+off+i*sp2-w/2
                if free(x,y,w,wh) and pu.contains(box(x-.12,y-.1,x+w+.12,y+wh+.1)):rows.append((gi,x,y,w,wh,tint))
        y+=fh
print(dict(stat));print('windows',len(rows),time.time()-t0)
# ---- 書き出し ----
Q=50;FA=[];VN=[];TN=[];WF=[];P=[];I=[]
for gi,g in enumerate(G):
    FA.append([*np.round(np.clip(g['skin'],0,1)*255),g['fin']])
    for r in g['w']:WF.append(gi);VN.append(len(r['v']));TN.append(len(r['t']));P.append(np.round(r['v']*Q));I.append(r['t'].ravel())
arr={}
def add(k,a,t):arr[k]=(np.asarray(a),t)
add('face',np.array(FA).T.ravel(),'<u1');add('faceG',np.round(np.array([[g.get('fh',0),g.get('fy',0)-.35,g.get('u0',0),g.get('y1',0)] for g in G])*Q).T.ravel(),'<i2')
add('wallF',np.diff(np.array([0]+WF)),'<i2');add('wallV',VN,'<u2');add('wallT',TN,'<u2');add('pos',np.concatenate(P).T.ravel(),'<i2');add('idx',np.concatenate(I),'<u2')
X=[];
for gi,x,y,w,h,_ in rows:
    g=G[gi];p=g['n']*g['o']+g['t']*x;X.append([p[0],y,p[1],g['t'][0]*w,g['t'][1]*w,h])
add('fillP',np.round(np.array(X)*Q).T.ravel(),'<i2');add('fillF',[r[0] for r in rows],'<u2');add('fillC',np.round(np.array([r[5] for r in rows])*255).T.ravel(),'<u1')
LK=dict(punch=0,ribbon=1,curtain=2,slit=3);add('fillK',[LK[G[r[0]]['style']] for r in rows],'<u1')
cap=[]
for g in G:
    if g['roof'] or g['A']<30 or g['u1']-g['u0']<1.5 or g['y1']-g['y0']<4 or min(r['d'] for r in g['w'])>60:continue
    # 上の端まで届いている壁にだけ笠木をのせる
    for r in g['w']:
        u=r['v'][:,[0,2]]@g['t'];y=r['v'][:,1];k=y>y.max()-.05
        if y.max()>g['y1']-.3 and k.sum()>1 and u[k].max()-u[k].min()>.8:
            a,z=[g['n']*g['o']+g['t']*q for q in(u[k].min(),u[k].max())];cap.append([*a,*z,y.max()-.3,*np.clip(g['skin']*.9,0,1)*5,.42,.34])
for g in G:
    if g['b']!=863 or g['roof'] or g['u1']-g['u0']<3:continue
    e=[g['n']*g['o']+g['t']*q for q in(g['u0']-.3,g['u1']+.3)];L=[]
    street=g['n']@[.7,.7]>-.1
    if g['y0']<1 and street:L=[(4.95,.32,1.9),(9.7,.55,1.1),(9.25,.3,.7),(26.0,.35,.7),(26.5,.4,1.3)]
    if L:
        # 手すり
        o=g['n']*.8;f=lambda u:g['n']*g['o']+g['t']*u+o;sk=np.clip(g['skin']*1.02,0,1)*5
        cap.append([*f(g['u0']-.1),*f(g['u1']+.1),6.1,*sk,.16,.24])
        for u in np.arange(g['u0']+.1,g['u1'],.42):cap.append([*f(u),*f(u),5.27,*sk,.83,.13])
    elif g['y1']>38:L=[(32.4,.4,.7),(38.7,.5,1.0)]
    for y,h,dp in L:cap.append([*e[0],*e[1],y,*np.clip(g['skin']*1.02,0,1)*5,h,dp])
print('caps',len(cap));add('cap',np.round(np.array(cap)*Q).T.ravel(),'<i2')
# ---- 写真をまとめる ----
S=2048;pages=[]
class Page:
    def __init__(s):s.sh=[];s.y=0;s.img=np.zeros((S,S,3),'u1')
    def put(s,w,h):
        for q in s.sh:
            if q[1]>=h and q[1]<=h*1.35+3 and q[2]+w<=S:x=q[2];q[2]+=w;return x,q[0]
        if s.y+h<=S:s.sh.append([s.y,h,w]);s.y+=h;return 0,s.y-h
T=[r for g in G for r in g['w'] if 'ph' in r]
for r in sorted(T,key=lambda r:(-r['ph'].shape[0],-r['ph'].shape[1])):
    im=cv2.copyMakeBorder(r['ph'],2,2,2,2,cv2.BORDER_REPLICATE);h,w=im.shape[:2]
    for i,p in enumerate(pages):
        at=p.put(w,h)
        if at:break
    else:pages.append(Page());i=len(pages)-1;at=pages[i].put(w,h)
    r['pg']=i;pages[i].img[at[1]:at[1]+h,at[0]:at[0]+w]=im;r['uv']=np.c_[at[0]+2+r['q'][:,0]*(w-4),at[1]+2+(1-r['q'][:,1])*(h-4)]/S
D_=os.path.dirname(OUT);[os.remove(D_+'/'+f) for f in os.listdir(D_) if f.endswith('.webp')];tot=0
for i,p in enumerate(pages):f=f'{D_}/ginza-{i}.webp';cv2.imwrite(f,p.img,[cv2.IMWRITE_WEBP_QUALITY,62]);tot+=os.path.getsize(f)
print('pages',len(pages),'last y',pages[-1].y,'webp',tot)
WR=[r for g in G for r in g['w']]
add('page',[(r['pg']+(8 if r.get('w') else 0)) if 'pg' in r else 255 for r in WR],'<u1');add('uv',np.round(np.concatenate([r['uv'] if 'uv' in r else np.zeros((len(r['v']),2)) for r in WR])*65535).T.ravel(),'<u2')
add('fillH',[int(any('pg' in r for r in G[x[0]]['w'])) for x in rows],'<u1')
# ---- 地面・標示・読み取った窓は pack.py のものをそのまま使う ----
raw=gzip.open(O+'pack.bin').read();n0=struct.unpack('<I',raw[:4])[0];h0=json.loads(raw[4:4+n0]);assert abs(h0['unit']-1/Q)<1e-9
for k,(t,o,c) in h0['arrays'].items():
    if k not in('wall','wallW','pos','uv','idx'):assert k not in arr,k;add(k,np.frombuffer(raw,'<'+t,c,4+n0+o),'<'+t)
head={'unit':1/Q,'arrays':{}};blob=b''
for k,(a,t) in arr.items():
    x=a.astype(t).tobytes();blob+=b'\0'*(-len(blob)%4);head['arrays'][k]=[t[1:],len(blob),a.size];blob+=x
hj=json.dumps(head,separators=(',',':')).encode();hj+=b' '*(-len(hj)%4)
gz=gzip.compress(struct.pack('<I',len(hj))+hj+blob,9,mtime=0);os.makedirs(os.path.dirname(OUT),exist_ok=True);open(OUT,'wb').write(gz);print('gz',len(gz),time.time()-t0)
