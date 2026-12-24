// 道の一覧（標準入力の JSON）から、ゲームと同じ計算で車線の線を求めて書き出す
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { LaneNet } from '../../src/traffic/lanes';
import { SignalSystem } from '../../src/traffic/signals';
import { parseIndex } from '../../src/world/route-data';
import { routeLanes } from '../../src/world/route-roads';

const ix = await parseIndex(new Uint8Array(gzipSync(readFileSync(process.argv[2]))));
const net = new LaneNet();
routeLanes(ix, net, new SignalSystem());
writeFileSync(process.argv[3], JSON.stringify(net.lanes.map((l) => l.x.map((x, i) => [+x.toFixed(2), +l.z[i].toFixed(2)]))));
