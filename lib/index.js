/**
 * `dsh-tool-council` v0.3 — Decoupled blind-review protocol primitives for
 * DeepSeek Harness (`dsh`) managed subagents:
 *
 * - `council_open`:  Prepare run directory & per-proposer isolated output dirs
 *                    from user-configured `proposers` / `reviewers` rosters.
 * - `council_seal`:  Cryptographically shuffle & copy multi-file proposal dirs
 *                    into isolated anonymized `blind/<runId>/proposal-A, B, C/`,
 *                    concealing `.blind-key.json` until `council_tally`.
 * - `council_tally`: De-anonymize `.blind-key.json`, parse reviewer Markdown
 *                    scorecards, compute Peer-Only averages (excluding self-model
 *                    bias) + Self-Bias Δ + High-Variance Disagreements.
 *
 * All agent dispatch, observability, steering, and interruption stay natively
 * with DSH's own Managed Subagent tools (`subagent`, `list_agents`,
 * `send_message`, `interrupt_agent`) — zero artificial timeouts, zero format
 * shackles on proposals, zero skill bans.
 *
 * Named exports ONLY (no default export) so Cordis preserves `name` and `inject`.
 */
import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { aggregateBlindReviews, listFilesRecursive, parseBlindReviewOutput, sealProposalDirectories, } from './blind.js';
import { loadCouncilUserOverrides, mergeCouncilConfig, resetCouncilUserOverrides, resolveCouncilConfigFilePath, sanitizeSeatList, saveCouncilUserOverrides, } from './config-store.js';
import { buildSubagentName, renderOpenGuide, renderSealGuide, renderTallyDossier } from './render.js';
import { registerCouncilWebRoutes } from './web-routes.js';
export * from './blind.js';
export * from './config-store.js';
export * from './render.js';
export * from './web-routes.js';
export const name = 'tool-council';
export const inject = ['tools', 'llm'];
const DEFAULT_MIN_QUORUM = 2;
function defaultRunsDir() {
    const dshHome = process.env.DSH_HOME?.trim() || join(homedir(), '.dsh');
    return join(dshHome, 'council-runs');
}
function canonicalTmpDir() {
    const raw = tmpdir();
    try {
        return realpathSync(raw);
    }
    catch {
        return raw;
    }
}
function defaultWorkBaseDir() {
    return join(canonicalTmpDir(), 'dsh-council-work');
}
function defaultBlindBaseDir() {
    return join(canonicalTmpDir(), 'dsh-council-blind');
}
function copyDirSnapshot(srcDir, dstDir, files) {
    if (existsSync(dstDir))
        rmSync(dstDir, { recursive: true, force: true });
    mkdirSync(dstDir, { recursive: true });
    for (const rel of files) {
        const src = join(srcDir, rel);
        const dst = join(dstDir, rel);
        mkdirSync(dirname(dst), { recursive: true });
        copyFileSync(src, dst);
    }
}
function getOptionalService(ctx, serviceName) {
    try {
        return ctx.get?.(serviceName);
    }
    catch {
        return undefined;
    }
}
export function resolveCouncilConfig(raw = {}) {
    const minQuorum = typeof raw.minQuorum === 'number' && Number.isFinite(raw.minQuorum) && raw.minQuorum >= 1
        ? Math.trunc(raw.minQuorum)
        : DEFAULT_MIN_QUORUM;
    const defaultProposers = sanitizeSeatList(raw.defaultProposers) ?? [];
    const explicitReviewers = sanitizeSeatList(raw.defaultReviewers);
    const reviewersMatchProposers = raw.reviewersMatchProposers !== undefined
        ? raw.reviewersMatchProposers
        : !(explicitReviewers && explicitReviewers.length > 0);
    const defaultReviewers = reviewersMatchProposers
        ? defaultProposers
        : (explicitReviewers && explicitReviewers.length > 0 ? explicitReviewers : defaultProposers);
    const allowedRoutes = Array.isArray(raw.allowedRoutes) && raw.allowedRoutes.length > 0
        ? raw.allowedRoutes
            .filter(r => r && typeof r.provider === 'string' && typeof r.model === 'string')
            .map(r => ({ provider: r.provider.trim(), model: r.model.trim() }))
        : undefined;
    return {
        enabled: raw.enabled !== false,
        defaultProposers,
        reviewersMatchProposers,
        defaultReviewers,
        ...(allowedRoutes ? { allowedRoutes } : {}),
        minQuorum,
        runsDir: raw.runsDir?.trim() || defaultRunsDir(),
        workBaseDir: raw.workBaseDir?.trim() || defaultWorkBaseDir(),
        blindBaseDir: raw.blindBaseDir?.trim() || defaultBlindBaseDir(),
        configFilePath: resolveCouncilConfigFilePath(raw.configFilePath),
        enableWebConsole: raw.enableWebConsole !== false,
        extraRedactionPatterns: Array.isArray(raw.extraRedactionPatterns)
            ? raw.extraRedactionPatterns.map(String)
            : [],
    };
}
function parseStringArray(raw) {
    return Array.isArray(raw) ? raw.map(x => String(x).trim()).filter(Boolean) : [];
}
function parseStringRecord(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        return undefined;
    const out = {};
    for (const [k, v] of Object.entries(raw)) {
        if (typeof v === 'string' && v.trim())
            out[k] = v;
    }
    return Object.keys(out).length > 0 ? out : undefined;
}
/**
 * Fail-closed compliance gate: validate proposer & reviewer rosters against
 * configured `allowedRoutes`.
 */
export function assertSeatsAllowed(seats, explicitAllowlist, options) {
    const minCount = options?.minCount ?? 2;
    const roleLabel = options?.roleLabel ?? 'proposers';
    if (seats.length < minCount) {
        throw new Error(`tool-council requires at least ${minCount} ${roleLabel}, got ${seats.length}`);
    }
    const seenIds = new Set();
    for (const s of seats) {
        if (!s.id || !s.provider || !s.model) {
            throw new Error(`tool-council: invalid ${roleLabel} definition ${JSON.stringify(s)}`);
        }
        if (seenIds.has(s.id)) {
            throw new Error(`tool-council: duplicate ${roleLabel} id "${s.id}"`);
        }
        seenIds.add(s.id);
    }
    if (!explicitAllowlist || explicitAllowlist.length === 0)
        return;
    const allowedSet = new Set(explicitAllowlist.map(r => `${r.provider}/${r.model}`));
    for (const seat of seats) {
        const key = `${seat.provider}/${seat.model}`;
        if (!allowedSet.has(key)) {
            throw new Error(`tool-council: ${roleLabel} seat "${seat.id}" route "${key}" is blocked by compliance allowlist. Allowed routes: ${[...allowedSet].join(', ')}`);
        }
    }
}
function checkHostSubagentModelWarnings(ctx, seats) {
    const svc = getOptionalService(ctx, 'subagentModelSelection');
    if (!svc)
        return [];
    let allowed;
    try {
        if (typeof svc.current === 'function') {
            const snap = svc.current();
            if (!snap.enabled) {
                return ['DSH `subagent-model-selection-settings` is disabled (`enabled: false`); native `subagent` tool will not accept per-seat `provider`/`model` overrides until enabled.'];
            }
            allowed = snap.allowedModels;
        }
        else if (typeof svc.allowedRoutes === 'function') {
            allowed = svc.allowedRoutes();
        }
    }
    catch {
        return [];
    }
    if (!allowed || allowed.length === 0)
        return [];
    const allowedSet = new Set(allowed.map(r => `${r.provider}/${r.model}`));
    const missing = [];
    const seen = new Set();
    for (const s of seats) {
        const key = `${s.provider}/${s.model}`;
        if (!allowedSet.has(key) && !seen.has(key)) {
            seen.add(key);
            missing.push(`Route "${key}" (seat "${s.id}") is not in DSH subagent-model-selection-settings.allowedModels; native \`subagent\` tool will reject it unless added there.`);
        }
    }
    return missing;
}
function resolveWorkspaceCwd(ctx, exec, explicitCwd) {
    if (explicitCwd?.trim())
        return explicitCwd.trim();
    if (exec.agent?.session?.header?.cwd)
        return exec.agent.session.header.cwd;
    if (exec.agent?.cwd)
        return exec.agent.cwd;
    const wd = getOptionalService(ctx, 'workingDirectory');
    if (exec.agent?.session && typeof wd?.get === 'function') {
        const d = wd.get(exec.agent.session);
        if (d)
            return d;
    }
    return wd?.defaultDirectory || process.cwd();
}
function validateRunId(runId) {
    const clean = runId.trim();
    if (!clean || !/^[a-zA-Z0-9_-]{4,64}$/.test(clean)) {
        throw new Error(`Invalid run_id: "${runId}"`);
    }
    return clean;
}
function loadRunManifest(runsDir, runId) {
    const manifestPath = join(runsDir, runId, 'manifest.json');
    if (!existsSync(manifestPath)) {
        throw new Error(`Council run "${runId}" not found (expected ${manifestPath})`);
    }
    return JSON.parse(readFileSync(manifestPath, 'utf8'));
}
function saveRunManifest(manifest) {
    writeFileSync(join(manifest.runDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
}
export function openCouncilRun(ctx, config, input) {
    const hasCallerProposers = Boolean(input.proposers && input.proposers.length > 0);
    const hasCallerReviewers = Boolean(input.reviewers && input.reviewers.length > 0);
    const hasCallerPanelists = Boolean(input.panelists && input.panelists.length > 0);
    const proposers = hasCallerProposers
        ? input.proposers
        : (hasCallerPanelists ? input.panelists : config.defaultProposers);
    const reviewers = hasCallerReviewers
        ? input.reviewers
        : (hasCallerPanelists
            ? input.panelists
            : (hasCallerProposers && config.reviewersMatchProposers
                ? proposers
                : (config.defaultReviewers.length > 0 ? config.defaultReviewers : proposers)));
    assertSeatsAllowed(proposers, config.allowedRoutes, { minCount: 2, roleLabel: 'proposers' });
    assertSeatsAllowed(reviewers, config.allowedRoutes, { minCount: 1, roleLabel: 'reviewers' });
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const runId = `${stamp}-${randomUUID().slice(0, 6)}`;
    const runDir = join(config.runsDir, runId);
    const workRunDir = join(config.workBaseDir, runId);
    // Place subagent-writable raw/ and reviews/ inside the host temp area so DSH's
    // default `workspace-write` sandbox lets subagents write directly with zero
    // escalations and zero repo pollution, while durable audit files & .blind-key.json
    // stay protected inside `runDir` (~/.dsh/council-runs/<runId>).
    const rawDir = join(workRunDir, 'raw');
    const reviewsDir = join(workRunDir, 'reviews');
    mkdirSync(runDir, { recursive: true });
    mkdirSync(rawDir, { recursive: true });
    mkdirSync(reviewsDir, { recursive: true });
    const proposerEntries = proposers.map(p => {
        const outputDir = join(rawDir, p.id);
        mkdirSync(outputDir, { recursive: true });
        return {
            ...p,
            outputDir,
            suggestedSubagentName: buildSubagentName(runId, 'p1', p.id),
        };
    });
    const manifest = {
        version: 3,
        runId,
        createdAt: new Date().toISOString(),
        status: 'open',
        cwd: input.cwd,
        topic: input.topic,
        contextFiles: input.contextFiles,
        criteria: input.criteria,
        ...(input.constraints ? { constraints: input.constraints } : {}),
        runDir,
        rawDir,
        reviewsDir,
        proposers,
        reviewers,
    };
    saveRunManifest(manifest);
    const warnings = checkHostSubagentModelWarnings(ctx, [...proposers, ...reviewers]);
    const rendered = renderOpenGuide(manifest, proposerEntries, warnings);
    return {
        runId,
        runDir,
        rawDir,
        reviewsDir,
        proposers: proposerEntries,
        reviewerCount: reviewers.length,
        warnings,
        rendered,
    };
}
export function sealCouncilRun(config, input) {
    const runId = validateRunId(input.runId);
    const manifest = loadRunManifest(config.runsDir, runId);
    // Materialize any inline proposals (useful for quick votes or short opinions where
    // proposers replied directly in text instead of writing files into raw/<seatId>/).
    if (input.inlineProposals) {
        for (const [rawSeatId, content] of Object.entries(input.inlineProposals)) {
            const seatId = rawSeatId.trim();
            if (!seatId || !content.trim())
                continue;
            if (seatId.includes('/') || seatId.includes('\\') || seatId.startsWith('.'))
                continue;
            const seatDir = join(manifest.rawDir, seatId);
            mkdirSync(seatDir, { recursive: true });
            if (listFilesRecursive(seatDir).length === 0) {
                writeFileSync(join(seatDir, 'response.md'), content.trim() + '\n', 'utf8');
            }
        }
    }
    const seatMap = new Map(manifest.proposers.map(p => [p.id, p]));
    const includeFilter = input.includeSeats && input.includeSeats.length > 0
        ? new Set(input.includeSeats.map(s => s.trim()).filter(Boolean))
        : undefined;
    // Discover all seat directories inside raw/ (includes planned proposers + any extra dropped folders like raw/agy or raw/human!)
    const rawEntries = existsSync(manifest.rawDir)
        ? readdirSync(manifest.rawDir).filter(name => {
            if (name.startsWith('.'))
                return false;
            try {
                return statSync(join(manifest.rawDir, name)).isDirectory();
            }
            catch {
                return false;
            }
        }).sort()
        : [];
    const rawSeats = [];
    const emptySeats = [];
    for (const seatId of rawEntries) {
        if (includeFilter && !includeFilter.has(seatId))
            continue;
        const seatDir = join(manifest.rawDir, seatId);
        const files = listFilesRecursive(seatDir);
        if (files.length === 0) {
            emptySeats.push(seatId);
            continue;
        }
        const seat = seatMap.get(seatId) ?? {
            id: seatId,
            label: seatId,
            provider: 'external',
            model: seatId,
        };
        rawSeats.push({ seat, rawDir: seatDir, files });
    }
    const minNeeded = Math.max(2, Math.min(config.minQuorum, manifest.proposers.length));
    if (rawSeats.length < minNeeded) {
        throw new Error(`council_seal[${runId}]: found only ${rawSeats.length} non-empty proposal dir(s) (need >= ${minNeeded}). `
            + `Ready: [${rawSeats.map(r => r.seat.id).join(', ') || 'none'}]; Empty: [${emptySeats.join(', ') || 'none'}]. `
            + `Wait for proposers to finish writing into their raw/<seatId>/ directory or check stuck subagents with list_agents/send_message.`);
    }
    const archivedSeats = [];
    const archiveRawBase = join(manifest.runDir, 'raw');
    for (const rs of rawSeats) {
        const archivedDir = join(archiveRawBase, rs.seat.id);
        if (archivedDir !== rs.rawDir) {
            copyDirSnapshot(rs.rawDir, archivedDir, rs.files);
        }
        archivedSeats.push({ seat: rs.seat, rawDir: archivedDir, files: rs.files });
    }
    const blindDir = join(config.blindBaseDir, runId);
    const { blindKey, sealedProposals } = sealProposalDirectories(archivedSeats, blindDir, {
        extraRedactionPatterns: config.extraRedactionPatterns,
    });
    // Persist .blind-key.json ONLY inside runDir (never inside blindDir and never returned by council_seal!)
    writeFileSync(join(manifest.runDir, '.blind-key.json'), JSON.stringify(blindKey, null, 2) + '\n', 'utf8');
    const updatedManifest = {
        ...manifest,
        status: 'sealed',
        blindDir,
        sealedAt: new Date().toISOString(),
    };
    saveRunManifest(updatedManifest);
    const reviewerEntries = manifest.reviewers.map(r => ({
        ...r,
        reviewOutputPath: join(manifest.reviewsDir, `${r.id}.md`),
        suggestedSubagentName: buildSubagentName(runId, 'p2', r.id),
    }));
    const rendered = renderSealGuide(updatedManifest, blindDir, sealedProposals, reviewerEntries);
    return {
        runId,
        blindDir,
        reviewsDir: manifest.reviewsDir,
        proposals: sealedProposals,
        emptySeatsSkipped: emptySeats,
        reviewers: reviewerEntries,
        rendered,
    };
}
export function tallyCouncilRun(config, input) {
    const runId = validateRunId(input.runId);
    const manifest = loadRunManifest(config.runsDir, runId);
    const blindKeyPath = join(manifest.runDir, '.blind-key.json');
    if (!existsSync(blindKeyPath)) {
        throw new Error(`council_tally[${runId}]: run has not been sealed yet (missing ${blindKeyPath}). Call council_seal first.`);
    }
    const blindKey = JSON.parse(readFileSync(blindKeyPath, 'utf8'));
    const expectedLabels = blindKey.map(b => b.label);
    const archiveReviewsDir = join(manifest.runDir, 'reviews');
    mkdirSync(archiveReviewsDir, { recursive: true });
    const reviewerMap = new Map(manifest.reviewers.map(r => [r.id, r]));
    const discoveredIds = new Set(manifest.reviewers.map(r => r.id));
    for (const dir of [manifest.reviewsDir, archiveReviewsDir]) {
        if (existsSync(dir)) {
            for (const f of readdirSync(dir)) {
                if (f.endsWith('.md'))
                    discoveredIds.add(f.slice(0, -3));
            }
        }
    }
    if (input.inlineReviews) {
        for (const k of Object.keys(input.inlineReviews))
            discoveredIds.add(k);
    }
    const parsedReports = [];
    for (const revId of [...discoveredIds]) {
        const reviewer = reviewerMap.get(revId) ?? {
            id: revId,
            label: revId,
            provider: 'external',
            model: revId,
        };
        const workReviewPath = join(manifest.reviewsDir, `${revId}.md`);
        const archiveReviewPath = join(archiveReviewsDir, `${revId}.md`);
        let rawText;
        if (existsSync(workReviewPath)) {
            rawText = readFileSync(workReviewPath, 'utf8');
            if (archiveReviewPath !== workReviewPath) {
                writeFileSync(archiveReviewPath, rawText, 'utf8');
            }
        }
        else if (existsSync(archiveReviewPath)) {
            rawText = readFileSync(archiveReviewPath, 'utf8');
        }
        else if (input.inlineReviews?.[revId]) {
            rawText = input.inlineReviews[revId];
            writeFileSync(archiveReviewPath, rawText, 'utf8');
        }
        const reviewPath = archiveReviewPath;
        if (!rawText || !rawText.trim()) {
            parsedReports.push({
                reviewer,
                reviewPath,
                ok: false,
                error: `Review file not found or empty (${reviewPath})`,
            });
            continue;
        }
        const parsed = parseBlindReviewOutput(rawText, expectedLabels);
        if (!parsed.ok) {
            parsedReports.push({
                reviewer,
                reviewPath,
                ok: false,
                error: parsed.error,
            });
        }
        else {
            parsedReports.push({
                reviewer,
                reviewPath,
                ok: true,
                review: parsed.value,
            });
        }
    }
    const validCount = parsedReports.filter(r => r.ok).length;
    const aggregation = aggregateBlindReviews(blindKey, parsedReports);
    const talliedAt = new Date().toISOString();
    const summaryFile = join(manifest.runDir, 'SUMMARY.md');
    const dossierFile = join(manifest.runDir, 'dossier.json');
    const dossier = {
        runId,
        createdAt: manifest.createdAt,
        talliedAt,
        cwd: manifest.cwd,
        topic: manifest.topic,
        proposalCount: blindKey.length,
        reviewQuorum: `${validCount}/${parsedReports.length}`,
        blindKey,
        reviews: parsedReports,
        aggregation,
        summaryFile,
        dossierFile,
    };
    const rendered = renderTallyDossier(dossier);
    writeFileSync(dossierFile, JSON.stringify(dossier, null, 2) + '\n', 'utf8');
    writeFileSync(summaryFile, rendered + '\n', 'utf8');
    saveRunManifest({
        ...manifest,
        status: 'tallied',
        talliedAt,
    });
    return {
        dossier,
        rendered,
    };
}
const SEAT_ITEM_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    required: ['id', 'provider', 'model'],
    properties: {
        id: { type: 'string' },
        label: { type: 'string' },
        provider: { type: 'string' },
        model: { type: 'string' },
        reasoning_effort: { type: 'string' },
    },
};
export function apply(ctx, rawConfig = {}) {
    const baseDefaults = resolveCouncilConfig(rawConfig);
    let userOverrides = loadCouncilUserOverrides(baseDefaults.configFilePath);
    let effective = mergeCouncilConfig(baseDefaults, userOverrides);
    const getEffectiveConfig = () => {
        userOverrides = loadCouncilUserOverrides(baseDefaults.configFilePath);
        effective = mergeCouncilConfig(baseDefaults, userOverrides);
        return effective;
    };
    const openTool = {
        name: 'council_open',
        host: 'independent',
        description: 'Step 1 of a Blind Council: opens a new council run for ANY topic (quick vote, viewpoint debate, product/strategy decision, code review, or complex multi-file design), validates the configured proposer/reviewer model rosters, prepares optional isolated output directories (`raw/<seatId>/`), and returns immediately with dispatch details for DSH native `subagent` calls. '
            + 'Imposes zero timeouts, zero domain/content restrictions, and zero format requirements.',
        parameters: {
            type: 'object',
            additionalProperties: false,
            required: ['topic'],
            properties: {
                topic: { type: 'string', description: 'Question, decision, vote, or task for the council.' },
                context_files: { type: 'array', items: { type: 'string' }, description: 'Optional files to reference.' },
                criteria: { type: 'array', items: { type: 'string' }, description: 'Optional evaluation criteria or scoring dimensions.' },
                constraints: { type: 'string', description: 'Optional constraints.' },
                cwd: { type: 'string', description: 'Optional working directory (defaults to current session cwd).' },
                proposers: { type: 'array', items: SEAT_ITEM_SCHEMA, description: 'Optional per-run override for Phase 1 seats.' },
                reviewers: { type: 'array', items: SEAT_ITEM_SCHEMA, description: 'Optional per-run override for Phase 2 blind-review/voting seats.' },
                panelists: { type: 'array', items: SEAT_ITEM_SCHEMA, description: 'Optional shorthand override setting both proposers and reviewers.' },
            },
        },
        output: {
            schema: {
                type: 'object',
                additionalProperties: false,
                required: ['runId', 'runDir', 'rawDir', 'reviewsDir', 'reviewerCount', 'rendered'],
                properties: {
                    runId: { type: 'string' },
                    runDir: { type: 'string' },
                    rawDir: { type: 'string' },
                    reviewsDir: { type: 'string' },
                    reviewerCount: { type: 'integer' },
                    proposers: {
                        type: 'array',
                        items: {
                            type: 'object',
                            additionalProperties: false,
                            required: ['id', 'provider', 'model', 'outputDir', 'suggestedSubagentName'],
                            properties: {
                                id: { type: 'string' },
                                label: { type: 'string' },
                                provider: { type: 'string' },
                                model: { type: 'string' },
                                reasoningEffort: { type: 'string' },
                                outputDir: { type: 'string' },
                                suggestedSubagentName: { type: 'string' },
                            },
                        },
                    },
                    warnings: { type: 'array', items: { type: 'string' } },
                    rendered: { type: 'string' },
                },
            },
            render: (_args, val) => [{ type: 'text', text: val.rendered }],
        },
        isConcurrencySafe: () => true,
        presentCall: (rawArgs) => {
            const a = (rawArgs ?? {});
            const topic = typeof a.topic === 'string' ? a.topic.trim().slice(0, 64) : 'Council';
            return { card: 'generic', title: `Open Council: ${topic}`, kind: 'think', rawInput: rawArgs };
        },
        async execute(rawArgs, exec) {
            const cfg = getEffectiveConfig();
            if (!cfg.enabled)
                throw new Error('council tools are currently disabled in council settings');
            const args = (rawArgs ?? {});
            const topic = typeof args.topic === 'string' ? args.topic.trim() : '';
            if (!topic)
                throw new Error('council_open requires a non-empty string "topic"');
            const cwd = resolveWorkspaceCwd(ctx, exec, typeof args.cwd === 'string' ? args.cwd : undefined);
            const contextFiles = parseStringArray(args.context_files);
            const criteria = parseStringArray(args.criteria);
            const constraints = typeof args.constraints === 'string' && args.constraints.trim() ? args.constraints.trim() : undefined;
            const proposers = sanitizeSeatList(args.proposers);
            const reviewers = sanitizeSeatList(args.reviewers);
            const panelists = sanitizeSeatList(args.panelists);
            return openCouncilRun(ctx, cfg, {
                topic,
                cwd,
                contextFiles,
                criteria,
                ...(constraints ? { constraints } : {}),
                ...(proposers && proposers.length > 0 ? { proposers } : {}),
                ...(reviewers && reviewers.length > 0 ? { reviewers } : {}),
                ...(panelists && panelists.length > 0 ? { panelists } : {}),
            });
        },
    };
    const sealTool = {
        name: 'council_seal',
        host: 'independent',
        description: 'Step 2 of a Blind Council: cryptographically shuffles and anonymizes all Phase 1 submissions (either multi-file directories under `raw/<seatId>/` or short inline replies passed via `inline_proposals`) into isolated `proposal-A/B/C/` copies, redacting model/provider strings and keeping `.blind-key.json` hidden until `council_tally`. Returns immediately with the blind directory (plus inline redacted text when compact) and the Phase 2 reviewer/voter roster.',
        parameters: {
            type: 'object',
            additionalProperties: false,
            required: ['run_id'],
            properties: {
                run_id: { type: 'string', description: 'Run ID returned by council_open.' },
                include_seats: {
                    type: 'array',
                    items: { type: 'string' },
                    description: 'Optional subset of seat IDs to include in blind sealing.',
                },
                inline_proposals: {
                    type: 'object',
                    description: 'Optional map `{ seatId: replyText }` for lightweight submissions returned inline instead of written to `raw/<seatId>/`.',
                },
            },
        },
        output: {
            schema: {
                type: 'object',
                additionalProperties: false,
                required: ['runId', 'blindDir', 'reviewsDir', 'proposals', 'reviewers', 'rendered'],
                properties: {
                    runId: { type: 'string' },
                    blindDir: { type: 'string' },
                    reviewsDir: { type: 'string' },
                    proposals: {
                        type: 'array',
                        items: {
                            type: 'object',
                            additionalProperties: false,
                            required: ['label', 'dir', 'fileCount', 'files'],
                            properties: {
                                label: { type: 'string' },
                                dir: { type: 'string' },
                                fileCount: { type: 'integer' },
                                files: { type: 'array', items: { type: 'string' } },
                                inlineText: { type: 'string' },
                            },
                        },
                    },
                    emptySeatsSkipped: { type: 'array', items: { type: 'string' } },
                    reviewers: {
                        type: 'array',
                        items: {
                            type: 'object',
                            additionalProperties: false,
                            required: ['id', 'provider', 'model', 'reviewOutputPath', 'suggestedSubagentName'],
                            properties: {
                                id: { type: 'string' },
                                label: { type: 'string' },
                                provider: { type: 'string' },
                                model: { type: 'string' },
                                reasoningEffort: { type: 'string' },
                                reviewOutputPath: { type: 'string' },
                                suggestedSubagentName: { type: 'string' },
                            },
                        },
                    },
                    rendered: { type: 'string' },
                },
            },
            render: (_args, val) => [{ type: 'text', text: val.rendered }],
        },
        isConcurrencySafe: () => false,
        presentCall: (rawArgs) => {
            const a = (rawArgs ?? {});
            return { card: 'generic', title: `Seal Blind Submissions (${String(a.run_id ?? '')})`, kind: 'execute', rawInput: rawArgs };
        },
        async execute(rawArgs) {
            const cfg = getEffectiveConfig();
            const args = (rawArgs ?? {});
            const runId = typeof args.run_id === 'string' ? args.run_id : '';
            const includeSeats = parseStringArray(args.include_seats);
            const inlineProposals = parseStringRecord(args.inline_proposals);
            return sealCouncilRun(cfg, {
                runId,
                ...(includeSeats.length > 0 ? { includeSeats } : {}),
                ...(inlineProposals ? { inlineProposals } : {}),
            });
        },
    };
    const tallyTool = {
        name: 'council_tally',
        host: 'independent',
        description: 'Step 3 of a Blind Council: opens `.blind-key.json`, parses all blind reviews or votes (from `reviews/<reviewerId>.md` or `inline_reviews`), computes Peer-Only votes/averages (excluding self-model bias), Self-Bias Δ, and disagreements, persists `SUMMARY.md` & `dossier.json`, and returns the de-anonymized tally.',
        parameters: {
            type: 'object',
            additionalProperties: false,
            required: ['run_id'],
            properties: {
                run_id: { type: 'string', description: 'Run ID returned by council_open / council_seal.' },
                inline_reviews: {
                    type: 'object',
                    description: 'Optional fallback map of `{ reviewerId: markdownReviewText }` if a reviewer replied inline instead of writing to reviews/<reviewerId>.md.',
                },
            },
        },
        output: {
            schema: {
                type: 'object',
                additionalProperties: false,
                required: ['runId', 'proposalCount', 'reviewQuorum', 'summaryFile', 'dossierFile', 'rendered'],
                properties: {
                    runId: { type: 'string' },
                    proposalCount: { type: 'integer' },
                    reviewQuorum: { type: 'string' },
                    leaderLabel: { type: 'string' },
                    leaderSeatId: { type: 'string' },
                    rankingDisagreement: { type: 'boolean' },
                    summaryFile: { type: 'string' },
                    dossierFile: { type: 'string' },
                    rendered: { type: 'string' },
                },
            },
            render: (_args, val) => [{ type: 'text', text: val.rendered }],
        },
        isConcurrencySafe: () => true,
        presentCall: (rawArgs) => {
            const a = (rawArgs ?? {});
            return { card: 'generic', title: `Tally Blind Council (${String(a.run_id ?? '')})`, kind: 'think', rawInput: rawArgs };
        },
        async execute(rawArgs) {
            const cfg = getEffectiveConfig();
            const args = (rawArgs ?? {});
            const runId = typeof args.run_id === 'string' ? args.run_id : '';
            const inlineReviews = parseStringRecord(args.inline_reviews);
            const { dossier, rendered } = tallyCouncilRun(cfg, {
                runId,
                ...(inlineReviews ? { inlineReviews } : {}),
            });
            return {
                runId: dossier.runId,
                proposalCount: dossier.proposalCount,
                reviewQuorum: dossier.reviewQuorum,
                ...(dossier.aggregation.consensusLeaderLabel ? { leaderLabel: dossier.aggregation.consensusLeaderLabel } : {}),
                ...(dossier.aggregation.consensusLeaderSeatId ? { leaderSeatId: dossier.aggregation.consensusLeaderSeatId } : {}),
                rankingDisagreement: dossier.aggregation.rankingDisagreement,
                summaryFile: dossier.summaryFile,
                dossierFile: dossier.dossierFile,
                rendered,
            };
        },
    };
    let toolDisposers = [];
    const registerAllTools = () => {
        if (toolDisposers.length > 0)
            return;
        toolDisposers = [
            ctx.tools.register(openTool),
            ctx.tools.register(sealTool),
            ctx.tools.register(tallyTool),
        ];
    };
    const unregisterAllTools = () => {
        for (const d of toolDisposers.splice(0))
            d();
    };
    if (effective.enabled)
        registerAllTools();
    const syncToolRegistration = () => {
        if (effective.enabled)
            registerAllTools();
        else
            unregisterAllTools();
    };
    let disposePrompt;
    const mountPrompt = (sp) => {
        const order = sp.getSectionOrder?.('TOOL_WORKFLOW') ?? 500;
        return sp.section({
            name: 'tool:council',
            order,
            text: [
                'You have 3 non-blocking, general-purpose Blind Council primitives (`council_open`, `council_seal`, `council_tally`) designed to compose with DSH native managed `subagent` orchestration for ANY task (from a quick multi-model vote or viewpoint comparison to a deep multi-file design):',
                '1. Call `council_open` to get the configured `proposers` roster and optional per-seat output directories (`raw/<seatId>/`).',
                '2. Dispatch all proposers in parallel via DSH native `subagent` (`provider`, `model`, `reasoning_effort`, `name`). Match output scale to the topic (short inline text or multi-file outputs in `raw/<seatId>/`), never impose artificial timeouts or ban skills, and manage progress with `list_agents` / `wait_agent` / `send_message` / `job_kill`.',
                '3. Call `council_seal` (passing `inline_proposals` if seats replied inline) to cryptographically shuffle & anonymize submissions into isolated `proposal-A/B/C/` (keeping `.blind-key.json` hidden).',
                '4. Dispatch all `reviewers` in parallel via DSH native `subagent` with ONLY the anonymized submissions/`blindDir`; each returns a blind vote, ranking, or scored review (inline or written to `reviews/<reviewerId>.md`).',
                '5. Call `council_tally` (passing `inline_reviews` if seats replied inline) to de-anonymize, compute Peer-Only votes/scores excluding self-model bias, and present your final synthesis.',
            ].join('\n'),
        });
    };
    const sysPrompt = getOptionalService(ctx, 'systemPrompt');
    if (sysPrompt && typeof sysPrompt.section === 'function') {
        disposePrompt = mountPrompt(sysPrompt);
    }
    else if (typeof ctx.inject === 'function') {
        ctx.inject(['systemPrompt'], (child) => {
            const sp = getOptionalService(child, 'systemPrompt');
            if (sp && typeof sp.section === 'function') {
                child.effect(() => mountPrompt(sp), 'tool-council:prompt');
            }
        });
    }
    let disposeWebRoutes;
    if (baseDefaults.enableWebConsole) {
        const controller = {
            getSnapshot: () => {
                const eff = getEffectiveConfig();
                return {
                    baseDefaults,
                    overrides: userOverrides,
                    effective: eff,
                    configPath: baseDefaults.configFilePath,
                    hasOverrides: Object.keys(userOverrides).length > 0,
                };
            },
            saveOverrides: (raw) => {
                const next = saveCouncilUserOverrides(baseDefaults.configFilePath, raw);
                userOverrides = next;
                effective = mergeCouncilConfig(baseDefaults, next);
                syncToolRegistration();
                return effective;
            },
            resetOverrides: () => {
                resetCouncilUserOverrides(baseDefaults.configFilePath);
                userOverrides = {};
                effective = mergeCouncilConfig(baseDefaults, {});
                syncToolRegistration();
                return effective;
            },
            getLlm: () => ctx.llm,
        };
        const directWeb = getOptionalService(ctx, 'webServer');
        if (directWeb && typeof directWeb.register === 'function') {
            disposeWebRoutes = registerCouncilWebRoutes(directWeb, controller);
        }
        else if (typeof ctx.inject === 'function') {
            ctx.inject(['webServer'], (child) => {
                const ws = getOptionalService(child, 'webServer');
                if (ws && typeof ws.register === 'function') {
                    child.effect(() => registerCouncilWebRoutes(ws, controller), 'tool-council:web-routes');
                }
            });
        }
    }
    ctx.effect(() => () => {
        disposeWebRoutes?.();
        disposePrompt?.();
        unregisterAllTools();
    }, 'tool-council:cleanup');
}
