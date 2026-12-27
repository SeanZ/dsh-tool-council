/**
 * Pure, deterministic blind-review & directory sealing engine:
 * - Recursive multi-file directory sealing (`raw/<seatId>/` -> `blind/<runId>/proposal-A, B, C/`)
 * - Cryptographic Fisher-Yates shuffle + text/filename identity redaction
 * - Markdown blind-review scorecard extraction
 * - Peer-Only score aggregation (excluding self-seat AND same provider/model bias)
 *   + Self-Bias Delta + High-Variance Disagreement detection.
 */
import { randomInt } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
const COMPACT_INLINE_MAX_CHARS = 12_000;
const DEFAULT_MODEL_REDACTION_PATTERNS = [
    /\b(gemini[\s._-]*\d[^\s,.)"'`]*)/gi,
    /\b(gpt[\s._-]*\d[^\s,.)"'`]*)/gi,
    /\b(o[134](?:[\s._-](?:mini|pro|high|preview))[^\s,.)"'`]*)/gi,
    /\b(deepseek[\s._-]*[a-z0-9][^\s,.)"'`]*)/gi,
    /\b(claude[\s._-]*[a-z0-9][^\s,.)"'`]*)/gi,
    /\b(opus[\s._-]*\d[^\s,.)"'`]*)/gi,
    /\b(sonnet[\s._-]*\d[^\s,.)"'`]*)/gi,
    /\b(haiku[\s._-]*\d[^\s,.)"'`]*)/gi,
    /\b(qwen[\s._-]*\d[^\s,.)"'`]*)/gi,
    /\b(kimi[\s._-]*[a-z0-9][^\s,.)"'`]*)/gi,
    /\b(glm[\s._-]*\d[^\s,.)"'`]*)/gi,
    /\b(llama[\s._-]*\d[^\s,.)"'`]*)/gi,
    /\b(grok[\s._-]*\d[^\s,.)"'`]*)/gi,
    /\b(as an? (?:ai|llm|language model) (?:by|from|built by) [a-z0-9 ._-]+)/gi,
];
const TEXT_EXTENSIONS = new Set([
    '.md', '.markdown', '.txt', '.go', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs',
    '.json', '.yaml', '.yml', '.toml', '.ini', '.conf', '.env', '.py', '.rb', '.rs',
    '.java', '.kt', '.swift', '.c', '.cc', '.cpp', '.h', '.hpp', '.sh', '.bash', '.zsh',
    '.sql', '.graphql', '.proto', '.thrift', '.html', '.htm', '.css', '.scss', '.xml',
    '.svg', '.mmd', '.mermaid', '.csv', '.tsv', '.diff', '.patch', '.dockerfile',
]);
function isLikelyTextFile(filePath) {
    const ext = extname(filePath).toLowerCase();
    if (TEXT_EXTENSIONS.has(ext))
        return true;
    if (!ext) {
        try {
            const sample = readFileSync(filePath).subarray(0, 512);
            return !sample.includes(0);
        }
        catch {
            return false;
        }
    }
    return false;
}
function escapeRegExp(literal) {
    return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
function compileRedactionRegexes(extraPatterns = [], seats = []) {
    const compiled = [...DEFAULT_MODEL_REDACTION_PATTERNS];
    const dynamicLiterals = new Set();
    for (const s of seats) {
        for (const token of [s.provider, s.model, s.label]) {
            const clean = token?.trim();
            if (clean && clean.length >= 4 && clean.toLowerCase() !== 'external') {
                dynamicLiterals.add(clean);
            }
        }
    }
    for (const lit of dynamicLiterals) {
        compiled.push(new RegExp(`(?<![a-z0-9_-])${escapeRegExp(lit)}(?![a-z0-9_-])`, 'gi'));
    }
    for (const raw of extraPatterns) {
        const trimmed = raw.trim();
        if (!trimmed)
            continue;
        try {
            compiled.push(new RegExp(trimmed, 'gi'));
        }
        catch {
            // Ignore invalid regex
        }
    }
    return compiled;
}
export function redactIdentityText(text, regexes) {
    let out = text;
    for (const re of regexes) {
        out = out.replace(re, '[REDACTED_IDENTITY]');
    }
    return out;
}
function sanitizeSegment(seg, regexes) {
    let out = seg;
    for (const re of regexes) {
        out = out.replace(re, 'redacted');
    }
    return out;
}
function indexToLabel(index) {
    if (index >= 0 && index < 26) {
        return String.fromCharCode(65 + index);
    }
    return `P${index + 1}`;
}
export function listFilesRecursive(dir) {
    if (!existsSync(dir))
        return [];
    const results = [];
    const walk = (current) => {
        const entries = readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
        for (const entry of entries) {
            if (entry.name === '.DS_Store' || entry.name === '.git' || entry.name === 'node_modules')
                continue;
            const full = join(current, entry.name);
            if (entry.isDirectory()) {
                walk(full);
            }
            else if (entry.isFile()) {
                results.push(relative(dir, full));
            }
        }
    };
    walk(dir);
    return results;
}
/**
 * Cryptographically shuffle raw multi-file proposal directories into isolated
 * anonymized `blindDir/proposal-A/`, `proposal-B/`, `proposal-C/` directories,
 * stripping model/provider identity from text files and filenames.
 */
export function sealProposalDirectories(rawSeats, blindRunDir, options) {
    const order = [...rawSeats];
    const pickInt = options?.randomIndex ?? ((max) => randomInt(0, max));
    for (let i = order.length - 1; i > 0; i--) {
        const j = pickInt(i + 1);
        const tmp = order[i];
        order[i] = order[j];
        order[j] = tmp;
    }
    // Recreate blind run directory cleanly to avoid stale files if re-sealed
    if (existsSync(blindRunDir)) {
        rmSync(blindRunDir, { recursive: true, force: true });
    }
    mkdirSync(blindRunDir, { recursive: true });
    const regexes = compileRedactionRegexes(options?.extraRedactionPatterns, order.map(o => o.seat));
    const blindKey = [];
    const sealedProposals = [];
    for (let i = 0; i < order.length; i++) {
        const item = order[i];
        const label = indexToLabel(i);
        const destRoot = join(blindRunDir, `proposal-${label}`);
        mkdirSync(destRoot, { recursive: true });
        const copiedRelFiles = [];
        let singleTextCandidate;
        for (const relPath of item.files) {
            const srcFile = join(item.rawDir, relPath);
            if (!existsSync(srcFile) || !statSync(srcFile).isFile())
                continue;
            const cleanRel = relPath
                .split(/[\\/]/)
                .map(seg => sanitizeSegment(seg, regexes))
                .join('/');
            const destFile = join(destRoot, cleanRel);
            mkdirSync(join(destFile, '..'), { recursive: true });
            if (isLikelyTextFile(srcFile)) {
                const content = readFileSync(srcFile, 'utf8');
                const redacted = redactIdentityText(content, regexes);
                writeFileSync(destFile, redacted, 'utf8');
                singleTextCandidate = copiedRelFiles.length === 0 ? redacted : undefined;
            }
            else {
                copyFileSync(srcFile, destFile);
                singleTextCandidate = undefined;
            }
            copiedRelFiles.push(cleanRel);
        }
        blindKey.push({
            label,
            seatId: item.seat.id,
            seatLabel: item.seat.label?.trim() || item.seat.id,
            provider: item.seat.provider,
            model: item.seat.model,
            rawDir: item.rawDir,
            blindDir: destRoot,
            files: copiedRelFiles,
        });
        sealedProposals.push({
            label,
            dir: destRoot,
            fileCount: copiedRelFiles.length,
            files: copiedRelFiles,
            ...(copiedRelFiles.length === 1 && singleTextCandidate !== undefined ? { inlineText: singleTextCandidate } : {}),
        });
    }
    // Only keep inlineText if EVERY proposal is a single text file and total size fits compactly.
    const allSingleText = sealedProposals.length > 0 && sealedProposals.every(sp => sp.inlineText !== undefined);
    const totalInlineChars = allSingleText
        ? sealedProposals.reduce((sum, sp) => sum + (sp.inlineText?.length ?? 0), 0)
        : Number.POSITIVE_INFINITY;
    const finalSealedProposals = (allSingleText && totalInlineChars <= COMPACT_INLINE_MAX_CHARS)
        ? sealedProposals
        : sealedProposals.map(({ inlineText: _drop, ...rest }) => rest);
    // Write clean neutral MANIFEST.md inside blindRunDir (ZERO author/model metadata!)
    const manifestLines = [
        '# Anonymized Council Submissions',
        '',
        'Author identities have been shuffled and removed.',
        '',
    ];
    for (const sp of finalSealedProposals) {
        manifestLines.push(`## Submission ${sp.label}`);
        manifestLines.push(`- Directory: \`${sp.dir}\``);
        manifestLines.push(`- Files (${sp.fileCount}): ${sp.files.map(f => `\`${f}\``).join(', ')}`);
        if (sp.inlineText !== undefined) {
            manifestLines.push('');
            manifestLines.push(sp.inlineText.trim());
        }
        manifestLines.push('');
    }
    writeFileSync(join(blindRunDir, 'MANIFEST.md'), manifestLines.join('\n'), 'utf8');
    return { blindKey, sealedProposals: finalSealedProposals };
}
/**
 * Extract the last valid JSON scorecard object from a Markdown blind review,
 * preferring fenced ```json ... ``` blocks.
 */
export function extractJsonObject(raw) {
    const trimmed = raw.trim();
    if (!trimmed)
        return undefined;
    try {
        const parsed = JSON.parse(trimmed);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            return parsed;
        }
    }
    catch {
        // Fall through
    }
    const fenceMatches = [...trimmed.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)];
    for (let i = fenceMatches.length - 1; i >= 0; i--) {
        const candidate = fenceMatches[i]?.[1]?.trim();
        if (!candidate)
            continue;
        try {
            const parsed = JSON.parse(candidate);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                return parsed;
            }
        }
        catch {
            // Continue
        }
    }
    let depth = 0;
    let start = -1;
    let inString = false;
    let escaped = false;
    const candidates = [];
    for (let i = 0; i < trimmed.length; i++) {
        const ch = trimmed[i];
        if (inString) {
            if (escaped)
                escaped = false;
            else if (ch === '\\')
                escaped = true;
            else if (ch === '"')
                inString = false;
            continue;
        }
        if (ch === '"') {
            inString = true;
            continue;
        }
        if (ch === '{') {
            if (depth === 0)
                start = i;
            depth++;
        }
        else if (ch === '}') {
            if (depth > 0) {
                depth--;
                if (depth === 0 && start !== -1) {
                    candidates.push(trimmed.slice(start, i + 1));
                    start = -1;
                }
            }
        }
    }
    for (let i = candidates.length - 1; i >= 0; i--) {
        try {
            const parsed = JSON.parse(candidates[i]);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                return parsed;
            }
        }
        catch {
            // Continue
        }
    }
    return undefined;
}
function asString(val) {
    return typeof val === 'string' ? val.trim() : '';
}
function asStringArray(val) {
    if (!Array.isArray(val))
        return [];
    return val
        .map(item => (typeof item === 'string' ? item.trim() : ''))
        .filter(s => s.length > 0);
}
function clampScore(val) {
    if (typeof val !== 'number' || !Number.isFinite(val))
        return undefined;
    if (val < 1 || val > 5)
        return Math.max(1, Math.min(5, Math.round(val * 10) / 10));
    return Math.round(val * 10) / 10;
}
function normalizeLabel(raw) {
    return raw
        .trim()
        .replace(/^(?:proposal|submission|option|choice|candidate)[\s_-]+/i, '')
        .toUpperCase();
}
export function parseBlindReviewOutput(raw, expectedLabels) {
    const obj = extractJsonObject(raw);
    if (!obj) {
        return { ok: false, error: 'Review did not contain a valid JSON block (e.g. ```json {"ranking": [...]} ```)' };
    }
    const labelSet = new Set(expectedLabels.map(l => l.toUpperCase()));
    // Parse ranking / vote first so pure-vote responses without `evaluations` work seamlessly.
    const rawRankingList = asStringArray(obj.ranking ?? obj.rank ?? obj.order).map(normalizeLabel);
    const singleVoteRaw = asString(obj.vote ?? obj.winner ?? obj.top_pick ?? obj.topPick ?? obj.choice);
    const singleVote = singleVoteRaw ? normalizeLabel(singleVoteRaw) : '';
    const ranking = [];
    if (singleVote && labelSet.has(singleVote) && !rawRankingList.includes(singleVote)) {
        ranking.push(singleVote);
    }
    for (const lbl of rawRankingList) {
        if (labelSet.has(lbl) && !ranking.includes(lbl))
            ranking.push(lbl);
    }
    const rawEvals = Array.isArray(obj.evaluations) ? obj.evaluations : [];
    const evalByLabel = new Map();
    for (const item of rawEvals) {
        if (!item || typeof item !== 'object' || Array.isArray(item))
            continue;
        const rec = item;
        const rawLabel = normalizeLabel(asString(rec.label ?? rec.id ?? rec.option));
        if (!labelSet.has(rawLabel) || evalByLabel.has(rawLabel))
            continue;
        const scores = {};
        if (rec.scores && typeof rec.scores === 'object' && !Array.isArray(rec.scores)) {
            for (const [k, v] of Object.entries(rec.scores)) {
                const cleanKey = k.trim();
                const num = clampScore(v);
                if (cleanKey && num !== undefined) {
                    scores[cleanKey] = num;
                }
            }
        }
        if (Object.keys(scores).length === 0) {
            const scalar = clampScore(rec.score ?? rec.overall ?? rec.rating);
            if (scalar !== undefined) {
                scores.overall = scalar;
            }
        }
        evalByLabel.set(rawLabel, {
            label: rawLabel,
            scores,
            strengths: asStringArray(rec.strengths ?? rec.pros),
            fatalFlaws: asStringArray(rec.fatalFlaws ?? rec.fatal_flaws ?? rec.concerns ?? rec.weaknesses ?? rec.cons ?? rec.risks),
            bestIdeasToSteal: asStringArray(rec.bestIdeasToSteal ?? rec.best_ideas_to_steal ?? rec.highlights ?? rec.ideas),
            summary: asString(rec.summary ?? rec.reason ?? rec.rationale),
        });
    }
    // Must have either at least one valid vote/ranking OR evaluations covering expected labels.
    if (ranking.length === 0 && evalByLabel.size === 0) {
        return {
            ok: false,
            error: 'Review JSON must include at least "ranking" / "vote" or "evaluations" covering the anonymized labels',
        };
    }
    // Fill any unmentioned labels cleanly so pure votes (e.g. {"vote":"B"} or {"ranking":["B","A"]}) stay valid.
    const evaluations = expectedLabels.map(lbl => {
        const key = lbl.toUpperCase();
        return evalByLabel.get(key) ?? {
            label: key,
            scores: {},
            strengths: [],
            fatalFlaws: [],
            bestIdeasToSteal: [],
            summary: '',
        };
    });
    // If ranking was omitted but numeric scores were provided, derive ranking from scores.
    if (ranking.length === 0) {
        const scoredOrder = [...evaluations]
            .map(e => ({ label: e.label, avg: entryOverall(e.scores) ?? -1 }))
            .sort((a, b) => b.avg - a.avg);
        for (const s of scoredOrder)
            ranking.push(s.label);
    }
    else {
        for (const lbl of expectedLabels) {
            const key = lbl.toUpperCase();
            if (!ranking.includes(key))
                ranking.push(key);
        }
    }
    return {
        ok: true,
        value: {
            evaluations,
            ranking,
            synthesisHint: asString(obj.synthesisHint ?? obj.synthesis_hint ?? obj.summary ?? obj.note ?? obj.reason),
        },
    };
}
function round2(val) {
    return Math.round(val * 100) / 100;
}
function avg(nums) {
    if (nums.length === 0)
        return null;
    return round2(nums.reduce((a, b) => a + b, 0) / nums.length);
}
function entryOverall(scores) {
    const vals = Object.values(scores).filter(v => typeof v === 'number' && Number.isFinite(v));
    if (vals.length === 0)
        return null;
    return vals.reduce((sum, v) => sum + v, 0) / vals.length;
}
/**
 * Aggregate blind reviews / votes with strict Peer-Only accounting (excluding
 * each reviewer's score and #1 vote on its own submission by seatId OR matching
 * provider/model) and high-variance disagreement detection across any shared
 * scoring dimension.
 */
export function aggregateBlindReviews(blindKey, reviews) {
    const validReviews = reviews.filter((r) => r.ok && r.review !== undefined);
    // Discover all numeric scoring dimensions dynamically in deterministic order.
    const dimSet = new Set();
    for (const revRun of validReviews) {
        for (const ev of revRun.review.evaluations) {
            for (const dim of Object.keys(ev.scores))
                dimSet.add(dim);
        }
    }
    const dimensions = [...dimSet];
    const scoreboard = [];
    const disagreements = [];
    for (const entry of blindKey) {
        const peerOveralls = [];
        const allOveralls = [];
        let selfOverall = null;
        let rank1Votes = 0;
        let peerRank1Votes = 0;
        const fatalFlaws = [];
        const bestIdeasToSteal = [];
        const dimPeerBuckets = {};
        const dimAllByReviewer = {};
        for (const dim of dimensions) {
            dimPeerBuckets[dim] = [];
            dimAllByReviewer[dim] = {};
        }
        for (const revRun of validReviews) {
            const isSelf = revRun.reviewer.id === entry.seatId
                || (entry.provider !== 'external' && revRun.reviewer.provider === entry.provider && revRun.reviewer.model === entry.model);
            const reviewerName = revRun.reviewer.label?.trim() || revRun.reviewer.id;
            const ev = revRun.review.evaluations.find(e => e.label === entry.label);
            if (revRun.review.ranking[0] === entry.label) {
                rank1Votes++;
                if (!isSelf)
                    peerRank1Votes++;
            }
            if (!ev)
                continue;
            const overall = entryOverall(ev.scores);
            if (overall !== null) {
                allOveralls.push(overall);
                if (isSelf)
                    selfOverall = round2(overall);
                else
                    peerOveralls.push(overall);
            }
            for (const dim of dimensions) {
                const val = ev.scores[dim];
                if (typeof val === 'number' && Number.isFinite(val)) {
                    dimAllByReviewer[dim][reviewerName] = val;
                    if (!isSelf)
                        dimPeerBuckets[dim].push(val);
                }
            }
            for (const flaw of ev.fatalFlaws)
                fatalFlaws.push({ reviewer: reviewerName, isSelf, text: flaw });
            for (const idea of ev.bestIdeasToSteal)
                bestIdeasToSteal.push({ reviewer: reviewerName, isSelf, text: idea });
        }
        const peerAvgOverall = avg(peerOveralls);
        const allAvgOverall = avg(allOveralls);
        const selfBiasDelta = selfOverall !== null && peerAvgOverall !== null
            ? round2(selfOverall - peerAvgOverall)
            : null;
        const dimensionPeerAvg = {};
        for (const dim of dimensions) {
            dimensionPeerAvg[dim] = avg(dimPeerBuckets[dim] ?? []);
            const vals = Object.values(dimAllByReviewer[dim] ?? {});
            if (vals.length >= 2) {
                const minScore = Math.min(...vals);
                const maxScore = Math.max(...vals);
                const spread = round2(maxScore - minScore);
                if (spread >= 2) {
                    disagreements.push({
                        label: entry.label,
                        seatId: entry.seatId,
                        dimension: dim,
                        minScore,
                        maxScore,
                        spread,
                        scoresByReviewer: dimAllByReviewer[dim],
                    });
                }
            }
        }
        scoreboard.push({
            label: entry.label,
            seatId: entry.seatId,
            seatLabel: entry.seatLabel,
            route: entry.provider === 'external' ? 'external' : `${entry.provider}/${entry.model}`,
            rawDir: entry.rawDir,
            blindDir: entry.blindDir,
            files: entry.files,
            peerAvgOverall,
            allAvgOverall,
            selfScoreOverall: selfOverall,
            selfBiasDelta,
            dimensionPeerAvg,
            rank1Votes,
            peerRank1Votes,
            fatalFlaws,
            bestIdeasToSteal,
        });
    }
    scoreboard.sort((a, b) => {
        const pa = a.peerAvgOverall ?? -1;
        const pb = b.peerAvgOverall ?? -1;
        if (pb !== pa)
            return pb - pa;
        if (b.peerRank1Votes !== a.peerRank1Votes)
            return b.peerRank1Votes - a.peerRank1Votes;
        if (b.rank1Votes !== a.rank1Votes)
            return b.rank1Votes - a.rank1Votes;
        return (b.allAvgOverall ?? -1) - (a.allAvgOverall ?? -1);
    });
    const topPicks = new Set(validReviews.map(r => r.review.ranking[0]).filter((x) => Boolean(x)));
    const leader = scoreboard[0];
    return {
        dimensions,
        scoreboard,
        disagreements,
        consensusLeaderLabel: leader?.label ?? null,
        consensusLeaderSeatId: leader?.seatId ?? null,
        rankingDisagreement: topPicks.size > 1,
    };
}
