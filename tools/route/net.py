"""幹線の交差点・車線・歩道の形を決める"""
import collections,numpy as np,shapely
from shapely.geometry import LineString,Point,Polygon,MultiLineString
from shapely.ops import unary_union,linemerge
from shapely.strtree import STRtree
from osm import load
from graph import MAJOR,rounded,resample,widths
from geo import *
from shapely.ops import substring
from area import *
# 歩道が片側だけの道（OSM の way 番号: 道の向きに見て L 左 / R 右）
ONE_SIDE={120044144:'L',120049158:None}
STUB=130            # 信号から先の細い道を、どこまで車の流れに入れるか [m]
def network(R):
    nd,wy=load();T=set(TILES);P=lambda i:np.array(nd[i][:2]);ins=lambda i:i in nd and (int(nd[i][0]//TILE),int(nd[i][1]//TILE)) in T
    adj=collections.defaultdict(dict);minor=collections.defaultdict(dict)
    for w,(t,ns) in wy.items():
        h=t.get('highway')
        if not h or t.get('area')=='yes' or h.endswith('_link'):continue
        to=adj if h in MAJOR else minor if h in('unclassified','residential','living_street') else None
        if to is None:continue
        for a,b in zip(ns,ns[1:]):
            if ins(a) and ins(b):to[a][b]=to[b][a]=(w,t)
    sig={i for i in adj if nd[i][2].get('highway')=='traffic_signals'}
    for s in sig:
        for n,t in list(minor[s].items()):
            if n in adj[s]:continue
            a,b=s,n;d=0
            while True:
                adj[a][b]=adj[b][a]=t;d+=np.hypot(*(P(a)-P(b)));u=(P(b)-P(a))/np.hypot(*(P(b)-P(a)))
                nx=[(np.dot((P(k)-P(b))/np.hypot(*(P(k)-P(b))),u),k) for k in minor[b] if k!=a and k not in adj[b]]
                if d>STUB or len(adj[b])>1 or not nx or max(nx)[0]<.5:break
                t=minor[b][max(nx)[1]];a,b=b,max(nx)[1]
    deg=lambda i:len(adj[i])
    real={i for i in adj if deg(i)>=3}
    marks={}     # 停止線の位置に打たれた信号 → 交差点
    for i in sig-real:
        for r in real:
            d=np.hypot(*(P(i)-P(r)))
            if d<48 and d<marks.get(i,(99,))[0]:marks[i]=(d,r)
    lit={r for _,r in marks.values()}|(sig&real)
    key=real|{i for i in adj if deg(i)==1}|{i for i in sig-real-set(marks) if len(minor[i])>=1}
    ids={k:i for i,k in enumerate(sorted(key,key=lambda k:LINE.project(Point(P(k)))))}
    nodes=[dict(x=P(k)[0],z=P(k)[1],osm=k,signal=k in lit or (k in sig and deg(k)>=2),end=deg(k)==1) for k in ids]
    edges=[];seen=set()
    for s in ids:
        for n in list(adj[s]):
            if (s,n) in seen:continue
            path=[s,n];tags=[adj[s][n]]
            while path[-1] not in key:
                q=[k for k in adj[path[-1]] if k!=path[-2]][0];tags.append(adj[path[-1]][q]);path.append(q)
            seen|={(path[0],path[1]),(path[-1],path[-2])}
            edges.append(dict(a=ids[path[0]],b=ids[path[-1]],path=path,tags=tags,pts=np.array([P(i) for i in path])))
    # 行き止まりの端は、道路の面があるところまでに切りつめる
    inner=R.buffer(-.8)
    for e in edges:
        for k in(0,1):
            N=nodes[e['b' if k else 'a']]
            if not N['end']:continue
            l=LineString(e['pts'] if k else e['pts'][::-1]);d=np.arange(0,l.length+.01,4);bad=[q for q in d if q>30 and not inner.contains(Point(l.interpolate(q).coords[0]))]
            if not bad or bad[-1]<l.length-40:continue
            # 端から続けて外れている部分を切る
            q=l.length
            for v in d[::-1]:
                if v in bad or any(abs(v-u)<14 for u in bad):q=v
                else:break
            q=max(20,q-6);c=substring(l,0,q);p=np.array(c.coords);e['pts']=p if k else p[::-1];N['x'],N['z']=p[-1];print('trim',N['osm'],round(l.length),'->',round(q))
    out=[]
    for e in edges:
        A,B=nodes[e['a']],nodes[e['b']]
        L=resample(rounded([tuple(p) for p in e['pts']]),4);n=len(L);s=np.arange(n)*(LineString(L).length/(n-1));tot=s[-1]
        if tot<18:continue
        w=widths(L,R);W=w.copy()
        for c in(0,1):
            v=w[:,c];ok=(v>1.2)
            m=np.median(v[ok]) if ok.any() else 4
            # 脇道の口や交差点では縁が遠くなるので、前後の幅でうめる
            lo=np.array([np.percentile(v[max(0,i-9):i+10][ok[max(0,i-9):i+10]],35) if ok[max(0,i-9):i+10].any() else m for i in range(n)])
            bad=~ok|(v>lo*1.22+.4)|(s<9)|(s>tot-9);g=np.where(~bad)[0]
            v=np.interp(np.arange(n),g,v[g]) if len(g)>1 else np.full(n,m);v=np.clip(v,1.5,14)
            k=np.ones(5)/5;W[:,c]=np.convolve(np.pad(v,2,'edge'),k,'valid')
        t=e['tags'][len(e['tags'])//2][1];wid=e['tags'][len(e['tags'])//2][0];hw=t['highway'];tw=W.sum(1);med=np.median(tw)
        big=hw in MAJOR
        lw,sh=(3.25,.75) if med>13 else (3.0,.5) if med>6.8 else (max(2.0,med/2-.3),.3)
        if not big:lw,sh=min(lw,3.0),.4 if med>6.8 else .3
        two=med>=5.0
        # 右折レーン（交差点の手前 P m と、そこまでに広げる T m）
        pk=[0,0]
        for k,(N,d) in enumerate(((A,W[:max(2,n//3)]),(B,W[-max(2,n//3):]))):
            arms=sum(1 for q in edges if ids[N['osm']] in(q['a'],q['b']))
            if N['signal'] and big and arms>=3 and np.median(d.sum(1))>9.2 and tot>110:pk[k]=34
        taper=30
        while sum(p+taper+22 for p in pk if p)>tot-10:
            if min(pk)>20:pk=[p-4 for p in pk]
            else:pk[int(pk[0]>=pk[1])]=0;taper=24
        c=np.full(n,2*lw+2*sh);full=np.minimum(tw,3*2.95+2*sh)
        pocket=np.zeros((n,2))
        for k,p in enumerate(pk):
            if not p:continue
            d=s if k==0 else tot-s;f=np.clip((p+22+taper-d)/taper,0,1);f=f*f*(3-2*f);pocket[:,k]=f
            c=np.maximum(c,(2*lw+2*sh)*(1-f)+np.maximum(full,2*lw+2*sh)*f)
        c=np.minimum(c,tw);rest=tw-c
        side=ONE_SIDE.get(wid);both=np.median(rest)>=3.0 and not side
        # 車道の中心を、道路の両縁から決める。off は左が正
        mid=(W[:,0]-W[:,1])/2;shift=np.zeros(n)
        if not both:shift=np.where(np.median(rest)>1.1,rest/2,0)*(-1 if (side or 'L')=='L' else 1)
        off=mid+shift;off=np.convolve(np.pad(off,3,'edge'),np.ones(7)/7,'valid')
        # 交差点の中心では、元の線に戻す
        d=np.gradient(L,axis=0);d/=np.hypot(*d.T)[:,None];C=L+np.c_[d[:,1],-d[:,0]]*off[:,None]
        # 停止線
        stop=[0,0];flare=[0,0]
        for k,N in enumerate((A,B)):
            v=w if k==0 else w[::-1];q=W if k==0 else W[::-1]
            f=next((i for i in range(1,min(12,n)) if (v[i]<q[i]+1.2).all() and v[i].min()>1),3)*4;flare[k]=f
            sd=[d for m,(d,r) in marks.items() if r==N['osm'] and m in e['path']]
            stop[k]=(max(sd[0],f+6) if sd else f+9) if N['signal'] else f+3
        # 橋
        br=[];q=0
        for (a,b),(_,tg) in zip(zip(e['path'],e['path'][1:]),e['tags']):
            l=np.hypot(*(P(a)-P(b)))
            if tg.get('bridge') not in(None,'no'):br.append([q,q+l])
            q+=l
        m=[]
        for x in br:
            if m and x[0]-m[-1][1]<3:m[-1][1]=x[1]
            else:m.append(x)
        lim=t.get('maxspeed');lim=int(lim) if lim and lim.isdigit() else 50 if hw in('primary','trunk') else 40 if big else 30
        out.append(dict(a=e['a'],b=e['b'],way=wid,hw=hw,name=t.get('name',''),C=C,s=s,len=tot,W=W,w=w,off=off,car=c,lw=lw,sh=sh,two=two,pocket=pocket,pk=pk,taper=taper,stop=stop,flare=flare,bridge=m,limit=lim,both=bool(both),rest=rest,side=side or 'L',big=big))
    return nodes,out,(nd,wy)
def areas(R,E,nodes,CL):
    """車道・歩道の面"""
    car=[];band=[]
    for e in E:
        C=e['C'];d=np.gradient(C,axis=0);d/=np.hypot(*d.T)[:,None];n=np.c_[d[:,1],-d[:,0]];h=e['car'][:,None]/2
        e['line']=LineString(C);e['n']=n
        car.append(Polygon(np.r_[C+n*h,(C-n*h)[::-1]]).buffer(0));band.append(e['line'].buffer(float(np.median(e['W'].sum(1)))/2+5,cap_style=1) if e['rest'].max()>1.1 else None)
    # 交差点の中は、道どうしをつなぐ
    for i,N in enumerate(nodes):
        arms=[e for e in E if i in(e['a'],e['b'])]
        if len(arms)<2:continue
        ends=[e['C'][0] if e['a']==i else e['C'][-1] for e in arms]
        for a in range(len(ends)):
            for b in range(a):
                if np.hypot(*(ends[a]-ends[b]))>.05:car.append(LineString([ends[a],ends[b]]).buffer(3))
    A=unary_union(car);walkable=unary_union([b for b in band if b is not None]);roads=unary_union([e['line'].buffer(float(np.median(e['W'].sum(1)))/2+.4) for e in E])
    # 脇道の口
    mouth=[];tr=[]
    for g,p in CL:
        if p['vt_code'] in(2721,2723):continue
        o=g.difference(roads)
        if o.length<4:continue
        h=min(9,max(1.7,p.get('vt_width',400)/200))
        i=g.intersection(roads)
        near=g.intersection(roads.buffer(6)) if i.length<16 else o.intersection(roads.buffer(6))
        mouth.append(near.buffer(h+.4,cap_style=2))
        for q in getattr(o,'geoms',[o]):
            for a,b in((q.coords[0],q.coords[1]),(q.coords[-1],q.coords[-2])):
                if roads.distance(Point(a))<.05:
                    u=np.array(a)-np.array(b);u/=np.hypot(*u) or 1;mouth.append(LineString([a,np.array(a)+u*9]).buffer(h+.4,cap_style=2));tr.append((a[0],a[1],u[0],u[1],h))
    A=unary_union([A]+mouth);near=unary_union([Point(n['x'],n['z']).buffer(32) for n in nodes if not n['end']]);A=unary_union([A.buffer(4.5).buffer(-4.5),A.buffer(11).buffer(-11).intersection(near)]).intersection(R)
    S=R.intersection(walkable).difference(A);S=S.buffer(-.45).buffer(.45,join_style=2).intersection(R)
    S=unary_union([p for p in getattr(S,'geoms',[S]) if p.area>6])
    return S,tr
if __name__=='__main__':
    import pickle,time;t=time.time();F=pickle.load(open(D+'/faces.pkl','rb'));N,E,_=network(F['R'])
    for i,n in enumerate(N):print(i,'S' if n['signal'] else '-',[k for k,e in enumerate(E) if i in(e['a'],e['b'])],end='; ')
    print()
    for i,e in enumerate(E):print(i,e['a'],e['b'],round(e['len']),e['hw'],e['name'],f"W{np.median(e['W'].sum(1)):.1f} car{np.median(e['car']):.1f}",'both' if e['both'] else f"one{np.median(e['rest']):.1f}",'pk',e['pk'],'stop',[round(float(v)) for v in e['stop']],'BR',[[round(float(q)) for q in b] for b in e['bridge']],f"off{np.abs(e['off']).max():.1f}",e['way'])
    S,tr=areas(F['R'],E,N,F['CL']);print('walk',S.area,len(getattr(S,'geoms',[S])),'mouth',len(tr),time.time()-t)
    pickle.dump((N,E,S,tr),open(D+'/net.pkl','wb'))
