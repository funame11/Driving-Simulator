# 壁の写真から窓を見つける。見つけた窓は写真から消して（壁の色で埋めて）、別にくっきり描く
import pickle,numpy as np,cv2,sys,time
from multiprocessing import Pool
O='../../.ginza/out/';S=12.
cv2.setNumThreads(1)
def comps(mask,W,H):
    n,lb,st,_=cv2.connectedComponentsWithStats(mask,connectivity=4);o=[]
    for x,y,w,h,a in st[1:]:
        if w<.45*S or h<.45*S or h>4.2*S:continue
        # 端の数画素を除いた、中身の詰まり具合
        fill=a/(w*h)
        if fill<.7:continue
        if w>.96*W and h>2.6*S:continue
        # 角の飛び出しをならすため、行・列の半分以上が埋まる範囲に縮める
        sub=mask[y:y+h,x:x+w];r=np.where(sub.mean(1)>.5)[0];c=np.where(sub.mean(0)>.5)[0]
        if len(r)<.4*S or len(c)<.4*S:continue
        o.append([x+c[0],y+r[0],x+c[-1]+1,y+r[-1]+1])
    return np.array(o,float).reshape(-1,4)
def regular(b):
    """同じ大きさで縦か横にそろうものだけを残し、行・列の位置をそろえる"""
    if len(b)<3:return b[:0]
    w=b[:,2]-b[:,0];h=b[:,3]-b[:,1];sim=(abs(w[:,None]-w)<.25*np.minimum(w[:,None],w)+2)&(abs(h[:,None]-h)<.25*np.minimum(h[:,None],h)+2)
    row=sim&(abs(b[:,None,1]-b[:,1])<.25*S)&(abs(b[:,None,3]-b[:,3])<.3*S);col=sim&(abs(b[:,None,0]-b[:,0])<.25*S)&(abs(b[:,None,2]-b[:,2])<.25*S)
    k=(row.sum(1)-1+col.sum(1)-1)>=2;b2=b.copy()
    for i in np.where(k)[0]:
        b2[i,[1,3]]=np.median(b[row[i]&k][:,[1,3]],0);b2[i,[0,2]]=np.median(b[col[i]&k][:,[0,2]],0)
    return b2[k]
def lattice(b,ev,t,bad,p,keep=False):
    """そろった窓から行と列の並びを作り、見落としたところを写真の暗さで確かめて補う"""
    H,W=ev.shape
    if not len(b):return b
    def clus(v):
        o=[]
        for q in v[np.argsort(v[:,0])]:
            for c in o:
                if abs(c[0][0]-q[0])<.35*S and abs(c[0][1]-q[1])<.35*S:c.append(q);break
            else:o.append([q])
        return [(*np.median(c,0),len(c)) for c in o]
    C=clus(b[:,[0,2]]);Rw=clus(b[:,[1,3]]);C.sort(key=lambda c:-c[2]);Rw.sort(key=lambda c:-c[2])
    C=[c for c in C if c[2]>=max(2,.2*C[0][2])] or C[:1]
    Rw=[r for r in Rw if r[1]-r[0]>=.7*S]
    if not Rw:return b[:0]
    # いちばん多く現れる窓の列を基準に、階の間隔を決め、同じ間隔で上下へ並べる
    D=max(Rw,key=lambda r:r[2]*(r[1]-r[0])**.5);mid=(D[0]+D[1])/2;hh=D[1]-D[0];best=(0,0)
    for q in np.arange(2.7*S,5.2*S,.6):
        if hh>q*.92:continue
        sc=n=0
        for k in range(-int(mid/q),int((H-mid)/q)+1):
            c=mid+k*q;n+=1
            if any(abs((r[0]+r[1])/2-c)<.3*S and abs(r[1]-r[0]-hh)<.35*hh for r in Rw):sc+=1
        if n>1 and sc>1:best=max(best,(sc/n**.75,q))
    q=best[1];base=[D]
    if q:
        base=[];sh=0
        for dr in(1,-1):
            off=0.
            for k in range(0 if dr>0 else 1,40):
                c=mid+dr*k*q+off
                near_=[r for r in Rw if abs((r[0]+r[1])/2-c)<.35*S and abs(r[1]-r[0]-hh)<.4*hh]
                if near_:r=min(near_,key=lambda r:abs((r[0]+r[1])/2-c));off+=(r[0]+r[1])/2-c;c=(r[0]+r[1])/2
                elif keep:continue
                if c-hh/2<0 or c+hh/2>H:break
                base.append((c-hh/2,c+hh/2,D[2]))
    Rw=base+[r for r in Rw if r[2]>=.4*D[2] and all(min(r[1],u[1])-max(r[0],u[0])<-.25*S for u in base)]
    cc=[]
    for c in C:
        if all(min(c[1],u[1])-max(c[0],u[0])<-.12*S for u in cc):cc.append(c)
    C=cc
    I=cv2.integral((ev>t*.55).astype('f4'));J=cv2.integral(bad.astype('f4'));mean=lambda I,x0,y0,x1,y1:(I[y1,x1]-I[y0,x1]-I[y1,x0]+I[y0,x0])/max(1,(x1-x0)*(y1-y0))
    out=[];occ=np.zeros((H,W),'u1');full=([(-(mean(I,*q)),*q) for r in Rw for c in C for q in [tuple(int(round(v)) for v in (max(0,c[0]),max(0,r[0]),min(W,c[1]),min(H,r[1])))] if q[2]-q[0]>3 and q[3]-q[1]>3])
    for e,x0,y0,x1,y1 in full:
        if -e<.5 and mean(J,x0,y0,x1,y1)<.4:continue
        if occ[y0:y1,x0:x1].mean()>.04:continue
        occ[max(0,y0-1):y1+1,max(0,x0-1):x1+1]=1;out.append((x0,y0,x1,y1))
    # 並びの半分も写真で確かめられないものは、窓ではないとみなす
    see=[(mean(I,*q[1:])>.5) for q in full if mean(J,*q[1:])<.4]
    if not keep and len(see)>=6 and np.mean(see)<.55:return b[:0]
    return np.array(out,float).reshape(-1,4)
def score(b):return ((b[:,2]-b[:,0])*(b[:,3]-b[:,1])).sum() if len(b) else 0
def find(im,bad,p,keep=False):
    H,W=im.shape[:2];g=cv2.GaussianBlur(cv2.cvtColor(im,cv2.COLOR_BGR2LAB)[:,:,0],(0,0),.8);best=(0,np.zeros((0,4)),0)
    if min(H,W)<2*S:return best
    for pol in(1,-1):
        q=g if pol>0 else 255-g
        for kx,ky in((3.,4.6),(1.6,4.6),(6.,2.2)):
            kk=np.ones((max(3,int(min(ky*S,H*.8))),max(3,int(min(kx*S,W*.8)))),'u1');env=cv2.blur(cv2.morphologyEx(q,cv2.MORPH_CLOSE,kk),(int(S),int(S))).astype(int)-q
            v=env[env>4]
            if v.size<40:continue
            t0=cv2.threshold(np.clip(v,0,255).astype('u1'),0,255,cv2.THRESH_OTSU)[0]
            for f in(.75,1.,1.3):
                t=max(6,t0*f);m=(env>t).astype('u1');m=cv2.morphologyEx(m,cv2.MORPH_OPEN,np.ones((3,3),'u1'));b=regular(comps(m,W,H));s=score(b)*(1 if pol>0 else .6)
                if s>best[0]:best=(s,b,pol,env,t)
    if len(best)<5:return best[:3]
    s,b,pol,env,t=best;b=lattice(b,env,t,bad,p,keep);A=score(b)/(H*W);n=len(b)
    if n<3 or A<(.045 if pol>0 else .1) or (pol<0 and A>.75):return 0,b[:0],pol
    return s,b,pol
def job(k):
    X=pickle.load(open(O+'fixed.pkl','rb'));R=pickle.load(open(O+'walls_full.pkl','rb'));out=[]
    for n in range(k,len(X),4):
        i,im,st,good=X[n];W,H=im.shape[1]*2,im.shape[0]*2;src=cv2.resize(im,(W,H),interpolation=cv2.INTER_CUBIC);bad=cv2.resize((good<.5).astype('u1'),(W,H),interpolation=cv2.INTER_NEAREST)
        s,b,pol=find(src,bad,0,R[i]['b']==863);b=b[:0] if R[i]['b']==1571 else b;cols=np.array([src[int(y0)+1:max(int(y0)+2,int(y1)-1),int(x0)+1:max(int(x0)+2,int(x1)-1)].reshape(-1,3).mean(0) for x0,y0,x1,y1 in b]).reshape(-1,3)
        if pol<0 and len(cols) and np.median(cols[:,2]-cols[:,0])>4:b=b[:0];cols=cols[:0]
        if not len(b) and ((good<.5).mean()>.45 or 'donor' in st) and W>2.6*S and H>8*S:
            # 写真では隠れて見えない壁：階高 3.5m のありふれた窓を並べる
            u=np.random.default_rng(int(R[i]['b'])*31+int(round(np.degrees(np.arctan2(R[i]['n'][2],R[i]['n'][0]))/15)));kind=u.random();ww,gw=[(1.5,2.6),(2.4,3.4),(1.,1.9),(99,99)][int(kind*4)];hh=u.choice([1.4,1.7,2.0]);q=[]
            m=W/S-1.2;nn=max(1,int((m+gw-ww)//gw)) if ww<90 else 1;ww=min(ww,m) if ww<90 else m;gw=(m/nn);x0=.6
            for k in range(int((H/S-1.)//3.5)):
                for j in range(nn):q.append((x0+gw*(j+.5)-ww/2,1.2+k*3.5,x0+gw*(j+.5)+ww/2,1.2+k*3.5+hh))
            b=np.array(q)*S;med=np.median(src.reshape(-1,3),0);cols=np.tile(np.clip(med*.45+[14,10,4],12,95),(len(b),1));pol=2
        out.append((i,b/S,cols,pol,None))
    return out
if __name__=='__main__':
    t=time.time()
    with Pool(4) as p:X=[x for q in p.map(job,range(4)) for x in q]
    pickle.dump(X,open(O+'wins.pkl','wb'));print(time.time()-t,'walls with windows',sum(len(x[1])>0 for x in X),'windows',sum(len(x[1]) for x in X))
