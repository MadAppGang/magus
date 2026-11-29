import { expect,test } from "bun:test";
import { existsSync,mkdirSync } from "node:fs";
import { isolated } from "./driver";

test("REQ-5 paths maps relative names under project and lists every refused name",isolated(w=>{
  const base=["paths","--read-dir",w.root],good="components/button/preview.html";
  expect(w.cli("design-link",[...base,"--",good],0).stdout).toContain(w.path("project",good));
  const invalid=["../parent.txt","bad/./item","-option","odd?.txt"];
  const r=w.cli("design-link",[...base,"--",...invalid],3);
  for(const name of invalid) expect(r.stdout+r.stderr).toContain(name);
  w.cli("design-link",[...base,good],3);
  w.cli("design-link",[...base,"--",good,"--out","other"],3);
}));

test("REQ-5 parse cannot report changes against a malformed snapshot",isolated(async w=>{
  mkdirSync(w.path("remote/project"),{recursive:true});
  w.put("remote/project/tokens.json",{});
  const result=w.cli("design-link",["parse",w.path("remote"),"--baseline",w.put("baseline.json",{schema:"designer.snapshot/1"}),"--out",w.path("changes.json")]);
  expect([2,3]).toContain(result.code);
  if (existsSync(w.path("changes.json"))) {
    const report=JSON.parse(await Bun.file(w.path("changes.json")).text());
    expect(report.schema).not.toBe("designer.changes/1");
  }
}));
