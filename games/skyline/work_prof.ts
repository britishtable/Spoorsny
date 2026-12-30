import {sampleLand} from './tools/lib/sampleland'; import {round} from './tools/lib/sketch'; import {PNG} from 'pngjs'; import {writeFileSync} from 'node:fs';
let t=Date.now(); const L=sampleLand(); console.log('land',Date.now()-t); console.log(L.names.length,L.names.map(n=>n.name+' '+n.ele).join(', '));
const {w,h,z}=L.ground.grid; const im=new PNG({width:w,height:h});
for(let j=0;j<h;j++)for(let i=0;i<w;i++){const k=j*w+i,s=z[k]-z[Math.max(0,k-w-1)]; const v=z[k]<=0?60:Math.max(0,Math.min(255,140+s*2.2+z[k]/20)); im.data.set([v,v,z[k]<=0?120:v,255],k*4)} writeFileSync('work/land.png',PNG.sync.write(im));
for(const n of [L.names[3],L.names.at(-1)!]){ const e={lon:n.lon,lat:n.lat,h:(n.ele??L.ground.height(n.lon,n.lat))+1.7}; t=Date.now(); round(L.ground,e,720); console.log(n.name,'round',Date.now()-t)}
