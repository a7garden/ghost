import { expect, test } from "bun:test";
import type { EntryId } from "@earendil-works/pi-durable";
import { OriginIndex } from "../src/engine/origins.ts";

const entry = (n: number) => n as EntryId;
const meta = (text: string) => ({ origin: "owner" as const, text, attachments: [] });

test("concurrent page reads share a recent batch, then look further only for unmatched entries", async () => {
  const index = new OriginIndex();
  for (let i = 1; i <= 1000; i++) index.set(String(i), meta(String(i)));
  const probed: string[] = [];
  const lookup = async (ids: readonly string[]) => {
    probed.push(...ids);
    // The first request was placed last. Never infer a match from request order.
    return new Map(ids.map(id => [entry(id === "1" ? 2000 : Number(id)), id]));
  };
  const recent = await Promise.all([index.resolve(entry(998), lookup), index.resolve(entry(999), lookup)]);
  expect(recent.map(m => m?.text)).toEqual(["998", "999"]);
  expect(probed.length).toBeLessThan(100);
  expect((await index.resolve(entry(2000), lookup))?.text).toBe("1");
  expect(await index.resolve(entry(1), lookup)).toBeNull();
  expect(probed).toHaveLength(1000);
  expect(new Set(probed).size).toBe(1000);
});

test("failed origin reads are retryable and an input arriving during lookup is not dropped", async () => {
  const index = new OriginIndex();
  index.set("a", meta("first"));
  await expect(index.resolve(entry(1), async () => { throw new Error("interrupted"); })).rejects.toThrow("interrupted");
  const first = index.resolve(entry(1), async ids => {
    expect(ids).toEqual(["a"]);
    return new Map([[entry(1), "a"]]);
  });
  index.set("b", meta("second"));
  expect((await first)?.text).toBe("first");
  expect((await index.resolve(entry(2), async ids => {
    expect(ids).toEqual(["b"]);
    return new Map([[entry(2), "b"]]);
  }))?.text).toBe("second");
});
