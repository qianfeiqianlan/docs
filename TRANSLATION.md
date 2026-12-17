# Pipecat 文档汉化指南（TRANSLATION.md）

本仓库（pipecat-ai/docs）的中文简体（`zh-CN`，内容目录 `zh-CN/`）本地化工作指南：现状分析、架构设计、
翻译规范、操作手册与工作量路线图。改造文档结构前请先通读本文。

## 一、现状分析（2026-12 评估结论）

| 维度      | 结论                                                                                                                                                                                                                             |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 原生 i18n | 原仓库无任何 i18n 配置（单语言 `navigation.tabs`）。Mintlify 平台支持 `navigation.languages` + 语言切换器，`zh-CN` 在支持列表内（合法代码见 mint CLI 的 `@mintlify/validation` 枚举；小写 `zh-cn` 不是合法值），支持部分翻译上线 |
| 内容规模  | 626 个 MDX，英文正文约 42 万词；其中 api-reference 460 页 / 28.1 万词（占 73%）                                                                                                                                                  |
| 高价值区  | `pipecat/`（93 页）、`pipecat-cloud/`（57 页）、`client/` + `overview/`（13 页）——指南教程类，约 14 万词                                                                                                                         |
| 特有约束  | CI 与 pipecat 源码强同步（见下节），上游是高频变更仓库，持续同步是长期成本大头                                                                                                                                                   |

## 二、选定方案：Fork + Mintlify 原生 `navigation.languages`

英文站零破坏：en 条目完整保留原 tabs 结构；zh-CN 条目由脚本从 `zh-CN/` 目录**自动派生**——
翻译一个页面放进 `zh-CN/`，它就自动出现在中文导航中（位置与英文站对应），未翻译的页面
不出现在中文导航（Mintlify 对未列页面按 404 处理，语言切换器只显示已翻译部分）。
Mintlify 页面 URL 镜像内容路径，因此中文页面 URL 前缀为 `/zh-CN/...`（历史上出现过的
`/zh/...`、`/i18n/zh-cn/...` URL 均未实际部署上线，redirects 表中无任何 zh 兜底条目）。

**硬性约束（2026-12-16 线上确诊）**：中文内容目录必须是**仓库顶层**且**目录名与语言代码完全
一致**（`zh-CN/` ↔ `zh-CN`）。Mintlify 切换器按「剥离 locale 首段后的内容段」逐段比对来做
逐页跨语言映射，目录名不等于语言代码（或嵌套在别的目录下）时映射必然失败——非当前语言的
菜单项会渲染成禁用态（`aria-disabled` + `pointer-events:none`），点击无反应。曾经试过的
`i18n/zh-cn/` 嵌套布局即因此回滚。

### 架构组件

| 文件                               | 职责                                                                                                         |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `docs.json` `navigation.languages` | en（default）+ zh-CN 两个语言条目；`navigation.global` 锚点全语言共享                                        |
| `scripts/i18n-nav.mjs`             | 幂等生成器：tabs 形态 ↔ languages 形态互转、按 `zh-CN/` 目录再生成 zh-CN 条目                                |
| `zh-CN/labels.json`                | 导航 tab/group 标签的中英映射；缺失标签回退英文。tab 标签按决定（2026-12-16）不译、保留英文原文，`tabs` 置空 |
| `zh-CN/**.mdx`                     | 中文内容镜像，目录结构与英文一一对应（同名同路径加 `zh-CN/` 前缀）                                           |
| `scripts/gen-llms-txt.mjs`         | 已适配：llms.txt 恒为英文站内容（default 语言），不混入译文                                                  |
| `scripts/docs-meta-lint.mjs`       | 已适配：遍历所有语言的导航页；openapi 页数与 llms.txt 体积投影按 default 语言计算                            |

### 上游同步（关键操作）

本仓 docs.json 已改为 languages 形态，与上游 tabs 形态必然冲突。同步流程：

```bash
git merge upstream/main          # docs.json 必然冲突
git checkout --theirs docs.json  # 取上游版本（tabs 形态）
node scripts/i18n-nav.mjs        # 重新套上 languages 结构（en 用上游新 tabs）
npx prettier --write docs.json
```

其余冲突（`zh-CN/` 目录 vs 上游内容变更）按常规处理，并按第五节的漂移流程重译。

## 三、翻译规范

### 翻什么，不翻什么

- **翻译**：正文散文、标题（H2/H3）、列表、callout（Tip/Note/Warning）内容、
  `<Card>`/`<Step>` 的 title 与描述文字、frontmatter 的 `title`/`description`/`sidebarTitle` 值。
- **绝不翻译**：代码块及行内代码、`<ParamField>`/`<ResponseField>` 的 `name`/`type`
  属性值（CI 的 check-reference.py 与 pipecat 源码对账）、URL、图片路径、
  frontmatter 键名、MDX 组件标签与属性名。
- **保留英文**：专有名词与产品名（Pipecat、Pipecat Cloud、Daily、Deepgram…）、
  代码标识符首次出现时可括注中文。API 参考页（api-reference/）暂缓翻译，
  保留英文（Mintlify 官方也建议低流量参考内容留在默认语言）。

### frontmatter 规则

- 沿用 CLAUDE.md / `docs-meta-lint.mjs` 全部约束：`title` 全站唯一（en+zh 合并计）、
  og:title（缺省回落 title）全站唯一、`description` 硬带 50–160 字符。
  中文标题天然不与英文撞车；标题本身是类名/专有名词的页面需加 `"og:title"` 消歧。
- `description` 建议在中文里自然混入类名与 STT/TTS/LLM/VAD 字面缩写
  （check 7/10/11 会对非 default 语言产生 WARN，不阻塞 CI，但尽量写到位）。

### 链接规则

- 指向**已翻译**页面 → 用中文路径 `/zh-CN/...`；指向**未翻译**页面 → 保持英文原路径
  （读者落到英文页）。批量翻译时跨页链接可以先保留英文路径，收尾统一跑
  `node scripts/zh-relink.mjs` 自动升级（按"目标页是否存在 zh 文件"判断，
  同时去掉失效的英文锚点）。
- 页内锚点 `(#heading)`：翻译后标题会变，锚点必须改写成中文标题的 slug，
  并用 `node scripts/check-links-local.mjs` 验证。
- 代码块内的链接、`href` 指向外部站点（GitHub、reference-server.pipecat.ai）不动。

### 标点与排版

- 中文语句用全角标点（，。：；！？），技术标注括注用全角括号（如"管道（Pipeline）"）。
- 数字、版本号、单位、代码保持半角（如 500-800ms、Python 3.11）。
- 专有名词与代码标识符保持原样，不强行汉化。

### 核心术语表（初版，翻译时保持一致）

| 英文                           | 中文                | 备注                      |
| ------------------------------ | ------------------- | ------------------------- |
| pipeline                       | 管道                | 代码上下文保留 `Pipeline` |
| processor                      | 处理器              |                           |
| transport                      | 传输（Transport）   | 首次出现括注              |
| frame                          | 帧                  |                           |
| agent                          | 智能体              |                           |
| service                        | 服务                |                           |
| interruption                   | 打断                |                           |
| turn detection                 | 轮次检测            |                           |
| voice activity detection (VAD) | 语音活动检测（VAD） | 缩写保留                  |
| function calling               | 函数调用            |                           |
| context                        | 上下文              |                           |
| bus                            | 总线（Bus）         |                           |
| worker / runner                | Worker / Runner     | 保留英文                  |
| deploy                         | 部署                |                           |
| quickstart                     | 快速开始            |                           |
| self-host                      | 自托管              |                           |

## 四、操作手册

### 翻译一个新页面

1. 复制 `en-path/page.mdx` → `zh-CN/en-path/page.mdx`（目录结构不变）。
2. 按第三节规范翻译；frontmatter 三项必须重写为中文。
3. `node scripts/i18n-nav.mjs && npx prettier --write docs.json`（zh 导航自动收录）。
4. 本地验证三件套：
   `npx mint broken-links --check-anchors --check-redirects`、
   `node scripts/docs-meta-lint.mjs`、`node scripts/gen-llms-txt.mjs`
   （en 内容不变则 llms.txt 无 diff）。
5. `npx mint dev` 预览 `/zh-CN/...` 页面与语言切换器。

### 本地预览

```powershell
$env:Path = "$env:LOCALAPPDATA\Programs\node-v24.19.0-win-x64;" + $env:Path
npx mint dev   # mint CLI 不支持 Node 25+
```

## 四b、漂移同步流水线（第 3 步）

**原理**：`zh-CN/translation-state.json` 记录每个已翻译页面翻译时看到的英文源
**内容哈希**（sha256，CRLF 归一化）+ 参考提交 + 日期。检测时对比当前英文文件
哈希即可精确判断漂移，不受 merge/rebase 时间线干扰。

```bash
node scripts/drift-check.mjs            # 人类可读报告（有工作量时 exit 1）
node scripts/drift-check.mjs --json     # 机器可读（CI 用）
node scripts/drift-check.mjs --init     # 基线/补录：只为没有水印的已译页面记录（不覆盖）
node scripts/drift-check.mjs --record <slug>...   # 重译完成后更新指定页面的水印
```

报告四类事件：**drifted**（英文已变更 → 增量重译）、**new**（范围内未翻译的新
页面 → 全新翻译）、**orphaned**（英文源已删除/移动 → 按上游重定向建议迁移或删除
zh 页）、api-reference/ 未翻译页仅计数（政策性缓译）。

**每月例行流程**：

1. `git merge upstream/main`（docs.json 冲突：`git checkout --theirs docs.json`
   后跑 `i18n-nav.mjs`，见第二节）
2. `node scripts/drift-check.mjs` 审阅报告
3. 对 drifted 页做**增量重译**：给翻译代理三样输入——旧版英文（按水印哈希在
   `git log -- <en路径>` 历史中定位）、新版英文 diff、现有中文译文；只译改动部分
4. 收尾流水线：`zh-relink → i18n-nav → prettier → check-links-local →
docs-meta-lint → gen-llms-txt`
5. `drift-check.mjs --record <重译的slug>...` 更新水印，提交 `i18n: sync YYYY-MM`

GitHub Action（`.github/workflows/i18n-drift-check.yml`）每月 1 号 03:00 UTC
自动跑检测，把报告贴到带 `i18n-drift` 标签的滚动 issue；无漂移时自动关闭。
重译始终由人 + AI 代理执行，CI 只做检测。

## 五、工作量路线图

| 阶段                             | 内容                                                                                          | 规模            | 预估                               |
| -------------------------------- | --------------------------------------------------------------------------------------------- | --------------- | ---------------------------------- |
| 第 0 步（已完成）                | languages 改造 + CI 脚本适配 + 2 页样例                                                       | —               | —                                  |
| 第 1 步 MVP（已完成 2026-12-15） | get-started + learn + fundamentals + overview                                                 | 47 页 / ~4 万词 | ✅ AI 辅助完成，全部校验通过       |
| 第 2 步（已完成 2026-12-15）     | 全部指南教程（pipecat + cloud + client）                                                      | 116 页          | ✅ AI 辅助完成，785 页全站校验通过 |
| 第 3 步（检测已建成 2026-12-15） | 漂移同步流水线：`drift-check.mjs` 内容哈希检测 + 每月 1 号 GitHub Action 自动报告到滚动 issue | 持续例行        | 检测 ✅；重译按需                  |
| 远期（可选）                     | api-reference 参数描述汉化                                                                    | 28 万词         | 谨慎评估，CI 对账成本高            |

纯人工翻译对照：MVP 约 3 周，全部指南约 2 个月，全站约 7 个月（单人）。

## 六、已知问题与 lint 适配点（后续维护注意）

- **`mint broken-links` 在 Windows 上不可用**（2026-12 确诊）：即使原始未改动的
  仓库（LF 工作区、无 dev server、清空缓存、3000 端口空闲），它也把全部约 2200
  个内部链接报为 broken；同样的内容在 CI（Linux）上通过。原因是 mint CLI 的页面
  索引构建在 win32 上失败，属 Mintlify 工具链 bug，仓库内无法修复。
  **替代方案**：`node scripts/check-links-local.mjs`——本地链接/锚点检查器，
  已用 CI 全绿的英文树校准（标题 slug 规则、`<ParamField>` 的 `param-` 前缀锚点、
  重复标题 `-2` 编号、相对链接、重定向目标），对英文树 0 误报；翻译工作流用它
  代替 mint 的检查。CI 仍以 `mint broken-links` 为权威。
- **Windows 工作区需保持 LF**：本机 git 曾配置 `core.autocrlf=true`，导致 checkout
  文件为 CRLF，`docs-meta-lint.mjs`/`gen-llms-txt.mjs` 的 frontmatter 解析会全部
  失败（2026-12 已在两个脚本里加了 CRLF 归一化读取，且本仓库已改为
  `core.autocrlf=false` + LF 检出）。若重新 clone，记得先设 `git config core.autocrlf false`。
- `docs-meta-lint.mjs` check 7/10/11 对中文页面只 WARN 不 ERROR；若要消除 WARN，
  需给 `descTokens` 加 CJK 支持、按语言放宽 description 长度带。
- check 15（openapi 页数）与 check 12（llms.txt 体积投影）已固定按 default 语言
  （en）统计——若未来翻译 OpenAPI 页，无需改动这两个检查。
- `check-reference.py` 当前只扫 api-reference 根目录；`zh-CN/api-reference/` 若日后
  落地，需确认其 --docs-root / 页面发现逻辑对 zh 前缀的行为。
- `check-imports.mjs` 按文件系统扫描，zh 页面代码与英文一致即可通过，无需适配。
