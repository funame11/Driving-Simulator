# 壁の写真を整える：手前の建物や木が写り込んだところを、同じ壁の見えている階の繰り返しで埋める
import pickle,numpy as np,cv2,sys,time
from multiprocessing import Pool
from embreex import rtcore_scene as rs
from embreex.mesh_construction import TriangleMesh
O='../../.ginza/out/'
KEEP={863,1571} # 写真が足もとまできれいな目印の建物（和光・三越）は、そのまま使う
S=6. # 整えるときの細かさ [画素/m]
R=pickle.load(open(O+'walls_full.pkl','rb'))
def wh(r):
    h=np.ptp(r['v'][:,1]);w=np.hypot(np.ptp(r['v'][:,0]),np.ptp(r['v'][:,2]));return w,h
def near(r):return r['im'] is not None and not r['flat'] and r['d']<60 and abs(r['n'][1])<.2 and min(wh(r))>1.2 and np.prod(wh(r))>6
def period(g,vis):
    """見えているところだけを使って、階の高さ [画素] を求める"""
    H=g.shape[0];e=cv2.Sobel(g,cv2.CV_32F,0,1,ksize=3);e-=e.mean(1,keepdims=True)*0;e*=vis;best=(0,0)
    n0=(e*e).sum()
    if n0<=0:return None
    out=[]
    for L in range(int(2.7*S),int(5.2*S)+1):
        if L>H*.6:break
        a,b=e[L:],e[:-L];v=vis[L:]*vis[:-L]
        if v.sum()<60:continue
        c=(a*b*v).sum()/np.sqrt(((a*a*v).sum()+1)*((b*b*v).sum()+1));out.append((c,L))
    return max(out) if out else None
def lag(g,vis,L0):
    """k 階分のずれを、まわり数画素で合わせ直す"""
    e=cv2.Sobel(g,cv2.CV_32F,0,1,ksize=3)*vis;b=(-9,L0)
    for L in range(max(4,int(L0*.95)-1),int(L0*1.05)+3):
        if L>=g.shape[0]-3:break
        v=vis[L:]*vis[:-L]
        if v.sum()<40:continue
        p,q=e[L:],e[:-L];c=(p*q*v).sum()/np.sqrt(((p*p*v).sum()+1)*((q*q*v).sum()+1));b=max(b,(c,L))
    return b[1]
def fix(r,sc):
    w,h=wh(r);n=r['n'];full=r['im'][2:-2,2:-2] if min(r['im'].shape[:2])>8 else r['im']
    W,H=max(4,round(w*S)),max(4,round(h*S))
    im=cv2.resize(full,(W,H),interpolation=cv2.INTER_AREA if full.shape[0]>H else cv2.INTER_CUBIC)
    blank=float(cv2.GaussianBlur(im,(0,0),1).reshape(-1,3).std(0).mean())
    ua=np.array([n[2],0,-n[0]]);ua/=np.linalg.norm(ua);u=(r['v']-r['v'][0])@ua;top=r['v'][:,1].max()
    gw,gh=max(2,int(w)),max(2,int(h));X,Y=np.meshgrid(u.min()+(np.arange(gw)+.5)*w/gw,top-(np.arange(gh)+.5)*h/gh)
    P=r['v'][0]+X[...,None]*ua;P[...,1]=Y;P=(P+n*.3).reshape(-1,3).astype('f4')
    a0=np.arctan2(n[2],n[0]);D=[];wt=[]
    for da in(-55,-28,0,28,55):
        pass
    # 撮影した方向を壁ごとに探す：手前の建物の輪郭が、写真の中の強い線といちばん重なる向き
    gg=cv2.cvtColor(cv2.resize(im,(gw*2,gh*2),interpolation=cv2.INTER_AREA),cv2.COLOR_BGR2GRAY).astype('f4');m=cv2.magnitude(cv2.Sobel(gg,cv2.CV_32F,1,0),cv2.Sobel(gg,cv2.CV_32F,0,1));m=np.minimum(m/(np.median(m)+4),5);mm=m.mean()
    base=P.reshape(gh,gw,3);X2,Y2=np.meshgrid(u.min()+(np.arange(gw*2)+.5)*w/gw/2,top-(np.arange(gh*2)+.5)*h/gh/2);P2=r['v'][0]+X2[...,None]*ua;P2[...,1]=Y2;P2=(P2+n*.3).reshape(-1,3).astype('f4')
    A=[];vis=np.zeros(gw*gh*4)
    for da in range(-66,67,11):
        for e in(46,52,58,64,70,75):
            a=a0+np.radians(da);q=np.array([np.cos(a)*np.cos(np.radians(e)),np.sin(np.radians(e)),np.sin(a)*np.cos(np.radians(e))],'f4')
            o=(sc.run(P2,np.repeat(q[None],len(P2),0),query='OCCLUDED')!=-1);vis+=~o;o=o.reshape(gh*2,gw*2).astype('u1')
            b=cv2.morphologyEx(o,cv2.MORPH_GRADIENT,np.ones((3,3),'u1'))>0;b[:2]=b[-4:]=0;b[:,:2]=b[:,-2:]=0;k=b.sum()
            A.append((((m[b].mean()-mm)*min(1,np.sqrt(k/40)) if k>12 else 0.),o))
    vis=(vis/len(A)).reshape(gh*2,gw*2).astype('f4');sc_,occ=max(A,key=lambda t:t[0])
    if sc_>.45:vis=np.where(occ>0,0,np.where(vis>.25,1.,0)).astype('f4')
    else:vis=(vis>.72).astype('f4')
    vis=cv2.erode(vis,np.ones((9,7),'u1'),borderValue=1);Vs=cv2.resize(vis,(W,H),interpolation=cv2.INTER_LINEAR)
    yy=top-(np.arange(H)+.5)/S
    Vs[yy<5.5]=0 # 足もとは、車や木や人が重なる
    pm=np.zeros((H,W),'u1')
    for t in r['t']:cv2.fillConvexPoly(pm,np.round(np.c_[r['q'][t,0]*W,(1-r['q'][t,1])*H]).astype('i4'),1)
    Vs[cv2.erode(pm,np.ones((3,3),'u1'),borderValue=1)==0]=0
    good=(Vs>.62).astype('f4');g=cv2.cvtColor(im,cv2.COLOR_BGR2GRAY).astype('f4')
    st=dict(blank=blank,good=float(good.mean()),p=0,c=0)
    if r['b'] in KEEP:
        good=np.ones_like(good);p=period(g,good) or (0,0);return im,dict(st,good=1.,c=float(p[0]),p=p[1]/S),good
    if blank<2.2 or good.sum()<60:return im,st,good
    p=period(g,good)
    if p is None:p=(0,3.6*S)
    c,L=p;st['p']=L/S;st['c']=float(c)
    if c<.12:L=3.6*S
    # 列ごとに、すぐ上の見えている階から写す
    src=np.tile(np.arange(H)[:,None],(1,W));bad=good<.5;K=int(H/L)+1;lg=[0]+[lag(g,good,k*L) if c>=.12 and k*L<H*.8 else int(round(k*L)) for k in range(1,K+1)]
    left=bad.copy()
    for k in range(1,K+1):
        l=lg[k]
        if l>=H:break
        ok=np.zeros_like(bad);ok[l:]=left[l:]&~bad[:-l]
        rows=np.where(ok.any(1))[0]
        src[ok]=(np.arange(H)[:,None]-l+np.zeros((1,W),int))[ok];left&=~ok
        if not left.any():break
    xs=np.tile(np.arange(W)[None],(H,1))
    # 上にも見えるところのない列は、いちばん近い列から
    if left.any():
        cols=np.where(~left.any(0))[0]
        if len(cols)>=max(3,.12*W):
            for x in np.where(left.any(0))[0]:
                # 同じ壁の見えている幅を、鏡のように折り返さず横へずらして使う
                y=left[:,x];x2=cols[(x*1)%len(cols)] if False else cols[np.argmin(abs(cols-x))];sp=cols.max()-cols.min()+1
                dx=abs(x-x2);x2=x2+(-1 if x2<x else 1)*0
                m=cols.min()+((x-cols.min())%sp);m=cols[np.argmin(abs(cols-m))]
                xs[y,x]=m;src[y,x]=src[y,m]
        else:st['left']=float((left&(pm>0)).mean())
    out=im[src,xs];st['fixed']=float(bad.mean())
    # つなぎ目をならす
    seam=((np.abs(cv2.Sobel(bad.astype('f4'),cv2.CV_32F,1,0))+np.abs(cv2.Sobel(bad.astype('f4'),cv2.CV_32F,0,1)))>0).astype('f4');a=cv2.GaussianBlur(seam,(0,0),1.2)[...,None].clip(0,.7);out=(out*(1-a)+cv2.GaussianBlur(out,(0,0),1.)*a).astype('u1')
    return out,st,good
def job(k):
    V=pickle.load(open(O+'prep.pkl','rb'))['V'].astype('f4');sc=rs.EmbreeScene();TriangleMesh(sc,V)
    return [(i,*fix(R[i],sc)) for i in IDS[k::4]]
IDS=[i for i,r in enumerate(R) if near(r)]
if __name__=='__main__':
    t=time.time();print(len(IDS))
    with Pool(4) as p:X=[x for q in p.map(job,range(4)) for x in q]
    # 見えているところがほとんどない壁は、色の近いきれいな壁から借りる
    col=lambda im,g:cv2.cvtColor(np.uint8([[im[g>.5].mean(0) if (g>.5).sum()>20 else im.reshape(-1,3).mean(0)]]),cv2.COLOR_BGR2LAB)[0,0].astype(float)
    don=[(x,col(x[1],x[3])) for x in X if x[2]['good']>.6 and x[2]['c']>.3 and x[1].shape[0]>110 and x[1].shape[1]>50 and x[2]['blank']>9];print('donors',len(don))
    DC=np.array([q for _,q in don]);DB=np.array([R[x[0]]['b'] for x,_ in don]);DH=np.array([x[1].shape[0] for x,_ in don]);nb=0
    for n,(i,im,st,g) in enumerate(X):
        if not ('left' in st or st['good']<.05 or st['blank']<2.2) or im.shape[0]<24 or im.shape[1]<12:continue
        cs=np.abs(DC-col(im,g))@[1,1.5,1.5]-60*(DB==R[i]['b'])+40*(DH<im.shape[0]*.7)+((i*7919+np.arange(len(DC))*104729)%997)/60
        D=don[int(np.argmin(cs))][0][1];H,W=im.shape[:2];h,w=D.shape[:2];m=min(8,w//8);D=D[:,m:w-m];w=D.shape[1]
        L=int(round(max(2.7,don[int(np.argmin(cs))][0][2]['p'])*S));rows=np.arange(H)+h-H
        while (rows<h*.12).any():rows=np.where(rows<h*.12,rows+L*max(1,int(h*.5/L)),rows)
        a=np.arange(W)%(2*w);a=np.where(a>=w,2*w-1-a,a);X[n]=(i,D[rows.clip(0,h-1)][:,a],dict(st,donor=1),g);nb+=1
    print('borrowed',nb)
    pickle.dump(X,open(O+'fixed.pkl','wb'));print(time.time()-t,'Mpx',sum(x[1].shape[0]*x[1].shape[1] for x in X)/1e6)
    st=[x[2] for x in X];print('blank',sum(s['blank']<2.2 for s in st),'nogood',sum(s['good']<.05 for s in st),'per',np.mean([s['c']>.12 for s in st]),'left',sum('left' in s for s in st))
