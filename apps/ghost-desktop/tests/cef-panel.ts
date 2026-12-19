import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';

const [, , run, pid, executable] = process.argv;
assert.ok(run?.startsWith(join(process.cwd(), 'dist/cef-check/run.')));
const host = await Bun.file(join(run, 'root/host.json')).json();
assert.equal(host.pid, Number(pid));
assert.notEqual(host.port, 62062);
const app = Bun.spawn([executable!], {
  env: { ...process.env, GHOST_CONSOLE_CONFIG: join(run, 'console.json') },
  stdout: 'ignore',
  stderr: 'inherit',
});
const target = `pid:${app.pid}`;
const api = (path: string, body?: unknown) =>
  fetch(`http://127.0.0.1:${host.port}/api/browser/sessions${path}`, {
    headers: { Authorization: `Bearer ${host.token}`, 'Content-Type': 'application/json' },
    method: body ? 'POST' : 'GET',
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  });
async function observe(image = false) {
  const p = Bun.spawn(
    ['geist', 'state', target, ...(image ? [] : ['--no-image']), '--no-prompt', '--max-nodes', '280'],
    { stdout: 'pipe', stderr: 'ignore' },
  );
  return await p.stdout.json();
}
async function find(title: string, role = 'AXButton') {
  for (let i = 0; i < 35; i++) {
    const { data } = await observe();
    const node = data?.nodes?.find((n: any) => n.title === title && n.role === role);
    if (node) return { node, snapshot: data.snapshot_id };
    await Bun.sleep(250);
  }
  const { data } = await observe();
  throw Error(`Missing ${title}: ${JSON.stringify(data?.nodes?.filter((n:any)=>['AXRadioButton','AXPopUpButton','AXTextField','AXStaticText'].includes(n.role)).map((n:any)=>[n.role,n.title,n.value?.slice(0,90)]).slice(-10))}`);
}
async function action(title: string, role = 'AXButton', value?: string) {
  const { node, snapshot } = await find(title, title.startsWith('탭 목록 ') ? 'AXPopUpButton' : role);
  const args = value ? ['set-value', target, String(node.id), value] : ['click', target, '--background', '--element', String(node.id)];
  assert.equal(await Bun.spawn(['geist', ...args, '--snapshot', snapshot, '--no-prompt'], { stdout: 'ignore' }).exited, 0, title);
  await Bun.sleep(400);
}
async function open(domain: string, title: string) {
  await action('웹 주소', 'AXTextField', domain);
  await action('이동');
  await find('요소 선택', 'AXCheckBox');
  console.log('Navigated', title);
}
async function live(path: string, domain: string) {
  const r = await api(path + '/live');
  assert.equal(r.status, 200);
  const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '',
    current = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      assert.ok(!done);
      buf += value;
      const lines = buf.split('\n');
      buf = lines.pop()!;
      for (const line of lines) {
        const e = JSON.parse(line);
        if (e.type === 'page') current = e.url;
        if (e.type === 'frame' && current === `https://${domain}/`) {
          assert.ok(e.data.length > 2000);
          console.log(domain, e.width, e.height);
          return;
        }
      }
    }
  } finally {
    await reader.cancel();
  }
}
try {
  await action('작업 화면');
  // Seed a single synthetic cookie for a reserved domain. The real CEF context
  // must restore and re-encrypt it; no real login or third-party cookie is used.
  const state = await (await fetch(`http://127.0.0.1:${host.port}/api/state`, {
    headers: { Authorization: `Bearer ${host.token}` },
  })).json();
  const direct = state.conversations.find((c: any) => c.kind === 'direct');
  const scope = createHash('sha256').update(JSON.stringify([direct.ghostId, direct.id])).digest('hex');
  const directory = join(run, 'root/browser');
  const key = hkdfSync('sha256', Buffer.from(readFileSync(join(directory, 'key'), 'utf8'), 'hex'), scope, 'ghost.panel.cookies.v1', 32);
  const profile = join(directory, `panel-${scope}.enc`);
  const iv = randomBytes(12);
  const encrypt = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([encrypt.update(JSON.stringify([{ domain: 'ghost-test.invalid', name: 'fixture', value: 'probe', secure: true, httpOnly: true, path: '/', expires: Date.now()/1000 + 300 }])), encrypt.final()]);
  writeFileSync(profile, Buffer.concat([iv, encrypt.getAuthTag(), data]), { mode: 0o600 });
  await open('example.org', 'Example Domain');
  const { sessions } = await (await api('')).json();
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].embedded, true);
  const path = '/' + sessions[0].conversationId;
  await live(path, 'example.org');
  assert.equal(direct.id, sessions[0].conversationId);
  const saved = readFileSync(profile);
  assert.notDeepEqual(saved.subarray(0, 12), iv);
  assert.equal(statSync(profile).mode & 0o777, 0o600);
  const decrypt = createDecipheriv('aes-256-gcm', key, saved.subarray(0, 12));
  decrypt.setAuthTag(saved.subarray(12, 28));
  const restored = JSON.parse(Buffer.concat([decrypt.update(saved.subarray(28)), decrypt.final()]).toString());
  assert.ok(restored.some((c: any) => c.name === 'fixture' && c.value === 'probe' && c.domain === 'ghost-test.invalid' && c.httpOnly));
  console.log('Signed CEF restored and checkpointed its encrypted persistent cookie');
  assert.equal((await api(path + '/open', { url: 'http://127.0.0.1:62062/' })).status, 403);
  await action('새 탭 열기');
  await open('www.wikipedia.org', 'Wikipedia');
  await live(path, 'www.wikipedia.org');
  await action('탭 목록 2개');
  await action('Example Domain', 'AXRadioButton');
  await live(path, 'example.org');
  await action('탭 목록 2개');
  await action('Example Domain 닫기');
  await live(path, 'www.wikipedia.org');
  await action('작업 화면 닫기');
  await action('작업 화면');
  await action('탭 목록 1개');
  await find('Wikipedia', 'AXRadioButton');
  await action('탭 목록 1개');
  const r = await api(path + '/open', { url: 'https://example.com/' });
  assert.equal(r.status, 200);
  await live(path, 'example.com');
  await action('탭 목록 1개');
  await find('Example Domain', 'AXRadioButton');
  await action('탭 목록 1개');
  const shot = await observe(true);
  assert.equal(
    await Bun.spawn(['sips', '-Z', '850', shot.artifacts[0], '--out', join(run, '../shell.png')], { stdout: 'ignore' })
      .exited,
    0,
  );
  console.log('Signed Mac panel and Host share the selected page');
} finally {
  app.kill();
  await app.exited;
}
