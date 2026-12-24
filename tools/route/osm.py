"""OpenStreetMap の道路を読む"""
import glob,pickle,os,xml.etree.ElementTree as ET
from geo import *
def load():
    p=D+'/osm.pkl'
    if os.path.exists(p):return pickle.load(open(p,'rb'))
    nd={};wy={}
    for f in glob.glob(D+'/osm/*.xml'):
        for e in ET.parse(f).getroot():
            t={x.get('k'):x.get('v') for x in e.findall('tag')}
            if e.tag=='node':nd[int(e.get('id'))]=(*xz(float(e.get('lon')),float(e.get('lat'))),t)
            elif e.tag=='way':wy[int(e.get('id'))]=(t,[int(x.get('ref')) for x in e.findall('nd')])
    pickle.dump((nd,wy),open(p,'wb'));return nd,wy
