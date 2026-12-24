import json,sys,os,math,urllib.request,urllib.parse,concurrent.futures as cf
D='../../.ginza/data'
CAT='https://api.plateauview.mlit.go.jp/datacatalog/plateau-datasets'
os.makedirs(D,exist_ok=True)
if not os.path.exists(D+'/ds.json'): urllib.request.urlretrieve(CAT,D+'/ds.json')
ds=json.load(open(D+'/ds.json'))['datasets']
want={('bldg','2',True):'bldg',('tran','3',True):'tran',('frn','3',True):'frn',('veg','3',True):'veg',('brid','3',True):'brid'}
C=(35.67138,139.76497); R=float(sys.argv[1]) if len(sys.argv)>1 else 420
def get(u,p):
    if os.path.exists(p): return
    os.makedirs(os.path.dirname(p),exist_ok=True)
    for t in range(4):
        try:
            b=urllib.request.urlopen(u,timeout=90).read(); open(p,'wb').write(b); return
        except Exception as e: err=e
    print('fail',u,err)
def ecef(lat,lon,h=0):
    a=6378137;f=1/298.257223563;e=f*(2-f);la=math.radians(lat);lo=math.radians(lon)
    N=a/math.sqrt(1-e*math.sin(la)**2)
    return ((N+h)*math.cos(la)*math.cos(lo),(N+h)*math.cos(la)*math.sin(lo),(N*(1-e)+h)*math.sin(la))
dl=R/111000;dn=R/(111320*math.cos(math.radians(C[0])))
def hit(bv):
    if 'region' in bv:
        w,s,e,n=[math.degrees(v) for v in bv['region'][:4]]
        return w<C[1]+dn and e>C[1]-dn and s<C[0]+dl and n>C[0]-dl
    return True
jobs=[]
def walk(base,q,node,name,depth=0):
    if not hit(node['boundingVolume']): return
    for c in ([node['content']] if 'content' in node else [])+node.get('contents',[]):
        u=c.get('uri') or c.get('url')
        jobs.append((name,urllib.parse.urljoin(base,u),node.get('geometricError'),depth,bool(node.get('children')),node.get('refine')))
    for ch in node.get('children',[]): walk(base,q,ch,name,depth+1)
for x in ds:
    if x.get('city') not in ('中央区','千代田区') or x.get('format')!='3D Tiles': continue
    other=x['city']!='中央区'
    k=(x['type_en'],str(x['lod']),x.get('texture'))
    if k not in want or (other and x['type_en'] not in ('bldg',)): continue
    name=want[k]
    if x['type_en']=='veg': name='veg_'+('tree' if '単独木' in x['name'] else 'cover')
    p=f'{D}/{name}/tileset{"-13101" if other else ""}.json'; get(x['url'],p); t=json.load(open(p))
    walk(x['url'],'',t['root'],name)
print(len(jobs)); 
def run(j):
    name,u,ge,d,hc,rf=j; p=f'{D}/{name}/'+('c_' if '13101' in u else '')+u.split('/',7)[-1].split('/',1)[-1].replace('/','_'); get(u,p); return (name,d,hc,rf,ge,os.path.getsize(p) if os.path.exists(p) else -1,p)
with cf.ThreadPoolExecutor(12) as ex: res=list(ex.map(run,jobs))
json.dump(res,open(D+'/tiles.json','w'))
from collections import defaultdict
s=defaultdict(lambda:[0,0])
for r in res: s[(r[0],r[1],r[2],r[3])][0]+=1; s[(r[0],r[1],r[2],r[3])][1]+=r[5]
for k in sorted(s,key=str): print(k,s[k])
