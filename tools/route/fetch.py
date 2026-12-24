"""道順と、その沿道の地図・標高・航空写真を集める。使い方: python3 fetch.py"""
import json,math,concurrent.futures as cf
from geo import *
# 綾瀬駅 → 平方東京線 → 八潮 → 東埼玉道路 → 松伏 → 野田橋 → 七光台駅
VIA=[(139.8250,35.7625),(139.836085,35.835853),(139.8529,35.9707)]
p=';'.join(f'{a},{b}' for a,b in VIA)
r=json.loads(get(f'https://router.project-osrm.org/route/v1/driving/{p}?overview=full&geometries=geojson&steps=true&annotations=nodes&continue_straight=true','route.json'))['routes'][0]
print(round(r['distance']),[(s.get('name') or '-',round(s['distance'])) for l in r['legs'] for s in l['steps'] if s['distance']>60])
C=r['geometry']['coordinates'];L=[xz(*c) for c in C]
def along(step):
    for a,b in zip(L,L[1:]):
        d=math.dist(a,b);n=max(1,int(d/step))
        for i in range(n):yield a[0]+(b[0]-a[0])*i/n,a[1]+(b[1]-a[1])*i/n
def cells(zoom,reach,step):
    T=set()
    for x,z in along(step):
        for dx in range(-reach,reach+1,step):
            for dz in range(-reach,reach+1,step):
                X,Y=merc(*lonlat(x+dx,z+dz),zoom);T.add((int(X),int(Y)))
    return sorted(T)
if __name__=='__main__':
    G='https://cyberjapandata.gsi.go.jp/xyz/'
    jobs=[(f'{G}optimal_bvmap-v1/16/{x}/{y}.pbf',f'map/{x}_{y}.pbf') for x,y in cells(16,500,125)]
    for x,y in cells(15,500,250):jobs+=[(f'{G}{s}/15/{x}/{y}.png',f'dem/{s}_{x}_{y}.png') for s in('dem5a_png','dem5b_png')]
    jobs+=[(f'{G}dem_png/14/{x}/{y}.png',f'dem/dem_png_{x}_{y}.png') for x,y in cells(14,500,250)]
    with cf.ThreadPoolExecutor(6) as ex:list(ex.map(lambda j:get(*j),jobs))
    print(len(jobs),'files')
    g=.012;osm=sorted({(math.floor((lonlat(x,z)[0]+dx)/g),math.floor((lonlat(x,z)[1]+dy)/g)) for x,z in along(100) for dx in(-.004,0,.004) for dy in(-.0035,0,.0035)})
    with cf.ThreadPoolExecutor(2) as ex:list(ex.map(lambda t:get(f'https://api.openstreetmap.org/api/0.6/map?bbox={t[0]*g:.4f},{t[1]*g:.4f},{(t[0]+1)*g:.4f},{(t[1]+1)*g:.4f}',f'osm/{t[0]}_{t[1]}.xml'),osm))
    print(len(osm),'osm')
    # 航空写真は、作る区間だけを取る（道順の終わりから PHOTO m）
    PHOTO=float(__import__('os').environ.get('PHOTO',5400));tot=sum(math.dist(a,b) for a,b in zip(L,L[1:]));T=set();s=0
    for a,b in zip(L,L[1:]):
        s+=math.dist(a,b)
        if s<tot-PHOTO:continue
        for dx in range(-450,451,75):
            for dz in range(-450,451,75):X,Y=merc(*lonlat(b[0]+dx,b[1]+dz),18);T.add((int(X),int(Y)))
    with cf.ThreadPoolExecutor(6) as ex:list(ex.map(lambda t:get(f'{G}seamlessphoto/18/{t[0]}/{t[1]}.jpg',f'photo/{t[0]}_{t[1]}.jpg'),sorted(T)))
    print(len(T),'photo')
