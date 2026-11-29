import { expect,test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isolated,json } from "./driver";

const page=(gap:number)=>`<style>body{margin:0}main{display:flex;gap:${gap}px}button{box-sizing:border-box;width:40px;height:28px}</style><main><button data-size="sm" disabled>A</button><button>B</button></main>`;

test("REQ-2 both engines measure exact boxes, state, gaps and screenshot digest",isolated(w=>{
  for(const engine of ["cdp","computed-style"]){
    const d=json(w.capture(engine,page(16),["--engine",engine]));
    expect(d.contract.captureEngine).toBe(engine==="cdp"?"cdp-domsnapshot":engine);
    expect(d.source).toMatchObject({approximate:false,tolerancePx:0,trust:"offline"});
    expect(d.contract.screenshotSha256).toBe(createHash("sha256").update(readFileSync(d.screenshot)).digest("hex"));
    const buttons=d.elements.filter((x:any)=>x.tag==="button").sort((a:any,b:any)=>a.box.x-b.box.x);
    expect(buttons.map((x:any)=>x.box)).toEqual([{x:0,y:0,width:40,height:28},{x:56,y:0,width:40,height:28}]);
    expect(buttons[0]).toMatchObject({variant:{size:"sm"},state:{disabled:"true"}});
    expect(d.relations.gaps).toContainEqual(expect.objectContaining({a:buttons[0].id,b:buttons[1].id,axis:"x",value:16}));
  }
}),60000);

test("REQ-4 consistency distinguishes like components from different variants",isolated(w=>{
  const page=(size:string,padding:number)=>'<main><button data-ds-id="ds:save" data-size="'+size+'" style="padding:'+padding+'px">Save</button></main>';
  const a=w.capture("a",page("sm",4)), b=w.capture("b",page("sm",12)), c=w.capture("c",page("lg",12));
  const finding=w.cli("layout",["consistency",a,b],3);
  expect(finding.stdout).toMatch(/\bG2\b/);
  w.cli("layout",["consistency",a,c],0);
}),90000);

test("REQ-4 overflowing a parent differs from scrolling by design",isolated(w=>{
  for(const overflow of ["visible","auto"]){
    const cap=w.capture(overflow,'<main style="width:60px;overflow:'+overflow+'"><div style="width:90px;height:20px"></div></main>');
    const r=w.cli("layout",["relations",cap],overflow==="visible"?3:0);
    if(overflow==="visible") expect(r.stdout).toMatch(/\bG4\b/);
  }
}),60000);

test("REQ-4 layout evaluates rendered gaps rather than each child's CSS gap",isolated(w=>{
  const story="Screens/Pair/Default", cap=w.capture("screen",page(17));
  for(const equals of [17,24]){
    const file=w.put("expect.json",{schema:"designer.expect/1",entries:[{target:{story,selector:"button"},measure:"gap",expect:{equals}}]});
    const r=w.cli("layout",["lint",cap,"--story",story,"--expect",file],equals===17?0:3);
    if(equals!==17) expect(r.stdout).toMatch(/\bG1\b/);
  }
  const findings=w.cli("layout",["relations",cap],3);
  expect(findings.stdout).toMatch(/\bV6\b/);
}),60000);
