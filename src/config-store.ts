/**
 * Atomic JSON persistence for user-editable `dsh-tool-council` settings
 * (`~/.dsh/tool-council.config.json`). Stores ZERO credentials or tokens.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type {
  CouncilSeatConfig,
  CouncilUserOverrides,
  ResolvedCouncilConfig,
} from './types.js'

export function resolveCouncilConfigFilePath(explicitPath?: string): string {
  if (explicitPath?.trim()) return explicitPath.trim()
  const dshHome = process.env.DSH_HOME?.trim() || join(homedir(), '.dsh')
  return join(dshHome, 'tool-council.config.json')
}

export function sanitizeSeatList(raw: unknown): CouncilSeatConfig[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: CouncilSeatConfig[] = []
  const seen = new Set<string>()
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i]
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const rec = item as Record<string, unknown>
    const provider = typeof rec.provider === 'string' ? rec.provider.trim() : ''
    const model = typeof rec.model === 'string' ? rec.model.trim() : ''
    if (!provider || !model) continue
    let id = typeof rec.id === 'string' ? rec.id.trim() : ''
    if (!id) id = `seat-${i + 1}`
    let uniqueId = id
    let suffix = 2
    while (seen.has(uniqueId)) {
      uniqueId = `${id}-${suffix++}`
    }
    seen.add(uniqueId)
    const label = typeof rec.label === 'string' ? rec.label.trim() : ''
    const reasoningEffort = typeof rec.reasoningEffort === 'string'
      ? rec.reasoningEffort.trim()
      : (typeof rec.reasoning_effort === 'string' ? rec.reasoning_effort.trim() : '')
    out.push({
      id: uniqueId,
      ...(label ? { label } : {}),
      provider,
      model,
      ...(reasoningEffort ? { reasoningEffort } : {}),
    })
  }
  return out
}

export function sanitizeUserOverrides(raw: unknown): CouncilUserOverrides {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const rec = raw as Record<string, unknown>
  const proposers = sanitizeSeatList(rec.proposers)
  const reviewers = sanitizeSeatList(rec.reviewers)
  const minQuorum = typeof rec.minQuorum === 'number' && Number.isFinite(rec.minQuorum) && rec.minQuorum >= 1
    ? Math.trunc(rec.minQuorum)
    : undefined

  return {
    ...(typeof rec.enabled === 'boolean' ? { enabled: rec.enabled } : {}),
    ...(proposers !== undefined ? { proposers } : {}),
    ...(typeof rec.reviewersMatchProposers === 'boolean' ? { reviewersMatchProposers: rec.reviewersMatchProposers } : {}),
    ...(reviewers !== undefined ? { reviewers } : {}),
    ...(minQuorum !== undefined ? { minQuorum } : {}),
  }
}

export function loadCouncilUserOverrides(filePath: string): CouncilUserOverrides {
  try {
    if (!existsSync(filePath)) return {}
    const parsed: unknown = JSON.parse(readFileSync(filePath, 'utf8'))
    return sanitizeUserOverrides(parsed)
  } catch {
    return {}
  }
}

export function saveCouncilUserOverrides(filePath: string, raw: unknown): CouncilUserOverrides {
  const clean = sanitizeUserOverrides(raw)
  mkdirSync(dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmpPath, JSON.stringify(clean, null, 2) + '\n', 'utf8')
  renameSync(tmpPath, filePath)
  return clean
}

export function resetCouncilUserOverrides(filePath: string): void {
  try {
    if (existsSync(filePath)) unlinkSync(filePath)
  } catch {
    // Ignore
  }
}

export function mergeCouncilConfig(
  base: ResolvedCouncilConfig,
  overrides: CouncilUserOverrides,
): ResolvedCouncilConfig {
  const proposers = overrides.proposers && overrides.proposers.length > 0
    ? overrides.proposers
    : base.defaultProposers

  const reviewersMatchProposers = overrides.reviewersMatchProposers !== undefined
    ? overrides.reviewersMatchProposers
    : base.reviewersMatchProposers

  const reviewers = reviewersMatchProposers
    ? proposers
    : (overrides.reviewers && overrides.reviewers.length > 0
        ? overrides.reviewers
        : (base.defaultReviewers.length > 0 ? base.defaultReviewers : proposers))

  return {
    ...base,
    enabled: overrides.enabled !== undefined ? overrides.enabled : base.enabled,
    defaultProposers: proposers,
    reviewersMatchProposers,
    defaultReviewers: reviewers,
    minQuorum: overrides.minQuorum ?? base.minQuorum,
  }
}
