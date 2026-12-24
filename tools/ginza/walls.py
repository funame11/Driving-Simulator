import pickle,numpy as np,cv2,sys,json,glob
from multiprocessing import Pool
from shapely.geometry import Polygon,box,MultiPolygon,Point,LineString
from shapely.ops import unary_union
import mapbox_earcut as earcut
O='../../.ginza/out/';d=pickle.load(open(O+'prep.pkl','rb'))
V,UV,I,M=d['V'].astype('f8'),d['UV'].astype('f8'),d['I'],d['M'];N=len(V)
best=np.min([np.fromfile(f'{O}best{k}','<f4') for k in range(4)],0);cnt=np.sum([np.fromfile(f'{O}cnt{k}','<u4') for k in range(4)],0)
e1=V[:,1]-V[:,0];e2=V[:,2]-V[:,0];n=np.cross(e1,e2);ar=np.linalg.norm(n,axis=1)/2;ok=ar>1e-5;n=n/np.maximum(2*ar,1e-9)[:,None]
road=d['road']
tileOf=np.zeros(len(d['A']),int)
for i,a in enumerate(d['A']):tileOf[i]=a['tile']
SC=float(sys.argv[1]) if len(sys.argv)>1 else 1.0
near=(n[:,1]>.7)&ok&(np.abs(V.mean(1)[:,[0,2]]).max(1)<330)&(V[:,:,1].min(1)>2)
def polys(g):
    if g.is_empty:return []
    return [p for p in (g.geoms if hasattr(g,'geoms') else [g]) if p.geom_type=='Polygon']
def job(t):
    bl=[b for b in np.unique(I[(cnt>0)|near]) if tileOf[b]==t]
    if not bl:return []
    im=None
    try:
        im=cv2.imread(f'{O}bldg/{t}_0.webp',cv2.IMREAD_COLOR)
    except Exception:pass
    H,W=im.shape[:2];out=[]
    order=np.argsort(I,kind='stable');starts=np.searchsorted(I[order],np.arange(len(tileOf)+1))
    for b in bl:
        ix=order[starts[b]:starts[b+1]];ix=ix[ok[ix]]
        used=np.zeros(len(ix),bool)
        seq=np.argsort(-ar[ix])
        nn=n[ix];cc=V[ix].mean(1)
        for s in seq:
            if used[s]:continue
            m=(~used)&(nn@nn[s]>.9985)&(np.abs((cc-cc[s])@nn[s])<.12);m[s]=True;used|=m
            g=ix[m]
            c=cnt[g].sum()
            nrm=nn[s];bd=best[g].min()
            # 道から見えない面は捨てる。ただし屋根は、真上からの画面のために粗く残す
            roof=c<4 and nrm[1]>.7 and near[g].any() and ar[g].sum()>14
            if c<4 and not roof:continue
            if roof:bd=400.
            if nrm[1]<-.7:continue
            if abs(nrm[1])>.7:ua=np.array([1.,0,0]);va=np.array([0,0,-1.])
            else:
                ua=np.array([nrm[2],0,-nrm[0]]);ua/=np.linalg.norm(ua);va=np.cross(nrm,ua);va/=np.linalg.norm(va)
            flat=abs(nrm[1])>.7
            o=cc[s];Q=V[g]-o;u=Q@ua;v=Q@va
            pp=[Polygon(np.c_[u[k],v[k]]) for k in range(len(g))]
            G=unary_union([p.buffer(.015,join_style='mitre') for p in pp if p.area>1e-4])
            if not flat and va[1]>.9:G=G.intersection(box(-1e4,-.35-o[1],1e4,1e4))
            # 道をまたぐ建物は地面まで壁が下りているので、車の通る高さをくり抜く
            if not flat and G.bounds and G.bounds[1]+o[1]<1.5:
                a0,b0=G.bounds[0],G.bounds[2];pa=o+ua*a0;pb=o+ua*b0;X=LineString([pa[[0,2]],pb[[0,2]]]).intersection(road)
                for l in (X.geoms if hasattr(X,'geoms') else [X]):
                    if l.geom_type!='LineString' or l.length<3.5 or max(map(abs,l.centroid.coords[0]))>330:continue
                    mp=np.array(l.centroid.coords[0]);nh=nrm[[0,2]]/np.linalg.norm(nrm[[0,2]])
                    if not all(road.contains(Point(*(mp+nh*k))) for k in (-4,4)):continue # 道に沿って並ぶだけの壁
                    e=[(np.array(c)-o[[0,2]])@ua[[0,2]] for c in l.coords];print('cut',int(b),np.round(l.coords[0],1),np.round(l.coords[-1],1),'top',round(float(G.bounds[3]+o[1]),1),flush=True)
                    # 渡り廊下のような短いものは、歩道の上もあける
                    if b0-a0<25:e=[a0,b0]
                    G=G.difference(box(min(e)-.3,-1e4,max(e)+.3,4.7-o[1]))
            G=G.simplify(.5 if roof else .06)
            tex=M[g]>=0;aff=None
            if tex.sum()*2>=len(g):
                gt=g[tex];a=np.c_[u[tex].ravel(),v[tex].ravel(),np.ones(tex.sum()*3)];r=UV[gt].reshape(-1,2)*[W,H]
                if len(a)>=3:
                    aff,_,rk,_=np.linalg.lstsq(a,r,rcond=None);res=np.abs(a@aff-r).max()
                    if rk<3:aff=None
            for P in polys(G):
                if P.area<(12 if roof else .12):continue
                ring=[np.array(P.exterior.coords)[:-1]]+[np.array(h.coords)[:-1] for h in P.interiors if Polygon(h).area>.05]
                vs=np.concatenate(ring);tr=earcut.triangulate_float64(vs,np.cumsum([len(r) for r in ring]).astype('u4')).reshape(-1,3)
                if len(tr)==0:continue
                # 表から見て反時計回りに
                a0,b0,c0=vs[tr[:,0]],vs[tr[:,1]],vs[tr[:,2]];sg=(b0[:,0]-a0[:,0])*(c0[:,1]-a0[:,1])-(b0[:,1]-a0[:,1])*(c0[:,0]-a0[:,0]);tr[sg<0]=tr[sg<0][:,[0,2,1]]
                lo=vs.min(0);hi=vs.max(0);sz=hi-lo
                w3=o+vs[:,:1]*ua+vs[:,1:]*va
                rec=dict(b=int(b),n=nrm,v=w3,t=tr,d=float(bd),im=None,q=(vs-lo)/np.maximum(sz,1e-6),flat=bool(flat),col=None)
                if aff is not None:
                    src=np.sqrt(abs(np.linalg.det(aff[:2])))
                    den=min(max(170/max(bd,1),1.0),8.5 if not flat else 2.5)*SC;den=min(1.6 if roof else den,src*1.0)
                    pw=int(min(2040,max(4,np.ceil(sz[0]*den)+4)));ph=int(min(2040,max(4,np.ceil(sz[1]*den)+4)))
                    kx=(pw-4)/max(sz[0],1e-6) if pw>4 else 1;ky=(ph-4)/max(sz[1],1e-6) if ph>4 else 1
                    # 行き先の画素 (x,y) -> 面の座標 -> 元の絵
                    if res<2.5:
                        A=np.zeros((2,3));A[:,0]=aff[0]/kx;A[:,1]=-aff[1]/ky
                        A[:,2]=aff[2]+aff[0]*(lo[0]-1.5/kx)+aff[1]*(hi[1]+1.5/ky)-.0
                        f=src/((kx+ky)/2)
                        if f>1.6:
                            k=int(np.ceil(f));B=A.copy();B[:,:2]/=k
                            t2=cv2.warpAffine(im,B,(pw*k,ph*k),flags=cv2.INTER_LINEAR|cv2.WARP_INVERSE_MAP,borderMode=cv2.BORDER_REPLICATE) if pw*k<8000 and ph*k<8000 else None
                            t2=cv2.resize(t2,(pw,ph),interpolation=cv2.INTER_AREA) if t2 is not None else cv2.warpAffine(im,A,(pw,ph),flags=cv2.INTER_LINEAR|cv2.WARP_INVERSE_MAP)
                        else:t2=cv2.warpAffine(im,A,(pw,ph),flags=cv2.INTER_CUBIC|cv2.WARP_INVERSE_MAP,borderMode=cv2.BORDER_REPLICATE)
                    else:
                        t2=np.zeros((ph,pw,3),'u1');mk=np.zeros((ph,pw),'u1')
                        for k in np.where(tex)[0]:
                            D=np.c_[(u[k]-lo[0])*kx+2,(hi[1]-v[k])*ky+2].astype('f4');S=(UV[g[k]]*[W,H]).astype('f4')
                            x0,y0=np.maximum(np.floor(D.min(0)).astype(int)-1,0);x1,y1=np.minimum(np.ceil(D.max(0)).astype(int)+2,[pw,ph])
                            if x1<=x0 or y1<=y0:continue
                            sx,sy=np.maximum(np.floor(S.min(0)).astype(int)-2,0);ex,ey=np.ceil(S.max(0)).astype(int)+3
                            if abs(np.cross(np.r_[S[1]-S[0],0],np.r_[S[2]-S[0],0])[2])<1e-3:continue
                            X=cv2.getAffineTransform(S-[sx,sy],D-np.float32([x0,y0])) if False else cv2.getAffineTransform((S-np.float32([sx,sy])).astype('f4'),(D-np.float32([x0,y0])).astype('f4'))
                            sub=im[sy:ey,sx:ex]
                            if sub.size==0:continue
                            pt=cv2.warpAffine(sub,X,(x1-x0,y1-y0),flags=cv2.INTER_AREA if False else cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE)
                            mm=np.zeros((y1-y0,x1-x0),'u1');cv2.fillConvexPoly(mm,np.round(D-[x0,y0]).astype('i4'),1);mm=cv2.dilate(mm,np.ones((3,3),'u1'))>0
                            fresh=mm&((mk[y0:y1,x0:x1]==0)|(cv2.erode(mm.astype('u1'),np.ones((3,3),'u1'))>0))
                            t2[y0:y1,x0:x1][fresh]=pt[fresh];mk[y0:y1,x0:x1][fresh]=1
                    # 面の外は平均色で埋める（圧縮しやすくする）
                    ms=np.zeros((ph,pw),'u1');cv2.fillPoly(ms,[np.round(np.c_[(r[:,0]-lo[0])*kx+1.5,(hi[1]-r[:,1])*ky+1.5]).astype('i4') for r in ring],1);ms=cv2.dilate(ms,np.ones((5,5),'u1'))>0
                    if ms.any():t2[~ms]=t2[ms].mean(0)
                    rec['im']=t2;rec['k']=(kx*sz[0],ky*sz[1])
                out.append(rec)
    return out
if __name__=='__main__':
    with Pool(4) as p:R=[r for x in p.imap_unordered(job,range(len(glob.glob(O+'bldg/*.json'))),1) for r in x]
    R.sort(key=lambda r:(r["b"],-r["d"]))
    pickle.dump(R,open(O+'walls_full.pkl','wb'))
    print('walls',len(R),'verts',sum(len(r['v']) for r in R),'tris',sum(len(r['t']) for r in R),'Mpx',sum(r['im'].shape[0]*r['im'].shape[1] for r in R if r['im'] is not None)/1e6,'untex',sum(r['im'] is None for r in R),'bldgs',len({r['b'] for r in R}))
