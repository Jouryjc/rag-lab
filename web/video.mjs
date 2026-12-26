import { esc, pad } from "./ui.mjs";

const src = "./media/naive-rag.mp4";
const poster = "./media/naive-rag-poster.jpg";
const metadata = "./media/naive-rag.json";

function clock(seconds) {
  const n = Math.floor(seconds);
  return `${pad(Math.floor(n / 60))}:${pad(n % 60)}`;
}

// Python 静态服务和部分本地预览不处理 Range。复用它们返回的完整文件，
// 让浏览器在内存里定位到讲稿对应的位置。支持分段请求时交给原生播放器。
export async function mediaSource(signal) {
  const response = await fetch(src, { headers: { Range: "bytes=0-1" }, signal });
  if (response.status === 206) return src;
  if (response.status !== 200) throw new Error("无法读取教学视频");
  const file = await response.blob();
  signal.throwIfAborted();
  return URL.createObjectURL(file);
}

async function showTranscript(container, video, play) {
  const response = await fetch(metadata);
  if (!response.ok) throw new Error("缺少视频讲稿");
  const { transcript } = await response.json();
  if (!container.isConnected) return;
  const entries = transcript.filter(({ start, text }) => Number.isFinite(start) && start >= 0 && text);
  if (!entries.length) return;
  container.innerHTML = entries
    .map(
      ({ start, text }) =>
        `<button data-seconds="${start}"><span class="cue-time">${clock(start)}</span><span>${esc(text)}</span></button>`,
    )
    .join("");
  container.addEventListener("click", (event) => {
    const cue = event.target.closest("[data-seconds]");
    if (!cue) return;
    video.currentTime = Number(cue.dataset.seconds);
    play();
    video.scrollIntoView({ block: "nearest" });
  });
  video.addEventListener("timeupdate", () => {
    const index = entries.findLastIndex(({ start }) => start <= video.currentTime);
    const current = container.querySelector("[aria-current]");
    const cue = container.children[index];
    if (cue !== current) {
      current?.removeAttribute("aria-current");
      cue?.setAttribute("aria-current", "true");
    }
  });
  container.parentElement.hidden = false;
}

// 按需创建播放器，不让 MP4 占用实验台首屏带宽。
export function openVideo(modal, dialog, playNow = false) {
  dialog(
    "蒸馏小余讲 Naive RAG",
    `<div class="lesson-video">
      <video aria-label="Naive RAG 原理讲解，含中文字幕" playsinline preload="metadata" poster="${poster}"></video>
      <div class="lesson-links">
        <span role="status">视频加载中…</span>
        <a href="${src}" target="_blank" rel="noopener">单独打开视频 ↗</a>
      </div>
      <details hidden>
        <summary>视频讲稿<span>点击句子跳转</span></summary>
        <div class="lesson-lines"></div>
      </details>
    </div>`,
  );
  const video = modal.querySelector("video");
  const status = modal.querySelector('[role="status"]');
  const controller = new AbortController();
  let source;
  const dispose = () => {
    controller.abort();
    video.pause();
    if (source?.startsWith("blob:")) URL.revokeObjectURL(source);
  };
  modal.addEventListener("close", dispose, { once: true });
  video.addEventListener("loadedmetadata", () => {
    status.textContent = `${clock(video.duration)} · AI 配音 · 中文字幕`;
  });
  video.addEventListener("error", () => {
    status.textContent = "播放失败，请尝试单独打开视频。";
  });
  const play = () => {
    video.play().catch((error) => {
      if (error.name === "NotAllowedError") status.textContent = "请点击播放器中的播放键。";
    });
  };
  const lines = modal.querySelector(".lesson-lines");
  video.addEventListener(
    "loadedmetadata",
    () => {
      showTranscript(lines, video, play).catch(() => lines.parentElement?.remove());
    },
    { once: true },
  );
  mediaSource(controller.signal)
    .then((url) => {
      source = url;
      if (!modal.open || !video.isConnected || controller.signal.aborted) return dispose();
      video.controls = true;
      video.src = source;
      if (playNow) play();
    })
    .catch(() => {
      if (!controller.signal.aborted) status.textContent = "加载失败，请尝试单独打开视频。";
    });
}
