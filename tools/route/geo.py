"""地図の座標とゲームの座標の変換と、ファイルの取得。x は東、z は南が正 [m]"""
import math,os,time,urllib.request
D=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../../.route')
LAT0,LON0=35.8700,139.8400
_a=6378137.0;_f=1/298.257222101;_e=_f*(2-_f);_s=math.sin(math.radians(LAT0))**2
KN=math.radians(1)*_a*(1-_e)/(1-_e*_s)**1.5
KE=math.radians(1)*_a/math.sqrt(1-_e*_s)*math.cos(math.radians(LAT0))
def xz(lon,lat):return (lon-LON0)*KE,-(lat-LAT0)*KN
def lonlat(x,z):return LON0+x/KE,LAT0-z/KN
def merc(lon,lat,zoom):
    n=2**zoom;return (lon+180)/360*n,(1-math.asinh(math.tan(math.radians(lat)))/math.pi)/2*n
def unmerc(X,Y,zoom):
    n=2**zoom;return X/n*360-180,math.degrees(math.atan(math.sinh(math.pi*(1-2*Y/n))))
def get(url,name=None):
    p=name and os.path.join(D,name)
    if p and os.path.exists(p):return open(p,'rb').read()
    err=None
    for i in range(3):
        try:
            b=urllib.request.urlopen(urllib.request.Request(url,headers={'User-Agent':'driving-map-tool/1.0'}),timeout=40).read()
            if p:
                os.makedirs(os.path.dirname(p),exist_ok=True);open(p,'wb').write(b)
            return b
        except urllib.error.HTTPError as e:
            if e.code==404:
                if p:os.makedirs(os.path.dirname(p),exist_ok=True);open(p,'wb').write(b'')
                return b''
            err=e
        except Exception as e:err=e
        time.sleep(1.5)
    raise err
