import { expect,test } from "bun:test";
import sharp from "sharp";
import { isolated,json } from "./driver";

test("REQ-6 XY-cut separates two ink bands without OCR",isolated(async w=>{
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="160" height="140"><rect width="160" height="140" fill="white"/><path d="M20 20h80v10H20z M20 100h80v10H20z"/></svg>';
  await sharp(Buffer.from(svg)).png().toFile(w.path("bands.png"));
  w.cli("reference",[w.path("bands.png"),"--ocr","off","--out",w.path("r")],0);
  const d=json(w.path("r/capture.json"));
  expect(d.source).toMatchObject({approximate:true,text:"not-scored",trust:"offline"});
  const blocks=d.elements.filter((x:any)=>x.tag!=="page");
  for (const y of [25,105]) expect(blocks.some(({box:b}:any)=>b.x<=60 && b.x+b.width>=60 && b.y<=y && b.y+b.height>=y && b.height<70)).toBe(true);
}));

// Convert the published Sharma Lab samples to CSS sRGB with the D65 white point.
// These pairs lie inside sRGB; no clipping or 8-bit image quantization is needed.
function css([L,a,b]:number[]) {
  const fy=(L!+16)/116;
  const inverse=(v:number)=>v>6/29?v**3:3*(6/29)**2*(v-4/29);
  const x=.95047*inverse(fy+a!/500), y=inverse(fy), z=1.08883*inverse(fy-b!/200);
  const gamma=(v:number)=>v<=.0031308?12.92*v:1.055*v**(1/2.4)-.055;
  return "color(srgb "+[3.2404542*x-1.5371385*y-.4985314*z,-.969266*x+1.8760108*y+.041556*z,.0556434*x-.2040259*y+1.0572252*z].map(gamma).join(" ")+")";
}
for(const [sample,expected] of [[[50,0,-2.5],4.3065],[[73,25,-18],27.1492]] as const){
  test("REQ-6 rendered colour row matches Sharma delta "+expected,isolated(w=>{
    const page=(c:string)=>'<main><p style="color:'+c+'">Sample</p></main>';
    const a=w.capture("a",page(css([50,2.5,0]))), b=w.capture("b",page(css([...sample])));
    w.cli("compare",["--ref",a,"--impl",b,"--output",w.path("out")],0);
    const rows=json(w.path("out/comparison.json")).deltas.filter((x:any)=>x.property==="color");
    expect(rows).toHaveLength(1);
    expect(Math.abs(rows[0].delta-expected)).toBeLessThan(0.05);
  }),60000);
}
