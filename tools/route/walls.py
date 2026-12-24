"""PLATEAU の写真つきの建物（LOD2）を、遠くで見せる壁として区画ごとに書き出す → 列_行.wall.bin / 列_行.wall.webp
build.py のあとに動かす。写真があるのは、ほとんどが綾瀬駅のまわり"""
import sys,os,json,glob,math,struct,pickle,gzip,hashlib,urllib.parse,numpy as np,cv2,shapely,DracoPy
from concurrent.futures import ProcessPoolExecutor,ThreadPoolExecutor
from shapely.geometry import Polygon,Point
from shapely import STRtree
import plateau as pl
from geo import *
from area import AREA,TILES,TILE
from build import pack
Q=D+'/lod2';HIGH=9.0;PX=dict(wall=7.0,roof=3.0);SIZE=2048;TALL=3072
def fetch():
    os.makedirs(Q,exist_ok=True);jobs=[]
    for q in json.load(open(pl.get(pl.CAT,D+'/plateau.json')))['datasets']:
        if (q.get('ward') or q.get('city')) in pl.TOWN and q.get('type_en')=='bldg' and str(q.get('lod'))=='2' and q.get('texture') and q['format']=='3D Tiles':
            t=json.load(open(pl.get(q['url'],f"{Q}/{q['id']}.json")));o=[];pl.walk(q['url'],t['root'],o)
            jobs+=[(u,f"{Q}/{q['id']}_"+urllib.parse.urlparse(u).path.split('/',4)[-1].replace('/','_')) for u,ch,_ in o if not ch]
    with ThreadPoolExecutor(12) as ex:return sorted(f for f in ex.map(lambda j:pl.get(*j),jobs) if f)
def read(p):
    """写真のある建物ごとに [頂点 x,h,z, 写真の位置 px, 三角形] と、切り出した写真"""
    b=open(p,'rb').read();fj,fb,bj,bb=struct.unpack('<4I',b[12:28]);g=b[28+fj+fb+bj+bb:];n=struct.unpack('<I',g[12:16])[0];j=json.loads(g[20:20+n])
    if not j.get('images'):return []
    bn=g[28+n:];view=lambda v:bn[v.get('byteOffset',0):v.get('byteOffset',0)+v['byteLength']];rtc=np.array(j.get('extensions',{}).get('CESIUM_RTC',{}).get('center') or [0,0,0]);img={};out={}
    for m in j['meshes']:
        for pr in m['primitives']:
            x=pr['extensions']['KHR_draco_mesh_compression'];d=DracoPy.decode(view(j['bufferViews'][x['bufferView']]));A=x['attributes'];f=np.array(d.faces).reshape(-1,3);q=np.array(d.points).reshape(-1,3)
            k=np.array(d.get_attribute_by_unique_id(A.get('_BATCHID',A.get('_FEATURE_ID_0')))['data']).reshape(-1).round().astype(int);lo,la,h=pl.geodetic(np.c_[q[:,0],-q[:,2],q[:,1]]+rtc);X,Z=xz(lo,la);P=np.c_[X,h,Z]
            tx=j['materials'][pr['material']].get('pbrMetallicRoughness',{}).get('baseColorTexture') if 'material' in pr else None;uv=None;s=-1
            if tx:
                t=j['textures'][tx['index']];s=t.get('source',next(iter(t.get('extensions',{}).values()),{}).get('source',0))
                if s not in img:img[s]=cv2.imdecode(np.frombuffer(view(j['bufferViews'][j['images'][s]['bufferView']]),np.uint8),1)
                uv=np.array(d.get_attribute_by_unique_id(A['TEXCOORD_0'])['data']).reshape(-1,2)*img[s].shape[1::-1]
            own=k[f[:,0]]
            for u in np.unique(own):out.setdefault(int(u),[]).append((P[f[own==u]],uv[f[own==u]] if tx else None,s))
    B=[]
    for u,parts in out.items():
        T=np.concatenate([p for p,_,_ in parts]);N=np.cross(T[:,1]-T[:,0],T[:,2]-T[:,0]);ar=np.linalg.norm(N,axis=1)/2;side=np.abs(N[:,1])<ar*.9;has=np.concatenate([np.full(len(p),t is not None) for p,t,_ in parts]);hi,low=T[...,1].max(),T[...,1].min()
        if hi-low<HIGH or ar[side&has].sum()<.6*ar[side].sum():continue
        c=T[...,[0,2]].reshape(-1,2).mean(0)
        if (int(c[0]//TILE),int(c[1]//TILE)) not in set(TILES):continue
        foot=shapely.unary_union([Polygon(t[:,[0,2]]).buffer(.01) for t,s,a in zip(T,side,ar) if not s and a>.05])
        ch=[];bare=[]
        def plain(t):
            # 写真のない面は、同じ向きどうしをまとめて、あとで壁の色に塗る
            n=np.cross(t[:,1]-t[:,0],t[:,2]-t[:,0]);l=np.linalg.norm(n,axis=1);ok=l>.02;bare.append((t[ok],n[ok]/l[ok,None]))
        for P,U,s in parts:
            if U is None:plain(P);continue
            n=np.cross(P[:,1]-P[:,0],P[:,2]-P[:,0]);a=np.linalg.norm(n,axis=1)/2;e1,e2=U[:,1]-U[:,0],U[:,2]-U[:,0];ua=np.abs(e1[:,0]*e2[:,1]-e1[:,1]*e2[:,0])/2
            par=list(range(len(P)))
            def find(i):
                while par[i]!=i:par[i]=par[par[i]];i=par[i]
                return i
            seen={}
            for i,t in enumerate(np.round(U).astype(int)):
                for v in map(tuple,t):par[find(i)]=find(seen.setdefault(v,i))
            r=np.array([find(i) for i in range(len(P))])
            for i in np.unique(r):
                w=r==i
                if a[w].sum()<.4 or ua[w].sum()<4:plain(P[w]);continue
                nn=n[w].sum(0);nn/=max(1e-9,np.linalg.norm(nn))
                if nn[1]<-.5:continue
                roof=nn[1]>.45;K=min(1,PX['roof' if roof else 'wall']/math.sqrt(ua[w].sum()/a[w].sum()));lo_=np.floor(U[w].reshape(-1,2).min(0)).astype(int);hi_=np.ceil(U[w].reshape(-1,2).max(0)).astype(int)+1;I=img[s];lo_=np.maximum(lo_,0);im=I[lo_[1]:hi_[1],lo_[0]:hi_[0]]
                if min(im.shape[:2])<2:plain(P[w]);continue
                # 面の外側の黒いところや白い縁がにじまないように、内側の色を外へ広げる
                mk=np.zeros(im.shape[:2],np.uint8)
                for t in U[w]:cv2.fillConvexPoly(mk,np.round((t-lo_)*16).astype(np.int32),1,shift=4)
                mk&=(im.max(-1)>6);er=cv2.erode(mk,np.ones((3,3),np.uint8),iterations=max(1,round(.6/K)),borderValue=0);mk=er if er.any() else mk
                if not mk.any():plain(P[w]);continue
                size=(max(2,math.ceil(im.shape[1]*K)),max(2,math.ceil(im.shape[0]*K)));_,lab=cv2.distanceTransformWithLabels(1-mk,cv2.DIST_L2,5,labelType=cv2.DIST_LABEL_PIXEL);ys,xs=np.nonzero(mk);look=np.zeros(lab.max()+1,int);look[lab[ys,xs]]=np.arange(len(ys));z=look[lab];im=im[ys[z],xs[z]]
                ch.append([P[w].reshape(-1,3),(U[w].reshape(-1,2)-lo_)/[im.shape[1],im.shape[0]],cv2.resize(im,size,interpolation=cv2.INTER_AREA),cv2.resize(mk,size,interpolation=cv2.INTER_AREA)>0,float(a[w].sum()),bool(roof),nn])
        if not any(not c[5] for c in ch):continue     # 屋根にしか写真がない
        if bare:
            t,n=map(np.concatenate,zip(*bare));k=np.round(n*20)
            for q in np.unique(k,axis=0) if len(k) else []:
                w=(k==q).all(1)
                if q[1]>-10:ch.append([t[w].reshape(-1,3),np.full((w.sum()*3,2),.5),None,None,0.,bool(q[1]>9),n[w].mean(0)])
        if ch:B.append(dict(foot=foot,low=low,high=hi,charts=ch))
    return B
lum=lambda v:v@np.array([.1,.6,.3],np.float32)
def light(A):
    """日かげで暗く青く写った面を、同じ建物の日なたの面にそろえる。壁の色も決める"""
    B=dict(charts=[c for c in A['charts'] if c[2] is not None]);W=[c for c in B['charts'] if not c[5]];tone={}
    for c in B['charts']:
        # もやを取ってから、窓より明るい側の色を面の色とする
        c[2]=(c[2].astype(np.float32)-[14,14,12])*[1.05,1.07,1.09];q=c[2][c[3]] if c[3].sum()>8 else c[2].reshape(-1,3);l=lum(q);tone[id(c)]=np.maximum(q[(l>=np.percentile(l,50))&(l<=np.percentile(l,90))].mean(0),8)
    big=[c for c in W if c[4]>=.12*max(q[4] for q in W)];sun=tone[id(max(big,key=lambda c:lum(tone[id(c)])))];m=float(lum(sun));want=sun*max(1.,(78+.55*m)/m)      # どの面も日かげの建物は、少し明るく見つもる
    for c in B['charts']:
        v=c[2]
        if not c[5]:
            t=tone[id(c)];g=np.clip((want/t)**.88,.6,5);v=v*g;y=lum(v)[...,None];v=v+(y*want/lum(want)-v)*np.clip((g.mean()-1)*.4,.15,.7)     # 大きく明るくした面は、色むらが目立つので壁の色に寄せる
            v=v+(v-cv2.GaussianBlur(v,(0,0),1.6))*.7        # 窓の輪かくを少しはっきりさせる
        l=lum(v)[...,None];v=l+(v-l)*1.08;hot=np.maximum(lum(v)[...,None]-190,0);v-=hot*.6;c[2]=np.uint8(np.clip(v,14,236))
    for c in A['charts']:
        if c[2] is None:c[2]=np.full((4,4,3),np.clip(want*(.9 if c[5] else .86),20,225),np.uint8)       # 窓のある面と、平均の明るさをそろえる
    return np.clip(want[::-1],50,232)
def atlas(C):
    """写真を高い順に並べて、1枚にまとめる"""
    for K in(1,.85,.7,.6,.5,.4):
        im=[cv2.resize(c[2],(max(2,round(c[2].shape[1]*K)),max(2,round(c[2].shape[0]*K))),interpolation=cv2.INTER_AREA) if K<1 else c[2] for c in C];o=sorted(range(len(C)),key=lambda i:-im[i].shape[0]);x=y=h=0;at=[None]*len(C);ok=True
        for i in o:
            H,W=im[i].shape[0]+4,im[i].shape[1]+4
            if W>SIZE:ok=False;break
            if x+W>SIZE:x=0;y+=h;h=0
            at[i]=(x+2,y+2);x+=W;h=max(h,H)
        if ok and y+h<=TALL:break
    else:raise SystemExit('写真が1枚に入りきらない')
    H=next(n for n in(256,512,1024,1536,2048,3072) if n>=y+h);A=np.zeros((H,SIZE,3),np.uint8)
    for i,(x,y) in enumerate(at):A[y-2:y+im[i].shape[0]+2,x-2:x+im[i].shape[1]+2]=cv2.copyMakeBorder(im[i],2,2,2,2,cv2.BORDER_REPLICATE)
    return A,[((x,y),im[i].shape[1::-1]) for i,(x,y) in enumerate(at)],K
def tile(a):
    ij,L=a;ox,oz=ij[0]*TILE,ij[1]*TILE;paint=[light(b) for _,b in L];C=[c for _,b in L for c in b['charts']];A,at,K=atlas(C);P=[];U=[];I=[];N=[];own=[];nv=[];q=0;k=0
    for (n,b),col in zip(L,paint):
        m=0
        for P0,U0,*r in b['charts']:
            (x,y),(w,h)=at[k];k+=1;uv=(np.clip(U0,0,1)*[w,h]+[x,y])/[SIZE,A.shape[0]];row=np.c_[np.round((P0-[ox,b['low'],oz])*100),np.round(uv*65535)];v,i=np.unique(row,axis=0,return_inverse=True);P.append(v[:,:3]);U.append(v[:,3:]);N.append(np.tile(np.round(r[4]*127),(len(v),1)));I.append(i.reshape(-1)+q);q+=len(v);m+=len(v)
        own.append(n);nv.append(m)
    assert q<65536 and max(np.abs(np.concatenate(P)).max(),0)<32767
    b=pack(dict(P=np.int16(np.concatenate(P)).ravel(),U=np.uint16(np.concatenate(U)).ravel(),N=np.int8(np.concatenate(N)).ravel(),I=np.uint16(np.concatenate(I)),own=np.int16(own),count=np.int16(nv),paint=np.uint8(np.round(paint)).ravel()),{});w=cv2.imencode('.webp',A,[cv2.IMWRITE_WEBP_QUALITY,74])[1].tobytes();return ij,b,w,(len(L),q,A.shape[0],K)
if __name__=='__main__':
    out=sys.argv[1]
    with ProcessPoolExecutor(4) as ex:
        fs=fetch();B=[b for r in ex.map(read,fs) for b in r];S=pickle.load(open(D+'/state.pkl','rb'));T={}
        for b in S['B']:T.setdefault((int(b['x']//TILE),int(b['z']//TILE)),[]).append(b)
        G=[(ij,n,b['g']) for ij in TILES for n,b in enumerate(T.get(ij,[]))];t=STRtree([g for *_,g in G]);part={};by={}
        # 写真のほうが細かく分かれていることがあるので、いちばん重なる建物に集める
        for b in B:
            a,i=max(((G[i][2].intersection(b['foot']).area,i) for i in t.query(b['foot'],'intersects')),default=(0,0))
            if a>.5*b['foot'].area:part.setdefault(i,[]).append(b)
        for i,q in sorted(part.items()):
            ij,n,g=G[i];foot=shapely.unary_union([b['foot'] for b in q]);a=g.intersection(foot).area
            # 写真が足りず、遠くで一部が消えてしまう建物は、描いた壁のままにする
            if a<.8*g.area or a<.5*foot.area:continue
            for b in q:
                for c in b['charts']:c[0]=c[0]-[0,b['low'],0]
            by.setdefault(ij,[]).append((n,dict(low=0,charts=[c for b in q for c in b['charts']])))
        print('写真つき',len(B),'対応',sum(map(len,by.values())))
        for f in glob.glob(out+'/*.wall.*'):os.remove(f)
        ix=json.loads(gzip.decompress(open(out+'/index.bin','rb').read()));ver=hashlib.sha1(ix['v'].split('-')[0].encode());sz=[0,0]
        for (i,j),b,w,inf in ex.map(tile,by.items()):
            open(f'{out}/{i}_{j}.wall.bin','wb').write(b);open(f'{out}/{i}_{j}.wall.webp','wb').write(w);ver.update(b);ver.update(w);sz[0]+=len(b);sz[1]+=len(w);print((i,j),*inf,len(b)//1000,len(w)//1000,'kB')
    ix['walls']=[list(k) for k in by];ix['v']=ix['v'].split('-')[0]+'-'+ver.hexdigest()[:4];open(out+'/index.bin','wb').write(gzip.compress(json.dumps(ix,ensure_ascii=False,separators=(',',':')).encode(),9,mtime=0));print(sz)
