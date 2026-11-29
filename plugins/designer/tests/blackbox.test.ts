import { test, expect } from "bun:test";
import { existsSync } from "node:fs";
import { isolated,json } from "./driver";

test("REQ-2 a margin-only move produces a signed cause row and its crop",isolated(w=>{
  const render=(n:number)=>'<main><button style="margin-left:'+n+'px">Save</button></main>';
  const a=w.capture("a",render(0)), b=w.capture("b",render(12));
  w.cli("compare",["--ref",a,"--impl",b,"--output",w.path("out")],0);
  const d=json(w.path("out/comparison.json"));
  expect(d.geometry).toBe("exact");
  expect(d.deltas.map((r:any)=>[r.property,r.delta])).toEqual([["margin-left",12]]);
  const crop=d.artifacts.crops.find((c:any)=>c.mark===d.deltas[0].mark);
  expect(existsSync(crop.path)).toBe(true);
}),60000);

test("REQ-2 refuses each incompatible capture field by name",isolated(w=>{
  const a=w.capture("a","<p>Hello</p>");
  for(const [field,value] of Object.entries({"viewport.width":241,"viewport.height":181,dpr:2,colorScheme:"dark",fullPage:false})){
    const b=json(a);
    if(field.startsWith("viewport.")) b.contract.viewport[field.slice("viewport.".length)]=value;
    else b.contract[field]=value;
    const out=w.path(field);
    w.cli("compare",["--ref",a,"--impl",w.put(field+".json",b),"--output",out],2);
    expect(json(out+"/comparison.json").refused.mismatches.map((x:any)=>x.field)).toContain(field);
  }
}),60000);

test("REQ-6 reassigned untagged blocks keep their text identity after reordering",isolated(w=>{
  const words=["Blueberries","Cinnamon","Strawberries"];
  const page=(items:string[])=>"<main><section>"+items.map(x=>"<p>"+x+"</p>").join("")+"</section></main>";
  const a=w.capture("a",page(words)), b=w.capture("b",page([...words].reverse()));
  w.cli("compare",["--ref",a,"--impl",b,"--output",w.path("out")],0);
  const d=json(w.path("out/comparison.json"));
  expect(d.scores.blocks).toMatchObject({missing:0,extra:0});
  expect(d.deltas.filter((x:any)=>x.property==="text"||x.property==="presence")).toEqual([]);
  const byId=(file:string)=>new Map<string,string>(json(file).elements.map((e:any)=>[e.id,e.text]));
  const left=byId(a), right=byId(b);
  for(const word of [words[0],words[2]]){
    expect(d.deltas.some((row:any)=>left.get(row.ref)===word && right.get(row.impl)===word && row.delta!==0)).toBe(true);
  }
}),60000);
