import {decode,tiles} from './geo.mjs'; import sharp from 'sharp'; import fs from 'fs';
const n=process.argv[2]; const out=`../../.ginza/out/${n}`; fs.mkdirSync(out,{recursive:true});
let c={},k0=0;const lo=[1e9,1e9,1e9],hi=[-1e9,-1e9,-1e9];let tri=0;
await Promise.all([0]);
for(const p of tiles(n)){const t=await decode(p);const list=[];const bufs=[];let off=0;
  const put=a=>{const b=Buffer.from(a.buffer,a.byteOffset,a.byteLength);bufs.push(b);const o=[off,a.length];off+=b.length;return o};
  for(const q of t.prims){tri+=q.idx.length/3;for(let i=0;i<q.n;i++)for(let k=0;k<3;k++){lo[k]=Math.min(lo[k],q.pos[i*3+k]);hi[k]=Math.max(hi[k],q.pos[i*3+k])}
    list.push({pos:put(q.pos),uv:q.uv?put(q.uv):null,id:put(q.id),idx:put(q.idx),tex:q.tex==null?null:t.texs[q.tex],color:q.mat?.pbrMetallicRoughness?.baseColorFactor})}
  const at=(t.bt.attributes||[]).map((a,i)=>({f:a.feature_type,name:a['gml:name'],fn:a['tran:function']||a['frn:function'],cls:a['frn:class'],usage:a['bldg:usage'],h:a['bldg:measuredHeight'],fl:a['bldg:storeysAboveGround'],id:a['gml:id'],road:a.ancestors?.[0]?.['gml:name']}));
  for(const a of at){const s=[a.f,a.fn,a.cls].join('|');c[s]=(c[s]||0)+1}
  const sz=[];for(const[i,im]of t.imgs.entries()){const m=await sharp(im,{limitInputPixels:false}).metadata();sz.push([m.width,m.height]);fs.writeFileSync(`${out}/${k0}_${i}.webp`,im)}
  fs.writeFileSync(`${out}/${k0}.bin`,Buffer.concat(bufs));fs.writeFileSync(`${out}/${k0}.json`,JSON.stringify({prims:list,at,sz}));k0++;if(sz.length&&n==='bldg')console.log(k0-1,t.prims.length,sz.join(' '),'texprims',list.map(l=>l.tex))}
console.log(n,k0,'tri',tri,lo.map(v=>v.toFixed(1)).join(),hi.map(v=>v.toFixed(1)).join(),Object.entries(c).sort((a,b)=>b[1]-a[1]).slice(0,30));
