"""国土地理院の地図から、道路の面・建物・水面を取り出す"""
import mapbox_vector_tile as mvt,os,pickle
from shapely.geometry import LineString,Polygon,MultiPolygon,box,shape,Point
from shapely.ops import unary_union,polygonize
from shapely.strtree import STRtree
import shapely
from geo import *
from area import AREA,TILE,TILES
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
def faces(L,clip):
    """道路の縁の線で囲まれた面のうち、中心線の通るところが道路"""
    ed=[g for g,p in L['RdEdg'] if p['vt_code'] in(2201,2203)]
    cl=[(g,p) for g,p in L['RdCL'] if p['vt_code'] not in(2721,2723)]
    lines=unary_union([shapely.set_precision(g,.05) for g in ed]+[clip.exterior]);tree=STRtree([g for g,_ in cl]);out=[]
    for f in polygonize(lines):
        hit=[cl[i] for i in tree.query(f)]
        n=sum(g.intersection(f).length for g,_ in hit)
        if n<3 or n*2.2<f.area*.25 and f.area>400:continue
        out.append(f)
    # 縁の線が途切れて面がもれたところは、中心線と道幅でおさえる
    wide=unary_union([g.buffer(min(30,max(4,p.get('vt_width',400)/100))/2+7,cap_style=1) for g,p in cl])
    core=unary_union([g.buffer(max(1.6,p.get('vt_width',400)/200*.8),cap_style=2) for g,p in cl])
    R=unary_union(out).intersection(wide).union(core).buffer(.3,join_style=2).buffer(-.3,join_style=2)
    return R.intersection(clip)
if __name__=='__main__':
    import time;t=time.time();clip=box(*AREA.buffer(40).bounds);L=layers(AREA.buffer(40));print({k:len(v) for k,v in L.items()},time.time()-t)
    R=faces(L,clip);print('road',R.area,time.time()-t)
    B=merge([g for g,p in L['BldA']]);W=merge([g for g,_ in L['WA']]);print(len(B),len(W),time.time()-t)
    pickle.dump(dict(R=R,B=[(g,p) for g,p in L['BldA']],W=W,CL=L['RdCL'],WL=L['WL']),open(D+'/faces.pkl','wb'))
