"""PLATEAU（国土交通省の3D都市モデル）から、沿道の建物の高さ・階数・用途を取り寄せる → .route/plateau.pkl
要 DracoPy。素材は .route/plateau/ に置く"""
import json,os,struct,math,pickle,urllib.request,urllib.parse,numpy as np,DracoPy
from concurrent.futures import ProcessPoolExecutor,ThreadPoolExecutor
from geo import *
from area import AREA,TILES,TILE
P=D+'/plateau';CAT='https://api.plateauview.mlit.go.jp/datacatalog/plateau-datasets';TOWN=('足立区','葛飾区','草加市','八潮市','三郷市','越谷市','吉川市','松伏町')
def get(u,p):
    if not os.path.exists(p):
        for t in range(4):
            try:b=urllib.request.urlopen(urllib.request.Request(u,headers={'User-Agent':'driving-map-tool/1.0'}),timeout=60).read();open(p,'wb').write(b);break
            except Exception as e:err=e
        else:print('fail',u,err);return None
    return p
def near(bv):
    if 'region' not in bv:return True
    w,s,e,n=(math.degrees(v) for v in bv['region'][:4]);x0,z0=xz(w,n);x1,z1=xz(e,s)
    from shapely.geometry import box
    return AREA.buffer(20).intersects(box(x0,z0,x1,z1))
def walk(base,node,out):
    if not near(node['boundingVolume']):return
    for c in([node['content']] if 'content' in node else [])+node.get('contents',[]):out.append((urllib.parse.urljoin(base,c.get('uri') or c['url']),bool(node.get('children')),node.get('refine')))
    for ch in node.get('children',[]):walk(base,ch,out)
def geodetic(q):
    a=6378137;f=1/298.257223563;e2=f*(2-f);b=a*(1-f);r=np.hypot(q[:,0],q[:,1]);t=np.arctan2(q[:,2]*a,r*b);la=np.arctan2(q[:,2]+e2/(1-e2)*b*np.sin(t)**3,r-e2*a*np.cos(t)**3)
    return np.degrees(np.arctan2(q[:,1],q[:,0])),np.degrees(la),r/np.cos(la)-a/np.sqrt(1-e2*np.sin(la)**2)
def read(p):
    """1つの b3dm から、建物ごとの [中心 x,z, 範囲, 下と上の高さ, 属性]"""
    b=open(p,'rb').read();fj,fb,bj,bb=struct.unpack('<4I',b[12:28]);bt=json.loads(b[28+fj+fb:28+fj+fb+bj]) if bj else {};g=b[28+fj+fb+bj+bb:];ft=json.loads(b[28:28+fj])
    n=struct.unpack('<I',g[12:16])[0];j=json.loads(g[20:20+n]);bin=g[28+n:];rtc=np.array(j.get('extensions',{}).get('CESIUM_RTC',{}).get('center') or ft.get('RTC_CENTER') or [0,0,0]);pos=[];ids=[]
    for m in j['meshes']:
        for pr in m['primitives']:
            x=pr['extensions']['KHR_draco_mesh_compression'];v=j['bufferViews'][x['bufferView']];d=DracoPy.decode(bin[v.get('byteOffset',0):v.get('byteOffset',0)+v['byteLength']]);A=x['attributes']
            q=np.array(d.points).reshape(-1,3);k=A.get('_BATCHID',A.get('_FEATURE_ID_0'));i=np.array(d.get_attribute_by_unique_id(k)['data']).reshape(-1).round().astype(int);pos.append(np.c_[q[:,0],-q[:,2],q[:,1]]+rtc);ids.append(i)
    if not pos:return []
    q=np.concatenate(pos);i=np.concatenate(ids);lo,la,h=geodetic(q);X,Z=xz(lo,la);out=[];at=bt.get('attributes');o=np.argsort(i,kind='stable');i,X,Z,h=i[o],X[o],Z[o],h[o]
    for a,z in zip(np.r_[0,np.flatnonzero(np.diff(i))+1],np.r_[np.flatnonzero(np.diff(i))+1,len(i)]):
        k=int(i[a]);t={n:(v[k] if isinstance(v,list) else None) for n,v in bt.items()}
        out.append((float((X[a:z].min()+X[a:z].max())/2),float((Z[a:z].min()+Z[a:z].max())/2),float(np.ptp(X[a:z])),float(np.ptp(Z[a:z])),float(h[a:z].min()),float(h[a:z].max()),t))
    return out
if __name__=='__main__':
    os.makedirs(P,exist_ok=True);ds=json.load(open(get(CAT,D+'/plateau.json')))['datasets'];jobs=[]
    for q in ds:
        name=q.get('ward') or q.get('city')
        if name in TOWN and q.get('type_en')=='bldg' and str(q.get('lod'))=='1' and q.get('format')=='3D Tiles':
            t=json.load(open(get(q['url'],f"{P}/{q['id']}.json")));o=[];walk(q['url'],t['root'],o);print(name,q['year'],len(o));jobs+=[(u,f"{P}/{q['id']}_"+u.split('/lod1',1)[-1].rsplit('/',4)[-1].replace('/','_') if 0 else f"{P}/{q['id']}_"+urllib.parse.urlparse(u).path.split('/',4)[-1].replace('/','_')) for u,_,_ in o]
    with ThreadPoolExecutor(12) as ex:fs=[f for f in ex.map(lambda j:get(*j),jobs) if f]
    print(len(fs),sum(os.path.getsize(f) for f in fs)//1000,'kB')
    with ProcessPoolExecutor(3) as ex:B=[b for r in ex.map(read,fs,chunksize=4) for b in r]
    T=set(TILES);B=[b for b in B if (int(b[0]//TILE),int(b[1]//TILE)) in T];pickle.dump(B,open(D+'/plateau.pkl','wb'));print(len(B),'棟');print(B[0])
