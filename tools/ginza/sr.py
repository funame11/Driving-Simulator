# 整えた壁の写真を高精細化し、道からの近さに合わせた細かさで切り分ける
import pickle,numpy as np,cv2,sys,time,torch
from multiprocessing import get_context
from shapely.geometry import Polygon,box
from shapely.ops import unary_union
import mapbox_earcut as earcut
O='../../.ginza/out/';S=6.;K,M=130.,12.
ONLY={int(q) for q in sys.argv[1:]} # 建物番号を渡すと、その建物だけをやり直す
NEARSR=27. # これより道に近い壁だけを高精細化する
def run(a):
    k,n=a
    from spandrel import ModelLoader
    torch.set_num_threads(1);torch.set_grad_enabled(False);net=ModelLoader().load_from_file('../../.ginza/realesr-general-x4v3.safetensors').model.eval()
    R=pickle.load(open(O+'walls_full.pkl','rb'));X={x[0]:x[1] for x in pickle.load(open(O+'fixed.pkl','rb'))}
    def up(im,T=320,P=10):
        H,W=im.shape[:2];o=np.zeros((H*4,W*4,3),'u1');e=cv2.copyMakeBorder(im,P,P,P,P,cv2.BORDER_REPLICATE)
        for y in range(0,H,T):
            for x in range(0,W,T):
                h,w=min(T,H-y),min(T,W-x);q=e[y:y+h+2*P,x:x+w+2*P]
                z=net(torch.from_numpy(q[:,:,::-1].copy()).permute(2,0,1)[None].float()/255)[0].clamp(0,1).permute(1,2,0).numpy()
                o[y*4:(y+h)*4,x*4:(x+w)*4]=(z[P*4:P*4+h*4,P*4:P*4+w*4,::-1]*255).round()
        return o
    X=sorted(X.items(),key=lambda x:x[0]);X=[(i,im) for i,im in X if R[i]['d']<NEARSR and (not ONLY or R[i]['b'] in ONLY)]
    # 大きさをそろえて分担する
    X.sort(key=lambda x:-x[1].size);X=X[k::n];out={};t0=time.time();tot=sum(x[1].size for x in X);dn=0;last=0
    for i,im in X:
        d=max(R[i]['d'],1);f=min(4.,max(1.,(min(K/d,M) if R[i]['b'] not in (863,1571) else 18.)/S*1.02));z=up(im)
        out[i]=cv2.resize(z,(max(1,round(im.shape[1]*f)),max(1,round(im.shape[0]*f))),interpolation=cv2.INTER_AREA);dn+=im.size
        if time.time()-last>30:last=time.time();print(k,round(dn/tot,3),round(last-t0),flush=True)
    pickle.dump(out,open(O+f'{"re" if ONLY else ""}big{k}.pkl','wb'));return len(out)
if __name__=='__main__':
    with get_context('spawn').Pool(4) as p:print(p.map(run,[(k,4) for k in range(4)],1))
