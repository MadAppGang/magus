import { test,expect } from "bun:test";
import { validateDocument } from "../scripts/lib/schema";
import { isolated,json } from "./driver";

test("REQ-8 exact capture validation rejects incomplete styles and invalid geometry",isolated(w=>{
  const d=json(w.capture("page","<button>Save</button>"));
  expect(validateDocument("capture",d).ok).toBe(true);
  for(const mutate of [(x:any)=>delete x.elements[0].style["letter-spacing"],(x:any)=>x.elements[0].box.width="42",(x:any)=>x.source.trust="inherit",(x:any)=>x.schema="unknown"]){
    const copy=structuredClone(d); mutate(copy);
    expect(validateDocument("capture",copy).ok).toBe(false);
  }
}),40000);

test("REQ-4 expectations accept 0.5px but refuse a looser tolerance or unsupported scale",()=>{
  const doc=(tolerancePx:number,subsetOf:string)=>({schema:"designer.expect/1",entries:[{target:{story:"Screens/*"},measure:"font-size",expect:{subsetOf},tolerancePx}]});
  expect(validateDocument("expect",doc(0.5,"theme.text")).ok).toBe(true);
  expect(validateDocument("expect",doc(0.51,"theme.text")).ok).toBe(false);
  expect(validateDocument("expect",doc(0.5,"theme.shadow")).ok).toBe(false);
});
