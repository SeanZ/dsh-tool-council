import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  aggregateBlindReviews,
  assertSeatsAllowed,
  buildSubagentName,
  extractJsonObject,
  loadCouncilUserOverrides,
  mergeCouncilConfig,
  openCouncilRun,
  parseBlindReviewOutput,
  resetCouncilUserOverrides,
  resolveCouncilConfig,
  saveCouncilUserOverrides,
  sealCouncilRun,
  tallyCouncilRun,
  type CouncilSeatConfig,
  type DshCordisContext,
  type ParsedReviewerReport,
} from '../src/index.js'

const SAMPLE_PROPOSERS: readonly CouncilSeatConfig[] = [
  { id: 'alpha', label: 'Gemini 2.5 Pro', provider: 'google', model: 'gemini-2.5-pro', reasoningEffort: 'high' },
  { id: 'beta', label: 'GPT-5', provider: 'openai', model: 'gpt-5', reasoningEffort: 'high' },
  { id: 'gamma', label: 'DeepSeek Reasoner', provider: 'deepseek', model: 'deepseek-reasoner', reasoningEffort: 'high' },
]

const SEPARATE_REVIEWERS: readonly CouncilSeatConfig[] = [
  { id: 'rev-openai', label: 'Reviewer GPT-5', provider: 'openai', model: 'gpt-5', reasoningEffort: 'high' },
  { id: 'rev-claude', label: 'Reviewer Claude', provider: 'anthropic', model: 'claude-sonnet-4', reasoningEffort: 'high' },
]

function makeMockCtx(
  hostAllowedRoutes?: readonly { provider: string; model: string }[],
  hostEnabled = true,
): DshCordisContext {
  return {
    tools: { register: () => () => {} },
    llm: {},
    get(name: string) {
      if (name === 'subagentModelSelection' && hostAllowedRoutes) {
        return { current: () => ({ enabled: hostEnabled, allowedModels: hostAllowedRoutes }) }
      }
      return undefined
    },
    effect: fn => () => { void fn() },
  }
}

test('full decoupled lifecycle: council_open -> multi-file submissions + extra external dir -> council_seal -> blind reviews -> council_tally', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-council-v3-'))
  const runsDir = join(root, 'runs')
  const workBaseDir = join(root, 'work')
  const blindBaseDir = join(root, 'blind')
  try {
    const cfg = resolveCouncilConfig({
      defaultProposers: SAMPLE_PROPOSERS,
      reviewersMatchProposers: false,
      defaultReviewers: SEPARATE_REVIEWERS,
      allowedRoutes: [...SAMPLE_PROPOSERS, ...SEPARATE_REVIEWERS].map(s => ({ provider: s.provider, model: s.model })),
      runsDir,
      workBaseDir,
      blindBaseDir,
      configFilePath: join(root, 'tool-council.config.json'),
      minQuorum: 2,
    })

    // 1. council_open (instant, non-blocking)
    const opened = openCouncilRun(makeMockCtx(), cfg, {
      topic: 'Evaluate cursor vs offset pagination for public REST API',
      cwd: root,
      contextFiles: ['README.md'],
      criteria: ['simplicity', 'extensibility', 'correctness', 'testability', 'operationalRisk'],
      constraints: 'Zero breaking changes for v1 clients',
    })
    assert.equal(opened.proposers.length, 3)
    assert.equal(opened.reviewerCount, 2)
    assert.match(buildSubagentName(opened.runId, 'p1', 'alpha'), /^c-[a-z0-9]{4}-p1-alpha$/)

    // 2. Simulate arbitrary multi-file submissions (gamma skipped to test partial quorum + extra 'human' submission dropped)
    const alphaDir = opened.proposers.find(p => p.id === 'alpha')!.outputDir
    mkdirSync(join(alphaDir, 'spec'), { recursive: true })
    writeFileSync(join(alphaDir, 'README.md'), '# Proposal by gemini-2.5-pro on google\nMulti-file design.', 'utf8')
    writeFileSync(join(alphaDir, 'spec', 'gemini-2.5-api.ts'), 'export interface PageCursor { token: string }\n', 'utf8')
    // Binary artifact (PNG header) copied verbatim without UTF-8 corruption
    writeFileSync(join(alphaDir, 'diagram.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]))

    const betaDir = opened.proposers.find(p => p.id === 'beta')!.outputDir
    writeFileSync(join(betaDir, 'overview.md'), '# Minimal Cursor Design\nDesigned with GPT-5.', 'utf8')

    // Extra external submission dropped into raw/human/
    const humanDir = join(opened.rawDir, 'human')
    mkdirSync(humanDir, { recursive: true })
    writeFileSync(join(humanDir, 'notes.md'), '# Human Baseline\nKeep it dead simple.', 'utf8')

    // 3. council_seal (cryptographic shuffle + recursive directory redaction + secret .blind-key.json withheld)
    const sealed = sealCouncilRun(cfg, { runId: opened.runId })
    assert.equal(sealed.proposals.length, 3)
    assert.deepEqual(sealed.emptySeatsSkipped, ['gamma'])
    assert.deepEqual(sealed.proposals.map(p => p.label), ['A', 'B', 'C'])
    // Blind dir MUST NOT contain .blind-key.json
    assert.equal(existsSync(join(sealed.blindDir, '.blind-key.json')), false)
    assert.equal(existsSync(join(sealed.blindDir, 'MANIFEST.md')), true)
    assert.doesNotMatch(sealed.rendered, /Option A.*(alpha|beta|human|gemini|gpt-5)/i)

    // Verify model/provider identities redacted in text files AND filenames across all blind dirs
    let foundBinary = false
    for (const sp of sealed.proposals) {
      for (const f of sp.files) {
        assert.doesNotMatch(f, /gemini-2\.5/i)
        const full = join(sp.dir, f)
        if (f.endsWith('.png')) {
          foundBinary = true
          assert.deepEqual(readFileSync(full), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]))
        } else {
          const txt = readFileSync(full, 'utf8')
          assert.doesNotMatch(txt, /gemini-2\.5-pro|gpt-5|\bgoogle\b/i)
        }
      }
    }
    assert.equal(foundBinary, true)

    // Verify raw snapshot archived durably into runs/<runId>/raw/
    assert.equal(existsSync(join(opened.runDir, 'raw', 'alpha', 'spec', 'gemini-2.5-api.ts')), true)
    assert.equal(existsSync(join(opened.runDir, 'raw', 'human', 'notes.md')), true)

    // 4. Simulate Phase 2 blind reviews (one file, one inline fallback)
    const rev1Path = sealed.reviewers.find(r => r.id === 'rev-openai')!.reviewOutputPath
    writeFileSync(rev1Path, [
      '# Blind Review 1',
      'Option A is clean; Option B has unnecessary complexity; Option C is minimal.',
      '',
      '```json',
      JSON.stringify({
        evaluations: [
          { label: 'A', scores: { simplicity: 5, extensibility: 4, correctness: 5, testability: 5, operationalRisk: 4 }, strengths: ['Minimal'], fatalFlaws: [], bestIdeasToSteal: ['Opaque cursor'], summary: 'Best.' },
          { label: 'B', scores: { simplicity: 2, extensibility: 3, correctness: 3, testability: 2, operationalRisk: 2 }, strengths: ['Detailed'], fatalFlaws: ['Over-engineered'], bestIdeasToSteal: [], summary: 'Heavy.' },
          { label: 'C', scores: { simplicity: 4, extensibility: 3, correctness: 4, testability: 4, operationalRisk: 4 }, strengths: ['Simple'], fatalFlaws: [], bestIdeasToSteal: ['Clean docs'], summary: 'Good.' },
        ],
        ranking: ['A', 'C', 'B'],
        synthesisHint: 'Use A as baseline.',
      }),
      '```',
    ].join('\n'), 'utf8')

    const rev2Inline = [
      '# Blind Review 2',
      'Option A wins clearly on correctness and testability.',
      '',
      '```json',
      JSON.stringify({
        evaluations: [
          { label: 'A', scores: { simplicity: 4, extensibility: 5, correctness: 5, testability: 4, operationalRisk: 5 }, strengths: ['Clean API'], fatalFlaws: [], bestIdeasToSteal: ['Stable sort'], summary: 'Strong.' },
          { label: 'B', scores: { simplicity: 4, extensibility: 3, correctness: 3, testability: 3, operationalRisk: 3 }, strengths: ['Thorough'], fatalFlaws: [], bestIdeasToSteal: [], summary: 'Okay.' },
          { label: 'C', scores: { simplicity: 3, extensibility: 3, correctness: 4, testability: 3, operationalRisk: 3 }, strengths: ['Concise'], fatalFlaws: ['Missing edge cases'], bestIdeasToSteal: [], summary: 'Incomplete.' },
        ],
        ranking: ['A', 'B', 'C'],
        synthesisHint: 'Adopt A.',
      }),
      '```',
    ].join('\n')

    // 5. council_tally (de-anonymize + Peer-Only aggregation + persist SUMMARY.md & dossier.json)
    const tallied = tallyCouncilRun(cfg, {
      runId: opened.runId,
      inlineReviews: { 'rev-claude': rev2Inline },
    })
    assert.equal(existsSync(join(opened.runDir, 'reviews', 'rev-openai.md')), true)
    assert.equal(existsSync(join(opened.runDir, 'reviews', 'rev-claude.md')), true)
    assert.equal(tallied.dossier.reviewQuorum, '2/2')
    assert.equal(tallied.dossier.aggregation.consensusLeaderLabel, 'A')
    assert.equal(existsSync(tallied.dossier.summaryFile), true)
    assert.equal(existsSync(tallied.dossier.dossierFile), true)
    assert.match(tallied.rendered, /De-anonymized Scoreboard/)
    // Disagreement detected on B.simplicity (rev-openai=2 vs rev-claude=4 -> spread=2)
    assert.ok(tallied.dossier.aggregation.disagreements.some(d => d.label === 'B' && d.dimension === 'simplicity' && d.spread === 2))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('dynamic seat identity redaction strips arbitrary custom provider/model names without hardcoding', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-council-redact-'))
  try {
    const customSeats: readonly CouncilSeatConfig[] = [
      { id: 's1', label: 'Custom Alpha', provider: 'my-corp-gateway', model: 'internal-x9-preview' },
      { id: 's2', label: 'Custom Beta', provider: 'private-hub', model: 'omega-v2' },
    ]
    const cfg = resolveCouncilConfig({
      defaultProposers: customSeats,
      runsDir: join(root, 'runs'),
      workBaseDir: join(root, 'work'),
      blindBaseDir: join(root, 'blind'),
    })
    const opened = openCouncilRun(makeMockCtx(), cfg, {
      topic: 'Quick naming check',
      cwd: root,
      contextFiles: [],
      criteria: [],
    })
    const sealed = sealCouncilRun(cfg, {
      runId: opened.runId,
      inlineProposals: {
        s1: 'Running internal-x9-preview via my-corp-gateway recommends option 1.',
        s2: 'Custom Beta on private-hub (omega-v2) recommends option 2.',
      },
    })
    for (const sp of sealed.proposals) {
      assert.ok(sp.inlineText)
      assert.doesNotMatch(sp.inlineText, /my-corp-gateway|internal-x9-preview|private-hub|omega-v2|Custom Beta/i)
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('council_seal fails clearly when fewer than minQuorum submissions have files', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-council-quorum-'))
  try {
    const cfg = resolveCouncilConfig({
      defaultProposers: SAMPLE_PROPOSERS.slice(0, 2),
      runsDir: join(root, 'runs'),
      workBaseDir: join(root, 'work'),
      blindBaseDir: join(root, 'blind'),
      minQuorum: 2,
    })
    const opened = openCouncilRun(makeMockCtx(), cfg, {
      topic: 'Test quorum check',
      cwd: root,
      contextFiles: [],
      criteria: [],
    })
    writeFileSync(join(opened.proposers[0]!.outputDir, 'p.md'), 'Only one submission written.', 'utf8')
    assert.throws(
      () => sealCouncilRun(cfg, { runId: opened.runId }),
      /found only 1 non-empty proposal dir/,
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('council_open surfaces warning when a seat is missing from host subagent-model-selection-settings', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-council-warn-'))
  try {
    const cfg = resolveCouncilConfig({
      defaultProposers: SAMPLE_PROPOSERS,
      runsDir: join(root, 'runs'),
      workBaseDir: join(root, 'work'),
      blindBaseDir: join(root, 'blind'),
    })
    const hostCtx = makeMockCtx([
      { provider: 'google', model: 'gemini-2.5-pro' },
      { provider: 'openai', model: 'gpt-5' },
    ])
    const opened = openCouncilRun(hostCtx, cfg, {
      topic: 'Check host allowlist warning',
      cwd: root,
      contextFiles: [],
      criteria: [],
    })
    assert.equal(opened.warnings.length, 1)
    assert.match(opened.warnings[0]!, /deepseek-reasoner/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('aggregateBlindReviews excludes self-scoring across renamed reviewer seats sharing provider/model', () => {
  const blindKey = [
    { label: 'A', seatId: 'alpha', seatLabel: 'Gemini', provider: 'google', model: 'gemini-2.5-pro', rawDir: '/r/alpha', blindDir: '/b/A', files: ['a.md'] },
    { label: 'B', seatId: 'beta', seatLabel: 'GPT-5', provider: 'openai', model: 'gpt-5', rawDir: '/r/beta', blindDir: '/b/B', files: ['b.md'] },
  ]
  const reviews: ParsedReviewerReport[] = [
    {
      reviewer: SEPARATE_REVIEWERS[0]!, // same provider/model as beta (B)
      ok: true,
      review: {
        evaluations: [
          { label: 'A', scores: { clarity: 4, impact: 4 }, strengths: [], fatalFlaws: [], bestIdeasToSteal: [], summary: '' },
          { label: 'B', scores: { clarity: 5, impact: 5 }, strengths: [], fatalFlaws: [], bestIdeasToSteal: [], summary: '' },
        ],
        ranking: ['B', 'A'],
        synthesisHint: '',
      },
    },
    {
      reviewer: SEPARATE_REVIEWERS[1]!, // independent reviewer rates A=4.5, B=2.5
      ok: true,
      review: {
        evaluations: [
          { label: 'A', scores: { clarity: 5, impact: 4 }, strengths: [], fatalFlaws: [], bestIdeasToSteal: [], summary: '' },
          { label: 'B', scores: { clarity: 2, impact: 3 }, strengths: [], fatalFlaws: ['Bloated'], bestIdeasToSteal: [], summary: '' },
        ],
        ranking: ['A', 'B'],
        synthesisHint: '',
      },
    },
  ]

  const agg = aggregateBlindReviews(blindKey, reviews)
  assert.equal(agg.consensusLeaderLabel, 'A')
  const rowB = agg.scoreboard.find(r => r.label === 'B')!
  assert.equal(rowB.peerAvgOverall, 2.5)
  assert.equal(rowB.selfScoreOverall, 5)
  assert.equal(rowB.selfBiasDelta, 2.5)
})

test('extractJsonObject, parseBlindReviewOutput, assertSeatsAllowed, and config-store work cleanly', () => {
  const raw = '## Review\nClear verdict.\n\n```json\n{"evaluations":[{"label":"Option A","scores":{"clarity":4,"depth":5},"strengths":["Clean"],"concerns":[],"highlights":[],"summary":"Good."},{"label":"B","scores":{"clarity":3,"depth":3},"strengths":[],"concerns":[],"highlights":[],"summary":"Ok."}],"ranking":["Option A","Option B"],"synthesisHint":"Use A."}\n```'
  assert.ok(extractJsonObject(raw))
  const parsed = parseBlindReviewOutput(raw, ['A', 'B'])
  assert.equal(parsed.ok, true)

  const allow = [{ provider: 'google', model: 'gemini-2.5-pro' }, { provider: 'openai', model: 'gpt-5' }]
  assert.throws(() => assertSeatsAllowed(SAMPLE_PROPOSERS, allow), /blocked by compliance allowlist/)
  assert.doesNotThrow(() => assertSeatsAllowed(SAMPLE_PROPOSERS.slice(0, 2), allow))

  const dir = mkdtempSync(join(tmpdir(), 'dsh-council-cfg-'))
  try {
    const fp = join(dir, 'tool-council.config.json')
    const base = resolveCouncilConfig({ defaultProposers: SAMPLE_PROPOSERS, configFilePath: fp })
    saveCouncilUserOverrides(fp, { proposers: SAMPLE_PROPOSERS.slice(0, 2), reviewersMatchProposers: false, reviewers: SEPARATE_REVIEWERS, minQuorum: 2 })
    const merged = mergeCouncilConfig(base, loadCouncilUserOverrides(fp))
    assert.equal(merged.defaultProposers.length, 2)
    assert.deepEqual(merged.defaultReviewers.map(r => r.id), ['rev-openai', 'rev-claude'])
    resetCouncilUserOverrides(fp)
    assert.equal(existsSync(fp), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('ultra-lightweight pure-vote & inline_proposals flow works with zero fixed dimensions', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-council-vote-'))
  try {
    const cfg = resolveCouncilConfig({
      defaultProposers: SAMPLE_PROPOSERS,
      runsDir: join(root, 'runs'),
      workBaseDir: join(root, 'work'),
      blindBaseDir: join(root, 'blind'),
    })
    const opened = openCouncilRun(makeMockCtx(), cfg, {
      topic: 'Pick Friday team dinner: hotpot or BBQ?',
      cwd: root,
      contextFiles: [],
      criteria: [],
    })
    const sealed = sealCouncilRun(cfg, {
      runId: opened.runId,
      inlineProposals: {
        alpha: 'Pick hotpot; gemini-2.5-pro thinks it works best for mixed diets.',
        beta: 'Pick BBQ; GPT-5 prefers a casual vibe.',
        gamma: 'Pick hotpot; warm in winter and easy to chat.',
      },
    })
    assert.equal(sealed.proposals.length, 3)
    for (const sp of sealed.proposals) {
      assert.ok(sp.inlineText && sp.inlineText.length > 0)
      assert.doesNotMatch(sp.inlineText, /gemini-2\.5-pro|gpt-5/i)
    }

    const tallied = tallyCouncilRun(cfg, {
      runId: opened.runId,
      inlineReviews: {
        alpha: 'Vote B.\n```json\n{"vote": "B", "summary": "Safest crowd-pleaser"}\n```',
        beta: '```json\n{"ranking": ["B", "A", "C"], "summary": "Broad appeal"}\n```',
        gamma: '```json\n{"ranking": ["A", "B", "C"], "summary": "Most direct"}\n```',
      },
    })
    assert.equal(tallied.dossier.reviewQuorum, '3/3')
    assert.equal(tallied.dossier.aggregation.dimensions.length, 0)
    const rowB = tallied.dossier.aggregation.scoreboard.find(r => r.label === 'B')!
    assert.equal(rowB.rank1Votes, 2)
    assert.equal(rowB.peerAvgOverall, null)
    const bAuthor = tallied.dossier.blindKey.find(k => k.label === 'B')!.seatId
    const expectedPeerVotes = (bAuthor === 'alpha' || bAuthor === 'beta') ? 1 : 2
    assert.equal(rowB.peerRank1Votes, expectedPeerVotes)
    assert.match(tallied.rendered, /De-anonymized Vote Tally/)
    assert.doesNotMatch(tallied.rendered, /Per-Dimension Breakdown/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('arbitrary custom dimensions and scalar score are aggregated dynamically', () => {
  const blindKey = [
    { label: 'A', seatId: 'alpha', seatLabel: 'Gemini', provider: 'google', model: 'gemini-2.5-pro', rawDir: '/r/alpha', blindDir: '/b/A', files: ['response.md'] },
    { label: 'B', seatId: 'beta', seatLabel: 'GPT-5', provider: 'openai', model: 'gpt-5', rawDir: '/r/beta', blindDir: '/b/B', files: ['response.md'] },
  ]
  const p1 = parseBlindReviewOutput(
    '```json\n{"ranking":["A","B"],"evaluations":[{"label":"A","scores":{"persuasiveness":5,"conciseness":4}},{"label":"B","scores":{"persuasiveness":2,"conciseness":3}}]}\n```',
    ['A', 'B'],
  )
  const p2 = parseBlindReviewOutput(
    '```json\n{"ranking":["A","B"],"evaluations":[{"label":"A","scores":{"persuasiveness":4,"conciseness":5}},{"label":"B","scores":{"persuasiveness":4,"conciseness":3}}]}\n```',
    ['A', 'B'],
  )
  assert.equal(p1.ok, true)
  assert.equal(p2.ok, true)
  const agg = aggregateBlindReviews(blindKey, [
    { reviewer: SAMPLE_PROPOSERS[0]!, ok: true, review: p1.value },
    { reviewer: SAMPLE_PROPOSERS[1]!, ok: true, review: p2.value },
  ])
  assert.deepEqual(agg.dimensions, ['persuasiveness', 'conciseness'])
  assert.equal(agg.consensusLeaderLabel, 'A')
  assert.ok(agg.disagreements.some(d => d.label === 'B' && d.dimension === 'persuasiveness' && d.spread === 2))

  const pScalar = parseBlindReviewOutput(
    '```json\n{"evaluations":[{"label":"A","score":5},{"label":"B","score":2}]}\n```',
    ['A', 'B'],
  )
  assert.equal(pScalar.ok, true)
  assert.deepEqual(pScalar.value.ranking, ['A', 'B'])
  assert.equal(pScalar.value.evaluations[0]!.scores.overall, 5)
})
