import pickle,json,numpy as np
from shapely.geometry import Point,box
d=pickle.load(open('../../.ginza/out/prep.pkl','rb'))
r=d['road'].intersection(box(-262,-290,300,300)).buffer(-1.2)
import random;random.seed(1);P=[]
S=11
for i in range(-24,28):
    for j in range(-27,28):
        x=i*S+random.uniform(-3,3);z=j*S+random.uniform(-3,3)
        if r.contains(Point(x,z)):P.append([round(x,1),round(z,1)])
print(len(P));json.dump(P,open('../../.ginza/out/pts.json','w'))
