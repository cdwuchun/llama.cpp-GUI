/**
 * Inkling-2-Mini（`strata-inkling`）的启动参数表。
 *
 * 为什么单开一张表：这套模型跑的是**独立引擎** `strata-inkling`，它的 `--help` 与通用
 * `strata.exe` 不是一套（用户 m02552 实测）：
 * - 没有采样器 / 批处理 / 上下文缓存那些「服务层」参数，采样由配置顶层与请求决定；
 * - `--kv` 只有 `auto|fp16|fp8|k8v8|k8v4`（没有通用引擎的 `int8` / `q4_0`），另有 `--kv-offload`；
 * - 显存分层的旋钮是**专家**粒度：`--vram-experts-gb` / `--ram-experts-gb` / `--ssd-experts`；
 * - 多模态走 `--vision` + `--vision-reader` / `--vision-idle-s`，没有通用的 `vision` 块；
 * - 上下文档位是 8K / 32K / 64K / 128K / 256K（上游 `inkling_fit.CONTEXTS`）。
 *
 * 与 `strataParams.ts` 的分工：那个文件是 `strata.exe --help` 的表，换算函数写死了它自己的
 * flag 表；这里自带一套（数据 + 纯函数），互不影响。两者共用 `ParamState` / `ParamForm`。
 *
 * 三条硬约束与通用表一致：
 * - 只动本表认识的 flag，其余 token 原样保留（`--native` / `--vision` / `--dspark` 是安装事实，
 *   改了下一次启动就找不到模型）；
 * - 保持原 args 顺序，新启用的 flag 追加到末尾；
 * - 不写上游不认识的键，顶层只动 `drafting` / `parallel`（上游 `serve/server.py` 从顶层读）。
 */

import type { ParamDef, ParamSchema, ParamState } from "./paramSchema";
import { isFlagToken } from "./extraParams";

export type { ParamState };

const value = (v: string) => ({ value: v, label: v });

/** 安装事实类 flag：由安装器写，GUI 只读展示 */
export const INKLING_FACT_FLAGS = ["native", "vision", "dspark", "tokenizer", "pack"];

/** 无值开关：出现即真 */
const FLAG_ONLY = new Set(["ssd-experts", "turbo", "turbo-max"]);

/** 写 config 顶层、不进 args 的参数（上游 serve 从顶层读） */
const TOP_LEVEL_KEYS = new Set(["parallel", "drafting"]);

/** 默认闭包：`ParamDef` 的必填字段太多，表里只写有意义的那些 */
function def(
  part: Partial<ParamDef> & Pick<ParamDef, "key" | "label" | "group" | "order" | "desc">,
): ParamDef {
  return {
    flag: part.key,
    abbr: "",
    type: "STRING",
    uiType: null,
    delimiter: null,
    default: "",
    values: [],
    sort: part.order,
    defaultEnabled: false,
    ...part,
  } as ParamDef;
}

const GROUPS = [
  { id: "ctx", label: "上下文与 KV", order: 1, collapsed: false },
  { id: "place", label: "显存与专家分层", order: 2, collapsed: false },
  { id: "vision", label: "多模态", order: 3, collapsed: false },
  { id: "draft", label: "草稿器", order: 4, collapsed: false },
  { id: "runtime", label: "运行", order: 5, collapsed: false },
];

export const inklingParamSchema: ParamSchema = {
  groups: GROUPS,
  params: [
    def({
      key: "max-context",
      type: "INTEGER",
      uiType: "dropdown",
      label: "上下文长度",
      group: "ctx",
      order: 1,
      default: "32768",
      values: ["8192", "32768", "65536", "131072", "262144"].map(value),
      desc: "上游 inkling_fit.CONTEXTS 只认这五档（8K / 32K / 64K / 128K / 256K）；默认 32K，256K 要的显存最多。",
    }),
    def({
      key: "kv",
      uiType: "dropdown",
      label: "KV 量化",
      group: "ctx",
      order: 2,
      default: "auto",
      values: ["auto", "fp16", "fp8", "k8v8", "k8v4"].map(value),
      desc: "auto 由引擎按显存自己挑。没有通用引擎的 int8 / q4_0：这套引擎只认这五种。",
    }),
    def({
      key: "kv-offload",
      uiType: "dropdown",
      label: "KV 落盘",
      group: "ctx",
      order: 3,
      default: "auto",
      values: ["auto", "on", "off"].map(value),
      desc: "on = KV 缓存放系统内存（显存不够长上下文时用），off = 全放显存，auto 让引擎判断。",
    }),
    def({
      key: "vram-experts-gb",
      type: "FLOAT",
      label: "专家放显存 (GB)",
      group: "place",
      order: 1,
      default: "0",
      desc: "每层专家权重放多少到显存。0 / 留空 = 不做专家分层，全按引擎默认放；安装器会按本机显存写个初值。",
    }),
    def({
      key: "ram-experts-gb",
      type: "FLOAT",
      label: "专家放内存 (GB)",
      group: "place",
      order: 2,
      default: "0",
      desc: "超出显存的那部分专家放到内存。与上一项配合：显存放不下的专家不要掉到 SSD。",
    }),
    def({
      key: "ssd-experts",
      type: "LOGIC",
      label: "专家放 SSD",
      group: "place",
      order: 3,
      default: "true",
      desc: "允许把专家权重放 SSD（最省内存、最慢）。显存 + 内存都放不下时才开。",
    }),
    def({
      key: "layer-split",
      label: "层切分",
      group: "place",
      order: 4,
      default: "auto",
      desc: "auto = 引擎自动；也可以按卡写权重（如 24,24）。多卡才需要。",
    }),
    def({
      key: "vram-reserve-mib",
      type: "INTEGER",
      label: "显存预留 (MiB)",
      group: "place",
      order: 5,
      default: "0",
      desc: "给系统/其它程序留的显存。0 = 用引擎默认（512 MiB）。",
    }),
    def({
      key: "cpu-threads",
      type: "INTEGER",
      label: "CPU 线程",
      group: "place",
      order: 6,
      default: "0",
      desc: "专家在 CPU 上算时用的线程数。0 = 引擎按核数自动定。",
    }),
    def({
      key: "vision-reader",
      uiType: "dropdown",
      label: "视觉解码",
      group: "vision",
      order: 1,
      default: "auto",
      values: ["auto", "gpu", "cpu"].map(value),
      desc: "图片编码器跑在哪。cpu 省显存（安装器给 12 GB 卡写的就是它），gpu 更快。",
    }),
    def({
      key: "vision-idle-s",
      type: "INTEGER",
      label: "视觉空闲卸载 (秒)",
      group: "vision",
      order: 2,
      default: "0",
      desc: "闲置这么久就把图片编码器从显存卸掉。0 = 不卸。",
    }),
    def({
      key: "drafting",
      uiType: "dropdown",
      label: "草稿器",
      group: "draft",
      order: 1,
      default: "auto",
      values: ["auto", "dspark", "off"].map(value),
      desc: "写 config 顶层 drafting：auto = 引擎探测有收益才开；dspark = 强制开（要 dflash2 文件）；off = 关。",
    }),
    def({
      key: "turbo",
      type: "LOGIC",
      label: "Turbo（尾部跳专家）",
      group: "draft",
      order: 2,
      default: "true",
      desc: "跳过约 3% 的专家读取提速约 1%（KL ~1e-3）。与 Turbo-Max 互斥；默认关，属于实验档。",
    }),
    def({
      key: "turbo-max",
      type: "LOGIC",
      label: "Turbo-Max（更激进）",
      group: "draft",
      order: 3,
      default: "true",
      desc: "跳约 16% 专家，12 GB 卡快 22% 左右，代价是 KL 1.3e-2~2.6e-2。与 Turbo 互斥。",
    }),
    def({
      key: "parallel",
      type: "INTEGER",
      label: "并发（循环并行）",
      group: "runtime",
      order: 1,
      default: "1",
      desc: "写 config 顶层 parallel：把中间 12 层的循环叠起来算，1 = 关。上游支持 1/4/8/32/64。",
    }),
    def({
      key: "gpu",
      type: "INTEGER",
      label: "主 GPU",
      group: "runtime",
      order: 2,
      default: "0",
      desc: "0 起的显卡序号。单卡保持 0。",
    }),
    def({
      key: "gpus",
      type: "INTEGER",
      label: "GPU 数量",
      group: "runtime",
      order: 3,
      default: "1",
      desc: "只用前 N 张卡。1 = 单卡；多卡由引擎按 layer-split 分配。",
    }),
  ],
};

const FLAG_TO_KEY = new Map<string, string>();
const KEY_FLAGS = new Map<string, string[]>();
const DEFAULTS = new Map<string, string>();
for (const p of inklingParamSchema.params) {
  FLAG_TO_KEY.set(`--${p.flag}`, p.key);
  KEY_FLAGS.set(p.key, [`--${p.flag}`]);
  DEFAULTS.set(p.key, p.default);
}

/** config 的 args → 表单状态（顶层 `drafting` / `parallel` 由 `inklingConfigToState` 灌） */
export function inklingArgsToState(args: unknown[]): Record<string, ParamState> {
  const state: Record<string, ParamState> = {};
  for (const p of inklingParamSchema.params) {
    if (TOP_LEVEL_KEYS.has(p.key)) {
      state[p.key] = { enabled: false, value: p.default };
      continue;
    }
    const at = args.findIndex((t) => typeof t === "string" && FLAG_TO_KEY.get(t) === p.key);
    if (at < 0) {
      state[p.key] = { enabled: false, value: p.default };
      continue;
    }
    if (FLAG_ONLY.has(p.key)) {
      state[p.key] = { enabled: true, value: "true" };
      continue;
    }
    const raw = args[at + 1];
    // 判据与通用表一致：下一个 token 是 flag（含不认识的）就当本 flag 没有值
    const text = raw == null || isFlagToken(String(raw)) ? "" : String(raw);
    state[p.key] = { enabled: true, value: text };
  }
  return state;
}

/** config → 表单状态 */
export function inklingConfigToState(cfg: Record<string, unknown>): Record<string, ParamState> {
  const state = inklingArgsToState(Array.isArray(cfg.args) ? (cfg.args as unknown[]) : []);
  const drafting = typeof cfg.drafting === "string" ? cfg.drafting : "";
  state["drafting"] = { enabled: drafting !== "", value: drafting || "auto" };
  const parallel = cfg.parallel;
  state["parallel"] = {
    enabled: typeof parallel === "number" && parallel > 0,
    value: typeof parallel === "number" && parallel > 0 ? String(parallel) : "1",
  };
  return state;
}

/** 表单状态 → args（保顺序、只动认识的 flag、未收录的原样保留） */
function inklingStateToArgs(args: unknown[], state: Record<string, ParamState>): unknown[] {
  const out: unknown[] = [];
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    const key = typeof token === "string" ? FLAG_TO_KEY.get(token) : undefined;
    if (!key) {
      out.push(token);
      continue;
    }
    if (TOP_LEVEL_KEYS.has(key)) {
      // 旧 config 里若还留着顶层写法的 flag，连值一起删掉（顶层由 stateToConfig 写）
      const next = args[i + 1];
      if (!FLAG_ONLY.has(key) && next != null && !isFlagToken(String(next))) i += 1;
      continue;
    }
    const entry = state[key];
    if (!entry?.enabled) {
      const next = args[i + 1];
      if (!FLAG_ONLY.has(key) && next != null && !isFlagToken(String(next))) i += 1;
      continue;
    }
    out.push(token);
    if (FLAG_ONLY.has(key)) continue;
    const next = args[i + 1];
    if (next != null && !isFlagToken(String(next))) i += 1;
    if (entry.value !== "") out.push(entry.value);
  }
  for (const p of inklingParamSchema.params) {
    const entry = state[p.key];
    if (!entry?.enabled) continue;
    if (TOP_LEVEL_KEYS.has(p.key)) continue;
    if (KEY_FLAGS.get(p.key)?.some((flag) => args.includes(flag))) continue;
    out.push(`--${p.flag}`);
    if (!FLAG_ONLY.has(p.key) && entry.value !== "") out.push(entry.value);
  }
  return out;
}

/**
 * 表单状态 → 整个 config。
 *
 * **不动 `exe`**：引擎由后端扫描时按形状解析（`shape` 字段 + `arch` 自愈），这里再写一遍
 * 只会在「解析到通用引擎」时把形状模型的 exe 洗成 `strata.exe`（用户 m02552 的现场）。
 * 顶层只写 `drafting` / `parallel`，其余键原样保留。
 */
export function inklingStateToConfig(
  cfg: Record<string, unknown>,
  state: Record<string, ParamState>,
): Record<string, unknown> {
  const args = Array.isArray(cfg.args) ? (cfg.args as unknown[]) : [];
  const next: Record<string, unknown> = { ...cfg, args: inklingStateToArgs(args, state) };

  const drafting = state["drafting"];
  if (drafting?.enabled && drafting.value.trim()) next.drafting = drafting.value.trim();
  else delete next.drafting;

  const rawParallel = state["parallel"]?.enabled ? state["parallel"].value.trim() : "";
  const parallel = rawParallel === "" ? NaN : Number(rawParallel);
  if (Number.isInteger(parallel) && parallel > 0) next.parallel = parallel;
  else delete next.parallel;

  // Turbo 与 Turbo-Max 互斥：两个都勾时后写的那项优先（与表单勾选顺序无关，固定 Turbo-Max）
  if (state["turbo"]?.enabled && state["turbo-max"]?.enabled) {
    const idx = (next.args as unknown[]).indexOf("--turbo");
    if (idx >= 0) (next.args as unknown[]).splice(idx, 1);
  }
  return next;
}

/** 保存前校验：枚举值、数值范围、互斥开关。返回中文错误或 `null` */
export function validateInklingParams(state: Record<string, ParamState>): string | null {
  const num = (key: string): number | null => {
    const entry = state[key];
    if (!entry?.enabled) return null;
    const raw = entry.value.trim();
    if (raw === "") return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : NaN;
  };
  const badNumber = (key: string, label: string, min: number, max?: number): string | null => {
    const n = num(key);
    if (n === null) return null;
    if (!Number.isFinite(n)) return `${label} 要填数字`;
    if (n < min) return `${label} 不能小于 ${min}`;
    if (max != null && n > max) return `${label} 不能大于 ${max}`;
    return null;
  };
  const oneOf = (key: string, label: string, allowed: string[]): string | null => {
    const entry = state[key];
    if (!entry?.enabled) return null;
    const raw = entry.value.trim();
    if (raw === "" || allowed.includes(raw)) return null;
    return `${label} 只能是 ${allowed.join(" / ")}`;
  };

  const checks: (string | null)[] = [
    badNumber("gpus", "GPU 数量", 1, 4),
    badNumber("gpu", "主 GPU", 0),
    badNumber("parallel", "并发", 1, 64),
    badNumber("vram-reserve-mib", "显存预留", 0),
    badNumber("cpu-threads", "CPU 线程", 0),
    badNumber("vision-idle-s", "视觉空闲卸载", 0),
    badNumber("vram-experts-gb", "专家放显存", 0),
    badNumber("ram-experts-gb", "专家放内存", 0),
    oneOf("kv", "KV 量化", ["auto", "fp16", "fp8", "k8v8", "k8v4"]),
    oneOf("kv-offload", "KV 落盘", ["auto", "on", "off"]),
    oneOf("vision-reader", "视觉解码", ["auto", "gpu", "cpu"]),
    oneOf("drafting", "草稿器", ["auto", "dspark", "off"]),
  ];
  for (const message of checks) if (message) return message;

  const context = state["max-context"];
  if (context?.enabled) {
    const raw = context.value.trim();
    if (raw !== "" && !["8192", "32768", "65536", "131072", "262144"].includes(raw)) {
      return "上下文长度只能是 8192 / 32768 / 65536 / 131072 / 262144";
    }
  }
  const split = state["layer-split"];
  if (split?.enabled) {
    const raw = split.value.trim();
    if (raw !== "" && !/^(auto|k?\d+(,k?\d+)*)$/i.test(raw)) {
      return "层切分只能是 auto 或按卡写权重（如 24,24）";
    }
  }
  if (state["turbo"]?.enabled && state["turbo-max"]?.enabled) {
    return "Turbo 与 Turbo-Max 只能开一个";
  }
  return null;
}

/** 表单没覆盖的 flag（安装事实类），界面上只读展示 */
export function inklingFactFlags(args: unknown[]): string[] {
  const out: string[] = [];
  for (const token of args) {
    if (typeof token !== "string" || !token.startsWith("--")) continue;
    const name = token.slice(2);
    if (INKLING_FACT_FLAGS.includes(name)) out.push(name);
  }
  return out;
}