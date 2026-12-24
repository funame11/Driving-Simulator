"""作る区間（駅からの道のりの範囲）と、沿道の範囲。区間を足すときは SPAN を変える"""
import json,numpy as np
from shapely.geometry import LineString,box
from geo import *
import os
SPAN=(150,4480)      # 七光台駅 → 野田橋を渡ったところ
REACH=360            # 道の両側に作る幅 [m]
TILE=256
_r=json.load(open(D+'/route.json'))['routes'][0]
ROUTE=[xz(*c) for c in _r['geometry']['coordinates']][::-1]
_s=np.r_[0,np.cumsum(np.hypot(*np.diff(np.array(ROUTE),axis=0).T))]
LINE=LineString([p for p,s in zip(ROUTE,_s) if SPAN[0]<=s<=SPAN[1]])
AREA=LINE.buffer(REACH)
TILES=sorted({(i,j) for i in range(int(AREA.bounds[0]//TILE),int(AREA.bounds[2]//TILE)+1) for j in range(int(AREA.bounds[1]//TILE),int(AREA.bounds[3]//TILE)+1)
  if box(i*TILE,j*TILE,(i+1)*TILE,(j+1)*TILE).intersection(AREA).area>TILE*TILE*.12})
