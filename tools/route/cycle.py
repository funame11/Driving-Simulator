"""自転車の通るところ（青い帯・矢羽根）を、OpenStreetMap の cycleway から道の左右ごとに求める"""
import numpy as np
from shapely.geometry import LineString,Point
from shapely.strtree import STRtree
STEP=8
def kinds(t):
    """道の線の向きに見た [左, 右]。1 青い帯 2 矢羽根"""
    out=[0,0]
    for i,side in enumerate(('left','right')):
        v=t.get('cycleway:'+side) or t.get('cycleway:both') or t.get('cycleway');how=t.get(f'cycleway:{side}:lane') or t.get('cycleway:both:lane') or t.get('cycleway:lane')
        if v=='lane' and how not in('pictogram',):out[i]=1
        elif v in('lane','shared_lane'):out[i]=2
    return out
def cycles(E,nd,wy):
    """[道の番号, 0 左 / 1 右, 種類, はじめ, 終わり]"""
    W=[]
    for t,ns in wy.values():
        if t.get('highway','') in('','footway','path','cycleway','steps','service') or len(ns)<2 or any(i not in nd for i in ns):continue
        p=np.array([nd[i][:2] for i in ns]);W.append((LineString(p),kinds(t),t.get('oneway')=='yes'))
    tree=STRtree([w[0] for w in W]);out=[]
    for n,e in enumerate(E):
        C,s=np.asarray(e['C']),np.asarray(e['s']);got=[]
        for a in np.arange(STEP/2,e['len'],STEP):
            i=min(len(s)-2,max(0,int(np.searchsorted(s,a))-1));p=Point(C[i]+(C[i+1]-C[i])*(a-s[i])/max(1e-6,s[i+1]-s[i]));u=(C[i+1]-C[i])/max(1e-6,np.hypot(*(C[i+1]-C[i])));best=(9,[0,0])
            for j in tree.query(p,'dwithin',distance=9):
                l,k,one=W[j];d=l.distance(p);q=l.project(p);v=np.subtract(l.interpolate(min(l.length,q+2)).coords[0],l.interpolate(max(0,q-2)).coords[0]);c=float(v@u)/max(1e-6,np.hypot(*v))
                if abs(c)<.9 or d>=best[0]:continue
                f=k if c>0 else k[::-1]
                if one:f=[max(k),0] if c>0 else [0,max(k)]
                best=(d,f)
            got.append(best[1])
        for side in(0,1):
            if e['ow'] and side:continue
            a=0
            while a<len(got):
                b=a
                while b<len(got) and got[b][side]==got[a][side]:b+=1
                if got[a][side] and b-a>1:out.append([n,side,got[a][side],a*STEP,round(float(min(e['len'],b*STEP)),1)])
                a=b
    return out
