import {inflateSync} from "node:zlib";
// Decode only the non-interlaced RGBA PNG32 format requested from NOAA.
export function echoGrid(image){
  const buf=Buffer.from(image.split(",")[1],"base64");
  const width=buf.readUInt32BE(16),height=buf.readUInt32BE(20);
  if(buf.readUInt32BE(0)!==0x89504e47 || width!==720 || !height || height>2000 ||
      buf[24]!==8 || buf[25]!==6 || buf[28]!==0)throw Error("Unexpected radar encoding");
  const chunks=[];
  for(let i=8;i+12<=buf.length;){
    const n=buf.readUInt32BE(i);
    if(i+12+n>buf.length)throw Error("Incomplete radar frame");
    if(buf.toString("ascii",i+4,i+8)==="IDAT")chunks.push(buf.subarray(i+8,i+8+n));
    i+=12+n;
  }
  const stride=width*4+1;
  const raw=inflateSync(Buffer.concat(chunks),{maxOutputLength:stride*height});
  if(raw.length!==stride*height)throw Error("Invalid radar size");
  const w=90,h=Math.floor(height/8),cells=new Uint8Array(w*h);
  for(let y=0;y<8*h;y++){
    const row=y*stride, f=raw[row];
    if(f>4)throw Error("Unsupported radar filter");
    for(let x=0;x<width;x++){
      const i=row+4+x*4,a=x?raw[i-4]:0,b=y?raw[i-stride]:0,c=x&&y?raw[i-stride-4]:0;
      const pa=Math.abs(b-c),pb=Math.abs(a-c),pc=Math.abs(a+b-2*c);
      raw[i]+=f===0?0:f===1?a:f===2?b:f===3?(a+b)>>1:pa<=pb&&pa<=pc?a:pb<=pc?b:c;
      if(raw[i]>=128)cells[(y>>3)*w+(x>>3)]++;
    }
  }
  return {w,h,cells:cells.map(n=>Number(n>=16))};
}
export function movement(a,b,minutes,extent){
  const {w,h}=b;
  const count=b.cells.reduce((s,x)=>s+x,0), coverage=Math.round(1000*count/(w*h))/10;
  const output={coverage,minutes,direction:null};
  if(!a||a.w!==w||a.h!==h||minutes<3||minutes>16||count<35||coverage>75)return output;
  const earlier=a.cells.reduce((s,x)=>s+x,0);
  if(earlier<35||Math.min(count,earlier)/Math.max(count,earlier)<0.5)return output;
  const hits=[];
  for(let i=0;i<a.cells.length;i++)if(a.cells[i])hits.push([i%w,Math.floor(i/w)]);
  let best=0,still=0,dx=0,dy=0;
  for(let j=-12;j<=12;j++)for(let k=-12;k<=12;k++){
    let n=0;
    for(const [x,y] of hits)if(x+k>=0&&x+k<w&&y+j>=0&&y+j<h)n+=b.cells[(y+j)*w+x+k];
    if(!j&&!k)still=n;
    if(n>best){best=n;dx=k;dy=j;}
  }
  const overlap=2*best/(count+earlier);
  if(overlap<0.55 || best-still<0.08*count || Math.max(Math.abs(dx),Math.abs(dy))>=12)return output;
  const east=dx*(extent.xmax-extent.xmin)*69*Math.cos((extent.ymin+extent.ymax)*Math.PI/360)/w;
  const north=-dy*(extent.ymax-extent.ymin)*69/h;
  const mph=Math.round(60*Math.hypot(east,north)/minutes);
  if(mph>95||mph<3)return output;
  return {...output,mph,direction:["E","NE","N","NW","W","SW","S","SE"][(8+Math.round(Math.atan2(north,east)*4/Math.PI))%8]};
}
export function tracker(){
  let prior;
  return frame=>{
    const t=Date.parse(frame.validAt);
    if(prior&&t<=prior.t)return t===prior.t?prior.result:null;
    const grid=echoGrid(frame.image);
    const minutes=prior?(t-prior.t)/60000:null;
    const result=movement(prior?.grid,grid,minutes,frame.extent);
    prior={t,grid,result};
    return result;
  };
}
