# dsh-tool-council

English | [中文](README.zh.md)

General-purpose **Blind Council** protocol primitives (`council_open`, `council_seal`, `council_tally`) for **DeepSeek Harness (`dsh` / `dsh web` / `dsh desktop`)** native managed `subagent` orchestration.

Instead of wrapping models inside an opaque, single-format, timeout-prone black box, `dsh-tool-council` stays strictly in the protocol layer: **your main agent dispatches and manages seats natively through DSH's own `subagent` tools** (with full UI visibility, mid-run steering, skills, and zero artificial timeouts), while this plugin provides millisecond-fast cryptographic blind-sealing and bias-adjusted tallying for **any task**, from a 30-second blind vote to a multi-file technical design.

---

## Key Capabilities

- **Zero Domain or Scale Lock-In**
  - Works identically for a 1-sentence vote (`{"vote": "B"}`), a quick viewpoint comparison (`inline_proposals` / `inline_reviews`), a product/writing critique, or a 20-file engineering specification with code sketches and diagrams.
  - No hardcoded rubric dimensions: supports pure voting, single scalar scores (`1-5`), or any custom criteria defined per run.
- **100% Native DSH Managed Subagent Control**
  - Every proposer and blind reviewer runs as a first-class DSH `subagent` visible and clickable in DSH Desktop/Web.
  - Zero artificial timeouts and zero skill/tool bans; the chair monitors, waits, steers, or stops wedged seats directly via `list_agents`, `wait_agent`, `send_message`, and `job_kill`.
- **Code-Level Blindness & Sandbox-Friendly Staging**
  - `council_seal` cryptographically shuffles submissions into isolated `proposal-A/`, `proposal-B/`, `proposal-C/` directories, redacts model/provider/seat identity strings dynamically across text files and filenames (while copying binary assets intact), and keeps `.blind-key.json` hidden in `$DSH_HOME/council-runs/<runId>/` until `council_tally`.
  - Subagent scratch directories live under `$TMPDIR/dsh-council-work/<runId>/` so DSH's default `workspace-write` sandbox allows direct writes without permission friction or repository pollution, while `council_seal` and `council_tally` automatically archive immutable snapshots to `$DSH_HOME/council-runs/<runId>/`.
  - For compact single-text submissions (`<= 12 KB` total), `council_seal` includes redacted inline text directly so quick blind votes finish in ~30 seconds without extra file-read round trips.
- **Peer-Only Bias-Adjusted Tally**
  - Automatically excludes self-scoring and self-voting (matched by seat ID **or** identical `provider/model`), surfaces `Self-Bias Δ`, and flags high-variance disagreements (`spread >= 2` on any shared dimension).
- **Native DSH Settings UI & Zero Version Lock**
  - Configure Phase 1 seats (`proposers`), Phase 2 seats (`reviewers`, mirrored or independent), and `minQuorum` live in **Settings -> Plugins -> Blind Council** (persisted to `~/.dsh/tool-council.config.json`, hot-reloaded without restart).
  - Zero runtime dependencies and no `@deepseek-ai/dsh-*` peer version lock; authenticated `/tool-council/api/*` routes enforce DSH `auth: 'required'`.

---

## Prerequisites

1. **Node.js `>= 22`** and **DeepSeek Harness (`dsh`)** (`>= 0.3`).
2. **Enable Subagent Model Selection in DSH**:
   - In DSH Desktop/Web: open **Settings -> Plugins -> Plugin configuration -> Subagent model selection**, turn it **On**, and allow the model routes you want council seats to use.
   - In headless / custom profiles (`cordis.patch.yml`): ensure `tool-subagent` has `modelSelection: true` and `subagent-model-selection-settings` lists your allowed `{ provider, model }` routes.

---

## Installation

### Option A: Install from npm (Recommended)

```bash
# For DSH Desktop
dsh plugin --profile desktop add dsh-tool-council

# For DSH Web / CLI profiles
dsh plugin --profile web add dsh-tool-council
```

You can also install `dsh-tool-council` directly by package name in the DSH Desktop Plugin Manager UI.

### Option B: Install from GitHub

```bash
# Latest main (DSH Desktop)
dsh plugin --profile desktop add github:SeanZ/dsh-tool-council

# Pinned release tag
dsh plugin --profile desktop add github:SeanZ/dsh-tool-council#v0.3.1
```

> Prebuilt `lib/` files are tracked in this repository so `dsh plugin add github:...` works cleanly under `pnpm`'s default build-script restrictions with zero host build step.

### Option C: Install from GitHub Release Tarball (No Git Required)

```bash
dsh plugin --profile desktop add https://github.com/SeanZ/dsh-tool-council/releases/latest/download/dsh-tool-council.tgz
```

### Option D: Local Development Link

```bash
git clone https://github.com/SeanZ/dsh-tool-council.git
cd dsh-tool-council
npm install
npm run check
dsh plugin --profile desktop add link:$(pwd)
```

Restart DSH Desktop/Web once after installation to load the plugin and its Settings panel.

---

## Configuration

### Option 1: Native Settings UI (Recommended)

Open **Settings -> Plugins -> Blind Council** in DSH Desktop/Web:
- Add 2+ seats under **Phase 1 (Proposers / Participants)** picking any provider/model from your live DSH catalog.
- Keep **Mirror Phase 1 seats for Phase 2** checked for N x N cross-blind evaluation (self-scores and self-votes are excluded mathematically), or uncheck to configure an independent reviewer/voter panel.
- Click **Save Settings** (`~/.dsh/tool-council.config.json`, takes effect immediately).

### Option 2: Profile `cordis.patch.yml` (Including Optional Route Allowlist)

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
    # Optional fail-closed compliance allowlist
    allowedRoutes:
      - provider: openai
        model: gpt-5
      - provider: anthropic
        model: claude-sonnet-4
      - provider: deepseek
        model: deepseek-reasoner
```

---

## Usage Examples

### Quick Blind Vote (~30s)

> Use the blind council (`council_open` -> native `subagent` -> `council_seal` -> native `subagent` -> `council_tally`) to vote on whether our new CLI should be named `relay`, `dispatch`, or `mesh`. Have each seat reply concisely inline without writing files, blind-vote across seats, and give me the tallied recommendation.

### Deep Multi-File Design Deliberation

> Run a blind council on how to design our event streaming protocol. Let each proposer write whatever files/diagrams/interface sketches fit the problem into its isolated output directory without editing the repo, seal and blind-review across all seats, then synthesize the winning design and key trade-offs.

---

## How It Works

```text
Chair calls council_open()
  -> Parallel native `subagent` calls (inline text OR multi-file raw/<seatId>/)
Chair calls council_seal(run_id, inline_proposals?)
  -> Archives raw/ to ~/.dsh/council-runs/<runId>/raw/
  -> Cryptographic shuffle + dynamic identity redaction -> $TMPDIR/dsh-council-blind/<runId>/proposal-A,B,C/
  -> Seals .blind-key.json inside ~/.dsh/council-runs/<runId>/ (hidden from reviewers)
  -> Parallel native `subagent` blind reviewers/voters (receive ONLY anonymized options)
Chair calls council_tally(run_id, inline_reviews?)
  -> Opens .blind-key.json, computes Peer-Only votes/scores (excl. self-model) + Self-Bias Δ + high-variance splits
  -> Writes SUMMARY.md & dossier.json to ~/.dsh/council-runs/<runId>/
```

---

## Development

```bash
npm install
npm run check   # typecheck + build lib/ & lib/client.js + unit tests
```

## License

MIT
