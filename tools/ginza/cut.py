# 整えた壁の写真を高精細化し、道からの近さに合わせた細かさで切り分ける
import pickle,numpy as np,cv2,sys,time
from multiprocessing import get_context
from shapely.geometry import Polygon,box
from shapely.ops import unary_union
import mapbox_earcut as earcut
O='../../.ginza/out/';S=6.;K,M=130.,12.
def clean(big,good,b,w,h,synth=False,yb=None):
    """窓を消して壁だけにする。写り込みのあるところは、同じ列の見えている壁の色で塗る"""
    H,W=big.shape[:2];s=W/w;a=big.astype('f4');occ=np.zeros((H,W),'u1');px=[]
    for x0,y0,x1,y1 in b:
        q=[int(round(x0*W)),int(round(y0*H)),int(round(x1*W)),int(round(y1*H))];px.append(q);occ[max(0,q[1]):q[3],max(0,q[0]):q[2]]=1
    d=max(1,int(.3*s));m=cv2.dilate(occ,np.ones((2*d+1,2*d+1),'u1')) if len(b) else occ
    bad=cv2.resize((good<.5).astype('u1'),(W,H),interpolation=cv2.INTER_NEAREST)
    # 列ごとの壁の色
    ok=((m==0)&(bad==0)).astype('f4');k=max(3,int(.4*s))|1
    sm=cv2.resize(a,(W,64),interpolation=cv2.INTER_AREA);so=cv2.resize(ok,(W,64),interpolation=cv2.INTER_AREA)>.6;sm[~so]=np.nan
    import warnings;warnings.simplefilter('ignore');md=np.nan_to_num(np.nanmedian(sm,0))[None];have=(so.sum(0)>3).astype('f4')[None]
    # 幅 2.4m の中央値にして、垂れ幕などの色が下へ流れないようにする
    kk=max(1,int(1.2*s));gc=np.where(have[0]>0)[0]
    if len(gc):
        st_=max(1,kk//8);md=np.stack([np.median(md[0][gc[(gc>=x-kk)&(gc<=x+kk)][::st_]],0) if ((gc>=x-kk)&(gc<=x+kk)).any() else md[0][gc[np.argmin(abs(gc-x))]] for x in range(0,W,max(1,kk//6))]).astype('f4');md=cv2.resize(md[None],(W,1),interpolation=cv2.INTER_LINEAR);have=have*0+1
    n1=md[0];d1=have[0]*H
    allc=(a*ok[...,None]).sum((0,1))/max(1,ok.sum()) if ok.sum()>20 else np.median(a.reshape(-1,3),0)
    if synth:bad=np.ones_like(bad);d1=d1*0
    t=np.clip(d1/(.12*H),0,1)[:,None];col=n1*t+allc*(1-t)
    base=np.repeat(col[None].astype('f4'),H,0)
    mb=cv2.GaussianBlur(bad.astype('f4'),(0,0),max(1,.4*s))[...,None];mb=np.maximum(mb,bad[...,None])
    if yb is not None:yy=yb+h*(1-(np.arange(H)+.5)/H);mb=np.maximum(mb,np.clip((13-yy)/7,0,.92)[:,None,None])
    a=a*(1-mb)+base*mb
    if len(b):
        f=a*(1-m)[...,None];lv=[(f.astype('f4'),(1-m).astype('f4'))]
        while min(lv[-1][1].shape)>2:lv.append((cv2.pyrDown(lv[-1][0]),cv2.pyrDown(lv[-1][1])))
        f=np.where(lv[-1][1][...,None]>.02,lv[-1][0]/np.maximum(lv[-1][1],.02)[...,None],allc).astype('f4')
        for n0,d0 in lv[-2::-1]:
            f=cv2.pyrUp(f,dstsize=(d0.shape[1],d0.shape[0]));c=np.clip(d0*1.5,0,1)[...,None];f=(n0/np.maximum(d0,1e-3)[...,None]*c+f*(1-c)).astype('f4')
        mm=np.maximum(cv2.GaussianBlur(m.astype('f4'),(0,0),max(.6,.08*s)),m)[...,None];a=a*(1-mm)+f*mm
    rc=[a[min(H-1,max(0,(q[1]+q[3])//2)),min(W-1,max(0,q[0]-d))] for q in px]
    return np.clip(a,0,255).astype('u1'),b,rc
def run(a):
    k,n=a
    R=pickle.load(open(O+'walls_full.pkl','rb'));X={x[0]:x[1] for x in pickle.load(open(O+'fixed.pkl','rb'))};BIG={}
    for q in range(4):BIG.update(pickle.load(open(O+f'big{q}.pkl','rb')))
    for q in range(4):BIG.update(pickle.load(open(O+f'rebig{q}.pkl','rb')))
    F={x[0]:x for x in pickle.load(open(O+'fixed.pkl','rb'))};WN={x[0]:x for x in pickle.load(open(O+'wins.pkl','rb'))}
    out=[];wout=[]
    for c,i in enumerate(range(k,len(R),n)):
        r=R[i]
        if r['im'] is None:out.append(r);continue
        im=r['im'][2:-2,2:-2] if min(r['im'].shape[:2])>5 else r['im']
        mx=lambda a:max(a,1e-6)
        if r['flat'] or abs(r['n'][1])>=.2:h,w=im.shape[0]/6,im.shape[1]/6
        lo=r['v'].min(0);hi=r['v'].max(0)
        # 面の中の座標（m）
        if abs(r['n'][1])>.7:w,h=hi[0]-lo[0],hi[2]-lo[2]
        else:
            va=r['v'][np.argmin(r['q'][:,1])]-r['v'][np.argmax(r['q'][:,1])]
            A=np.c_[r['q'],np.ones(len(r['q']))];co=np.linalg.lstsq(A,r['v'],rcond=None)[0];w,h=np.linalg.norm(co[0]),np.linalg.norm(co[1])
        A=np.c_[r['q'],np.ones(len(r['q']))];co=np.linalg.lstsq(A,r['v'],rcond=None)[0] # 0..1 の座標 -> 3D
        if i in X:
            big=BIG.get(i,X[i]);st,good=F[i][2:4];bx=WN[i][1]*6;cl=WN[i][2];hf,wf=X[i].shape[:2]
            keep=r['b'] in (863,1571)
            if len(bx) or not keep and (st['c']<.3 and st['blank']>=2.2 and 'donor' not in st and (good>.5).sum()>60 or r['d']<35 and st['c']<.45):
                big,bx,rc=clean(big,good,bx/[wf,hf,wf,hf],w,h,WN[i][3]==2,None if keep or st['c']>=.45 and not len(bx) else r['v'][:,1].min())
                if len(bx):
                    pp=unary_union([Polygon(r['q'][t]).buffer(1e-4) for t in r['t'] if Polygon(r['q'][t]).area>1e-9]);y0b=r['v'][:,1].min()
                    for (x0,y0,x1,y1),cc,rr in zip(bx,cl,rc):
                        if y0b+(1-y1)*h<4. or not pp.contains(box(x0,1-y1,x1,1-y0)):continue
                        P0=np.array([x0,1-y1,1])@co;P1=np.array([x1,1-y1,1])@co
                        wout.append((*P0,*(P1-P0)[[0,2]],(y1-y0)*h,*cc,*rr,*r['n'][[0,2]]))
            nw=len(bx)>0 and not keep
            bands=((-99,12),(12,24),(24,40),(40,999))
        else:big=im;bands=((-99,999),)
        y0w=r['v'][:,1].min();H,W=big.shape[:2];pg=unary_union([Polygon(r['q'][t]).buffer(1e-5) for t in r['t'] if Polygon(r['q'][t]).area>1e-9]) if len(bands)>1 and h>13 else None
        for a,b in bands:
            if pg is not None:
                qa,qb=max(0,(a-y0w)/h),min(1,(b-y0w)/h)
                if qb-qa<1e-3:continue
                G=pg.intersection(box(-1,qa,2,qb));dd=np.hypot(r['d'],max(0,max(a,y0w)-1.5))
            else:qa,qb=0,1;G=None;dd=r['d']
            den=min(K/max(dd,1),M)
            if i in X and keep:den=min(260/max(dd,1),18.)
            if i in X and nw:den=min(den*.85,9.)
            if i not in X:den=min(den,80/max(dd,1)+.4)
            if r['flat']:den=min(den,1.1)
            if i not in X:den=min(den,im.shape[0]/max(h,.1))
            crop=big[int(round((1-qb)*H)):max(int(round((1-qa)*H)),int(round((1-qb)*H))+1)]
            pw=int(np.clip(np.ceil(w*den),1,2036));ph=int(np.clip(np.ceil(h*(qb-qa)*den),1,2036));z=cv2.resize(crop,(pw,ph),interpolation=cv2.INTER_AREA if pw<crop.shape[1] else cv2.INTER_CUBIC)
            for P in (([None] if G is None else [p for p in (G.geoms if hasattr(G,'geoms') else [G]) if p.geom_type=='Polygon' and p.area*w*h>.1])):
                if P is None:q,t=r['q'],r['t'];v=r['v'];Z=z;q2=q
                else:
                    P=P.simplify(2e-4);ring=[np.array(P.exterior.coords)[:-1]]+[np.array(c.coords)[:-1] for c in P.interiors];q=np.concatenate(ring);t=earcut.triangulate_float64(q,np.cumsum([len(c) for c in ring]).astype('u4')).reshape(-1,3)
                    if len(t)==0:continue
                    a0,b0,c0=q[t[:,0]],q[t[:,1]],q[t[:,2]];sg=(b0[:,0]-a0[:,0])*(c0[:,1]-a0[:,1])-(b0[:,1]-a0[:,1])*(c0[:,0]-a0[:,0]);t[sg<0]=t[sg<0][:,[0,2,1]]
                    v=np.c_[q,np.ones(len(q))]@co;q2=np.c_[q[:,0],(q[:,1]-qa)/(qb-qa)]
                    x0,x1=q2[:,0].min(),q2[:,0].max();X0,X1=int(np.floor(x0*pw+1e-6)),max(int(np.ceil(x1*pw-1e-6)),int(np.floor(x0*pw+1e-6))+1);X0=min(max(X0,0),pw-1);X1=max(min(X1,pw),X0+1);Z=z[:,X0:X1];q2=np.c_[(q2[:,0]*pw-X0)/(X1-X0),q2[:,1]]
                Z=cv2.copyMakeBorder(Z,2,2,2,2,cv2.BORDER_REPLICATE)
                out.append(dict(b=r['b'],n=r['n'],v=v,t=t,d=r['d'],flat=r['flat'],w=int(i in X and (nw or keep)),im=Z,q=q2.clip(0,1),k=(Z.shape[1]-4,Z.shape[0]-4)))
    return out,wout
if __name__=='__main__':
    with get_context('spawn').Pool(4) as p:res=p.map(run,[(k,4) for k in range(4)])
    R=[r for x in res for r in x[0]];WL=np.array([w for x in res for w in x[1]]);np.save(O+'winlist.npy',WL);print('windows',len(WL))
    R.sort(key=lambda r:(r['b'],-r['d']));pickle.dump(R,open(O+'walls.pkl','wb'))
    print('walls',len(R),'verts',sum(len(r['v']) for r in R),'Mpx',sum(r['im'].shape[0]*r['im'].shape[1] for r in R if r['im'] is not None)/1e6)
