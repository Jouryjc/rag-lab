import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mediaSource } from "../web/video.mjs";

const read = (name) => readFileSync(new URL("../web/media/" + name, import.meta.url));

test("可在线播放的 MP4 包含画面、声音和匹配的讲稿", () => {
  const { duration, transcript } = JSON.parse(read("naive-rag.json"));
  const mp4 = read("naive-rag.mp4");
  assert.ok(mp4.indexOf("moov") > 0 && mp4.indexOf("moov") < mp4.indexOf("mdat"));
  assert.ok(mp4.includes("avc1") && mp4.includes("mp4a"));
  const start = mp4.indexOf("mvhd");
  assert.ok(start > 0);
  const v1 = mp4[start + 4] === 1;
  const scale = mp4.readUInt32BE(start + (v1 ? 24 : 16));
  const length = v1 ? Number(mp4.readBigUInt64BE(start + 28)) : mp4.readUInt32BE(start + 20);
  assert.ok(Math.abs(duration - length / scale) < 0.1 && duration >= 30 && duration <= 60);
  assert.ok(transcript.length > 0 && transcript[0].start === 0);
  for (const [i, cue] of transcript.entries()) {
    assert.ok(cue.text.trim() && cue.start < duration && (i === 0 || cue.start > transcript[i - 1].start));
  }
  assert.equal(read("naive-rag-poster.jpg").readUInt16BE(0), 0xffd8);
});

test("支持 Range 时使用直链，否则保留整份文件供逐句跳转", async (t) => {
  let status = 206;
  const signal = new AbortController().signal;
  t.mock.method(globalThis, "fetch", async (_url, opts) => {
    assert.equal(opts.headers.Range, "bytes=0-1");
    assert.equal(opts.signal, signal);
    return new Response("movie", { status });
  });
  assert.equal(await mediaSource(signal), "./media/naive-rag.mp4");
  status = 200;
  const blob = await mediaSource(signal);
  assert.match(blob, /^blob:/);
  URL.revokeObjectURL(blob);
  status = 404;
  await assert.rejects(mediaSource(signal));
});
