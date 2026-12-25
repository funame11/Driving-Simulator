"""名前を出す店や施設。OpenStreetMap と Overture Maps を突き合わせ、同じ店を1つにまとめて、建物に割り当てる"""
import collections,math,re,unicodedata
import numpy as np
from shapely.geometry import Point
from shapely.strtree import STRtree
from geo import *
TILE=256
# 施設の種類 → ゲームの側の色分けと、店先の種類
FAR=set()          # 日本中の市区町村の名前。signs.py が入れる
CAT=dict(convenience=1,supermarket=2,department_store=2,mall=2,variety_store=2,chemist=3,pharmacy=3,drugstore=3,restaurant=4,fast_food=5,cafe=6,pub=7,bar=7,biergarten=7,izakaya=7,bank=8,post_office=9,doctors=10,clinic=10,dentist=11,hospital=10,
 veterinary=10,fuel=12,car=13,car_repair=13,car_parts=13,tyres=13,motorcycle=13,bicycle=13,clothes=14,shoes=14,laundry=15,dry_cleaning=15,hairdresser=16,beauty=16,bakery=17,pastry=17,confectionery=17,books=18,stationery=18,electronics=19,mobile_phone=19,
 school=20,kindergarten=20,university=20,college=20,library=20,townhall=20,police=21,fire_station=22,community_centre=20,public_building=20,theatre=20,museum=20,sports_centre=23,fitness_centre=23,karaoke_box=24,hotel=25,hostel=25,doityourself=2,hardware=2,furniture=2,
 florist=26,garden_centre=26,estate_agent=27,insurance=27,prep_school=28,cram_school=28,language_school=28,driving_school=28,music_school=28)
SKIP={'parking','bicycle_parking','bicycle_rental','motorcycle_parking','car_sharing','vending_machine','bench','toilets','place_of_worship','social_facility','childcare','love_hotel','stripclub','brothel','gambling','adult_gaming_centre','erotic','atm','shelter','waste_disposal','smoking_area','letter_box','post_box','telephone','drinking_water','fountain','charging_station','taxi','grave_yard'}
# Overture の分類 → 上と同じ番号。細かい分類から順に、上の分類へさかのぼって当てる。0 は出さない
UP=dict(convenience_store=1,grocery_store=2,department_store=2,shopping_mall=2,discount_store=2,warehouse_club_store=2,superstore=2,hardware_home_and_garden_store=2,pharmacy_and_drug_store=3,fast_food_restaurant=5,cafe=6,coffee_shop=6,tea_room=6,restaurant=4,
 alcoholic_beverage_venue=7,bakery=17,candy_store=17,dessert_shop=17,delicatessen=40,casual_eatery=6,bank_or_credit_union=8,post_office=9,dental_clinic=11,hospital=10,outpatient_care_facility=10,veterinary_care=10,gas_station=12,vehicle_dealer=13,automotive_service=13,
 motorcycle_service=13,vehicle_parts_store=13,bike_repair_maintenance=13,fashion_and_apparel_store=14,laundry_service=15,hair_salon=16,barber=16,beauty_salon=16,nail_salon=16,books_music_and_video_store=18,office_supply_store=18,electronics_store=19,
 school=20,college_university=20,library=20,town_hall=20,community_center=20,museum=20,theatre_venue=20,movie_theater=20,police_station=21,fire_station=22,gym=23,fitness_studio=23,sporting_goods_store=40,hotel=25,flowers_and_gifts_store=26,real_estate_service=27,insurance_agency=27,
 specialty_school=28,tutoring_service=28,test_preparation=28,karaoke_venue=24,food_and_beverage_store=40,second_hand_store=40,specialty_store=40,b2b_service=30,corporate_or_business_office=30,building_or_construction_service=30,contractor=30,printing_service=30,
 atm=0,smoke_and_vape_store=0,behavioral_or_mental_health_clinic=0,reproductive_perinatal_and_womens_care=0,adult_store=0,pawn_shop=0)
LEAD=[1,2,12,5,4,3,8,9,20,10,11,13]
JUNK=re.compile(r'^.{2,4}[区市町]立?$|自宅|実家|我が家|の家$|社宅|寮$|トイレ|手洗|駐車場|駐輪|バス停|停留所|バース$|閉店|閉業|旧|跡地?$|予定地|工事|ATM|専用|職員室|経理部|管理室|事務局|売店$|商店街|通り$|会場|グラ[ウン]+ド|予約|採用|求人|https?:|＠|@')
JA=re.compile(r'[ぁ-んァ-ヶ一-龠]')
# 名前が変わったり、なくなったりした全国の店。公開データには、古い名前のまま残っていることがある
GONE=re.compile(r'^(サンクス|サークルK|エーエム・?ピーエム|am/?pm|スリーエフ|ココストア|昭和シェル|シェル石油|エッソ|モービル|ゼネラル|JOMO|三菱東京U?FJ|りそな銀行ATM|ダイナシティ|ウィルコム|ツーカー|ボーダフォン)',re.I)
def flat(n):return re.sub(r'[\s・･\-－‐―ー()（）「」&＆.．,、。\'’]','',unicodedata.normalize('NFKC',n or '')).lower()
def tidy(n,brand=''):
    n=re.sub(r'\s+',' ',unicodedata.normalize('NFKC',n or '')).strip();n=re.sub(r'^[(]?[株有合][)]|[(]?[株有][)]$','',n).strip()
    if brand and n.startswith(brand):n=brand
    n=re.sub(r'[(\[【].*?[)\]】]','',n);n=re.sub(r'^(株式会社|有限会社|合同会社|医療法人(社団|財団)?|社団法人|一般社団法人)\s*|\s*(株式会社|有限会社|合同会社)$','',n).strip();p=n.split(' ')
    if len(p)>1 and p[-1].endswith('店') and len(p[0])>1:n=p[0]
    return n if 1<len(n)<=16 else ''
def osm(nd,wy):
    P=[]
    def add(x,z,t):
        v=next((t[k] for k in('shop','amenity','office','tourism','leisure','healthcare','craft') if k in t),None)
        if v is None or v in SKIP or any(q in t for q in('disused','abandoned')) or t.get('operational_status')=='closed':return
        n=tidy(t.get('name') or t.get('brand'),t.get('brand',''));c=CAT.get(v,40 if 'shop' in t else 30 if 'office' in t or 'craft' in t else 0)
        if n and c:P.append((x,z,n,c))
    for x,z,t in nd.values():
        if len(t)>1:add(x,z,t)
    for t,ns in wy.values():
        q=[nd[n][:2] for n in ns if n in nd]
        if len(q)>3 and any(k in t for k in('shop','amenity','office','tourism','leisure','healthcare')):
            p=np.array(q);w,h=np.ptp(p,0)
            if w*h<9000:add(*p.mean(0),t)
    return P
def more(rows,towns):
    """Overture の施設。確かさの低いもの、個人が付けた印らしいもの、なくなった店、日本語でない個人店の名前は使わない。towns は町や駅の {名前: 場所の一覧}"""
    P=[];say=collections.defaultdict(collections.Counter)
    for q in rows:                                  # ローマ字で書かれた全国の店は、日本でいちばんよく書かれている名前にそろえる
        if q['brand'] and JA.search(q['name']):say[q['brand']][tidy(q['name'],q['brand'])]+=1
    ja={b:c.most_common(1)[0][0] for b,c in say.items() if c.most_common(1)[0][1]>2 and c.most_common(1)[0][0]}
    def lost(n):
        """「八潮店」のように町の名前だけのものと、「会津若松店」のように遠い町の支店"""
        m=re.fullmatch(r'(.*?)(本店|支店|営業所|店)',n)
        if m and (m[1] in towns or re.fullmatch(r'.{0,2}(環七|環八|国道|駅前|北口|南口|東口|西口).{0,4}',m[1]) or any(m[1].startswith(t) and m[1][len(t):] in towns for t in(m[1][:2],m[1][:3]) if t in towns)):return True
        t=next((m[1][i:] for i in range(1,len(m[1])-1) if m[1][i:] in FAR),None) if m else None
        return bool(t) and t not in towns
    for q in rows:
        if q['conf']<.7 or q['st'] not in(None,'open') or JUNK.search(q['name']) or GONE.search(unicodedata.normalize('NFKC',q['name'])):continue
        c=next((UP[u] for u in reversed(q['up'] or []) if u in UP),0);n=tidy(q['name'],q['brand'] or '');x,z=xz(q['lon'],q['lat'])
        if not JA.search(n):n=ja.get(q['brand'],n if q['brand'] and len(flat(n))>3 else '')
        if not c or not n or c==25 and not q['brand'] or lost(n):continue
        P.append((x,z,n,c,q['conf']))
    return sorted(P,key=lambda p:-p[4])
def alike(a,b):
    a,b=flat(a),flat(b);s,l=sorted((a,b),key=len);return bool(s) and (s==l or len(s)>2 and s in l)
def assign(B,E,A,O,stations):
    """{区画: [[建物の番号, 正面, 名前, 種類, …]]}。A は確かなほう（OSM）、O は足すほう"""
    big=STRtree([e['line'] for e in E]);T=STRtree([b['g'] for b in B]);at=collections.defaultdict(list);H=collections.defaultdict(list);same=0;n0=n1=0
    room=lambda b:max(1,min(9,round(b['g'].area*max(1,min(3,b['floors']))/90)))
    for src,P,reach in((0,A,9),(1,O,6)):
        for x,z,n,k,*_ in P:
            c=(int(x//120),int(z//120));near=[q for i in(-1,0,1) for j in(-1,0,1) for q in at[c[0]+i,c[1]+j]]
            if any(math.dist(q[:2],(x,z))<120 and alike(q[2],n) for q in near):same+=1;continue
            p=Point(x,z);i=int(T.nearest(p));b=B[i]
            if b['g'].distance(p)>reach or b['g'].area<18 or b['kind']==2 and src==0:continue
            if big.query(b['g'].buffer(70),'intersects').size==0:continue
            if src and (len(H[i])>=room(b) or b['kind']==2):continue
            at[c].append((x,z,n));H[i].append((n,k));n0+=src==0;n1+=src
    idx={};c=collections.Counter();out=collections.defaultdict(list)
    for i,b in enumerate(B):k=(int(b['x']//TILE),int(b['z']//TILE));idx[i]=(k,c[k]);c[k]+=1
    H={i:l for i,l in H.items() if l}
    st=[(*xz(s['lon'],s['lat']),re.sub(r'駅$|[（(].*','',s['name'])) for s in stations]      # 駅の建物には、中の店ではなく、駅の名前を出す
    for i,b in enumerate(B):
        if b['kind']!=7:continue
        q=sorted((b['g'].distance(Point(s[:2])),s[2]) for s in st);q=[s for s in q if s[0]<300]
        if q:H[i]=[(next((s[1] for s in q if s[1] in (b['name'] or '')),q[0][1])+'駅',50)]
    for i,l in H.items():
        b=B[i];g=b['g'].centroid;e=E[int(big.nearest(g))]['line'];q=e.interpolate(e.project(g));f=b['front']
        if b['g'].distance(q)<32:f=round((math.atan2(q.x-g.x,q.y-g.y)-b['rot'])/(math.pi/2))%4
        l.sort(key=lambda q:LEAD.index(q[1]) if q[1] in LEAD else 50);(i_,j_),n=idx[i];out[f'{i_},{j_}'].append([n,int(f),*[v for q in l[:9] for v in q]])
    print('名前',n0+n1,f'（OpenStreetMap {n0}、Overture で足した分 {n1}、同じ店としてまとめた {same}）建物',len(H));return out,set(H)
