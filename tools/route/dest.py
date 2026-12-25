"""案内標識の行き先を、道をたどって決める。その道（同じ番号か、同じ名前）の先にある市の中心・大きな町・駅のうち、いちばん名の通ったものを選ぶ"""
import collections,heapq,math,re
import numpy as np,shapely
from scipy.spatial import cKDTree
from geo import *
from overture import load
NEAR,FAR=1800,13000      # これより近い所は書かない。これより遠くは見に行かない [m]
stem=lambda n:re.sub(r'([一二三四五六七八九十]+|[0-9０-９]+)丁目$','',re.sub(r'^大?字','',n))
class Dest:
    def __init__(self,area):
        v=load(area);self.keys=collections.defaultdict(list);self.g=[]
        for r in v['roads']:
            p=[xz(*c) for c in shapely.from_wkb(bytes(r['g'])).coords]
            i=len(self.g);self.g.append(p)
            for k in {*(q for q in r['refs'] or [] if q and not q.startswith(':')),*([r['name']] if r['name'] else [])}:self.keys[k].append(i)
        self.spots=self._spots(v);self.tree=cKDTree([s[:2] for s in self.spots]);self.net={};self.memo={}
    def _spots(self,v):
        """行き先になる所。[x, z, 名前, 名の通り具合, どれだけ離れていてもよいか]"""
        st=collections.defaultdict(list);out=[]
        for s in v['stations']:st[re.sub(r'駅$|[（(].*','',s['name'])].append(xz(s['lon'],s['lat']))
        group=collections.defaultdict(list)
        for t in v['towns']:
            p=xz(t['lon'],t['lat'])
            if t['subtype']=='locality':
                n=re.sub(r'[市町村]$','',t['name'])
                if not n.endswith('区') and n!='東京都':out.append((*p,n,9,2600))
            elif t['subtype'] in('neighborhood','microhood'):group[stem(t['name'])].append(p)
        for n,P in group.items():
            if not 2<=len(n)<=5:continue
            P=np.array(P);one=np.ptp(P,0).max()<2500
            while len(P):                     # 同じ名前でも、離れた所にあれば別の町
                m=np.hypot(*(P-P[0]).T)<2500;q=P[m].mean(0);d=min((math.dist(q,s) for s in st.get(n,())),default=9e9)
                
                if not one and d>=1500:P=P[~m];continue            # あちこちにあって駅もない名前（旭町など）は、行き先にならない
                stations=sum(math.dist(q,s)<1500 for s in st.get(n,()));out.append((*q,n,min(4,m.sum())*.6+(2.5 if d<1500 else 0)+min(6,stations)*.8,900));P=P[~m]
        return out
    def graph(self,k):
        """同じ道の線を、つながりにする。上り下りで分かれた線や、つなぎ目の細かいすきまは、近い点どうしを渡す"""
        if k not in self.net:
            P=[];A=collections.defaultdict(list);ends=[]
            for i in self.keys[k]:
                g=self.g[i];b=len(P);L=shapely.LineString(g);n=max(1,int(L.length//60));P+=[L.interpolate(t/n,True).coords[0] for t in range(n+1)]
                for j in range(b,b+n):A[j].append((j+1,L.length/n));A[j+1].append((j,L.length/n))
                ends+=[b,b+n]
            if P:
                T=cKDTree(P)
                for j in ends:
                    for q in T.query_ball_point(P[j],70):
                        if q!=j:w=math.dist(P[j],P[q]);A[j].append((q,w));A[q].append((j,w))
            self.net[k]=(np.array(P),A,cKDTree(P) if P else None)
        return self.net[k]
    def whole(self):
        """名前が途中で変わる道のために、すべての大きな道を1つのつながりにしたもの。端どうしは座標で合わせる"""
        if not self.net.get(''):
            P=[];A=collections.defaultdict(list);at={};no=lambda p:at.setdefault((round(p[0]),round(p[1])),len(at))
            for g in self.g:
                k=[no(p) for p in g]
                for a,b,p,q in zip(k,k[1:],g,g[1:]):w=math.dist(p,q);A[a].append((b,w));A[b].append((a,w))
            P=np.array(list(at),float);self.net['']=(P,A,cKDTree(P))
        return self.net['']
    def walk(self,G,x,z,go,here,far,cone,big=False):
        P,A,T=G;near=T.query_ball_point((x,z),60)
        if not near:return []
        s=min(near,key=lambda i:math.dist(P[i],(x,z)));D={s:0.};Q=[(0.,s)];best={}
        while Q:
            d,i=heapq.heappop(Q)
            if d>D[i] or d>far:continue
            if d>150 and float((P[i]-(x,z))@go)<cone*d:continue          # 後ろや横へそれたら、その先は見ない
            if d>NEAR:
                for t in self.at(G,i):
                    X,Z,n,w,r=self.spots[t];o=math.dist(P[i],(X,Z))
                    if o<r and n not in here:best[n]=max(best.get(n,-9),w+(d/6000 if big else -d/(7000 if far>7000 else 4200))-o/r*1.5)          # 国道は、遠くの大きな町を書く
            for j,w in A[i]:
                if d+w<D.get(j,9e9):D[j]=d+w;heapq.heappush(Q,(d+w,j))
        return [n for n,v in sorted(best.items(),key=lambda q:-q[1]) if v>.8]
    def at(self,G,i):
        k=(id(G),i)
        if k not in self.memo:self.memo[k]=self.tree.query_ball_point(G[0][i],2600)
        return self.memo[k]
    def look(self,keys,x,z,go,here=()):
        """(x, z) から go の向きへ、その道をたどった先の行き先。名の通った順"""
        for k in keys:
            if k in self.keys:
                r=self.walk(self.graph(k),x,z,go,here,FAR,.35,'national' in k)
                if r:return r
        return self.walk(self.whole(),x,z,go,here,6000,.86)
