import { expect,test } from "bun:test";
import { isolated } from "./driver";

for(const [name,cmd] of [["storybook","ensure"],["storybook","touch"],["project","add"],["project","view"]] as const)
  test("REQ-7 "+name+" "+cmd+" refuses missing required operands",isolated(w=>{w.cli(name,[cmd],1)}));

test("REQ-3 optional hints reserve frontend-design for theme creation",isolated(w=>{
  const env={HOME:w.root,CLAUDE_CONFIG_DIR:w.path(".claude")};
  const hints=(phase:string)=>w.cli("project",["hints","--phase",phase,"--dry-run","--project",w.root],0,env).stdout.toLowerCase();
  const normal=hints("all");
  for(const name of ["baseline-ui","web-design-guidelines","impeccable"]) expect(normal).toContain(name);
  expect(normal).not.toContain("frontend-design");
  expect(hints("theme")).toContain("frontend-design");
}));

test("REQ-7 changed without a baseline prints the full verify scope",isolated(w=>{
  expect(w.cli("project",["changed",w.root,"--project",w.root,"--csv"],0).stdout.trim()).toBe("all");
}));
