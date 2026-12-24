"""標高から、道路のなめらかな勾配と、まわりの地面の高さを作る（2 m ごとの升目）"""
import cv2,numpy as np,os
from scipy.sparse import coo_matrix
from scipy.sparse.linalg import spsolve
from shapely.geometry import LineString,Polygon,box
from geo import *
from area import *
STEP=2;PAD=40
def rings(im,geom,X0,Z0,k,v):
    """geom の面を im に塗る。k は 1 m あたりの升目"""
    for P in getattr(geom,'geoms',[geom]):
        if P.geom_type!='Polygon' or P.is_empty:continue
        cv2.fillPoly(im,[np.int32(np.round((np.array(r.coords)-[X0,Z0])*k*16)) for r in [P.exterior,*P.interiors]],v,cv2.LINE_8,4)
    return im
class Dem:
    def __init__(s):s.c={}
    def tile(s,n,z,x,y):
        k=(n,x,y)
        if k not in s.c:
            p=f'{D}/dem/{n}_{x}_{y}.png';h=np.full((256,256),np.nan,np.float32)
            if os.path.exists(p) and os.path.getsize(p):
                a=cv2.imread(p).astype(np.int64);v=a[...,2]*65536+a[...,1]*256+a[...,0];h=np.where(v<2**23,v,v-2**24)*.01;h[v==2**23]=np.nan
            s.c[k]=h.astype(np.float32)
        return s.c[k]
    def layer(s,n,z,X,Z):
        lon=LON0+X/KE;lat=np.radians(LAT0-Z/KN);N=2**z;U=(lon+180)/360*N*256-.5;V=(1-np.arcsinh(np.tan(lat))/np.pi)/2*N*256-.5
        a0,b0=int(U.min()//256),int(V.min()//256);a1,b1=int((U.max()+1)//256),int((V.max()+1)//256)
        M=np.vstack([np.hstack([s.tile(n,z,a,b) for a in range(a0,a1+1)]) for b in range(b0,b1+1)]);ok=~np.isnan(M);f=lambda m:cv2.remap(m.astype(np.float32),(U-a0*256).astype(np.float32),(V-b0*256).astype(np.float32),cv2.INTER_LINEAR)
        w=f(ok);return np.where(w>.35,f(np.nan_to_num(M))/np.maximum(w,.01),np.nan)
    def at(s,X,Z):
        h=s.layer('dem5a_png',15,X,Z)
        if np.isnan(h).any():h=np.where(np.isnan(h),s.layer('dem5b_png',15,X,Z),h)
        return h
def fill(h):
    """欠けたところを、まわりの高さでなめらかにうめる"""
    ok=~np.isnan(h);v=np.nan_to_num(h).astype(np.float32);w=ok.astype(np.float32);out=v.copy();todo=~ok
    for s in(2,5,12,30,80):
        a=cv2.GaussianBlur(v*w,(0,0),s);b=cv2.GaussianBlur(w,(0,0),s);g=todo&(b>.02);out[g]=(a/np.maximum(b,1e-6))[g];todo&=~g
    return out
def heights(E,nodes,R,CL,W,bridges):
    X0=TILES[0][0]*TILE-PAD;Z0=min(j for _,j in TILES)*TILE-PAD;X1=(max(i for i,_ in TILES)+1)*TILE+PAD;Z1=(max(j for _,j in TILES)+1)*TILE+PAD
    X,Z=np.meshgrid(np.arange(X0,X1+1,STEP,np.float32),np.arange(Z0,Z1+1,STEP,np.float32));raw=np.float32(Dem().at(X.astype(float),Z.astype(float)));T=fill(raw);print('dem nan',np.isnan(raw).mean().round(3),T.min(),T.max(),T.shape)
    T=cv2.GaussianBlur(T,(0,0),1.1);k=1/STEP
    look=lambda P:cv2.remap(T,((P[:,0]-X0)*k).astype(np.float32)[None],((P[:,1]-Z0)*k).astype(np.float32)[None],cv2.INTER_LINEAR)[0]
    # 細い道は、道に沿ってならす
    M=rings(np.zeros(T.shape,np.uint8),R,X0,Z0,k,1).astype(np.float32);a=cv2.GaussianBlur(T*M,(0,0),3)/np.maximum(cv2.GaussianBlur(M,(0,0),3),.01);f=np.clip(cv2.GaussianBlur(M,(0,0),1)*1.6,0,1);T=T*(1-f)+a*f
    # 幹線の勾配：標高に合わせながら、急な折れをなくす
    base=[];n=len(nodes)
    for e in E:base.append(n);n+=len(e['C'])
    soft=np.ones(n)
    def solve():
        r,c,v,b=[],[],[],[];q=0
        def eq(cs,vs,y,w):
            nonlocal q
            for i,x in zip(cs,vs):r.append(q);c.append(i);v.append(x*w)
            b.append(y*w);q+=1
        for e,o in zip(E,base):
            h=look(e['C']);m=len(h);s=e['s']
            for i in range(m):
                on=any(p-5<s[i]<t+5 for p,t in e['bridge'])
                if not on:eq([o+i],[1],h[i],soft[o+i])
                if 0<i<m-1:eq([o+i-1,o+i,o+i+1],[1,-2,1],0,5.0)
            eq([o,e['a']],[1,-1],0,30);eq([o+m-1,e['b']],[1,-1],0,30)
            # 交差点の中は、ほぼ平らにする
            for i in range(1,m-1):
                if s[i]<13:eq([o+i,e['a']],[1,-1],0,2.5)
                if s[-1]-s[i]<13:eq([o+i,e['b']],[1,-1],0,2.5)
            eq([o,o+1],[1,-1],0,1.5);eq([o+m-1,o+m-2],[1,-1],0,1.5)
        A=coo_matrix((v,(r,c)),(q,n)).tocsc();h=spsolve(A.T@A,A.T@np.array(b))
        return h
    for turn in range(6):
        h=solve();over=0
        # 勾配がきつすぎるところは、まわりの標高に合わせる力を弱めて、なだらかにする
        for e,o in zip(E,base):
            m=len(e['C']);s_=e['s'];bad=np.where(np.abs(np.diff(h[o:o+m])/np.diff(s_))>.088)[0];over+=len(bad)
            for i in bad:soft[o:o+m][np.abs(s_-s_[i])<36]*=.45
        if not over:break
    print('steep',turn,over);g=[]
    for e,o in zip(E,base):e['h']=h[o:o+len(e['C'])];g.append(np.abs(np.diff(e['h'])/np.diff(e['s'])).max())
    for i,N in enumerate(nodes):N['h']=h[i]
    print('grade max',np.round(np.max(g)*100,1),'%')
    G=T.copy()
    # 水面
    wl=[]
    for P in W:
        x0,z0,x1,z1=P.buffer(8).bounds;i0,j0=max(0,int((x0-X0)*k)),max(0,int((z0-Z0)*k));i1,j1=min(T.shape[1],int((x1-X0)*k)+2),min(T.shape[0],int((z1-Z0)*k)+2)
        if i1-i0<3 or j1-j0<3:wl.append(None);continue
        m=rings(np.zeros((j1-j0,i1-i0),np.uint8),P,X0+i0*STEP,Z0+j0*STEP,k,1);rr=raw[j0:j1,i0:i1];inn=rr[(cv2.erode(m,np.ones((3,3),np.uint8))>0)&~np.isnan(rr)];ring=T[j0:j1,i0:i1][(cv2.dilate(m,np.ones((5,5),np.uint8))>0)&(m==0)]
        if not len(ring):wl.append(None);continue
        lv=float(np.median(inn)) if len(inn)>12 else float(np.percentile(ring,8)-.25);lv=min(lv,float(np.percentile(ring,20)));wl.append(lv)
        d=cv2.distanceTransform(m,cv2.DIST_L2,3)*STEP;g=G[j0:j1,i0:i1];g[m>0]=np.minimum(g,lv-.15-np.minimum(1.6,d*.4))[m>0]
        rim=(cv2.dilate(m,np.ones((3,3),np.uint8))>0)&(m==0);g[rim]=np.maximum(g[rim],lv+.12)
    def burn(H,strips):
        top=np.zeros(H.shape,np.float32);sw=np.zeros(H.shape,np.float32);sh=np.zeros(H.shape,np.float32)
        for C,hh,half,blend,skip in strips:
            r_=half.max()+blend+4;x0,z0=C.min(0)-r_;x1,z1=C.max(0)+r_;i0,j0=max(0,int((x0-X0)*k)),max(0,int((z0-Z0)*k));i1,j1=min(H.shape[1],int((x1-X0)*k)+2),min(H.shape[0],int((z1-Z0)*k)+2)
            if i1<=i0 or j1<=j0:continue
            best=np.full((j1-j0,i1-i0),1e9,np.float32);bh=np.zeros_like(best);be=np.full_like(best,1e9)
            for n in range(len(C)-1):
                if skip[n]:continue
                p,q=C[n],C[n+1];u=q-p;l2=u@u
                if l2<1e-6:continue
                a0,b0=np.minimum(p,q)-r_;a1,b1=np.maximum(p,q)+r_;ia,ja=max(i0,int((a0-X0)*k)),max(j0,int((b0-Z0)*k));ib,jb=min(i1,int((a1-X0)*k)+2),min(j1,int((b1-Z0)*k)+2)
                if ib<=ia or jb<=ja:continue
                xs=X[ja:jb,ia:ib]-p[0];zs=Z[ja:jb,ia:ib]-p[1];t=np.clip((xs*u[0]+zs*u[1])/l2,0,1);d=np.hypot(xs-u[0]*t,zs-u[1]*t);sl=(slice(ja-j0,jb-j0),slice(ia-i0,ib-i0));m=d<best[sl]
                best[sl][m]=d[m];bh[sl][m]=(hh[n]+(hh[n+1]-hh[n])*t)[m];be[sl][m]=(d-(half[n]+(half[n+1]-half[n])*t))[m]
            t=np.clip((be-1)/blend,0,1);w=1-t*t*(3-2*t);sl=(slice(j0,j1),slice(i0,i1));p=w**6;sw[sl]+=p;sh[sl]+=p*bh;top[sl]=np.maximum(top[sl],w)
        return np.where(top>0,H*(1-top)+sh/np.maximum(sw,1e-9)*top,H)
    def strips(bridge):
        for e in E:
            s=e['s'];on=np.array([any(p<(s[i]+s[i+1])/2<t for p,t in e['bridge']) for i in range(len(s)-1)])
            yield e['C']-e['n']*0,e['h'],np.maximum(np.maximum(e['W'].sum(1)/2+np.abs(e['off'])*.3,3),e['car']/2+1),6.0,(on if not bridge else np.zeros(len(on),bool))
    small=[]
    for P,w in bridges:
        L=LineString(P);c=np.array([L.interpolate(d).coords[0] for d in np.linspace(0,L.length,max(2,int(L.length/4)+1))]);u=c[1]-c[0];u/=np.hypot(*u);v=c[-1]-c[-2];v/=np.hypot(*v)
        ends=np.array([c[0]-u*6,c[-1]+v*6]);t=cv2.remap(T.astype(np.float32),((ends[:,0]-X0)*k).astype(np.float32)[None],((ends[:,1]-Z0)*k).astype(np.float32)[None],cv2.INTER_LINEAR)[0]
        c=np.r_[[ends[0]],c,[ends[1]]];small.append((c,np.linspace(t[0],t[1],len(c)),np.full(len(c),w/2),2.0,np.zeros(len(c)-1,bool)))
    H=burn(G,list(strips(True))+small)
    # 水路の上に少しだけ出た車道は、まわりの車道の高さにそろえる
    wet=np.zeros(T.shape,np.uint8)
    for P in W:rings(wet,P,X0,Z0,k,1)
    wet=cv2.dilate(wet,np.ones((3,3),np.uint8))
    for e in E:rings(wet,LineString(e['C']).buffer(float(e['car'].max())/2+.8),X0,Z0,k,0)      # 幹線の高さは決まっているので、そのまま
    ok=((M>0)&(wet==0)).astype(np.float32);a=cv2.GaussianBlur(H*ok,(0,0),2.2)/np.maximum(cv2.GaussianBlur(ok,(0,0),2.2),1e-4);low=(M>0)&(wet>0)&(H<a-.12)&(cv2.GaussianBlur(ok,(0,0),2.2)>.02);H[low]=a[low];print('raise',int(low.sum()))
    G=burn(G,list(strips(False)))
    return dict(X0=X0,Z0=Z0,H=H,G=G,wl=wl)
