import { expect, test } from "bun:test";
import { createServer, request } from "node:http";
import { connect } from "node:net";
import { createEgressProxy } from "../src/integrations/egress-proxy.ts";
import { assertFetchableUrl, blockedAddress } from "../src/integrations/netguard.ts";

async function through(proxy: string, path: string, method = "GET") {
  const done = Promise.withResolvers<{ status: number; body: string }>();
  const url = new URL(proxy);
  const req = request({ hostname: url.hostname, port: Number(url.port), method, path }, (res) => {
    let body = ""; res.on("data", (chunk) => { body += chunk; });
    res.on("end", () => done.resolve({ status: res.statusCode!, body }));
  });
  req.on("error", done.reject); req.end();
  return done.promise;
}
async function tunnel(proxy: string, destination: string, payload?: string) {
  const done = Promise.withResolvers<string>();
  const url = new URL(proxy);
  const socket = connect({ host: url.hostname, port: Number(url.port) });
  let output = "";
  socket.setTimeout(3000, () => { socket.destroy(); done.reject(new Error("tunnel deadline")); });
  socket.on("connect", () => socket.write(`CONNECT ${destination} HTTP/1.1\r\nHost: ${destination}\r\n\r\n`));
  socket.on("data", (chunk) => {
    output += chunk.toString();
    if (output.includes("403") || output.includes("proxied")) { socket.destroy(); done.resolve(output); }
    else if (payload && output.includes("200 Connection Established")) { socket.write(payload); payload = undefined; }
  });
  socket.on("error", done.reject);
  return done.promise;
}

test("shared guard rejects private compressed IPv6 and all intended IPv4 ranges", async () => {
  for (const ip of ["::", "::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "fc00::1", "fe80::123", "172.16.0.1", "172.31.255.255", "100.64.0.1", "10.0.0.1", "192.168.1.1", "169.254.1.1", "0.0.0.0"]) expect(blockedAddress(ip)).toBe(true);
  for (const ip of ["198.18.0.0", "198.19.255.255", "192.0.0.0", "192.0.0.255", "224.0.0.1", "239.255.255.255", "240.0.0.1", "255.255.255.255", "64:ff9b::808:808", "2002:7f00:1::", "2002:a00:1::", "fec0::1", "ff02::1", "::8.8.8.8", "invalid", "", "8.8.8.8%bad", "[8.8.8.8", "1::2::3"]) expect(blockedAddress(ip)).toBe(true);
  for (const ip of ["2001:4860:4860::8888", "2001::1", "8.8.8.8", "172.32.0.1", "::ffff:8.8.8.8"]) expect(blockedAddress(ip)).toBe(false);
  for (const ip of ["198.17.255.255", "198.20.0.1", "192.0.1.1", "223.255.255.255", "2002:808:808::"]) expect(blockedAddress(ip)).toBe(false);
  for (const url of ["http://[::1]", "http://[::ffff:7f00:1]", "http://172.20.0.1", "http://localhost.", "http://foo.ts.net", "file:///tmp/x"]) await expect(assertFetchableUrl(url, "url")).rejects.toThrow();
});

test("HTTP and CONNECT refuse blocked literals, private DNS and mixed DNS answers", async () => {
  let resolutions = 0;
  const proxy = await createEgressProxy({ resolve: async () => { resolutions++; return [{ address: "8.8.8.8", family: 4 }, { address: "127.0.0.1", family: 4 }]; } });
  try {
    for (const host of ["127.0.0.1", "192.168.1.1", "localhost", "a.internal", "a.ts.net", "mixed.example"]) {
      expect((await through(proxy.url, `http://${host}/`)).status).toBe(403);
      expect(await tunnel(proxy.url, `${host}:80`)).toContain("403 Forbidden");
    }
    expect((await through(proxy.url, "http://[::1]/")).status).toBe(403);
    expect(await tunnel(proxy.url, "[::1]:443")).toContain("403");
    expect(resolutions).toBe(2);
  } finally { await proxy.close(); }
});

test("a preview admits only its exact HTTP and hot-reload destination and never uses DNS", async () => {
  const local = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: req => new Response("proxied:" + new URL(req.url).pathname) });
  const proxy = await createEgressProxy({ previewPort: local.port!, resolve: async () => { throw new Error("unexpected DNS"); } });
  const host = "127.0.0.1:" + local.port;
  try {
    expect((await through(proxy.url, "http://" + host + "/main.ts")).body).toBe("proxied:/main.ts");
    expect(await tunnel(proxy.url, host, "GET /hmr HTTP/1.1\r\nHost: " + host + "\r\nConnection: close\r\n\r\n")).toContain("proxied:/hmr");
    for (const destination of ["127.0.0.1:80", "localhost:" + local.port, "example.com:" + local.port, "[::1]:" + local.port]) {
      expect((await through(proxy.url, "http://" + destination + "/")).status).toBe(403);
      expect(await tunnel(proxy.url, destination)).toContain("403");
    }
  } finally { await proxy.close(); await local.stop(true); }
});

test("a standby panel has no network and a preview lease never reaches another origin", async () => {
  const local = Bun.serve({hostname:"127.0.0.1",port:0,fetch:()=>new Response("preview")});
  let destination: number | undefined;
  const proxy = await createEgressProxy({panelDestination:()=>destination});
  try {
    expect((await through(proxy.url, local.url.href)).status).toBe(403);
    destination = local.port!;
    expect((await through(proxy.url, local.url.href)).body).toBe("preview");
    expect((await through(proxy.url, "http://127.0.0.1:62062/")).status).toBe(403);
    expect(await tunnel(proxy.url, "example.com:443")).toContain("403");
    destination = undefined;
    expect((await through(proxy.url, local.url.href)).status).toBe(403);
  } finally { await proxy.close(); await local.stop(true); }
});

test("allowed HTTP and CONNECT use the checked literal without a second DNS lookup", async () => {
  const server = createServer((req, res) => { res.end(`proxied:${req.url}:${req.headers.host}`); });
  const listening = Promise.withResolvers<void>();
  server.listen(0, "127.0.0.1", listening.resolve); await listening.promise;
  const address = server.address(); if (!address || typeof address === "string") throw new Error("no address");
  let resolutions = 0;
  const proxy = await createEgressProxy({ resolve: async (host) => { expect(host).toBe("public.example"); resolutions++; return [{ address: "127.0.0.1", family: 4 }]; }, blocked: () => false });
  try {
    const result = await through(proxy.url, `http://public.example:${address.port}/hello?q=1`);
    expect(result.status).toBe(200); expect(result.body).toBe(`proxied:/hello?q=1:public.example:${address.port}`);
    const output = await tunnel(proxy.url, `public.example:${address.port}`, "GET /tunnel HTTP/1.1\r\nHost: public.example\r\nConnection: close\r\n\r\n");
    expect(output).toContain("proxied:/tunnel:public.example"); expect(resolutions).toBe(2);
  } finally {
    await proxy.close();
    const closed = Promise.withResolvers<void>(); server.close(() => closed.resolve()); await closed.promise;
  }
});
