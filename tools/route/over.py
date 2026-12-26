"""道の上を通る物（高速道路・線路の高架・歩道橋）の高さと、柱の位置を決める"""
import collections,cv2,numpy as np,shapely
from scipy.sparse import coo_matrix
from scipy.sparse.linalg import spsolve
from shapely.geometry import LineString,Point
from shapely.strtree import STRtree
from area import *
from graph import MAJOR,flyover
from height import STEP
from landmark import WHOLE
CLEAR={'m':7.0,'r':7.0,'f':5.6}      # 下の道の面から、上の物の面まで（桁の厚みを含む）[m]
UP={'1':8.5,'2':10.5,'3':13.0,'4':15.0}
def structures(nd,wy,E,HT,road,park=None):
    area=AREA.buffer(70);shapely.prepare(area);k=1/STEP
    G_=HT['G'].astype(np.float32);G=lambda P:cv2.remap(G_,((P[:,0]-HT['X0'])*k).astype(np.float32)[None],((P[:,1]-HT['Z0'])*k).astype(np.float32)[None],cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE)[0]
    el=[e['line'] for e in E];et=STRtree(el);ways=[];fly=flyover(nd,wy);low=[]
    for w,(t,ns) in wy.items():
        h=t.get('highway');br=t.get('bridge') not in(None,'no');kind=None
        if h in('motorway','motorway_link') or w in fly:kind='m'
        elif t.get('railway') in('rail','light_rail','subway') and br and t.get('service') not in('crossover','siding','yard'):kind='r'
        elif h in('footway','steps') and any(i in nd for i in ns):kind='f'
        if kind is None or t.get('tunnel') not in(None,'no') or any(i not in nd for i in ns) or len(ns)<2:continue
        # 範囲に入っているところだけを残す
        run=[]
        for i in ns:
            if area.contains(Point(nd[i][:2])):run.append(i)
            else:
                if run:run.append(i)
                if len(run)>2 or len(run)==2 and area.contains(Point(nd[run[0]][:2])):ways.append((kind,w,t,run,br))
                run=[i]
        if len(run)>1 and any(area.contains(Point(nd[i][:2])) for i in run):ways.append((kind,w,t,run,br))
    # 歩道橋は、幹線をまたぐ橋と、それにつながる階段だけ
    cross={i for kind,w,t,ns,br in ways if kind=='f' and br and len(et.query(LineString([nd[i][:2] for i in ns]),'intersects')) for i in ns}
    grow=True
    while grow:
        n=len(cross)
        for kind,w,t,ns,br in ways:
            if kind=='f' and (br or t['highway']=='steps') and cross&set(ns):cross|=set(ns)
        grow=len(cross)>n
    ways=[q for q in ways if q[0]!='f' or ((q[4] or q[2]['highway']=='steps') and set(q[3])<=cross)]
    # 点に分ける。端の点は、つながる道どうしで共有する
    idx={};X=[];out=[]
    def at(key,p):
        if key not in idx:idx[key]=len(X);X.append(p)
        return idx[key]
    for kind,w,t,ns,br in ways:
        ii=[at(ns[0],nd[ns[0]][:2])]
        for a,b in zip(ns,ns[1:]):
            p,q=np.array(nd[a][:2]),np.array(nd[b][:2]);l=np.hypot(*(q-p));m=max(1,round(l/(8 if kind!='f' else 3)))
            for j in range(1,m):ii.append(at((w,a,b,j),tuple(p+(q-p)*j/m)))
            ii.append(at(b,tuple(q)))
        h_=t.get('highway');lanes=t.get('lanes','');lanes=int(lanes) if lanes.isdigit() else 1 if 'link' in t.get('highway','') else 2
        out.append(dict(kind=kind,steps=t.get('highway')=='steps',br=br,i=ii,layer=t.get('layer','1'),ramp=h_=='motorway_link',w=4.6 if kind=='r' else 2.2 if kind=='f' else lanes*3.5+3.2))
    if not out:return []
    X=np.array(X);g=G(X);n=len(X);need=np.full(n,-99.);want=[]
    for o in out:
        for i in o['i']:
            if o['steps']:continue
            want.append((i,g[i]+((UP.get(o['layer'],8.5) if o['kind']=='m' else 9.0 if o['kind']=='r' else 5.8) if o['br'] else .1),.25 if o['br'] else 1.5))
    # 下を通る幹線との間をあける
    for o in out:
        if not o['br']:continue
        for i in o['i']:
            for j in et.query(Point(X[i]),'dwithin',distance=o['w']/2+7):
                e=E[j];q=int(np.argmin(np.hypot(*(e['C']-X[i]).T)));need[i]=max(need[i],e['h'][q]+CLEAR[o['kind']])
    # 平地の道から上がる橋は、両端を地面につける
    ends={i for w,(t,ns) in wy.items() if w in fly for i in(ns[0],ns[-1])}&{i for w,(t,ns) in wy.items() if w not in fly and t.get('highway') in MAJOR and t.get('highway')!='motorway' for i in ns}
    foot={idx[i] for i in ends if i in idx}|{o['i'][k] for o in out if o['steps'] for k in(0,-1)}-{i for o in out if not o['steps'] for i in o['i']}
    segs=[(a,LineString([X[p],X[q]]),p) for a,o in enumerate(out) if o['kind']!='f' for p,q in zip(o['i'],o['i'][1:])];st=STRtree([s[1] for s in segs]);extra=[]
    for turn in range(4):
        r,c,v,b=[],[],[],[];q=0
        def eq(cs,vs,y,w):
            nonlocal q
            for i,x in zip(cs,vs):r.append(q);c.append(i);v.append(x*w)
            b.append(y*w);q+=1
        for i,y,w in want:eq([i],[1],y,w)
        for i,y in extra:eq([i],[1],y,3)
        for i in foot:eq([i],[1],g[i]+.15,20)
        for o in out:
            ii=o['i']
            for a,m,e in zip(ii,ii[1:],ii[2:]):eq([a,m,e],[1,-2,1],0,6 if o['kind']!='f' else 3)
            for a,m in zip(ii,ii[1:]):eq([a,m],[1,-1],0,.05)
        A=coo_matrix((v,(r,c)),(q,n)).tocsc();h=spsolve((A.T@A).tocsc(),A.T@np.array(b));extra=[(i,need[i]+.4) for i in np.where(h<need)[0]]
        # 高架どうしの交差
        for s,(a,l,p) in enumerate(segs):
            for u in st.query(l,'crosses'):
                a2,_,p2=segs[u];la,lb=int(out[a]['layer'] or 0) if out[a]['layer'].lstrip('-').isdigit() else 1,int(out[a2]['layer']) if out[a2]['layer'].lstrip('-').isdigit() else 1
                if la>lb and h[p]<h[p2]+6.6:extra.append((p,h[p2]+7.2))
        if not extra:break
    print('over',collections.Counter(o['kind'] for o in out),'lift left',sum(h<need-.3),'height',np.round(np.percentile(h-g,[5,50,95]),1))
    # 柱と、わきの壁
    pts=STRtree([Point(p) for p in X]);res=[];road={k:g.buffer(.9) for k,g in bands(road,40).items()};[shapely.prepare(g) for g in road.values()]
    lines=[LineString(X[o['i']]) for o in out];lt=STRtree(lines)
    for a,o in enumerate(out):
        P=X[o['i']];H=h[o['i']];l=lines[a];s=np.r_[0,np.cumsum(np.hypot(*np.diff(P,axis=0).T))];d=np.gradient(P,axis=0);d/=np.maximum(np.hypot(*d.T),1e-6)[:,None];nrm=np.c_[d[:,1],-d[:,0]];wall=[]
        for p,q,m,hh in zip(P,P[1:],nrm,H):
            c=(p+q)/2;f=0
            for bit,sg in((1,1),(2,-1)):
                e=Point(c+m*sg*(o['w']/2+.6))
                if not any(j!=a and out[j]['kind']==o['kind'] and lines[j].distance(e)<out[j]['w']/2+.3 and abs(h[out[j]['i']][int(np.argmin(np.hypot(*(X[out[j]['i']]-c).T)))]-hh)<1.8 for j in lt.query(e,'dwithin',distance=9)):f|=bit
            wall.append(f)
        pier=[]
        if o['br'] and not o['steps']:
            gap=dict(m=32,r=22,f=14)[o['kind']];u=gap*.4 if s[-1]>gap*.8 else s[-1]/2
            while u<s[-1]:
                for dv in(0,3,-3,6,-6,9,-9,12,-12):
                    v=u+dv
                    if not 0<=v<=s[-1]:continue
                    c=np.array(l.interpolate(v).coords[0]);kk=min(len(P)-1,int(np.searchsorted(s,v)));R_=road.get(int(c[1]//BAND));size=dict(m=1.9,r=1.5,f=.5)[o['kind']]
                    if R_ is not None and R_.intersects(Point(c).buffer(size)):continue
                    y=float(np.interp(v,s,H));gr=float(G(c[None])[0])
                    if y-gr>3.2:pier.append([round(float(c[0]),1),round(float(c[1]),1),round(gr,2),round(y,2),round(float(np.arctan2(-d[kk][0],-d[kk][1])),3)])
                    break
                u+=gap
        res.append(dict(k='s' if o['steps'] else o['kind'],w=round(o['w'],1),x=np.round(P[:,0],1).tolist(),z=np.round(P[:,1],1).tolist(),h=np.round(H,2).tolist(),f=wall,p=pier))
    # 手で作る駅の中の線路は、ここでは作らない
    for r in [r for r in res if r['k']=='r']:
        ok=[not WHOLE.contains(Point((a+b)/2,(c+d)/2)) for a,b,c,d in zip(r['x'],r['x'][1:],r['z'],r['z'][1:])]
        if all(ok):continue
        k=res.index(r);res.pop(k);o=out.pop(k);i=0
        while i<len(ok):
            j=i
            while j<len(ok) and ok[j]:j+=1
            if j>i:out.append(o);res.append({**r,'x':r['x'][i:j+1],'z':r['z'][i:j+1],'h':r['h'][i:j+1],'f':r['f'][i:j],'p':[c for c in r['p'] if not WHOLE.contains(Point(c[:2])) and min(np.hypot(np.array(r['x'][i:j+1])-c[0],np.array(r['z'][i:j+1])-c[1]))<8]})
            i=j+1
    # 高速道路の出入り口が、走る道の車道に重なるところは、低くなった先を描かない
    car=[LineString(e['C']).buffer(float(np.median(e['car']))/2+.3,cap_style=2) for e in E];ct=STRtree(car);cut=[]
    for o,r in zip(out,res):
        if not o['ramp']:cut.append(r);continue
        P=np.c_[r['x'],r['z']];ok=[]
        for p,q,a,b in zip(P,P[1:],r['h'],r['h'][1:]):
            s=LineString([p,q]).buffer(o['w']/2,cap_style=2);m=(p+q)/2
            ok.append(all(min(a,b)-1.7-E[j]['h'][int(np.argmin(np.hypot(*(E[j]['C']-m).T)))]>4 for j in ct.query(s,'intersects')))
        i=0
        while i<len(ok):
            j=i
            while j<len(ok) and ok[j]:j+=1
            if j>i:
                in_=lambda c:min(np.hypot(*(P[i:j+1]-c[:2]).T))<8
                cut.append({**r,'x':r['x'][i:j+1],'z':r['z'][i:j+1],'h':r['h'][i:j+1],'f':r['f'][i:j],'p':[c for c in r['p'] if in_(c)]})
            i=j+1
    res=cut
    return [r for r in res if max(np.array(r['h'])-G(np.c_[r['x'],r['z']]))>.8]
