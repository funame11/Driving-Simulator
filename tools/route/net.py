"""幹線の交差点・車線・歩道の形を決める"""
import collections,numpy as np,shapely
from shapely.geometry import LineString,Point,Polygon,MultiLineString
from shapely.ops import unary_union,linemerge
from shapely.strtree import STRtree
from osm import load
from graph import MAJOR,flyover,ramps,buried,beneath,rounded,resample,widths
from geo import *
from shapely.ops import substring
from area import *
# 歩道が片側だけの道（OSM の way 番号: 道の向きに見て L 左 / R 右）
ONE_SIDE={120044144:'L',120049158:None}
STUB=130            # 信号から先の細い道を、どこまで車の流れに入れるか [m]
def onto(L,R,reach=11):
    """線が道路の面から外れているところを、いちばん近い道路の上へ寄せる"""
    d=np.gradient(L,axis=0);d/=np.hypot(*d.T)[:,None];n=np.c_[d[:,1],-d[:,0]];off=np.full(len(L),np.nan)
    for i,(p,m) in enumerate(zip(L,n)):
        g=R.intersection(LineString([p-m*(reach+8),p+m*(reach+8)]));best=None
        for h in getattr(g,'geoms',[g]):
            if h.is_empty or h.geom_type!='LineString' or h.length<3:continue
            a,b=sorted(((np.array(c)-p)@m for c in(h.coords[0],h.coords[-1])));k=min(2.6,(b-a)/2);v=0 if a<=-1.2 and b>=1.2 else a+k if a>-1.2 else b-k
            if best is None or abs(v)<abs(best):best=v
        if best is not None and abs(best)<reach:off[i]=best
    ok=~np.isnan(off)
    if not ok.any() or np.nanmax(abs(off))<.05:return L
    k=min(9,(len(L)-1)//2*2+1);off=np.interp(np.arange(len(L)),np.where(ok)[0],off[ok]);off=np.convolve(np.pad(off,k//2,'edge'),np.ones(k)/k,'valid')
    t=np.minimum(1,np.minimum(np.arange(len(L)),np.arange(len(L))[::-1])*4/16);return L+n*(off*t)[:,None]
def network(R):
    built=AREA.buffer(25);shapely.prepare(built)
    nd,wy=load();T=set(TILES);P=lambda i:np.array(nd[i][:2]);ins=lambda i:i in nd and (int(nd[i][0]//TILE),int(nd[i][1]//TILE)) in T and built.contains(Point(nd[i][:2]))
    adj=collections.defaultdict(dict);minor=collections.defaultdict(dict)
    fly=flyover(nd,wy);ramp=ramps(nd,wy,fly);low=beneath(nd,wy);print('beneath',[(w,wy[w][0].get('name'),wy[w][0]['highway']) for w in low])
    for w,(t,ns) in wy.items():
        h=t.get('highway')
        if w in fly or w in low:continue
        if not h or t.get('area')=='yes' or h.endswith('_link') and w not in ramp:continue
        if buried(t,LineString([nd[i][:2] for i in ns if i in nd]).length if sum(i in nd for i in ns)>1 else 0):continue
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
    way1=lambda a,b:(lambda q:0 if q[1].get('oneway')!='yes' else 1 if follows(q[0],a,b) else -1)(adj[a][b])
    def follows(w,a,b):
        ns=wy[w][1];return any(x==a and y==b for x,y in zip(ns,ns[1:]))
    # 一方通行に変わるところでも区切る
    split={i for i in adj if deg(i)==2 and len({abs(way1(i,k)) for k in adj[i]})==2}
    key=split|real|{i for i in adj if deg(i)==1}|{i for i in sig-real-set(marks) if len(minor[i])>=1}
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
            ow=way1(path[0],path[1])
            if ow<0:path=path[::-1];tags=tags[::-1]
            edges.append(dict(a=ids[path[0]],b=ids[path[-1]],path=path,tags=tags,ow=ow!=0,pts=np.array([P(i) for i in path])))
    # 行き止まりの端は、道路の面があるところまでに切りつめる
    RB=bands(R);IB={k:g.buffer(-.8) for k,g in RB.items()}
    for e in edges:
        for k in(0,1):
            N=nodes[e['b' if k else 'a']]
            if not N['end']:continue
            z=e['pts'][:,1];inner=near(IB,z.min()-20,z.max()+20)
            l=LineString(e['pts'] if k else e['pts'][::-1]);d=np.arange(0,l.length+.01,4);bad=[q for q in d if q>30 and not inner.contains(Point(l.interpolate(q).coords[0]))]
            if not bad or bad[-1]<l.length-40:continue
            # 端から続けて外れている部分を切る
            q=l.length
            for v in d[::-1]:
                if v in bad or any(abs(v-u)<14 for u in bad):q=v
                else:break
            q=max(20,q-6);c=substring(l,0,q);p=np.array(c.coords);e['pts']=p if k else p[::-1];N['x'],N['z']=p[-1];print('trim',N['osm'],round(l.length),'->',round(q))
    # ごく短い道でつながる交差点は、1つの交差点にまとめる
    up=list(range(len(nodes)));osm=list(ids)
    def top(i):
        while up[i]!=i:i=up[i]
        return i
    ow_at={i for e in edges if e['ow'] for i in(e['a'],e['b'])};left=[]
    for e in edges:
        l=LineString(e['pts']).length;A,B=nodes[e['a']],nodes[e['b']]
        if l<27 or (l<30 and e['a'] in ow_at and e['b'] in ow_at and A['signal'] and B['signal']):
            if not(A['end'] or B['end']):up[top(e['a'])]=top(e['b'])
        else:left.append(e)
    grp=collections.defaultdict(list)
    for i in range(len(nodes)):grp[top(i)].append(i)
    new={i:k for k,g in enumerate(grp.values()) for i in g}
    nodes=[dict(x=float(np.mean([nodes[i]['x'] for i in g])),z=float(np.mean([nodes[i]['z'] for i in g])),osm=nodes[g[0]]['osm'],all={nodes[i]['osm'] for i in g},signal=any(nodes[i]['signal'] for i in g),end=len(g)==1 and nodes[g[0]]['end']) for g in grp.values()]
    ids={k:new[i] for k,i in ids.items()};edges=[]
    for e in left:
        e['a'],e['b']=new[e['a']],new[e['b']]
        if e['a']!=e['b'] or LineString(e['pts']).length>90:edges.append(e)
    raw=[LineString(e['pts']) for e in edges];rt=STRtree(raw)
    def share(e,L,w):
        """となりに並ぶ道があれば、道路の面をまん中で分け合う"""
        d=np.gradient(L,axis=0);d/=np.hypot(*d.T)[:,None]
        for i,(p,u) in enumerate(zip(L,d)):
            for c,s in((0,1),(1,-1)):
                m=np.array([u[1],-u[0]])*s;r=LineString([p+m*.4,p+m*16])
                for j in rt.query(r,'intersects'):
                    if edges[j] is e:continue
                    g=raw[j].intersection(r);k=raw[j].project(Point(g.centroid));a,b=(np.array(raw[j].interpolate(q).coords[0]) for q in(max(0,k-3),k+3));v=b-a
                    if abs(v@u)<.85*np.hypot(*v):continue
                    w[i,c]=min(w[i,c],max(2.2,g.distance(Point(p))/2-.3))
    out=[]
    for e in edges:
        A,B=nodes[e['a']],nodes[e['b']]
        L=resample(rounded([tuple(p) for p in e['pts']]),4);n=len(L);s=np.arange(n)*(LineString(L).length/(n-1));tot=s[-1]
        z0,z1=L[:,1].min()-30,L[:,1].max()+30;loc=shapely.clip_by_rect(near(RB,z0,z1),L[:,0].min()-30,z0,L[:,0].max()+30,z1);shapely.prepare(loc);L=onto(L,loc);w=widths(L,loc)
        if e['ow']:share(e,L,w)
        W=w.copy()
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
        two=med>=5.0;ow=e['ow'];tl=t.get('lanes','');tl=int(tl) if tl.isdigit() else 0
        # nl は、二方向の道では片側の車線の数、一方通行では全部の車線の数
        if ow:nl=max(1,min(3,tl or (1 if med<11.6 else 2)))
        else:nl=2 if tl>=4 and med>12.6 else 1
        if ow and nl==1:lw,sh=(3.6,.9) if med>5.6 else (max(2.6,med-.8),.4)
        elif ow:lw,sh=(3.25,.6) if med>=nl*3.25+1.2 else (max(2.4,(med-.6)/nl),.3)
        elif nl>1:lw,sh=3.1,.5
        base=(nl if ow else 2*nl)*lw+2*sh
        # 右折レーン（交差点の手前 P m と、そこまでに広げる T m）
        pk=[0,0]
        for k,(N,d) in enumerate(((A,W[:max(2,n//3)]),(B,W[-max(2,n//3):]))):
            arms=sum(1 for q in edges if ids[N['osm']] in(q['a'],q['b']))
            if N['signal'] and big and arms>=3 and np.median(d.sum(1))>base+2.2 and tot>110 and not(ow and k==0):pk[k]=34
        taper=30
        while sum(p+taper+22 for p in pk if p)>tot-10:
            if min(pk)>20:pk=[p-4 for p in pk]
            else:pk[int(pk[0]>=pk[1])]=0;taper=24
        c=np.full(n,base);full=np.minimum(tw,((nl if ow else 2*nl)+1)*2.95+2*sh)
        pocket=np.zeros((n,2))
        for k,p in enumerate(pk):
            if not p:continue
            d=s if k==0 else tot-s;f=np.clip((p+22+taper-d)/taper,0,1);f=f*f*(3-2*f);pocket[:,k]=f
            c=np.maximum(c,base*(1-f)+np.maximum(full,base)*f)
        c=np.maximum(np.minimum(c,tw),min(base,med)*.96);rest=np.maximum(tw-c,0)     # 一か所だけ細く測れたところは、前後と同じ幅にする
        side=ONE_SIDE.get(wid);both=np.median(rest)>=3.0 and not side and not ow
        # 車道の中心を、道路の両縁から決める。off は左が正
        mid=(W[:,0]-W[:,1])/2;shift=np.zeros(n)
        if ow:shift=np.where(np.median(rest)>1.1,-rest/2,0)     # 歩道は外側（左）だけ
        elif not both:shift=np.where(np.median(rest)>1.1,rest/2,0)*(-1 if (side or 'L')=='L' else 1)
        off=mid+shift
        if ow:off=np.clip(off,-2.2,2.2)
        off=np.convolve(np.pad(off,3,'edge'),np.ones(7)/7,'valid')
        # 交差点の中心では、元の線に戻す
        d=np.gradient(L,axis=0);d/=np.hypot(*d.T)[:,None];C=L+np.c_[d[:,1],-d[:,0]]*off[:,None]
        # 停止線
        stop=[0,0];flare=[0,0]
        for k,N in enumerate((A,B)):
            v=w if k==0 else w[::-1];q=W if k==0 else W[::-1]
            f=next((i for i in range(1,min(12,n)) if (v[i]<q[i]+1.2).all() and v[i].min()>1),3)*4;flare[k]=f
            sd=[d for m,(d,r) in marks.items() if r in N['all'] and m in e['path']]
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
        out.append(dict(a=e['a'],b=e['b'],way=wid,hw=hw,name=t.get('name',''),C=C,s=s,len=tot,W=W,w=w,off=off,car=c,lw=lw,sh=sh,two=two,ow=ow,nl=nl,pocket=pocket,pk=pk,taper=taper,stop=stop,flare=flare,bridge=m,limit=lim,both=bool(both),rest=rest,side=side or 'L',big=big))
    # 道順につながっていない切れはしは、車線のない脇道として扱う
    grp=list(range(len(nodes)))
    def root(i):
        while grp[i]!=i:i=grp[i]
        return i
    for e in out:grp[root(e['a'])]=root(e['b'])
    size=collections.Counter()
    for e in out:size[root(e['a'])]+=e['len']
    keep=size.most_common(1)[0][0];print('drop',[round(v) for k,v in size.most_common()[1:]]);out=[e for e in out if root(e['a'])==keep]
    use=sorted({i for e in out for i in(e['a'],e['b'])});new={i:k for k,i in enumerate(use)};nodes=[nodes[i] for i in use]
    for e in out:e['a'],e['b']=new[e['a']],new[e['b']]
    # 中央分離帯をはさんで並ぶ交差点は、1つの信号でまとめて動かす
    up=list(range(len(nodes)))
    def top(i):
        while up[i]!=i:i=up[i]
        return i
    has=[any(e['ow'] for e in out if i in(e['a'],e['b'])) for i in range(len(nodes))]
    for e in out:
        if e['len']<78 and nodes[e['a']]['signal'] and nodes[e['b']]['signal'] and has[e['a']] and has[e['b']] and e['a']!=e['b']:up[top(e['a'])]=top(e['b'])
    for i,N in enumerate(nodes):N['c']=top(i)
    for N in nodes:
        # 交差点の名前
        q=[(np.hypot(nd[i][0]-N['x'],nd[i][1]-N['z']),nd[i][2]['name']) for i in sig if nd[i][2].get('name') and abs(nd[i][0]-N['x'])<30 and abs(nd[i][1]-N['z'])<30]
        if N['signal'] and q:N['name']=min(q)[1]
    for e in out:e['inner']=nodes[e['a']]['c']==nodes[e['b']]['c'] and e['a']!=e['b']
    return nodes,out,(nd,wy)
def ready(E):
    for e in E:
        C=e['C'];d=np.gradient(C,axis=0);d/=np.hypot(*d.T)[:,None];e['line']=LineString(C);e['n']=np.c_[d[:,1],-d[:,0]]
def areas(R,E,nodes,CL):
    """車道・歩道の面"""
    car=[];band=[]
    for e in E:
        C=e['C'];n=e['n'];h=e['car'][:,None]/2
        car.append(Polygon(np.r_[C+n*h,(C-n*h)[::-1]]).buffer(0));band.append(e['line'].buffer(float(np.median(e['W'].sum(1)))/2+5,cap_style=1) if e['rest'].max()>1.1 else None)
    # 交差点の中は、道どうしをつなぐ
    for i,N in enumerate(nodes):
        arms=N.get('arms') or [e for e in E if i in(e['a'],e['b'])]
        if len(arms)<2:continue
        i=N.get('id',i);ends=[e['C'][0] if e['a']==i else e['C'][-1] for e in arms]
        for a in range(len(ends)):
            for b in range(a):
                if np.hypot(*(ends[a]-ends[b]))>.05:car.append(LineString([ends[a],ends[b]]).buffer(3))
    A=unary_union(car);walkable=unary_union([b for b in band if b is not None]);RB_=[e['line'].buffer(float(np.median(e['W'].sum(1)))/2+.4) for e in E]
    # 脇道の口
    mouth=[];tr=[];WB_=[g.buffer(6) for g in RB_];reach=STRtree([e['line'] for e in E]);one=lambda B,q:B[q[0]] if len(q)==1 else unary_union([B[i] for i in q])
    for g,p in CL:
        if p['vt_code'] in(2721,2723) or not len(q:=reach.query(g,'dwithin',distance=32)):continue
        ro,wi=one(RB_,q),one(WB_,q);o=g.difference(ro)
        if o.length<4:continue
        h=min(9,max(1.7,p.get('vt_width',400)/200))
        i=g.intersection(ro)
        nr=g.intersection(wi) if i.length<16 else o.intersection(wi)
        mouth.append(nr.buffer(h+.4,cap_style=2))
        for q in getattr(o,'geoms',[o]):
            for a,b in((q.coords[0],q.coords[1]),(q.coords[-1],q.coords[-2])):
                if ro.distance(Point(a))<.05:
                    u=np.array(a)-np.array(b);u/=np.hypot(*u) or 1;mouth.append(LineString([a,np.array(a)+u*9]).buffer(h+.4,cap_style=2));tr.append((a[0],a[1],u[0],u[1],h))
    A=unary_union([A]+mouth);nj=unary_union([Point(n['x'],n['z']).buffer(32) for n in nodes if not n['end']]);A=unary_union([A.buffer(4.5).buffer(-4.5),A.buffer(11).buffer(-11).intersection(nj)]).intersection(R)
    S=R.intersection(walkable).difference(A);S=S.buffer(-.45).buffer(.45,join_style=2).intersection(R)
    S=unary_union([p for p in getattr(S,'geoms',[S]) if p.area>6])
    return S,tr
if __name__=="__main__":
    import pickle,time;t=time.time();F=pickle.load(open(D+'/faces.pkl','rb'));N,E,_=network(F['R'])
    for i,n in enumerate(N):print(i,'S' if n['signal'] else '-',[k for k,e in enumerate(E) if i in(e['a'],e['b'])],end='; ')
    print()
    for i,e in enumerate(E):print(i,e['a'],e['b'],round(e['len']),e['hw'],e['name'],f"W{np.median(e['W'].sum(1)):.1f} car{np.median(e['car']):.1f}",'both' if e['both'] else f"one{np.median(e['rest']):.1f}",'pk',e['pk'],'stop',[round(float(v)) for v in e['stop']],'BR',[[round(float(q)) for q in b] for b in e['bridge']],f"off{np.abs(e['off']).max():.1f}",e['way'])
    ready(E);S,tr=areas(F['R'],E,N,F['CL']);print('walk',S.area,len(getattr(S,'geoms',[S])),'mouth',len(tr),time.time()-t)
    pickle.dump((N,E,S,tr),open(D+'/net.pkl','wb'))
