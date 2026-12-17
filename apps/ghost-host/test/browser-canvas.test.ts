import { expect, test } from "bun:test";
import { AgentBrowser } from "../src/integrations/browser.ts";
import { stroke } from "../src/integrations/browser-canvas.ts";
import { tempDir } from "./support.ts";

test("canvas strokes stay bounded, include the end and do not overshoot", () => {
  const path = stroke({view:"test",x:4095,y:0,to:{x:1,y:128}});
  expect(path.length).toBe(33);
  expect(path[0]).toEqual({x:4095,y:0});
  expect(path.at(-1)).toEqual({x:1,y:128});
  expect(path.every(p=>p.x>=1 && p.x<=4095 && p.y>=0 && p.y<=128)).toBe(true);
  expect(stroke({view:"test",x:2,y:3})).toEqual([{x:2,y:3}]);
});

// Run with GHOST_TEST_AGENT_BROWSER=/absolute/path/to/agent-browser. No network or owner profile.
(process.env.GHOST_TEST_AGENT_BROWSER ? test : test.skip)("Chromium: WebGL 1/2, 2D, observed canvas proof, drag and protected pixels", async () => {
  const html = `<!doctype html><style>body{margin:0}canvas{display:block;width:200px;height:100px}</style>
    <input type=password><canvas></canvas><canvas></canvas><canvas></canvas><script>
    const [pad,one,two] = document.querySelectorAll("canvas");
    const ctx = pad.getContext("2d"); ctx.fillStyle="#f83"; ctx.fillRect(0,0,300,150);
    for (const [canvas,kind] of [[one,"webgl"],[two,"webgl2"]]) {
      const gl = canvas.getContext(kind);
      gl.clearColor(0,0.5,kind==="webgl2"?1:0,1); gl.clear(gl.COLOR_BUFFER_BIT);
    }
    pad.onpointermove = e => {
      if (e.buttons===1) { document.title = "stroke:"+e.offsetX; ctx.fillRect(5,5,12,12); }
    };
    pad.onpointerdown = () => {ctx.fillStyle="#235"; document.title="down"};
    document.title = "graphics-ready";</script>`;
  const local = Bun.serve({ hostname:"127.0.0.1", port:0, fetch:()=>new Response(html,{headers:{"Content-Type":"text/html"}}) });
  const browser = new AgentBrowser({executable:process.env.GHOST_TEST_AGENT_BROWSER!,chrome:process.env.GHOST_TEST_CHROME,previewPorts:[local.port!]},tempDir(),()=>{ throw Error("Previews cannot save logins"); });
  const ref = {ghostId:"smoke",conversationId:"canvas"};
  const authorize = () => {};
  const read = async (index:number,since?:string) => (await browser.run(ref,["screenshot"],{canvasRead:{index,since},authorize})).data as {
    image?:string; canvas:{view:string;width:number;height:number;count:number;unchanged:boolean};
  };
  const drag = (view:string) => browser.run(ref,["canvas"],{authorize,canvasAction:{view,x:10,y:20,to:{x:120,y:80}}});
  try {
    await browser.run(ref,["open",local.url.href],{authorize});
    expect((await browser.run(ref,["get","title"])).data).toMatchObject({title:"graphics-ready"});
    const gl = await read(2), gl2 = await read(3);
    expect(gl.image).toStartWith("iVBOR");
    expect(gl2.image).toStartWith("iVBOR");
    expect(gl.image).not.toBe(gl2.image);
    const first = await read(1);
    expect(first.canvas).toMatchObject({count:3,width:200,height:100,unchanged:false});
    expect((await read(1,first.canvas.view)).image).toBeUndefined();
    await drag(first.canvas.view);
    expect((await browser.run(ref,["get","title"])).data).toMatchObject({title:"stroke:120"});
    await expect(drag(first.canvas.view)).rejects.toThrow();
    const changed = await read(1,first.canvas.view);
    expect(changed.image).not.toBe(first.image);
    await browser.run(ref,["eval","document.querySelector('canvas').getContext('2d').clearRect(0,0,200,100)"]);
    await expect(drag(changed.canvas.view)).rejects.toThrow();
    const cleared = await read(1,changed.canvas.view);
    expect(cleared.canvas.unchanged).toBe(false);
    await browser.run(ref,["eval","document.querySelector('canvas').style.pointerEvents='none'"]);
    await expect(drag(cleared.canvas.view)).rejects.toThrow();
    await browser.run(ref,["eval",`{
      const root = document.body.appendChild(document.createElement("div")).attachShadow({mode:"open"});
      const nested = root.appendChild(document.createElement("div")).attachShadow({mode:"open"});
      nested.innerHTML = '<canvas width="180" height="90" style="display:block"></canvas>';
      nested.firstChild.onpointerdown = () => document.title = "shadow pointer";
      document.body.appendChild(document.createElement("div")).attachShadow({mode:"closed"}).innerHTML = "<canvas></canvas>";
    }`]);
    const shadow = await read(4);
    expect(shadow.canvas).toMatchObject({count:4,width:180,height:90});
    await drag(shadow.canvas.view);
    expect((await browser.run(ref,["get","title"])).data).toMatchObject({title:"shadow pointer"});
    const covered = await read(4);
    await browser.run(ref,["eval","document.querySelector('div').shadowRoot.firstChild.shadowRoot.firstChild.style.pointerEvents='none'"]);
    await expect(drag(covered.canvas.view)).rejects.toThrow();
    await browser.run(ref,["eval","document.querySelector('input').focus()"]);
    await browser.input(ref,{type:"text",text:"synthetic-test"});
    await expect(read(1)).rejects.toThrow();
  } finally { await browser.shutdown(); local.stop(true); }
}, 45_000);
