import { test, expect } from "bun:test";
import sharp from "sharp";
import { isAbsolute } from "node:path";
import { isolated, json } from "./driver";

for (const [label, colour, percent] of [["identical","white",0],["opposite","black",100]] as const) {
  test("REQ-2 compares "+label+" PNGs and writes the scored artifacts", isolated(async w => {
    for (const [name,background] of [["a","white"],["b",colour]] as const) await sharp({create:{width:100,height:100,channels:3,background}}).png().toFile(w.path(name+".png"));
    w.cli("compare",["--ref",w.path("a.png"),"--impl",w.path("b.png"),"--width","100","--height","100","--output",w.path("out")],0);
    const d = json(w.path("out/comparison.json"));
    expect(d).toMatchObject({schema:"designer.comparison/1",mode:"compare",status:"ok",scores:{pixel:percent},calibrated:false,severity:percent?"CRITICAL":"PASS"});
    if (!percent) expect(d.scores.ssim.weightedMean).toBeCloseTo(1,6);
    else expect(d.scores.ssim.weightedMean).toBeLessThan(0.75);
    for (const file of [d.artifacts.diff,d.artifacts.sideBySide]) expect(isAbsolute(file)).toBe(true);
    expect(await sharp(d.artifacts.diff).metadata()).toMatchObject({width:100,height:100});
    const composite = await sharp(d.artifacts.sideBySide).metadata();
    expect(composite.width!).toBeGreaterThanOrEqual(300);
    expect(composite.height!).toBeGreaterThan(100);
  }));
}

test("REQ-2 mask cap accepts exactly 15% and refuses 16%",isolated(async w=>{
  const file=w.path("ref.png");
  await sharp({create:{width:100,height:100,channels:3,background:"white"}}).png().toFile(file);
  for(const width of [15,16]){
    const out=w.path(String(width));
    w.cli("compare",["--ref",file,"--impl",file,"--width","100","--height","100","--masks",JSON.stringify([{x:0,y:0,width,height:100,reason:"clock"}]),"--output",out],width===15?0:2);
    const d=json(out+"/comparison.json");
    if(width===15) expect(d.status).toBe("ok");
    else {expect(d.status).toBe("refused");expect(d.refused.mismatches.map((x:any)=>x.field)).toContain("masks.coverage");expect(d.severity).toBeNull();}
  }
}));

test("REQ-2 errors still produce a machine-readable report",isolated(w=>{
  const args=["--ref",w.path("absent.png"),"--impl",w.path("absent.png")];
  w.cli("compare",[...args,"--output",w.path("out")],1);
  for(const d of [json(w.path("out/comparison.json")), JSON.parse(w.cli("compare",args,1).stdout)])
    expect(d).toMatchObject({schema:"designer.comparison/1",status:"error",severity:null,scores:{pixel:null}});
}));

test("REQ-2 single PNG cannot supply measured severity without a judge",isolated(async w=>{
  const file=w.path("only.png");
  await sharp({create:{width:80,height:80,channels:3,background:"white"}}).png().toFile(file);
  w.cli("compare",["--single",file,"--output",w.path("out")],1);
  expect(json(w.path("out/comparison.json"))).toMatchObject({mode:"single",status:"error",severity:null,scores:{pixel:null}});
}));
