import fs from 'fs'; import draco from 'draco3d';
export const D='../../.ginza/data';
export const C0=[35.67138,139.76497];
const a=6378137,f=1/298.257223563,e2=f*(2-f),rad=Math.PI/180;
export const ecef=(la,lo,h=0)=>{la*=rad;lo*=rad;const N=a/Math.sqrt(1-e2*Math.sin(la)**2);return[(N+h)*Math.cos(la)*Math.cos(lo),(N+h)*Math.cos(la)*Math.sin(lo),(N*(1-e2)+h)*Math.sin(la)]};
const cx=7.4,cz=16.5,SX=cx*Math.cos(-0.7087)-cz*Math.sin(-0.7087),SZ=cx*Math.sin(-0.7087)+cz*Math.cos(-0.7087);
const O=ecef(...C0),la=C0[0]*rad,lo=C0[1]*rad;
const E=[-Math.sin(lo),Math.cos(lo),0],N=[-Math.sin(la)*Math.cos(lo),-Math.sin(la)*Math.sin(lo),Math.cos(la)],U=[Math.cos(la)*Math.cos(lo),Math.cos(la)*Math.sin(lo),Math.sin(la)];
export let TH=-0.7087; export const setTH=v=>{TH=v};
const dot=(p,q)=>p[0]*q[0]+p[1]*q[1]+p[2]*q[2];
// world: x east, y up, z south, then rotated by TH
export const toLocal=(p)=>{const d=[p[0]-O[0],p[1]-O[1],p[2]-O[2]];const x=dot(d,E),z=-dot(d,N),y=dot(d,U)+(x*x+z*z)/2/a;const c=Math.cos(TH),s=Math.sin(TH);return[x*c-z*s-SX,y,x*s+z*c-SZ]};
export const ll=(lat,lon)=>{const p=toLocal(ecef(lat,lon));return[p[0],p[2]]};
let dm; 
export async function decode(p){
  dm??=await draco.createDecoderModule({});
  const b=fs.readFileSync(p);const u=i=>b.readUInt32LE(i);
  const [fj,fb,bj,bb]=[u(12),u(16),u(20),u(24)];
  const ft=JSON.parse(b.subarray(28,28+fj).toString());
  const bt=bj?JSON.parse(b.subarray(28+fj+fb,28+fj+fb+bj).toString()):{};
  const g=b.subarray(28+fj+fb+bj+bb);
  const jl=g.readUInt32LE(12);const j=JSON.parse(g.subarray(20,20+jl).toString());const bin=g.subarray(20+jl+8);
  const view=i=>{const v=j.bufferViews[i];return bin.subarray(v.byteOffset||0,(v.byteOffset||0)+v.byteLength)};
  const rtc=j.extensions?.CESIUM_RTC?.center||ft.RTC_CENTER||[0,0,0];
  const prims=[];
  for(const m of j.meshes)for(const pr of m.primitives){
    const x=pr.extensions.KHR_draco_mesh_compression;const v=view(x.bufferView);
    const dec=new dm.Decoder(),buf=new dm.DecoderBuffer();buf.Init(new Int8Array(v),v.length);
    const mesh=new dm.Mesh();dec.DecodeBufferToMesh(buf,mesh);const n=mesh.num_points();
    const get=id=>{const at=dec.GetAttributeByUniqueId(mesh,id),c=at.num_components(),r=new dm.DracoFloat32Array();dec.GetAttributeFloatForAllPoints(mesh,at,r);const o=new Float32Array(n*c);for(let i=0;i<o.length;i++)o[i]=r.GetValue(i);dm.destroy(r);return o};
    const A={};for(const[k,id]of Object.entries(x.attributes))A[k]=get(id);
    const F=mesh.num_faces(),idx=new Uint32Array(F*3),ia=new dm.DracoInt32Array();for(let i=0;i<F;i++){dec.GetFaceFromMesh(mesh,i,ia);for(let k=0;k<3;k++)idx[i*3+k]=ia.GetValue(k)}
    const P=A.POSITION,pos=new Float32Array(n*3);
    // b3dm glb: y-up -> z-up (x,-z,y)
    for(let i=0;i<n;i++){const q=toLocal([P[i*3]+rtc[0],-P[i*3+2]+rtc[1],P[i*3+1]+rtc[2]]);pos.set(q,i*3)}
    const mt=j.materials?.[pr.material];
    prims.push({n,pos,uv:A.TEXCOORD_0,id:A._BATCHID||A._FEATURE_ID_0,idx,mat:mt,tex:mt?.pbrMetallicRoughness?.baseColorTexture?.index});
    dm.destroy(mesh);dm.destroy(buf);dm.destroy(dec);
  }
  const imgs=(j.images||[]).map(i=>Buffer.from(view(i.bufferView)));
  const texs=(j.textures||[]).map(t=>t.extensions?.EXT_texture_webp?.source??t.source);
  return{prims,imgs,texs,bt,j};
}
export const tiles=(name)=>JSON.parse(fs.readFileSync(D+'/tiles.json')).filter(t=>t[0]===name&&!t[2]).map(t=>t[6]);
