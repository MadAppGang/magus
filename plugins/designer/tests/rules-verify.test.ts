import { expect,test } from "bun:test";
import { existsSync } from "node:fs";
import { isolated } from "./driver";

test("REQ-4 rule table is byte-stable and theme output resets type to four steps",isolated(async w=>{
  const print=()=>w.cli("rules",["--print"],0).stdout;
  const table=print();
  expect(table).toBe(print());
  const snapshot=await Bun.file(new URL("./testdata/rules-print.md",import.meta.url)).text();
  expect(table.trimEnd()).toEqual(snapshot.trimEnd());
  for(const [prefix,n] of [["V",10],["S",7],["G",4],["T",1]] as const)
    for(let i=1;i<=n;i++) expect(table).toContain("| "+prefix+i+" |");
  const theme=w.cli("rules",["--emit","theme"],0).stdout;
  for(const step of ["xs","sm","base","lg"]) expect(theme).toContain("--text-"+step+":");
  for(const family of ["sans","mono"]) expect(theme).toContain("--font-"+family+":");
  expect(theme).toMatch(/--text-\*:\s*initial/);
  expect(()=>JSON.parse(w.cli("rules",["--print","--json"],0).stdout)).not.toThrow();
}));

test("REQ-4 static checks distinguish forbidden screen styles from exempt library styles",isolated(w=>{
  w.put(".claude/designer.json",{schema:"designer.config/1",library:"shadcn",app:{globs:["src/**"],screens:["src/screens/**"]},exempt:["src/components/ui/**"],charts:["src/charts/**"],theme:"src/theme.css",storybook:{port:6006,configDir:".storybook",screensTitle:"Screens",libraryTitle:"Library"},aiChat:"ai-elements",stateSelectors:[],links:".claude/design-links.json"});
  w.put(".claude/design-links.json",{schema:"designer.links/1",components:[],screens:[],retired:[],artifact:null});
  w.put("src/theme.css",w.cli("rules",["--emit","theme"],0).stdout);
  const bad='export default function Label(){return <span className="text-red-500 w-[37px]" style={{opacity:0.5}}>Name</span>}';
  w.put("src/components/ui/Label.tsx",bad);
  const scan=()=>w.cli("verify",["--static-only","--project",w.root,"--run",w.root]).stdout;
  const path="src/screens/Home.tsx";
  w.put(path,"export default function Home(){return <main>Hello</main>}");
  const clean=scan();
  expect(() => JSON.parse(clean)).not.toThrow();
  for(const rule of ["V1","V5","S1"]) expect(clean).not.toMatch(new RegExp('"rule"\\s*:\\s*"'+rule+'"'));
  w.put(path,bad);
  const planted=scan();
  for(const rule of ["V1","V5","S1"]) expect(planted).toMatch(new RegExp('"rule"\\s*:\\s*"'+rule+'"'));
  expect(existsSync(w.path("verify.json"))).toBe(false);
}));
