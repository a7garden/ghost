import { test, expect, spyOn } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { PanelProfile, restorableTabs } from "../src/integrations/browser-profile.ts";
import { tempDir } from "./support.ts";

test("tab history excludes local, credential and protected links; never replays auth paths", () => {
  expect(restorableTabs(["http://localhost:3000","https://127.0.0.1/","https://user:pass@site.test","file:///a",
    "https://site.test/login?q=a","https://site.test/docs?key=abc#def","https://forbidden.test/","https://site.test/a/long-secret"],
    url=>!url.includes("forbidden"))).toEqual(["https://site.test/","https://site.test/docs","https://site.test/"]);
});

test("Mac cookie continuity is scoped, opt-in on both opens, encrypted, and cleared by logout or opt-out", async () => {
  const root = tempDir(), key = "ac".repeat(32);
  const item = { name:"theme", value:"fixture-dark", domain:"example.org", path:"/", expires:-1, session:true, secure:true, httpOnly:false };
  let present = true;
  const restored: unknown[] = [];
  const server = Bun.serve({
    hostname:"127.0.0.1", port:0,
    fetch(req,s) { if (!s.upgrade(req)) return new Response(null,{status:404}); },
    websocket:{ message(ws,raw) {
      const {method,id,params} = JSON.parse(String(raw));
      if (method === "Storage.setCookies") restored.push(...params.cookies);
      const result = method === "Target.getTargetInfo" ? {targetInfo:{targetId:"t",url:"about:blank",browserContextId:"a"}}
        : method === "Storage.getCookies" ? {cookies:present ? [item] : []} : {targetInfos:[]};
      ws.send(JSON.stringify({id,result}));
    }},
  });
  const open = async (id: string, optIn: boolean, save = false) => {
    const profile = new PanelProfile(root,key,{conversationId:id,ghostId:"g"},()=>true,optIn);
    try {
      await profile.connect("ws://127.0.0.1:"+server.port+"/devtools/browser/test","t",()=>{});
      if (save) await profile.checkpoint(true);
      return restored.splice(0);
    } finally { profile.close(); }
  };
  try {
    expect(await open("a",false,true)).toEqual([]);
    expect(await open("a",true,true)).toEqual([]);
    const file = join(root,readdirSync(root).find(f=>f.startsWith("panel-"))!);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readFileSync(file).includes(item.value)).toBe(false);
    expect(await open("b",true)).toEqual([]);
    const [cookie] = await open("a",true);
    expect(cookie).toMatchObject({name:"theme",value:item.value,url:"https://example.org/"});
    expect(cookie).not.toHaveProperty("expires");
    expect(cookie).not.toHaveProperty("domain");
    expect(await open("a",false)).toEqual([]);
    expect(await open("a",true,true)).toEqual([]);
    present = false;
    expect(await open("a",true,true)).toHaveLength(1);
    expect(await open("a",true)).toEqual([]);
    present = true;
    await open("a",true,true);
    const later = Date.now() + 86_401_000;
    const clock = spyOn(Date, "now").mockReturnValue(later);
    try { expect(await open("a",true)).toEqual([]); } finally { clock.mockRestore(); }
    expect(await open("a",true)).toEqual([]);
  } finally { server.stop(true); }
});

test("a new Mac session reads only its encrypted tab checkpoint without navigating", async () => {
  const root = tempDir(), key = "ab".repeat(32);
  const profile = (conversationId:string, ghostId="same") => new PanelProfile(root,key,{conversationId,ghostId},()=>true);
  const calls:string[] = [];
  const server = Bun.serve({
    hostname:"127.0.0.1", port:0,
    fetch(req,s) { if (!s.upgrade(req)) return new Response(null,{status:404}); },
    websocket:{ message(ws,raw) {
      const {method,id} = JSON.parse(String(raw));
      calls.push(method);
      const result = method === "Target.getTargetInfo" ? {targetInfo:{targetId:"t",url:"about:blank",browserContextId:"a"}}
        : method === "Storage.getCookies" ? {cookies:[]} : {targetInfos:[
          {type:"page",url:"https://first.test/docs?q=1",browserContextId:"a"},
          {type:"page",url:"https://second.test/",browserContextId:"b"},
          {type:"iframe",url:"https://third.test/",browserContextId:"a"},
        ]};
      ws.send(JSON.stringify({id,result}));
    }},
  });
  const first = profile("first");
  try {
    await first.connect("ws://127.0.0.1:"+server.port+"/devtools/browser/test","t",()=>{});
    await first.checkpoint();
    first.close();
    expect(profile("first").previous()).toEqual(["https://first.test/docs"]);
    expect(profile("second").previous()).toEqual([]);
    expect(profile("first","other").previous()).toEqual([]);
    expect(calls).not.toContain("Page.navigate");
    const path = join(root,readdirSync(root).find(f=>f.startsWith("tabs-"))!);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(readFileSync(path).includes("first.test")).toBe(false);
  } finally { first.close(); server.stop(true); }
});
