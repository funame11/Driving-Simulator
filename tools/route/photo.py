"""航空写真を、好きな場所の色として引けるようにする"""
import cv2,numpy as np,os
from geo import *
_c={}
def tile(X,Y):
    if (X,Y) not in _c:
        p=f'{D}/photo/{X}_{Y}.jpg';_c[X,Y]=cv2.imread(p) if os.path.exists(p) and os.path.getsize(p) else None
    return _c[X,Y]
def sample(x,z):
    """x, z は同じ形の配列。BGR を返す（写真のないところは 0）"""
    n=2**18;lon=LON0+x/KE;lat=np.radians(LAT0-z/KN);U=(lon+180)/360*n*256-.5;V=(1-np.arcsinh(np.tan(lat))/np.pi)/2*n*256-.5
    X0,Y0=int(U.min()//256),int(V.min()//256);X1,Y1=int((U.max()+1)//256),int((V.max()+1)//256)
    M=np.zeros(((Y1-Y0+1)*256,(X1-X0+1)*256,3),np.uint8)
    for a in range(X0,X1+1):
        for b in range(Y0,Y1+1):
            t=tile(a,b)
            if t is not None:M[(b-Y0)*256:(b-Y0+1)*256,(a-X0)*256:(a-X0+1)*256]=t
    return cv2.remap(M,(U-X0*256).astype(np.float32),(V-Y0*256).astype(np.float32),cv2.INTER_CUBIC,borderMode=cv2.BORDER_REPLICATE)
