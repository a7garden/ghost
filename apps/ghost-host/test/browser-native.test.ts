import { test, expect } from "bun:test";
import { AgentBrowser } from "../src/integrations/browser.ts";
import { tempDir } from "./support.ts";

const real = process.env.GHOST_TEST_AGENT_BROWSER && process.env.GHOST_TEST_NATIVE_WINDOWS === "1" ? test : test.skip;

real("two owner windows isolate storage, stay pinned and inspect without clicking", async () => {
  let visits = 0;
  const blocked = Bun.serve({hostname:"127.0.0.1",port:0,fetch() { visits++; return new Response("unexpected"); }});
  const html = `<!doctype html><title>fixture</title>
    <button style="position:absolute;inset:0;background:#123456" onclick="document.title='clicked'">text-not-for-export</button>
    <input type=password style="position:absolute;top:0;left:0;width:100px;height:40px">
    <script>fetch("${blocked.url}",{mode:"no-cors"}).catch(()=>{});</script>`;
  const local = Bun.serve({ hostname:"127.0.0.1",port:0,fetch:()=>new Response(html,{headers:{"Content-Type":"text/html"}}) });
  const browser = new AgentBrowser({executable:process.env.GHOST_TEST_AGENT_BROWSER!,chrome:process.env.GHOST_TEST_CHROME},tempDir(),()=>{throw Error("no preview login");});
  const authorize = () => {};
  try {
    for (const conversationId of ["first","second"]) {
      const ref = {conversationId,ghostId:"same"};
      expect((await browser.run(ref, ["open",local.url.href], {authorize,nativeWindow:true,openDevTools:conversationId==="second"})).ok).toBe(true);
      expect((await browser.run(ref, ["eval",'localStorage.getItem("test") ?? "empty"'])).data).toMatchObject({result:"empty"});
      await browser.run(ref,["eval",'localStorage.setItem("test","first")']);
      const size = Promise.withResolvers<{width:number;height:number}>();
      const stop = await browser.live(ref,{maxFps:10},event=>{
        if (event.type === "frame") size.resolve({width:event.width,height:event.height});
        if (event.type === "end") size.reject(new Error("frame unavailable"));
      });
      try {
        const frame = await size.promise;
        const point = {...frame,x:110,y:105};
        const result = await browser.inspect(ref, point, authorize);
        expect(result.selector).toContain("button:nth-child");
        expect(JSON.stringify(result)).not.toContain("text-not-for-export");
        expect(result.background).toBe("rgb(18, 52, 86)");
        await expect(browser.inspect(ref, {...frame,x:10,y:10},authorize)).rejects.toThrow();
        await expect(browser.inspect(ref, {...point,width:frame.width+1},authorize)).rejects.toThrow();
        await expect(browser.inspect(ref, point,()=>{throw Error("revoked");})).rejects.toThrow("revoked");
        expect((await browser.run(ref,["get","title"])).data).toMatchObject({title:"fixture"});
      } finally { stop(); }
    }
    expect(browser.sessions().filter(s=>s.nativeWindow && s.previewPort === local.port)).toHaveLength(2);
    expect(visits).toBe(0);
    for (const session of browser.sessions()) await browser.close(session, authorize);
    expect(browser.sessions()).toEqual([]);
  } finally { await browser.shutdown(); local.stop(true); blocked.stop(true); }
}, 45000);
