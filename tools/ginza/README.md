# 銀座のデータの作り直し

`src/assets/ginza` の中身（`ginza.bin` と `ginza-*.webp`）を、PLATEAU の 3D Tiles から作る道具です。ゲームを動かすだけなら、いりません。

必要なもの：Python 3（`numpy shapely opencv-python-headless mapbox_earcut embreex trimesh torch spandrel`）、Node.js（`npm i --no-save draco3d sharp playwright`）、空き容量 1 GB ほど。途中のファイルは、リポジトリの直下の `.ginza/` に置かれます。

```sh
cd tools/ginza
python3 fetch.py 420                                # 半径 420 m のタイルを取ってくる
for n in bldg tran frn; do node dump.mjs $n; done   # Draco を解いて、銀座四丁目を原点にした座標へ
python3 prep.py && python3 pts.py                   # 地面をならし、車道・歩道・島・高架に分ける
python3 serve.py & node vis.mjs 4                   # 道の上から見える面を調べる（数分）
python3 walls.py 4                                  # 見える面だけ、元の細かさのまま写真を写し取る
python3 facade.py                                   # 手前の建物が写り込んだところを、同じ壁の見えている階で埋める
python3 sr.py && python3 sr.py 863 1571             # 道に近い壁を高精細化（約5分）。2回目は和光と三越を細かく
python3 wins.py                                     # 写真から窓の位置を読み取る
python3 cut.py                                      # 写真から窓を消し、道からの近さに合わせた細かさで切り分ける
python3 pack.py 66 ../../src/assets/ginza           # 写真を 2048×2048 のページにまとめ、書き出す
```

高精細化には [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN)（BSD-3-Clause）の `realesr-general-x4v3` を使います。[safetensors 形式の重み](https://huggingface.co/OzzyGT/RealESRGAN_general_x4v3)を `.ginza/realesr-general-x4v3.safetensors` に置いてください。

書き出す前に、前のページ（`ginza-*.webp`）は消してください。ページ数が減ったときに古いものが残ります。

座標は、中央通りが z 軸、晴海通りが x 軸になるように回してあります（-z が京橋の方向、-x が日比谷の方向）。
`ginza.bin` は gzip で、`[見出しの長さ u32][見出し JSON][配列…]` の並びです。読み方は `src/world/ginza-data.ts` にあります。

## 遠くは写真、近くは描いた壁（試作）

`python3 paint.py ../../src/assets/ginza-paint/paint.bin` は、`wins.py` と `cut.py` のあとに動かします。写真から壁の色・仕上げ・足りない窓の並びを読み取り、遠くで見せる粗い写真（`paint-*.webp`）と一緒に書き出します。URL に `?paint` を付けて銀座を開くと、この描き方になります。
