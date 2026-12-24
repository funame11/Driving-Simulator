import pickle,numpy as np,cv2,json,struct,gzip,os,sys
from shapely.geometry import Polygon,box,Point,LineString
from shapely.ops import unary_union
from shapely.prepared import prep
import mapbox_earcut as earcut
O='../../.ginza/out/';d=pickle.load(open(O+'prep.pkl','rb'));R=pickle.load(open(O+'walls.pkl','rb'));Q=int(sys.argv[1])
S=2048;OUT=sys.argv[2];os.makedirs(OUT,exist_ok=True)
# 遠い面と近い面を別のページにすると、必要なものだけが先に詰まる
R=[r for r in R if np.abs(r['v']).max()<655]
T=sorted([r for r in R if r['im'] is not None],key=lambda r:(-r['im'].shape[0],-r['im'].shape[1]))
pages=[]
class Page:
    def __init__(s):s.sh=[];s.y=0;s.img=np.zeros((S,S,3),'u1')
    def put(s,w,h):
        for q in s.sh:
            if q[1]>=h and q[1]<=h*1.35+3 and q[2]+w<=S:
                x=q[2];q[2]+=w;return x,q[0]
        if s.y+h<=S:
            s.sh.append([s.y,h,w]);s.y+=h;return 0,s.y-h
def grade(im):
    x=im.astype('f4')/255
    return x
for r in T:
    h,w=r['im'].shape[:2]
    for i,p in enumerate(pages):
        at=p.put(w,h)
        if at:break
    else:
        pages.append(Page());i=len(pages)-1;at=pages[i].put(w,h)
    r['pg'],r['at']=i,at;pages[i].img[at[1]:at[1]+h,at[0]:at[0]+w]=r['im']
# 色味：上空のもやで青く浅くなった写真を、地上で見た色に近づける
al=np.concatenate([p.img[::7,::7].reshape(-1,3) for p in pages]).astype('f4');al=al[al.sum(1)>0]
lo=np.percentile(al,1.5,0);hi=np.percentile(al,98.5,0);md=np.median(al,0);print('levels bgr',lo,md,hi)
def lut(c):
    x=np.arange(256,dtype='f4');y=np.clip((x-lo[c]*.82)/(hi[c]+6-lo[c]*.82),0,1.15)
    return y
L=[lut(c) for c in range(3)];mm=[np.interp(md[c],np.arange(256),L[c]) for c in range(3)];tg=np.mean(mm);tot=0
def bake(ip):
    i,p=ip;a=np.stack([L[c][p.img[:,:,c]]*(1+(tg/mm[c]-1)*.7) for c in range(3)],2)
    g=a.mean(2,keepdims=True);a=g+(a-g)*1.22;a=np.clip(a,0,1)**.92
    im=(np.clip(a*np.float32([.975,1.,1.015]),0.02,.98)*255).astype('u1');bl=cv2.GaussianBlur(im,(0,0),1.1);im=cv2.addWeighted(im,1.12,bl,-.12,0)
    f=f'{OUT}/ginza-{i}.webp';cv2.imwrite(f,im,[cv2.IMWRITE_WEBP_QUALITY,Q]);return os.path.getsize(f)
from concurrent.futures import ThreadPoolExecutor
cv2.setNumThreads(1)
with ThreadPoolExecutor(4) as ex:tot=sum(ex.map(bake,enumerate(pages)))
print('\npages',len(pages),'webp',tot)
# ---- 壁 ----
U=50 # 2cm
WB=[];POS=[];UVS=[];IDX=[]
R.sort(key=lambda r:(r.get('pg',255),r['b']))
for r in R:
    v=np.round(r['v']*U).astype('i2');nv=len(v)
    if r['im'] is not None:
        x,y=r['at'];k=r['k'];uv=np.c_[x+2+r['q'][:,0]*k[0],y+2+(1-r['q'][:,1])*k[1]]/S;pg=r['pg']
    else:uv=np.zeros((nv,2));pg=255
    WB.append((pg,nv,len(r['t']),r.get('w',0)));POS.append(v);UVS.append(np.round(uv*65535).astype('u2'));IDX.append(r['t'].astype('u2'))
road=d['road'].intersection(box(-640,-640,640,640))
# ---- 建物の足元 ----
near=prep(road.buffer(16));base=[]
for r in R:
    if r['flat'] or r['v'][:,1].min()>1.0:continue
    nrm=r['n'];h=r['v'][:,1].max();ua=np.array([nrm[2],-nrm[0]]);ua/=np.linalg.norm(ua);u=r['v'][:,[0,2]]@ua;o=r['v'][0,[0,2]]
    P=[];
    for t in r['t']:
        c=np.c_[u[t],r['v'][t,1]];pp=Polygon(c)
        if pp.area>1e-3:P.append(pp.buffer(.01))
    g=unary_union(P).intersection(box(-1e4,.4,1e4,min(h,3.2)))
    for q in (g.geoms if hasattr(g,'geoms') else [g]):
        if q.is_empty or q.geom_type!='Polygon':continue
        a,_,c,top=q.bounds
        if c-a<.35 or top<1.2:continue
        p0=o+ua*(a-u[0]);p1=o+ua*(c-u[0]);mid=(p0+p1)/2
        if not near.contains(Point(*mid)):continue
        nn=np.array([nrm[0],nrm[2]]);nn/=np.linalg.norm(nn)
        ray=LineString([mid+nn*.3,mid+nn*13]);front=ray.intersects(road) and h>3.9 and top>3
        base.append([*p0,*p1,h,int(front and r['d']<45),r['d']])
print('base',len(base),'front',sum(b[5] for b in base),'len',sum(np.hypot(b[2]-b[0],b[3]-b[1]) for b in base if b[5]))
def loops(g,tol=.05,amin=.5):
    o=[]
    for p in (g.geoms if hasattr(g,'geoms') else [g]):
        if p.geom_type!='Polygon' or p.area<amin:continue
        p=p.simplify(tol)
        if p.is_empty or p.geom_type!='Polygon':continue
        o.append([np.array(p.exterior.coords)[:-1]]+[np.array(h.coords)[:-1] for h in p.interiors if Polygon(h).area>amin])
    return o
def tri(g,tol,amin):
    V=[];I=[];n=0
    for ring in loops(g,tol,amin):
        vs=np.concatenate(ring);t=earcut.triangulate_float64(vs,np.cumsum([len(r) for r in ring]).astype('u4'));V.append(vs);I.append(t+n);n+=len(vs)
    return (np.concatenate(V),np.concatenate(I)) if V else (np.zeros((0,2)),np.zeros(0,int))
BB=box(-640,-640,640,640)
# すき間のような細い切れ目を埋める
road=road.buffer(.45,join_style='mitre').buffer(-.45,join_style='mitre')
walk=d['walk'].intersection(BB).difference(road);isle=d['isle'].intersection(BB)
lot=BB.difference(road)
rl=[r for p in loops(road,.05,4) for r in p]
arr={}
def add(k,a,t):arr[k]=(np.asarray(a),t)
add('wall',np.array([[w[0],w[1],w[2]] for w in WB]),'<u2')
add('wallW',np.array([w[3] for w in WB]),'<u1')
P=np.concatenate(POS);add('pos',P.T.ravel(),'<i2');add('uv',np.concatenate(UVS).T.ravel(),'<u2');add('idx',np.concatenate([i.ravel() for i in IDX]),'<u2')
add('roadN',np.array([len(r) for r in rl]),'<u2');add('roadP',np.round(np.concatenate(rl)*U).T.ravel(),'<i2')
for k,g,tol in(('walk',walk,.05),('lot',lot.difference(walk.buffer(.001)),.05)):
    v,i=tri(g,tol,.3);print(k,len(v),len(i)//3);add(k+'P',np.round(v*U).T.ravel(),'<i2');add(k+'I',i,'<u4')
lw=[r for p in loops(d['low'].intersection(BB),.1,8) for r in p[:1]];add('lowN',np.array([len(r) for r in lw]),'<u2');add('lowP',np.round(np.concatenate(lw)*U).T.ravel(),'<i2')
il=[r for p in loops(isle,.1,6) for r in p[:1]];add('isleN',np.array([len(r) for r in il]),'<u2');add('isleP',np.round(np.concatenate(il)*U).T.ravel(),'<i2')
# 高架
tp,tt,fn,ty=d['hs'];h=ty[tt].mean(1);sel=(h>2)&(np.abs(tp[tt][:,:,[0,2]]).max((1,2))<640);q=np.c_[tp[:,0],ty,tp[:,2]][tt[sel]];add('deck',np.round(q*U).reshape(-1,3).T.ravel(),'<i2');print('deck',sel.sum(),h[sel].min(),h[sel].max())
# 窓：左下の位置、横方向、高さ、窓の色、壁の色
w=np.load(O+'winlist.npy');w=w[np.abs(w[:,[0,2]]).max(1)<640];w=w[np.lexsort((w[:,0]//60,w[:,2]//60))];print('windows',len(w))
fl=(np.cross(np.c_[w[:,3],np.zeros(len(w)),w[:,4]],[0,1,0])[:,[0,2]]*w[:,12:14]).sum(1)<0;w[fl,0]+=w[fl,3];w[fl,2]+=w[fl,4];w[fl,3:5]*=-1
add('winP',np.round(w[:,:6]*U).T.ravel(),'<i2')
def tone(c):
    a=np.stack([np.interp(c[:,k],np.arange(256),L[k])*(1+(tg/mm[k]-1)*.7) for k in range(3)],1);g=a.mean(1,keepdims=True);a=np.clip(g+(a-g)*1.22,0,1)**.92*[.975,1.,1.015];return np.round(np.clip(a,.02,.98)[:,::-1]*255)
add('winC',np.c_[tone(w[:,6:9]),tone(w[:,9:12])].T.ravel(),'<u1')
# ---- 路面標示 ----
MP=[];MI=[];MC=[];n=0
for k in range(36):
    j=json.load(open(f'{O}frn/{k}.json'));b=open(f'{O}frn/{k}.bin','rb').read();im=cv2.imread(f'{O}frn/{k}_0.webp') if j['sz'] else None
    for p in j['prims']:
        g=lambda a,t:np.frombuffer(b,t,a[1],a[0]);X=g(p['pos'],'<f4').reshape(-1,3);uv=g(p['uv'],'<f4').reshape(-1,2);I=g(p['idx'],'<u4').reshape(-1,3);ids=g(p['id'],'<f4')[I[:,0]].astype(int)
        for f in np.unique(ids):
            T=I[ids==f];c=X[T].mean((0,1))
            if abs(c[0])>640 or abs(c[2])>640:continue
            G=unary_union([Polygon(X[t][:,[0,2]]).buffer(.004) for t in T if Polygon(X[t][:,[0,2]]).area>1e-6])
            m=uv[T].mean(1);H,W=im.shape[:2];px=im[np.clip((m[:,1]*H).astype(int),0,H-1),np.clip((m[:,0]*W).astype(int),0,W-1)].astype(int);md=np.median(px,0);yel=md[2]-md[0]>45
            v,i=tri(G,.02,.004)
            if len(v):MP.append(v);MI.append(i+n);MC.append(np.full(len(v),int(yel)));n+=len(v)
v=np.concatenate(MP);i=np.concatenate(MI);print('marks',len(v),len(i)//3,'yellow',np.concatenate(MC).sum())
add('markP',np.round(v*U).T.ravel(),'<i2');add('markI',i,'<u4');add('markC',np.concatenate(MC),'<u1')
bs=np.array(base);add('baseP',np.round(np.c_[bs[:,:4]]*U).T.ravel(),'<i2');add('baseH',np.round(np.minimum(bs[:,4],255)),'<u1');add('baseF',bs[:,5],'<u1')
head={'pages':len(pages),'unit':1/U,'arrays':{}};blob=b''
for k,(a,t) in arr.items():
    x=a.astype(t).tobytes();blob+=b'\0'*(-len(blob)%4);head['arrays'][k]=[t[1:],len(blob),len(a.ravel())];blob+=x
hj=json.dumps(head,separators=(',',':')).encode();hj+=b' '*(-len(hj)%4)
raw=struct.pack('<I',len(hj))+hj+blob;gz=gzip.compress(raw,9,mtime=0);open(f'{OUT}/ginza.bin','wb').write(gz);print('raw',len(raw),'gz',len(gz))
