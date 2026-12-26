export const repo = "https://github.com/Jouryjc/rag-lab";
export const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
export const pad = (n) => String(n).padStart(2, "0");
export const icons = {
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v.2"/>',
  book: '<path d="M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14"/>',
  reset: '<path d="M3 10a9 9 0 1 1 2 8M3 4v6h6"/>',
  back: '<path d="m15 6-6 6 6 6"/>',
  next: '<path d="m9 6 6 6-6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  close: '<path d="M6 6l12 12M6 18 18 6"/>',
  compare: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M12 3v18"/>',
  check: '<path d="m5 12 5 5L20 7"/>',
  settings:
    '<path d="M3 6h4m4 0h10M3 12h11m4 0h3M3 18h6m4 0h8"/><circle cx="9" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="11" cy="18" r="2"/>',
  copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 5a2 2 0 0 0-2-2H5q-2 0-2 2v10q0 2 2 2"/>',
  play: '<path fill="currentColor" d="M6 4.8q0-1.3 1.3-.6l12 7q1.3.8 0 1.6l-12 7q-1.3.7-1.3-.6z"/>',
  code: '<path d="m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16"/>',
  data: '<ellipse cx="12" cy="5.5" rx="8" ry="3.3"/><path d="M4 5.5v13c0 4 16 4 16 0v-13M4 12c0 4 16 4 16 0"/>',
  prompt: '<path d="M4 4h16v13H9l-5 4zM8 9h8m-8 4h5"/>',
  result: '<path d="m3 6 9-4 9 4-9 4zM3 12l9 4 9-4M3 18l9 4 9-4"/>',
  arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
  spark: '<path d="M10 3q1 9 9 9-8 0-9 9-1-9-9-9 8 0 9-9ZM19 2v6m-3-3h6"/>',
  search: '<circle cx="10.5" cy="10.5" r="7.5"/><path d="m16 16 5 5"/>',
  link: '<path d="m8 12 5-5a5 5 0 1 1 7 7l-3 3m-1-5-5 5a5 5 0 1 1-7-7l3-3"/>',
  light: '<path d="M8 17c0-3-3-3-3-8a7 7 0 0 1 14 0c0 5-3 5-3 8zm1 4h6"/>',
};
export const icon = (name, size = 17) =>
  `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${icons[name]}</svg>`;
export const block = (lang, text) =>
  `<div class="block"><div>${esc(lang)}<button data-do="copy">${icon("copy", 15)} 复制</button></div><pre><code>${esc(text)}</code></pre></div>`;
export const steps = [
  ["chunks", "文档切块", "文档切块"],
  ["vectors", "向量编码", "向量编码"],
  ["search", "相似度检索", "向量检索"],
  ["prompt", "组装提示词", "拼提示词"],
  ["answer", "生成回答", "生成回答"],
];
export const article = (title, note, body) =>
  `<div class="title"><div><h1>${title}</h1><p>${note}</p></div><a class="btn" href="#lab">${icon("back")} 返回实验台</a></div>${body}`;
