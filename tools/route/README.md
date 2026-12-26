# 関東の街のデータの作り直し

`public/route` の中身を、公開されている地図から作る道具です。ゲームを動かすだけなら、いりません。いま入っているのは、約 22 km² の街と、そこからつながる約 27 km の幹線道路です。

必要なもの：Python 3（`numpy scipy shapely opencv-python-headless mapbox_earcut mapbox_vector_tile DracoPy duckdb torch`）と、`npm ci` を済ませた Node.js、空き容量 4.5 GB ほど。途中のファイルは、リポジトリの直下の `.route/` に置かれます。

```sh
cd tools/route
python3 fetch.py                      # 道順を決めて、地図・標高・航空写真を集める
python3 plateau.py                    # 建物の実際の高さ・階数・用途を集める（約1.1 GB）
python3 roads.py                      # 地図の升目に分かれた道路・水面・建物の形をつなぐ
python3 build.py ../../public/route   # 区画に分けて書き出す（約15分。`--fill` で建物から、`--tiles` で書き出しだけ、`--index` で一覧だけをやり直す）
python3 walls.py ../../public/route   # 遠くで見せる建物の写真を足す（約1.1 GB。build.py を動かしたら、必ずこれも動かす）
python3 signs.py ../../public/route   # 看板・駅名・標識・町名・街路樹を足す（約1分。build.py と walls.py のあとに、必ず動かす）
python3 roof.py                       # 屋根の形を決める（約1.1 GB、10分ほど。build.py のあとに動かす）
node map.mjs ../../public/route       # 地図の画面の下絵を作る（数秒。これも build.py のあとに動かす）
```

- `area.py` 作る範囲（256 m 四方の区画の一覧）
- `ward.py` 道に沿った帯のほかに、面で作る範囲
- `graph.py` `net.py` 幹線の交差点、車線、停止線、歩道の形
- `lanes.mjs` `lanes.ts` ゲームと同じ計算で車線の線を出す。`build.py` は、その通り道を必ず車道にする
- `over.py` 頭上の高速道路・線路・歩道橋の高さと、柱の位置を決める
- `landmark.py` 手で形を作る建物（綾瀬駅）の敷地。ここには自動の建物・線路・道を置かない。ゲーム側の `src/world/ayase-site.ts` と同じ場所にする
- `cycle.py` 自転車の青い通行帯と矢羽根が、どの道のどちら側にあるかを OpenStreetMap から求める
- `height.py` 標高から、道の勾配・土手・橋・川底の高さを決める。橋へ上る坂と側道が並ぶところは、1 m ごとの升目で段差を表す
- `build.py` 建物、木、塀、駐車場、地面の写真をまとめ、区画ごとに書き出す
- `walls.py` 写真つきの建物を、`build.py` の建物に対応づけて、写真を縮めて明るさをそろえる。写真が公開されているのは、ほとんどが北千住駅と綾瀬駅のまわり
- `signs.py` 名前と標識をまとめて書く。最後に「抜けの検査」として、名前のない店・行き先のない標識などの数を出す（`.route/gaps.json` にも残る）
- `roof.py` 建物ごとに、平ら・切妻・寄棟・片流れと棟の向きを決める。綾瀬駅と北千住駅のまわりの約2900棟は PLATEAU の屋根つきの建物から測り、ほかは、その棟を手本に航空写真から見分ける
- `overture.py` Overture Maps のいちばん新しい版から、作る範囲の店・道・町・駅を取り寄せる。取り直すときは `python3 overture.py`
- `places.py` OpenStreetMap と Overture の同じ店を1つにまとめ、なくなった店や店名でないものを除いて、建物に割り当てる
- `dest.py` 案内標識の行き先を、道を先までたどって選ぶ
- `map.mjs` 区画のファイルから、道・建物・水面を 2 m に1マスの絵にして、1つにまとめる

書き出すファイル：

- `index.bin` 道路網、信号、線路、区画の一覧（gzip した JSON）
- `列_行.bin` 区画の形（gzip。並びは `ginza.bin` と同じ `[見出しの長さ u32][見出し JSON][配列…]`）
- `列_行.webp` 区画の地面の写真（50 cm に1点）
- `列_行.wall.bin` `列_行.wall.webp` 遠くで見せる建物の形と写真（ある区画だけ）
- `names.bin` 看板・駅名・標識・町名・街路樹（gzip した JSON）
- `roof.bin` 建物ごとの屋根の形（gzip。1棟4バイト。並びは `roof.py` の `write` のとおり）
- `map.bin` 地図の画面の下絵（gzip）

座標の原点は北緯 35.87 度・東経 139.84 度で、x が東、z が南、単位は m です。読み方は `src/world/route-data.ts` にあります。
