import json,numpy as np,glob,sys
from shapely.geometry import Polygon,box,MultiPolygon
from shapely.ops import unary_union
from shapely import make_valid,STRtree,points,distance
import pickle
O='../../.ginza/out/'
def load(n):
    P=[];U=[];T=[];I=[];M=[];at=[];v=0
    for k in range(len(glob.glob(O+n+'/*.json'))):
        j=json.load(open(f'{O}{n}/{k}.json'));b=open(f'{O}{n}/{k}.bin','rb').read()
        base=len(at);at+=[dict(a,tile=k) for a in j['at']]
        for p in j['prims']:
            g=lambda q,t:np.frombuffer(b,t,q[1],q[0])
            pos=g(p['pos'],'<f4').reshape(-1,3);idx=g(p['idx'],'<u4').reshape(-1,3)
            P.append(pos);U.append(g(p['uv'],'<f4').reshape(-1,2) if p['uv'] else np.zeros((len(pos),2),'f4'))
            T.append(idx+v);I.append(g(p['id'],'<f4')[idx[:,0]].astype(int)+base);M.append(np.full(len(idx),k if p['tex'] is not None else -1));v+=len(pos)
    return np.concatenate(P).astype('f8'),np.concatenate(U),np.concatenate(T),np.concatenate(I),np.concatenate(M),at
tp,_,tt,ti,_,ta=load('tran')
fn=np.array([a['fn'] for a in ta])[ti]
# 地面の高さ：道路の頂点を 25m 升で中央値にして、なめらかに
G=25;g={}
for x,y,z in tp:
    if 37.5<y<42.5: g.setdefault((int(x//G),int(z//G)),[]).append(y)
kk=np.array([[(a+.5)*G,(b+.5)*G] for a,b in g]);kv=np.array([np.median(v) for v in g.values()])
# 高架・掘り割りを除く：全体の中央値から大きく外れる升は使わない
ok=np.abs(kv-np.median(kv))<1.6;kk=kk[ok];kv=kv[ok]
def ground(x,z):
    x=np.atleast_1d(x);z=np.atleast_1d(z);o=np.empty(len(x))
    for s in range(0,len(x),4000):
        d=(x[s:s+4000,None]-kk[None,:,0])**2+(z[s:s+4000,None]-kk[None,:,1])**2
        w=np.exp(-d/(2*22**2))+1e-9/(1+d);o[s:s+4000]=(w*kv).sum(1)/w.sum(1)
    return o
ty=tp[:,1]-ground(tp[:,0],tp[:,2])
print('ground',kv.min(),kv.max(),'elevated tris',(ty[tt].mean(1)>2).sum(),'low',(ty[tt].mean(1)<-.8).sum(),'mid',((ty[tt].mean(1)>.5)&(ty[tt].mean(1)<2)).sum())
h=ty[tt].mean(1);lo=ty[tt].min(1)
def poly(sel,b=.03):
    ps=[Polygon(tp[t][:,[0,2]]) for t in tt[sel]];ps=[p.buffer(b,join_style='mitre') for p in ps if p.area>1e-4]
    return unary_union(ps).buffer(-b,join_style='mitre')
flat=(np.abs(h)<.9)&(lo>-1.2)
road=poly(flat&((fn=='車道部')|(fn=='車道交差部')))
walk=poly(flat&(fn=='歩道部')).difference(road)
isle=poly(flat&(fn=='島')).difference(road)
low=poly((~flat)&(h<0));high=poly((~flat)&(h>0))
print({k:(v.geom_type,round(v.area),v.bounds) for k,v in dict(road=road,walk=walk,isle=isle,low=low,high=high).items()})
P,U,T,I,M,A=load('bldg')
c=P[T].mean(1);n=len(A)
cnt=np.bincount(I,minlength=n);cx=np.bincount(I,c[:,0],n)/np.maximum(cnt,1);cz=np.bincount(I,c[:,2],n)/np.maximum(cnt,1)
base=ground(cx,cz)
P[:,1]-=0;
# 頂点は建物ごとに独立していると見なして、三角形単位で下げる
V=P[T];V[:,:,1]-=base[I][:,None]
print('tris',len(T),'y',V[:,:,1].min(),V[:,:,1].max(),'untextured',(M<0).sum())
pickle.dump(dict(road=road,walk=walk,isle=isle,low=low,high=high,V=V.astype('f4'),UV=U[T],I=I,M=M,A=A,hs=(tp,tt,fn,ty)),open(O+'prep.pkl','wb'))
V.astype('<f4').tofile(O+'v.bin')
