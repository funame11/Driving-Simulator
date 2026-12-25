"""作る範囲：幹線の道のり（駅からの距離の範囲）の沿道と、面で作る街。区間を足すときは SPAN、街を足すときは ward.py を変える"""
import json,numpy as np
from shapely.geometry import LineString,box
from geo import *
from ward import *
import os
SPAN=tuple(int(v) for v in os.environ.get('SPAN','150,27164').split(','))      # 七光台駅 → 綾瀬駅
REACH=360            # 道の両側に作る幅 [m]
TILE=256
_r=json.load(open(D+'/route.json'))['routes'][0]
ROUTE=[xz(*c) for c in _r['geometry']['coordinates']][::-1]
_s=np.r_[0,np.cumsum(np.hypot(*np.diff(np.array(ROUTE),axis=0).T))]
LINE=LineString([p for p,s in zip(ROUTE,_s) if SPAN[0]<=s<=SPAN[1]])
AREA=LINE.buffer(REACH).union(WARD.buffer(EDGE,join_style=2,mitre_limit=2))
TILES=sorted({(i,j) for i in range(int(AREA.bounds[0]//TILE),int(AREA.bounds[2]//TILE)+1) for j in range(int(AREA.bounds[1]//TILE),int(AREA.bounds[3]//TILE)+1)
  if box(i*TILE,j*TILE,(i+1)*TILE,(j+1)*TILE).intersection(AREA).area>TILE*TILE*.12})
BAND=1024            # 大きな面を南北に切り分けて扱う幅 [m]
def bands(g,pad=70):
    """長い面を、南北の帯に切っておく。{帯の番号: 面}"""
    import shapely
    x0,z0,x1,z1=AREA.buffer(400).bounds;return {k:shapely.clip_by_rect(g,x0,k*BAND-pad,x1,(k+1)*BAND+pad) for k in range(int(z0//BAND),int(z1//BAND)+1)}
def cells(g,pad=30):
    """面を、区画ごとに切っておく。{(列,行): 面}"""
    import shapely
    B=bands(g,pad+4);out={}
    for i,j in {(i+a,j+b) for i,j in TILES for a in(-1,0,1) for b in(-1,0,1)}:
        q=B.get(j*TILE//BAND)
        if q is not None:out[i,j]=shapely.clip_by_rect(q,i*TILE-pad,j*TILE-pad,(i+1)*TILE+pad,(j+1)*TILE+pad)
    return out
def near(B,z0,z1):
    """帯から、z0〜z1 にかかる面を取り出す"""
    from shapely.ops import unary_union
    ks=[k for k in range(int(z0//BAND),int(z1//BAND)+1) if k in B];return B[ks[0]] if len(ks)==1 else unary_union([B[k] for k in ks])
