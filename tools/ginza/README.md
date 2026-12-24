# 銀座のデータの作り直し

`src/assets/ginza` の中身（`ginza.bin` と `ginza-*.webp`）を、PLATEAU の 3D Tiles から作る道具です。ゲームを動かすだけなら、いりません。

必要なもの：Python 3（`numpy shapely opencv-python-headless mapbox_earcut`）、Node.js（`npm i --no-save draco3d sharp playwright`）、空き容量 1 GB ほど。途中のファイルは、リポジトリの直下の `.ginza/` に置かれます。

```sh
cd tools/ginza
python3 fetch.py 420                                # 半径 420 m のタイルを取ってくる
for n in bldg tran frn; do node dump.mjs $n; done   # Draco を解いて、銀座四丁目を原点にした座標へ
python3 prep.py && python3 pts.py                   # 地面をならし、車道・歩道・島・高架に分ける
python3 serve.py & node vis.mjs 4                   # 道の上から見える面を調べる（数分）
python3 walls.py 0.5                                # 見える面だけ、近さに合わせた細かさで写真を写し取る
python3 pack.py 45 ../../src/assets/ginza           # 写真を 2048×2048 のページにまとめ、書き出す
```

座標は、中央通りが z 軸、晴海通りが x 軸になるように回してあります（-z が京橋の方向、-x が日比谷の方向）。
`ginza.bin` は gzip で、`[見出しの長さ u32][見出し JSON][配列…]` の並びです。読み方は `src/world/ginza-data.ts` にあります。
