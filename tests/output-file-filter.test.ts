import { absoluteOutputPath, filterOutputFiles } from "../src/lib/outputFiles";

// 契约测试：「日志观测」输出文件选择器的绝对路径与模糊过滤。
//
// 这一小块最容易坏在三件事：
//   1. 复制/展示的路径必须是**绝对路径**（`dir` + 相对 `path`），不能只有相对文件名；
//   2. 空查询必须返回全集、保持原顺序（最近修改在前由服务端排好）；
//   3. 模糊过滤只看相对文件路径（不看固定目录前缀），忽略大小写，子序列命中；
//      多个 token 是 AND，不是 OR。
//
// Usage: npm run test:output-file-filter

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const dir = "/data-plane/data/out_dat";
const files = [
  { path: "log_record-r0.json", size: 3000 },
  { path: "log_record.json", size: 100 },
  { path: "agent-flows.jsonl", size: 0 },
  { path: "nested/error.log", size: 42 },
];

// --- 1. 绝对路径 ----------------------------------------------------------
assert(
  absoluteOutputPath(dir, "log_record-r0.json") ===
    "/data-plane/data/out_dat/log_record-r0.json",
  "absolute path must join dir and relative file path",
);
assert(
  absoluteOutputPath("/data-plane/data/out_dat/", "/log_record-r0.json") ===
    "/data-plane/data/out_dat/log_record-r0.json",
  "duplicate slashes must be collapsed",
);
assert(
  absoluteOutputPath("/data-plane/data/out_dat", "nested/error.log") ===
    "/data-plane/data/out_dat/nested/error.log",
  "nested file path must keep its subdirectory",
);

// --- 2. 空查询 = 全集且保持顺序 --------------------------------------------
const all = filterOutputFiles(files, "");
assert(all.length === files.length, "empty query must keep every file");
assert(
  all.map((file) => file.path).join(",") ===
    files.map((file) => file.path).join(","),
  "empty query must preserve server order",
);
assert(
  filterOutputFiles(files, "   ").length === files.length,
  "whitespace-only query must not filter",
);

// --- 3. 模糊 / 大小写 / 多 token -------------------------------------------
const byR0 = filterOutputFiles(files, "r0");
assert(
  byR0.length === 1 && byR0[0].path === "log_record-r0.json",
  `"r0" must subsequence-match only log_record-r0.json, got ${byR0
    .map((file) => file.path)
    .join(",")}`,
);
const byCompact = filterOutputFiles(files, "logrec");
assert(
  byCompact.some((file) => file.path === "log_record-r0.json"),
  `"logrec" must fuzzy-match log_record-r0.json`,
);
const upper = filterOutputFiles(files, "LOG_RECORD-R0");
assert(
  upper.length === 1 && upper[0].path === "log_record-r0.json",
  "filter must be case-insensitive",
);
const andTokens = filterOutputFiles(files, "log r0");
assert(
  andTokens.length === 1 && andTokens[0].path === "log_record-r0.json",
  `multiple tokens must AND, got ${andTokens
    .map((file) => file.path)
    .join(",")}`,
);
assert(
  filterOutputFiles(files, "no-such-file").length === 0,
  "no match must return empty list",
);
// 固定目录前缀（/data-plane/data/out_dat）不参与过滤：`data` / `out` 不能把全部文件都筛出来。
assert(
  filterOutputFiles(files, "data").length === 0,
  "directory prefix must not match every file",
);
assert(
  filterOutputFiles(files, "out_dat").length === 0,
  "output dir name must not match every file",
);

console.log("output file filter contract: OK (绝对路径 / 空查询 / 模糊过滤)");
