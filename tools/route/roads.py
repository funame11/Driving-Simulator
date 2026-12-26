"""国土地理院の地図から、道路の面・建物・水面を取り出す"""
import mapbox_vector_tile as mvt,os,pickle,numpy as np
from shapely.geometry import LineString,Polygon,MultiPolygon,box,shape,Point
from shapely.ops import unary_union,polygonize
from shapely.strtree import STRtree
import shapely
from geo import *
from area import AREA,BAND,TILE,TILES,bands,near
from landmark import STATION
def layers(clip):
    """clip にかかる地図の線と面。座標は [m]"""
    x0,z0,x1,z1=clip.bounds;A=merc(*lonlat(x0,z0),16);B=merc(*lonlat(x1,z1),16);out={k:[] for k in('RdEdg','RdCL','BldA','WA','WL','Anno')}
    for X in range(int(A[0]),int(B[0])+1):
        for Y in range(int(A[1]),int(B[1])+1):
            p=f'{D}/map/{X}_{Y}.pbf'
            if not os.path.exists(p) or not os.path.getsize(p):continue
            d=mvt.decode(open(p,'rb').read(),default_options={'y_coord_down':True})
            a=xz(*unmerc(X,Y,16));b=xz(*unmerc(X+1,Y+1,16));kx=(b[0]-a[0])/4096;kz=(b[1]-a[1])/4096;own=box(0,0,4096,4096)
            for k in out:
                for f in d.get(k,{'features':[]})['features']:
                    g=shape(f['geometry'])
                    if not g.is_valid:g=g.buffer(0)
                    g=g.intersection(own)
                    if g.is_empty:continue
                    g=shapely.transform(g,lambda q:q*[kx,kz]+[a[0],a[1]])
                    for h in getattr(g,'geoms',[g]):
                        if (k in('BldA','WA'))==(h.geom_type=='Polygon') and h.intersects(clip):out[k].append((h,f['properties']))
    return out
def merge(items,grow=.12):
    """地図の升目で切れた同じ面をつなぎ直す"""
    u=unary_union([g.buffer(grow,join_style=2) for g in items]).buffer(-grow,join_style=2)
    return [p for p in getattr(u,'geoms',[u]) if p.area>1]
def ground(p):
    """地上を通る道か（庭園路・トンネル・高速道路は除く）"""
    return p['vt_code'] not in(2721,2723,2704,2714) and p.get('vt_motorway')!=1 and not(p.get('vt_rdctg')=='高速自動車国道等')
def faces(L,clip):
    """道路の縁の線で囲まれた面のうち、中心線の通るところが道路"""
    ed=[g for g,p in L['RdEdg'] if p['vt_code'] in(2201,2203)]
    cl=[(g,p) for g,p in L['RdCL'] if ground(p)];bl=[g for g,p in L['BldA'] if p['vt_code']!=3111 and g.area>8];bt=STRtree(bl)
    # 国土地理院の道幅の分だけの、細いほうの面。建物のある区画へもれたところで使う
    slim=lambda hit,f,bl_:unary_union([g.buffer(max(1.8,min(3000,p.get('vt_width',400))/200),cap_style=2) for g,p in hit]).intersection(f).difference(unary_union(bl_))
    ed=[shapely.set_precision(g,.05) for g in ed];tree=STRtree([g for g,_ in cl]);out=[];x0,z0,x1,z1=clip.bounds;G=48
    # 線の切れ目から面がもれても広がらないように、升目で区切って調べる。升目の角で落ちる分は、ずらした升目で拾う
    for o in(0,G/2):
        grid=[LineString([(x,z0),(x,z1)]) for x in np.arange((x0//G)*G+o,x1,G)]+[LineString([(x0,z),(x1,z)]) for z in np.arange((z0//G)*G+o,z1,G)]
        for f in polygonize(unary_union(ed+[clip.exterior]+grid)):
            hit=[cl[i] for i in tree.query(f)];n=[(g.intersection(f).length,min(3000,p.get('vt_width',400))/100) for g,p in hit]
            if sum(l for l,_ in n)<1 or f.area>sum(l*(w*1.5+5) for l,w in n)+60:continue
            # 建物が大きくかかる面は、道の縁の線が途切れて、となりの敷地までもれている
            bl_=[bl[i] for i in bt.query(f,'intersects')];wet=sum(b.intersection(f).area for b in bl_)
            out.append(slim(hit,f,bl_) if wet>max(6,f.area*.02) else f)
    # 縁の線が途切れて面がもれたところは、中心線と道幅でおさえる
    wide=unary_union([g.buffer(min(30,max(4,p.get('vt_width',400)/100))/2+7,cap_style=1) for g,p in cl])
    core=unary_union([g.buffer(max(1.6,p.get('vt_width',400)/200*.8),cap_style=2) for g,p in cl])
    solid=unary_union([b for b in bl]) if bl else Polygon()
    R=unary_union(out).intersection(wide).difference(solid.difference(core)).union(core).buffer(.3,join_style=2).buffer(-.3,join_style=2)
    return R.intersection(clip)
def missing(R):
    """できたばかりで国土地理院の地図にまだない幹線を、OpenStreetMap の線から補う"""
    from osm import load
    from graph import MAJOR,buried
    nd,wy=load();RB=bands(R.buffer(5));add=[]
    for w,(t,ns) in wy.items():
        if t.get('highway') not in MAJOR or t['highway'].endswith('_link') or any(i not in nd for i in ns) or len(ns)<2:continue
        l=LineString([nd[i][:2] for i in ns]).intersection(AREA)
        if l.is_empty or buried(t,l.length):continue
        z0,z1=l.bounds[1]-10,l.bounds[3]+10;o=l.difference(near(RB,z0,z1))
        for g in getattr(o,'geoms',[o]):
            if g.length<30:continue
            # 端は、すでにある道へ少し重ねる。一方通行の道は左側に歩道がつく
            a,b=np.array(g.coords[0]),np.array(g.coords[1]);u=(a-b)/np.hypot(*(a-b));c,d=np.array(g.coords[-1]),np.array(g.coords[-2]);v=(c-d)/np.hypot(*(c-d));g=LineString([a+u*7,*g.coords[1:-1],c+v*7])
            if t.get('oneway')=='yes':q=unary_union([g.buffer(2.6,cap_style=2),g.buffer(-6.4,single_sided=True)])
            else:q=g.buffer(6.2 if t['highway']=='trunk' else 5,cap_style=2)
            add.append(q);print('missing',w,t['highway'],t.get('name'),round(g.length))
    return unary_union([R]+add),unary_union(add)
def band(k):
    x0,z0,x1,z1=AREA.buffer(40).bounds;c=box(x0,k*BAND-60,x1,(k+1)*BAND+60).intersection(AREA.buffer(40))
    if c.is_empty:return None
    L=layers(c);R=unary_union([faces(L,box(*q.bounds)).intersection(q) for q in getattr(c,'geoms',[c])]);cut=box(x0,k*BAND,x1,(k+1)*BAND)
    own=lambda g:k*BAND<=g.representative_point().y<(k+1)*BAND
    return R.intersection(cut.buffer(.2)),[q for q in L['BldA'] if own(q[0])],[g for g,_ in L['WA']],[q for q in L['RdCL'] if own(q[0]) and ground(q[1])],[q for q in L['WL'] if own(q[0])]
if __name__=='__main__':
    import time;from concurrent.futures import ProcessPoolExecutor;t=time.time();z0,z1=AREA.bounds[1::2]
    with ProcessPoolExecutor(4) as ex:Q=[q for q in ex.map(band,range(int((z0-40)//BAND),int((z1+40)//BAND)+1)) if q]
    R,new=missing(unary_union([q[0] for q in Q]).difference(STATION));W=merge([g for q in Q for g in q[2]]);B=[b for q in Q for b in q[1]];print('road',round(R.area),'bldg',len(B),'water',len(W),round(time.time()-t,1),'s')
    pickle.dump(dict(R=R,new=new,B=B,W=W,CL=[c for q in Q for c in q[3]],WL=[c for q in Q for c in q[4]]),open(D+'/faces.pkl','wb'))
