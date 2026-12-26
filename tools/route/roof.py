"""屋根の形を決める → roof.bin。build.py のあとに動かす。
綾瀬駅と北千住駅のまわりは、PLATEAU の屋根つきの建物（LOD2）から形を測る。ほかは、その棟を手本にして、航空写真から見分ける。
要 DracoPy torch（CPU 版でよい）。素材は .route/roof/ に置く（約 1.1 GB）。--write なら、前に見分けた結果から書き出すだけ"""
import sys,os,json,glob,gzip,struct,urllib.parse,numpy as np,cv2,DracoPy
from concurrent.futures import ProcessPoolExecutor,ThreadPoolExecutor
import plateau as pl,photo
from geo import *
from area import TILES,TILE
Q=D+'/roof';TS={tuple(t) for t in TILES}
FLAT,GU,GV,HIP,SHED=range(5);NAME=['平ら','切妻（棟が横）','切妻（棟が縦）','寄棟','片流れ'];N=40
def fetch():
    os.makedirs(Q,exist_ok=True);jobs=[]
    for q in json.load(open(pl.get(pl.CAT,D+'/plateau.json')))['datasets']:
        if (q.get('ward') or q.get('city')) in pl.TOWN and q.get('type_en')=='bldg' and str(q.get('lod'))=='2' and not q.get('texture') and q['format']=='3D Tiles':
            t=json.load(open(pl.get(q['url'],f"{Q}/{q['id']}.json")));o=[];pl.walk(q['url'],t['root'],o);jobs+=[(u,f"{Q}/{q['id']}__{n}.b3dm") for n,u in enumerate(u for u,ch,_ in o if not ch)]
    with ThreadPoolExecutor(8) as ex:return [f for f in ex.map(lambda j:pl.get(*j),jobs) if f]
def read(p):
    """屋根の形まで作られた建物の、上を向いた三角形と、いちばん下の高さ。構造の分かる建物の位置も"""
    b=open(p,'rb').read();fj,fb,bj,bb=struct.unpack('<4I',b[12:28]);at=json.loads(b[28+fj+fb:28+fj+fb+bj])['attributes'];g=b[28+fj+fb+bj+bb:];n=struct.unpack('<I',g[12:16])[0];j=json.loads(g[20:20+n]);bn=g[28+n:]
    rtc=np.array(j.get('extensions',{}).get('CESIUM_RTC',{}).get('center') or [0,0,0]);T=[];K=[]
    for m in j['meshes']:
        for pr in m['primitives']:
            x=pr['extensions']['KHR_draco_mesh_compression'];v=j['bufferViews'][x['bufferView']];d=DracoPy.decode(bn[v.get('byteOffset',0):v.get('byteOffset',0)+v['byteLength']]);A=x['attributes']
            q=np.array(d.points).reshape(-1,3);f=np.array(d.faces).reshape(-1,3);k=np.array(d.get_attribute_by_unique_id(A.get('_BATCHID',A.get('_FEATURE_ID_0')))['data']).reshape(-1).round().astype(int)
            lo,la,h=pl.geodetic(np.c_[q[:,0],-q[:,2],q[:,1]]+rtc);X,Z=xz(lo,la);T.append(np.c_[X,h,Z][f]);K.append(k[f[:,0]])
    if not T:return [],[]
    T=np.concatenate(T);K=np.concatenate(K);o=np.argsort(K,kind='stable');T,K=T[o],K[o];cut=np.r_[0,np.flatnonzero(np.diff(K))+1,len(K)];R=[];M=[]
    for a,z in zip(cut[:-1],cut[1:]):
        t=T[a:z];c=t[...,[0,2]].reshape(-1,2);c=(c.min(0)+c.max(0))/2
        if (int(c[0]//TILE),int(c[1]//TILE)) not in TS:continue
        q=at[int(K[a])] or {};dq=q.get('uro:DataQualityAttribute') or {};dq=dq[0] if isinstance(dq,list) else dq;src=dq.get('uro:geometrySrcDescLod2','未作成')
        kv=q.get('uro:KeyValuePairAttribute') or [];kv=kv if isinstance(kv,list) else [kv];M.append((c[0],c[1],next((v.get('uro:codeValue','') for v in kv if '構造' in str(v.get('uro:key',''))),'')))
        if '未作成' in str(src):continue
        n=np.cross(t[:,1]-t[:,0],t[:,2]-t[:,0]);l=np.linalg.norm(n,axis=1);low=t[...,1].min();up=(n[:,1]>.15*l)&(l>1e-4)&(t[...,1].min(1)>low+1.5)
        if up.any():R.append((t[up],low))
    return R,M
def ours():
    """書き出してある建物。(区画, 番号, いちばん大きい長方形の中心・向き・幅・奥行き, 種類, 階数, 高さ)"""
    out=[]
    for i,j in sorted(TS):
        p=f'{OUT}/{i}_{j}.bin'
        if not os.path.exists(p):continue
        b=gzip.decompress(open(p,'rb').read());n=struct.unpack('<I',b[:4])[0];h=json.loads(b[4:4+n])['arrays'];base=4+n;g=lambda k:np.frombuffer(b,dict(i2='<i2',u1='u1')[h[k][0]],h[k][2],base+h[k][1])
        A=g('bldg').reshape(-1,9);R=g('rect').reshape(-1,4)/50;at=0
        for m,a in enumerate(A):
            c=int(a[4])>>3;r=R[at:at+c];at+=c
            if not c:continue
            q=r[np.argmax(r[:,2]*r[:,3])];rot=a[2]/5000;cs,sn=np.cos(rot),np.sin(rot)
            out.append((i,j,m,i*TILE+a[0]/100+q[0]*cs+q[1]*sn,j*TILE+a[1]/100-q[0]*sn+q[1]*cs,rot,q[2],q[3],int(a[3])&15,int(a[3])>>4,a[8]/10))
    return np.array(out)
def grid(b,n,s):
    """建物の向きにそろえた、n×n の点。s は、長方形に対する広さ"""
    e=((np.arange(n)+.5)/n-.5)*s;u,v=np.meshgrid(e*b[6],e*b[7]);c,s_=np.cos(b[5]),np.sin(b[5]);return b[3]+u*c+v*s_,b[4]-u*s_+v*c,u,v
def heights(R):
    """屋根の高さを、区画ごとに 25 cm の升目に描く"""
    P={};k=4;n=TILE*k
    for t,low in R:
        for q in t:
            x0,z0=np.floor(q[:,[0,2]].min(0)*k).astype(int);x1,z1=np.ceil(q[:,[0,2]].max(0)*k).astype(int);X,Z=np.meshgrid((np.arange(x0,x1)+.5)/k,(np.arange(z0,z1)+.5)/k)
            (ax,ah,az),(bx,bh,bz),(cx,ch,cz)=q;d=(bz-cz)*(ax-cx)+(cx-bx)*(az-cz)
            if not X.size or abs(d)<1e-6:continue
            u=((bz-cz)*(X-cx)+(cx-bx)*(Z-cz))/d;v=((cz-az)*(X-cx)+(ax-cx)*(Z-cz))/d;w=1-u-v;y,x=np.nonzero((u>-.02)&(v>-.02)&(w>-.02))
            if not len(x):continue
            H=(u*ah+v*bh+w*ch-low)[y,x];x,y=x+x0,y+z0
            for key in {(x[0]//n,y[0]//n),(x[-1]//n,y[-1]//n),(x[0]//n,y[-1]//n),(x[-1]//n,y[0]//n)}:
                m=(x//n==key[0])&(y//n==key[1])
                if m.any():np.maximum.at(P.setdefault(key,np.zeros((n,n),np.float32)),(y[m]%n,x[m]%n),H[m])
    return P
def fit(b,H):
    """屋根の高さに、5つの形をあてはめる。(形, 軒の高さ, 軒から棟まで, 棟のずれ, 誤差) か None"""
    x,z,u,v=grid(b,24,.96);x,z=np.floor(x.ravel()*4).astype(int),np.floor(z.ravel()*4).astype(int);n=TILE*4;h=np.zeros(len(x))
    for key in set(zip((x//n).tolist(),(z//n).tolist())):
        if key in H:m=(x//n==key[0])&(z//n==key[1]);h[m]=H[key][z[m]%n,x[m]%n]
    ok=h>0
    if ok.mean()<.8:return None
    h=h[ok];u,v=u.ravel()[ok],v.ravel()[ok];w,d=b[6]/2,b[7]/2;one=np.ones(len(h));C=[(FLAT,0,[])]
    for o in(0,-.12,.12,-.25,.25,-.4,.4):C+=[(GU,o,[-np.abs(v-o*d)]),(GV,o,[-np.abs(u-o*w)])]
    for i in(0,.12,.25):C.append((HIP,i,[np.minimum(d*(1-i)-np.abs(v),w*(1-i)-np.abs(u)).clip(0)]))
    C.append((SHED,0,[u,v]));best=[]
    for t,o,cols in C:
        A=np.stack([one,*cols],1);m=np.ones(len(h),bool)
        for _ in range(3):
            c=np.linalg.lstsq(A[m],h[m],rcond=None)[0];e=np.abs(A@c-h);m=e<=max(.12,np.percentile(e,80))
        p=A@c;s=float(np.minimum(e,1.2).mean());rise=float(p.max()-p.min())
        if t and rise<.45 or t in(GU,GV,HIP) and c[1]<0:continue
        # 高いビルの段差や屋上の設備を、急な三角屋根と読まない
        if t and (p.min()>11 or (np.hypot(*c[1:]) if t==SHED else c[1])>(.6 if t==SHED else 1.05)):continue
        best.append((s+(.04 if t else 0)+(.03 if o else 0)+(.05 if t==SHED else 0)+(.07 if t==GU and d>1.6*w or t==GV and w>1.6*d else 0),t,float(p.min()),rise if t else 0.,o))
    s,t,e,r,o=min(best)
    if t==SHED:c=np.linalg.lstsq(np.stack([one,u,v],1),h,rcond=None)[0];o=(0 if c[1]>0 else 1) if abs(c[1])*w>abs(c[2])*d else (2 if c[2]>0 else 3)      # 高い側：+u −u +v −v
    if t==FLAT and s>.35:
        # 一段低い所のある、平らな屋根。(低い側, その割合, 段の高さ)
        q=[]
        for side,a in enumerate((u/w,-u/w,v/d,-v/d)):
            for f in np.arange(.1,.62,.05):
                lo=a>1-2*f
                if lo.sum()<12 or (~lo).sum()<12:continue
                p1,p0=np.median(h[~lo]),np.median(h[lo]);q.append((float(np.minimum(np.abs(np.where(lo,p0,p1)-h),1.2).mean()),side,float(f),float(p1-p0),float(p1)))
        if q:
            z=min(q)
            if z[0]<s*.7 and z[3]>2:return (FLAT,z[4],z[3],(z[1],z[2]),z[0])
    return (t,e,r,o,s)
def patch(b):
    x,z,_,_=grid(b,N,1.25);return photo.sample(x,z).astype(np.uint8)
def patches(B):return np.stack([patch(b) for b in B])
def crops(B):
    with ProcessPoolExecutor(4) as ex:return np.concatenate(list(ex.map(patches,[B[a:a+400] for a in range(0,len(B),400)])))
def net():
    import torch.nn as nn
    c=lambda a,b:nn.Sequential(nn.Conv2d(a,b,3,padding=1),nn.BatchNorm2d(b),nn.ReLU(),nn.Conv2d(b,b,3,padding=1),nn.BatchNorm2d(b),nn.ReLU(),nn.MaxPool2d(2))
    class Net(nn.Module):
        def __init__(s):super().__init__();s.f=nn.Sequential(nn.Conv2d(3,16,5,stride=2,padding=2),nn.BatchNorm2d(16),nn.ReLU(),c(16,40),c(40,72),nn.Dropout(.3));s.h=nn.Sequential(nn.Linear(72*4*4+EX,64),nn.ReLU(),nn.Dropout(.4),nn.Linear(64,5));s.p=nn.AdaptiveAvgPool2d(4)
        def forward(s,x,e):
            import torch
            return s.h(torch.cat([s.p(s.f(x)).flatten(1),e],1))
    return Net()
EX=8
def extra(B,wood):
    k=B[:,8].astype(int);return np.stack([np.log(B[:,6]/B[:,7]),np.log(B[:,6]*B[:,7])/3-1.6,np.minimum(B[:,9],8)/4,np.minimum(B[:,10],25)/12,k==0,np.isin(k,(4,8,9,3)),wood==1,wood==2],1).astype(np.float32)
def norm(I):
    x=I.astype(np.float32)/255;m=x.mean((1,2),keepdims=True);sd=x.mean(3,keepdims=True).std((1,2),keepdims=True);return ((x-m)/(sd+.06)).transpose(0,3,1,2)
def turn(x,e,y,rnd):
    """裏返しと 90 度回しで、手本を増やす"""
    import torch
    for ax in(2,3):
        m=torch.from_numpy(rnd.random(len(x))<.5);x[m]=x[m].flip(ax)
    m=torch.from_numpy(rnd.random(len(x))<.5);x[m]=x[m].transpose(2,3);e[m,0]*=-1;q=y.clone();q[m&(y==GU)]=GV;q[m&(y==GV)]=GU
    s=int(rnd.integers(-2,3)),int(rnd.integers(-2,3));return torch.roll(x,s,(2,3))+torch.randn_like(x)*.08,e,q
def learn(X,E,Y,W,seed=0,ep=45):
    import torch;torch.manual_seed(seed);torch.set_num_threads(1);rnd=np.random.default_rng(seed);n=net();o=torch.optim.AdamW(n.parameters(),2e-3,weight_decay=.02);st=len(X)//96;sc=torch.optim.lr_scheduler.OneCycleLR(o,4e-3,total_steps=st*ep);X,E,Y,W=map(torch.from_numpy,(X,E,Y,W));n.train()
    for _ in range(ep):
        P=rnd.permutation(len(X))
        for i in range(st):
            q=P[i*96:(i+1)*96];x,e,y=turn(X[q].clone(),E[q].clone(),Y[q].clone(),rnd);l=(torch.nn.functional.cross_entropy(n(x,e),y,reduction='none',label_smoothing=.05)*W[q]).mean();o.zero_grad();l.backward();o.step();sc.step()
    n.eval();return n
def guess(n,X,E):
    """裏返しと 90 度回しの、8通りの答えの平均"""
    import torch;X,E=torch.from_numpy(X),torch.from_numpy(E);o=torch.zeros(len(X),5)
    with torch.no_grad():
        for a in range(0,len(X),1024):
            for t in(0,1):
                for f in((),(2,),(3,),(2,3)):
                    x,e=X[a:a+1024],E[a:a+1024].clone();x=x.flip(f) if f else x
                    if t:x=x.transpose(2,3);e[:,0]*=-1
                    p=n(x,e).softmax(1);o[a:a+1024]+=p[:,[0,2,1,3,4]] if t else p
    return (o/8).numpy()
def structure(B,M):
    """いちばん近い建物の構造：1 木造や防火造 2 鉄筋など 0 わからない"""
    from scipy.spatial import cKDTree
    d,i=cKDTree([m[:2] for m in M]).query(B[:,3:5]);k=np.array([2 if m[2]=='耐火構造' else 1 if m[2] in('防火造','準防火造','木造') else 0 for m in M]);return np.where(d<4,k[i],0)
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../../public/route')


def _fit(H,a):return [fit(b,H) if min(b[6],b[7])>3 else None for b in a]
def _hold(H):globals()['HH']=H
def _one(a):return _fit(HH,a)
def _learn(a):
    X,E,Y,W=a;n=learn(X,E,Y,W,1,36);return n.state_dict()
def _guess(a):
    import torch;torch.set_num_threads(1);n=net();n.load_state_dict(a[0]);n.eval();return guess(n,norm(a[1]),a[2])
def main():
    F=fetch()
    with ProcessPoolExecutor(4) as ex:
        o=list(ex.map(read,F,chunksize=4));L=[b for r,_ in o for b in r];M=[m for _,q in o for m in q];HH={}
        for h in ex.map(heights,[L[a::4] for a in range(4)]):
            for k,v in h.items():HH[k]=np.maximum(HH[k],v) if k in HH else v
    B=ours();wood=structure(B,M);I=[i for i,b in enumerate(B) if any((int((b[3]+u)//TILE),int((b[4]+v)//TILE)) in HH for u in(-9,9) for v in(-9,9))]
    with ProcessPoolExecutor(4,initializer=_hold,initargs=(HH,)) as ex:f=[q for r in ex.map(_one,[B[I[a:a+300]] for a in range(0,len(I),300)]) for q in r]
    G={i:q for i,q in zip(I,f) if q};print('測れた屋根',len(G),'/',len(B),flush=True)
    if '--write' in sys.argv:return write(B,G,np.load(D+'/roofP.npy'),wood)
    good=[i for i,q in G.items() if q[4]<.4];Y=np.array([G[i][0] for i in good]);w=1/np.bincount(Y,minlength=5)**.85;w=w/w[Y].mean()
    n=_learn((norm(crops(B[good])),extra(B[good],wood[good]),Y,w[Y].astype(np.float32)));C=crops(B);E=extra(B,wood)
    with ProcessPoolExecutor(4) as ex:P=np.concatenate(list(ex.map(_guess,[(n,C[a:a+1500],E[a:a+1500]) for a in range(0,len(B),1500)])))
    P*=np.bincount(Y,minlength=5)**.85;P/=P.sum(1,keepdims=True)      # 学習で増やした重みを、もとの割合へ戻す
    np.save(D+'/roofP.npy',P);write(B,G,P,wood)
def write(B,G,P,wood):
    """建物ごとに4バイト：[形 | 測ったものは 8 | 構造 << 4, 軒から棟まで 5 cm きざみ, 軒の高さ 20 cm きざみ, 棟のずれや低い側]"""
    rnd=np.random.default_rng(3);T={}
    for i,b in enumerate(B):
        q=G.get(i);t=T.setdefault((int(b[0]),int(b[1])),{});m=int(wood[i])<<4
        if q and q[4]<.6:
            c=lambda v,k:int(np.clip(round(v/k),0,255))
            if q[0]==FLAT and q[2]:t[int(b[2])]=[FLAT|8|m,c(q[2],.2),c(q[1],.2),q[3][0]<<6|int(q[3][1]*63)]
            else:t[int(b[2])]=[q[0]|8|m,c(q[2],.05),c(q[1],.2),q[3] if q[0]==SHED else int(round(q[3]*100))+128 if q[0] in(GU,GV) else 0]
            continue
        # はっきりしないものは、見込みの割合どおりに選ぶ
        p=P[i];k=int(p.argmax()) if p.max()>.6 else int(rnd.choice(5,p=p/p.sum()))
        if b[9]>4 or b[10]>15:k=FLAT
        t[int(b[2])]=[k|m,0,0,int(rnd.integers(4)) if k==SHED else 128]
    at=[];out=[]
    for (i,j),t in sorted(T.items()):n=max(t)+1;at+=[i,j,n];out+=[t.get(k,[0,0,0,128]) for k in range(n)]
    from build import pack
    open(f'{OUT}/roof.bin','wb').write(pack(dict(at=np.int16(at),roof=np.uint8(np.array(out).ravel()))));k=np.array(out)[:,0]&7;print({NAME[a]:int(n) for a,n in enumerate(np.bincount(k,minlength=5))},os.path.getsize(f'{OUT}/roof.bin'))
if __name__=='__main__':main()
