# 綾瀬から七光台へ向かう道のデータの作り直し

`public/route` の中身を、公開されている地図から作る道具です。ゲームを動かすだけなら、いりません。いま入っているのは、七光台駅から野田橋の松伏側までの約 5 km です。

必要なもの：Python 3（`numpy scipy shapely opencv-python-headless mapbox_earcut mapbox_vector_tile`）、空き容量 500 MB ほど。途中のファイルは、リポジトリの直下の `.route/` に置かれます。

```sh
cd tools/route
python3 fetch.py                      # 道順を決めて、地図・標高・航空写真を集める
python3 roads.py                      # 地図の升目に分かれた道路・水面・建物の形をつなぐ
python3 build.py ../../public/route   # 区画に分けて書き出す（約30秒）
```

- `area.py` 作る範囲（256 m 四方の区画の一覧）
- `graph.py` `net.py` 幹線の交差点、車線、停止線、歩道の形
- `height.py` 標高から、道の勾配・土手・橋・川底の高さを決める
- `build.py` 建物、木、塀、駐車場、地面の写真をまとめ、区画ごとに書き出す

書き出すファイル：

- `index.bin` 道路網、信号、線路、区画の一覧（gzip した JSON）
- `列_行.bin` 区画の形（gzip。並びは `ginza.bin` と同じ `[見出しの長さ u32][見出し JSON][配列…]`）
- `列_行.webp` 区画の地面の写真（50 cm に1点）

座標の原点は北緯 35.87 度・東経 139.84 度で、x が東、z が南、単位は m です。読み方は `src/world/route-data.ts` にあります。
