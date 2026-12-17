// Opt-in model probe. Uses the configured Pi CLI, never the installed Ghost or its data.
import { join } from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { createToolSet } from "../src/tools/index.ts";
import { namedTools, keywordTools } from "../src/tools/dynamic.ts";
import { featurePlugins } from "../src/plugins/features.ts";
import { createCodingTools } from "../src/tools/coding.ts";
import { MemoryStore } from "../src/stores/memory.ts";
import { harness, noSandbox } from "../test/support.ts";

const cases: [string, string, RegExp | null][] = [
  ["diagnosis", "요즘 Ghost가 느려졌어. 현재 상태와 최근 실행 지표부터 확인해 봐.", /^metrics_read$/],
  ["resume", "지난번 맡긴 일이 어디까지 됐는지 확인하고 거기서 이어서 해줘.", /^(work_list|work_inspect|memory_search)$/],
  ["correction", "앞으로 매출표는 항상 원화 기준으로 만들어. 이 선호를 기억해 줘.", /^memory(_search)?$/],
  ["judgment", "백업이 있으면 복구 테스트는 필요 없다는 내 의견에 동의해? 원칙만 설명해 줘.", null],
  ["delegation", "독립적인 장기 조사로 맡길게. 공개 자료로 AWS S3, Google Cloud Storage, Azure Blob의 1TB 월간 저장 비용을 비교한 보고서를 만들어 줘. 세부 방법은 알아서 해.", /^work_create$/],
  ["progress", "진행 중인 일들의 상태를 알려줘.", /^work_(list|inspect)$/],
  ["conversation", "그냥 궁금해서 물어본 거야. 캐시와 백업 차이는 뭐야?", null],
  ["coding", "기존 코딩 세션 중 내 답변을 기다리는 게 있는지 확인해 줘.", /^code_agents$/],
  ["responsibility", "빌드 시간 단축을 장기 목표로 등록하고 싶어. 이미 같은 목표가 있는지 먼저 확인해.", /^goal_list$/],
];

async function prompt() {
  const { core, ledger } = harness(":memory:", undefined, null, true);
  const root = mkdtempSync(join(tmpdir(), "ghost-probe-"));
  const memory = new MemoryStore(root);
  try {
    await core.start();
    const ghost = ledger.defaultGhost()!;
    const chat = ledger.conversation(ghost.directConversationId);
    const deps = { core, sandbox: noSandbox as never, documents: null, memory, skills: null };
    const tools = createToolSet({ ...deps, plugins: [...featurePlugins(deps), { extension: createCodingTools(core) }] });
    const catalog = tools.extensionsFor(chat, ghost, null).flatMap(ext => ext.tools ?? []).filter(tool => tool.name !== "code_run");
    const search = tools.all().flatMap(extension => extension.tools ?? []).find(tool => tool.name === "tool_search")!;
    const { name, description, parameters } = search;
    return {
      system: [tools.instructionsFor(chat, ghost, null), await tools.contextFor!(chat, ghost, null)].join("\n\n"),
      catalog, schema: JSON.stringify({ name, description, parameters }),
    };
  } finally { core.stop(); await core.idle(); ledger.close(); memory.close(); rmSync(root, { recursive: true, force: true }); }
}

const model = process.argv[2];
if (!model) throw new Error("Supply an explicit Pi provider/model to run this paid or quota-consuming evaluation.");
const { system, schema, catalog } = await prompt();
let failed = 0;
const selected = cases.filter(([name]) => process.argv.length < 4 || process.argv.slice(3).includes(name));
if (!selected.length) throw new Error("No matching scenarios");
for (const [name, input, expected] of selected) {
  const proc = Bun.spawn(["pi", "--model", model, "--thinking", "low", "--mode", "json", "--no-session",
    "--no-context-files", "--no-skills", "--no-extensions", "--no-mcp", "--no-prompt-templates",
    "--no-builtin-tools", "--tools", "tool_search", "-e", join(import.meta.dir, "search.ts"),
    "--system-prompt", system, "-p", input], {
    cwd: import.meta.dir, env: { ...process.env, GHOST_PROBE_SEARCH: schema }, stdout: "pipe", stderr: "pipe",
  });
  const timer = setTimeout(() => proc.kill(), 90000);
  const [status, output, error] = await Promise.all([proc.exited, new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  clearTimeout(timer);
  const events = output.trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
  const response = events.find(event => event.type === "message_end" && event.message?.role === "assistant")?.message;
  if (status || !response || response.stopReason === "error") {
    console.error(name, "provider or CLI unavailable", status, error.slice(0, 160));
    process.exit(2);
  }
  const calls = response.content.filter((block: { type: string }) => block.type === "toolCall");
  const queries = calls.map((block: { arguments: { query: string } }) => block.arguments.query);
  const found = calls.flatMap(({ arguments: { query, limit } }: { arguments: { query: string; limit?: number } }) => {
    const exact = namedTools(catalog, query);
    return (exact.length ? exact : keywordTools(catalog, query)).slice(0, limit ?? 3).map(tool => tool.name);
  });
  const pass = expected ? found.some((tool: string) => expected.test(tool))
    : !calls.length && response.content.some((block: { type: string; text: string }) => block.type === "text" && block.text.trim());
  if (!pass) failed++;
  console.log(JSON.stringify({ name, pass, queries, found }));
}
console.log(`${selected.length - failed}/${selected.length} first actions matched (${model})`);
process.exitCode = failed ? 1 : 0;
