"""Overture Maps の公開データ（店や施設・道・町・駅）から、作る範囲の分を取り寄せる。いちばん新しい版を自分で探し、.route/ov/ に置いておく"""
import json,os,re,time,urllib.parse,urllib.request
from concurrent.futures import ThreadPoolExecutor
from geo import *
HOST='https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/'
O=D+'/ov'
def _list(**q):
    keys=[];subs=[];tok=None
    while True:
        p={'list-type':2,**{k.replace('_','-'):v for k,v in q.items()},**({'continuation-token':tok} if tok else {})}
        x=urllib.request.urlopen(HOST+'?'+urllib.parse.urlencode(p),timeout=40).read().decode()
        keys+=re.findall('<Key>(.*?)</Key>',x);subs+=re.findall('<Prefix>(release/[0-9.-]+/)</Prefix>',x);m=re.search('<NextContinuationToken>(.*?)<',x)
        if not m:return keys,sorted(set(subs))
        tok=m[1]
def _bbox(area,km):
    x0,z0,x1,z1=area.bounds;a,b=lonlat(x0-km*1000,z1+km*1000),lonlat(x1+km*1000,z0-km*1000)
    return f'bbox.xmin BETWEEN {a[0]:.4f} AND {b[0]:.4f} AND bbox.ymin BETWEEN {a[1]:.4f} AND {b[1]:.4f}'
WANT=dict(          # 名前: (種類, 範囲の外へ広げる幅 [km], 列, 条件)
 places=('theme=places/type=place',1,'names.primary AS name,taxonomy.primary AS cat,taxonomy.hierarchy AS up,confidence AS conf,brand.names.primary AS brand,operating_status AS st,sources[1].dataset AS src,ST_X(geometry) AS lon,ST_Y(geometry) AS lat','names.primary IS NOT NULL'),
 roads=('theme=transportation/type=segment',16,'class,names.primary AS name,list_transform(routes,lambda r: r.network||\':\'||r.ref) AS refs,ST_AsWKB(geometry) AS g',"subtype='road' AND class IN('trunk','primary','secondary','tertiary')"),
 towns=('theme=divisions/type=division',16,'names.primary AS name,subtype,ST_X(geometry) AS lon,ST_Y(geometry) AS lat',"names.primary IS NOT NULL AND subtype IN('locality','county','macrohood','neighborhood','microhood')"),
 stations=('theme=base/type=infrastructure',16,'names.primary AS name,class,ST_X(ST_Centroid(geometry)) AS lon,ST_Y(ST_Centroid(geometry)) AS lat',"names.primary IS NOT NULL AND class IN('railway_station','subway_station')"))
def load(area,fresh=False):
    """{名前: 行の一覧}。fresh なら取り直す"""
    import duckdb
    os.makedirs(O,exist_ok=True);todo=[k for k in WANT if fresh or not os.path.exists(f'{O}/{k}.parquet')]
    if todo:
        rel=_list(prefix='release/',delimiter='/')[1][-1];print('Overture',rel)
        def one(k):
            kind,km,col,cond=WANT[k];t=time.time();f=[HOST+q.replace('=','%3D') for q in _list(prefix=rel+kind+'/')[0]];c=duckdb.connect()
            c.execute('INSTALL httpfs;LOAD httpfs;INSTALL spatial;LOAD spatial;SET enable_progress_bar=false');p=f'{O}/{k}.parquet'
            c.execute(f"COPY (SELECT {col} FROM read_parquet({f}) WHERE {_bbox(area,km)} AND {cond}) TO '{p}.tmp' (FORMAT parquet)");os.replace(p+'.tmp',p);print(' ',k,round(time.time()-t,1),'s')
        with ThreadPoolExecutor(2) as ex:list(ex.map(one,todo))
    c=duckdb.connect();out={}
    for k in WANT:
        r=c.execute(f"SELECT * FROM read_parquet('{O}/{k}.parquet')");n=[d[0] for d in r.description];out[k]=[dict(zip(n,v)) for v in r.fetchall()]
    return out
if __name__=='__main__':
    from area import AREA
    for k,v in load(AREA,True).items():print(k,len(v),v[:2] if k!='roads' else '')
