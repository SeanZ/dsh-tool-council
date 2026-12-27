# dsh-tool-council

[English](README.md) | 中文

面向 **DeepSeek Harness (`dsh` / `dsh web` / `dsh desktop`)** 原生托管 `subagent` 的通用**多模型盲评议会**原语插件（`council_open`、`council_seal`、`council_tally`）。

不同于把多模型关进黑盒、强行限制输出格式与硬超时的厚重套壳，`dsh-tool-council` 只做轻量可靠的协议层：**所有席位的派发、进度观测、纠偏与终止完全交给 DSH 原生 `subagent` 工具体系**（Desktop/Web 界面原生可见、可随时点开干预、无硬超时、不禁用技能），本插件提供毫秒级加密洗牌盲封与去自偏计票/计分，**不限领域与规模**，30 秒极简投票到多文件深度设计都适用。

---

## 核心特性

- **零领域与零规模限定**
  - 既支持 1 句话纯投票（`{"vote": "B"}`）和轻量观点盲评（`inline_proposals` / `inline_reviews` 直传，无需写文件），也支持复杂议题下各席位自由产出多文件文档、代码草图与图表。
  - 无写死评分维度：支持纯投票、单个总分（1 至 5 分）或任意自定义评分维度。
- **完全原生复用 DSH 托管子代理**
  - 每个发言与评审席位都是原生 DSH `subagent`，在侧边栏和会话树里实时可见、可追踪。
  - 无硬性超时上限，不限制工具与技能；主控智能体直接通过 `list_agents`、`wait_agent`、`send_message`、`job_kill` 控场。
- **代码层真盲评隔离 + 沙箱零摩擦**
  - `council_seal` 将各席位提交加密洗牌为 `proposal-A/`、`proposal-B/`、`proposal-C/`，动态脱敏参与席位的模型/provider/名称字段（二进制图片等原样保留），并将 `.blind-key.json` 单独密封在 `$DSH_HOME/council-runs/<runId>/` 下直至 `council_tally` 才解封。
  - 子代理写入目录位于 `$TMPDIR/dsh-council-work/<runId>/`，在 DSH 默认 `workspace-write` 沙箱下直接可写、零提权弹窗、零污染目标仓库；`council_seal` 与 `council_tally` 自动将归档快照保存至 `$DSH_HOME/council-runs/<runId>/`。
  - 当所有提交均为精简单文本（总长 `<= 12 KB`）时，`council_seal` 自动附带脱敏后的匿名正文，极简投票无需来回读文件，端到端约 30 秒即可出结果。
- **Peer-Only 去自偏统计**
  - 按席位 ID 以及相同 `provider/model` 严格剔除自评与自投，计算 `Peer-Only Avg`、`Self-Bias Δ`、`Peer #1 Votes`，并标出分差 >= 2 的高分歧项。
- **原生设置面板与零版本锁**
  - 在 DSH **设置 -> 插件 -> 多模型盲评议会** 中实时配置 Phase 1 发言席位、Phase 2 盲评/投票席位（支持镜像或独立面板）与最小法定人数，配置写入 `~/.dsh/tool-council.config.json` 即改即生效。
  - 零运行时第三方依赖，不锁定 `@deepseek-ai/dsh-*` 精确版本；所有 `/tool-council/api/*` 接口均强制开启 DSH `auth: 'required'`。

---

## 前置条件

1. **Node.js `>= 22`** 与 **DeepSeek Harness (`dsh`)**（`>= 0.3`）。
2. **开启 DSH「子代理模型选择」白名单**：
   - 在 DSH Desktop/Web 中打开 **设置 -> 插件 -> 插件配置 -> 子代理模型选择（Subagent model selection）**，启用并勾选议会席位要使用的模型路由。
   - 在无头或自定义 profile 的 `cordis.patch.yml` 中，确保 `tool-subagent` 开启 `modelSelection: true`，并在 `subagent-model-selection-settings` 中放行对应 `{ provider, model }`。

---

## 安装方式

### 方式一：通过 npm 直接安装（推荐）

```bash
# 安装到 DSH Desktop
dsh plugin --profile desktop add dsh-tool-council

# 安装到 DSH Web / CLI profile
dsh plugin --profile web add dsh-tool-council
```

也可以直接在 DSH Desktop 插件管理界面输入包名 `dsh-tool-council` 安装。

### 方式二：从 GitHub 直接安装

```bash
# 安装最新 main（DSH Desktop）
dsh plugin --profile desktop add github:SeanZ/dsh-tool-council

# 锁定正式版本标签
dsh plugin --profile desktop add github:SeanZ/dsh-tool-council#v0.3.1
```

> 仓库内已同步提交预构建的 `lib/` 产物，在 `pnpm` 默认禁止构建脚本的环境下也能一条命令即装即用。

### 方式三：通过 GitHub Release 压缩包直装（无需本机 Git）

```bash
dsh plugin --profile desktop add https://github.com/SeanZ/dsh-tool-council/releases/latest/download/dsh-tool-council.tgz
```

### 方式四：本地开发联调

```bash
git clone https://github.com/SeanZ/dsh-tool-council.git
cd dsh-tool-council
npm install
npm run check
dsh plugin --profile desktop add link:$(pwd)
```

安装完成后重启一次 DSH Desktop/Web 即可在插件设置页看到配置面板。

---

## 配置方式

### 方式一：原生设置面板（推荐，热生效）

打开 **设置 -> 插件 -> 多模型盲评议会**：
- 在 **Phase 1 · 发言 / 提案席位** 中添加至少 2 个席位，直接从当前 DSH 模型目录勾选路由与推理强度。
- 默认勾选「Phase 2 与 Phase 1 一致」执行 N x N 交叉盲评（自动剔除自评/自投），也可取消勾选独立指定评审/投票模型。
- 点击保存，配置落盘到 `~/.dsh/tool-council.config.json` 并立即生效。

### 方式二：在 profile 的 `cordis.patch.yml` 中声明（支持可选合规路由白名单）

```yaml
- id: tool-council
  name: dsh-tool-council
  config:
    enabled: true
    minQuorum: 2
    reviewersMatchProposers: true
    defaultProposers:
      - id: alpha
        label: Model A
        provider: openai
        model: gpt-5
        reasoningEffort: medium
      - id: beta
        label: Model B
        provider: anthropic
        model: claude-sonnet-4
        reasoningEffort: medium
      - id: gamma
        label: Model C
        provider: deepseek
        model: deepseek-reasoner
        reasoningEffort: medium
    # 可选：强拦截合规白名单（不在列表内的路由会在 council_open 直接报错）
    allowedRoutes:
      - provider: openai
        model: gpt-5
      - provider: anthropic
        model: claude-sonnet-4
      - provider: deepseek
        model: deepseek-reasoner
```

---

## 使用示例

### 1. 极简盲投票（约 30 秒）

> 用多模型盲评议会（`council_open` -> 原生 `subagent` -> `council_seal` -> 原生 `subagent` -> `council_tally`）投个票：新 CLI 工具叫 `relay`、`dispatch` 还是 `mesh` 更好？每人直接回 2 句话观点（不用写文件），洗牌盲投后给我计票结果和建议。

### 2. 复杂多文件深度设计盲评

> 用多模型盲评议会评估我们的流式事件协议方案。不限制每个席位的文件数量与形态，各自写进分配的隔离目录（不要改代码仓），封签后交叉盲评，最后揭盲给我综合结论与关键分歧点。

---

## 开发与校验

```bash
npm install
npm run check   # 类型检查 + 构建 lib/ 与 lib/client.js + 运行单测
```

## 开源协议

MIT
