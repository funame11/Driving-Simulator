"""交通の流れる道（県道・市道の幹線と、信号でそこへつながる道）の、交差点と道のつながりを作る"""
import collections,pickle,numpy as np
from shapely.geometry import LineString,Point
from shapely.strtree import STRtree
from osm import load
from geo import *
from area import *
# わきに連絡路がなく、立体の上だけでつながっている道は、上を走らせる（OSM の way 番号）。千住新橋の南側
DRIVEN={24059183,71984619}
def flyover(nd,wy):
    """ほかの道を、つながらずに上でまたぐ幹線の橋。走る道ではなく、頭上の物として扱う"""
    G=[(w,t,LineString([nd[i][:2] for i in ns if i in nd]),set(ns)) for w,(t,ns) in wy.items() if t.get('highway') in MAJOR|{'unclassified','residential'} and sum(i in nd for i in ns)>1];T=STRtree([g[2] for g in G]);A=AREA.buffer(40)
    return {w for w,t,l,ns in G if w not in DRIVEN and t['highway'] in MAJOR and t.get('bridge') not in(None,'no') and A.intersects(l) and any(not ns&G[j][3] and A.contains(l.intersection(G[j][2]).centroid) for j in T.query(l,'crosses'))}
MAJOR={'trunk','primary','secondary','tertiary','trunk_link','primary_link','secondary_link','tertiary_link'}
def ramps(nd,wy,fly):
    """立体交差のわきを通って、下の道とつなぐ連絡路。交差点の左折用の短い道は除く"""
    G={w:(LineString([nd[i][:2] for i in ns if i in nd]),ns) for w,(t,ns) in wy.items() if t.get('highway','') in('trunk_link','primary_link','secondary_link','tertiary_link') and sum(i in nd for i in ns)>1};A=WARD.buffer(EDGE);G={w:g for w,g in G.items() if A.contains(g[0])}
    up={w:w for w in G};at={}
    def top(w):
        while up[w]!=w:w=up[w]
        return w
    for w,(_,ns) in G.items():
        for i in ns:up[top(w)]=top(at.setdefault(i,w))
    tot=collections.Counter()
    for w,(l,_) in G.items():tot[top(w)]+=l.length
    return {w for w in G if tot[top(w)]>120 and w not in fly}
def beneath(nd,wy):
    """上を走らせる立体の下をくぐる道。同じ場所に高さは1つしか持てないので、地面の絵にだけ残す"""
    L=[LineString([nd[i][:2] for i in wy[w][1]]).buffer(1) for w in DRIVEN if w in wy];own={i for w in DRIVEN if w in wy for i in wy[w][1]}
    return {w for w,(t,ns) in wy.items() if t.get('highway') in MAJOR|{'unclassified','residential'} and w not in DRIVEN and not own&set(ns) and sum(i in nd for i in ns)>1 and any(l.intersects(LineString([nd[i][:2] for i in ns if i in nd])) for l in L)}
def clearance(nd,wy):
    """その立体が、下の道をまたぐ地点"""
    out=[]
    for w in beneath(nd,wy):
        l=LineString([nd[i][:2] for i in wy[w][1] if i in nd])
        for d in DRIVEN:
            p=l.intersection(LineString([nd[i][:2] for i in wy[d][1]]))
            if not p.is_empty:out.append((p.centroid.x,p.centroid.y))
    return out
def buried(t,l):
    """長いトンネル。橋の下を短くくぐるだけの道は、地上の道として扱う"""
    return t.get('tunnel') not in(None,'no') and l>60
def graph(R,extra=()):
    nd,wy=load();P=lambda i:nd[i][:2];inside=lambda i:i in nd and (int(P(i)[0]//TILE),int(P(i)[1]//TILE)) in T;T=set(TILES)
    adj=collections.defaultdict(dict)
    minor=collections.defaultdict(dict)
    for w,(t,ns) in wy.items():
        h=t.get('highway')
        if not h or t.get('area')=='yes':continue
        to=adj if h in MAJOR or w in extra else minor if h in('unclassified','residential','living_street') else None
        if to is None:continue
        for a,b in zip(ns,ns[1:]):
            if inside(a) and inside(b):to[a][b]=to[b][a]=t
    sig={i for i in adj if nd[i][2].get('highway')=='traffic_signals'}
    # 信号のところで交わる細い道も、次の角まで入れる
    for s in sig:
        for n,t in list(minor[s].items()):
            if n in adj[s]:continue
            a,b=s,n;d=0
            while True:
                adj[a][b]=adj[b][a]=t;d+=math.dist(P(a),P(b));nx=[k for k in minor[b] if k!=a]
                if b in sig or len(nx)!=1 or d>220 or len(adj[b])>1:break
                a,b=b,nx[0]
    # 交差点の節点 = 3本以上が集まるところ・信号・行き止まり
    key={i for i in adj if len(adj[i])!=2 or i in sig}
    E=[];seen=set()
    for s in key:
        for n in adj[s]:
            if (s,n) in seen:continue
            path=[s,n];tags=[adj[s][n]]
            while path[-1] not in key:
                q=[k for k in adj[path[-1]] if k!=path[-2]][0];tags.append(adj[path[-1]][q]);path.append(q)
            seen.add((path[0],path[1]));seen.add((path[-1],path[-2]));E.append((path,tags))
    return nd,E,sig,key
def rounded(p,r=9):
    """折れ線の角を丸める"""
    out=[p[0]]
    for a,b,c in zip(p,p[1:],p[2:]):
        a,b,c=map(np.array,(a,b,c));u=(a-b);v=(c-b);lu,lv=np.hypot(*u),np.hypot(*v)
        if lu<.01 or lv<.01:continue
        k=min(r,lu*.45,lv*.45);p0=b+u/lu*k;p1=b+v/lv*k
        for t in(0,.25,.5,.75,1):out.append(tuple((1-t)**2*p0+2*t*(1-t)*b+t*t*p1))
    out.append(p[-1]);return out
def resample(p,step):
    p=np.array(p);s=np.r_[0,np.cumsum(np.hypot(*np.diff(p,axis=0).T))];n=max(1,round(s[-1]/step));q=np.linspace(0,s[-1],n+1);return np.c_[np.interp(q,s,p[:,0]),np.interp(q,s,p[:,1])]
def widths(line,R,cap=16):
    """中心線の各点から、左右の道路の縁までの距離"""
    d=np.gradient(line,axis=0);d/=np.hypot(*d.T)[:,None];out=[]
    for p,u in zip(line,d):
        r=[]
        for s in(1,-1):
            n=np.array([u[1],-u[0]])*s;g=R.intersection(LineString([p,p+n*cap]));g=[h for h in getattr(g,'geoms',[g]) if not h.is_empty and h.geom_type=='LineString' and h.distance(Point(p))<.6]
            r.append(max((Point(p).distance(Point(h.coords[-1])) for h in g),default=0))
        out.append(r)
    return np.array(out)
if __name__=='__main__':
    F=pickle.load(open(D+'/faces.pkl','rb'));nd,E,sig,key=graph(F['R'])
    ids={k:i for i,k in enumerate(sorted(key))};print(len(E),'edges',len(sig),'signals')
    dbg=[]
    for i,(p,t) in enumerate(E):
        L=resample(rounded([nd[k][:2] for k in p]),4);w=widths(L,F['R']);ln=len(L)*4
        q=lambda a:'/'.join(f'{v:.1f}' for v in np.percentile(a,[10,50,90]))
        T=t[len(t)//2];print(i,ids[p[0]],ids[p[-1]],'S' if p[0] in sig else '-','S' if p[-1] in sig else '-',ln,'m L',q(w[:,0]),'R',q(w[:,1]),T.get('highway'),T.get('lanes'),T.get('name',''),'BR' if any(x.get('bridge') for x in t) else '','OW' if T.get('oneway')=='yes' else '',f'd{min(LINE.distance(Point(v)) for v in L[::5]):.0f}')
        dbg.append((L,w))
    pickle.dump((dbg,{ids[k]:nd[k][:2] for k in key},{ids[k] for k in sig}),open(D+'/dbg.pkl','wb'))
