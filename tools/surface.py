"""壁と屋根の質感をまとめた src/assets/surface.webp を作る。素材は ambientCG（CC0）で、.route/surface/ に置く。
縦に LAYERS の順で並ぶ。明るさ Y に表面の濃淡（平均 0.5）、色差 Cb・Cr に凹凸の向き（右・上。ばらつきを 0.085 にそろえ、±0.25 まで）を入れる。
横長の素材は正方形に縮めるので、使う側で横幅を広げる"""
import io,os,sys,urllib.request,zipfile
from concurrent.futures import ThreadPoolExecutor
import cv2,numpy as np
HERE=os.path.dirname(os.path.abspath(__file__));D=HERE+'/../.route/surface';N=512
# 名前, 濃淡の強さ, 凹凸の強さ。並びは src/world/street-skin.ts の GRAIN と同じ
LAYERS=[('Plaster004',1.,1.),('PaintedPlaster017',1.,1.),('Concrete036',1.,1.),('Planks037B',.9,1.),('Bricks102',.85,1.),('Bricks101',.8,1.),('Concrete048',1.,1.),('RoofingTiles013A',1.,1.),('RoofingTiles015A',.8,1.),('RoofingTiles003',.5,1.)]
def get(n):
    p=f'{D}/{n}.zip'
    if not os.path.exists(p):
        os.makedirs(D,exist_ok=True);r=urllib.request.Request(f'https://ambientcg.com/get?file={n}_1K-JPG.zip',headers={'User-Agent':'driving-map-tool/1.0'});b=urllib.request.urlopen(r,timeout=90).read();open(p,'wb').write(b)
    z=zipfile.ZipFile(p);im=lambda k:cv2.imdecode(np.frombuffer(z.read(next(f for f in z.namelist() if f.endswith(k+'.jpg'))),np.uint8),1)[...,::-1].astype(np.float32)/255
    return im('_Color'),im('_NormalGL')
def layer(a):
    (n,ks,kn),(c,g)=a,get(a[0]);fit=lambda q:cv2.resize(q,(N,N),interpolation=cv2.INTER_AREA)
    l=fit((c**2.2)@np.float32([.2126,.7152,.0722]));wide=cv2.GaussianBlur(np.tile(l,(3,3)),(0,0),N/5)[N:2*N,N:2*N];l=l/(wide*.7+l.mean()*.3);l=np.minimum(l,np.percentile(l,97.5));l=np.clip(.5*(1+(l/l.mean()-1)*ks),.02,.98)      # 欠けなどの白い点は、くり返すと目立つ
    g=fit(g)*2-1;s=g[...,:2]/np.maximum(g[...,2:],.2);s-=s.mean((0,1));s=np.clip(s/s.std()*.085*kn,-.25,.25);print(n,'濃淡',l.std().round(3),'凹凸',s.std().round(3),c.shape)
    y,b,r=l,s[...,0],s[...,1];k=np.stack([y+1.402*r,y-.344136*b-.714136*r,y+1.772*b],-1);return np.uint8(np.clip(k*255+.5,0,255))
if __name__=='__main__':
    with ThreadPoolExecutor(4) as ex:L=list(ex.map(layer,LAYERS))
    im=np.vstack(L);from PIL import Image
    p=HERE+'/../src/assets/surface.webp';Image.fromarray(im).save(p,quality=int(sys.argv[1]) if len(sys.argv)>1 else 62,method=6);print(im.shape,os.path.getsize(p))
