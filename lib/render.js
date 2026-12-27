/**
 * Domain- and scale-agnostic guidance renderer for `council_open`,
 * `council_seal`, and `council_tally`.
 */
function fmtScore(val) {
    return val === null ? 'n/a' : val.toFixed(2);
}
function fmtBias(val) {
    if (val === null)
        return 'n/a';
    return val >= 0 ? `+${val.toFixed(2)}` : val.toFixed(2);
}
export function buildSubagentName(runId, phase, seatId) {
    const tag = runId.replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 4) || 'run';
    const cleanSeat = seatId.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'seat';
    return `c-${tag}-${phase}-${cleanSeat}`.slice(0, 32).replace(/-+$/, '');
}
export function renderOpenGuide(manifest, proposerEntries, warnings) {
    const lines = [
        `# Council Run Opened: \`${manifest.runId}\``,
        '',
        `- **Topic**: ${manifest.topic}`,
        `- **Workspace CWD**: \`${manifest.cwd}\``,
        `- **Run Archive**: \`${manifest.runDir}\``,
        `- **Proposers (${proposerEntries.length})** | **Reviewers (${manifest.reviewers.length})**`,
    ];
    if (manifest.criteria.length > 0) {
        lines.push(`- **Criteria**: ${manifest.criteria.join(', ')}`);
    }
    if (warnings.length > 0) {
        lines.push('');
        lines.push('## Warnings');
        for (const w of warnings)
            lines.push(`- ${w}`);
    }
    lines.push('');
    lines.push('## Phase 1: Dispatch Proposers via Native `subagent` Tool (In Parallel)');
    lines.push('');
    lines.push('Spawn all proposers in parallel in one assistant turn using DSH native `subagent` (`provider`, `model`, `reasoning_effort`, `name`). Do NOT impose artificial timeouts or ban tools/skills; manage progress with `list_agents` / `wait_agent` / `send_message` / `job_kill`.');
    lines.push('');
    for (const p of proposerEntries) {
        const eff = p.reasoningEffort ? `, reasoning_effort="${p.reasoningEffort}"` : '';
        lines.push(`- **${p.id}** (${p.label || p.id}): \`provider="${p.provider}"\`, \`model="${p.model}"\`${eff}, \`name="${p.suggestedSubagentName}"\``);
        lines.push(`  - Optional Output Directory: \`${p.outputDir}\``);
    }
    lines.push('');
    lines.push('### Prompt Notes for Proposers');
    lines.push('1. **Match scale & format to the topic**: No fixed size or format is required. For a focused question or quick vote, answer directly and concisely in text; for larger or multi-part work, write any files you need into your assigned `<outputDir>`.');
    lines.push('2. **Blindness**: Do not mention your model name, provider, or seat ID in your response or filenames.');
    if (manifest.contextFiles.length > 0) {
        lines.push(`3. **Referenced Context Files**: ${manifest.contextFiles.map(f => `\`${f}\``).join(', ')}`);
    }
    if (manifest.constraints) {
        lines.push(`4. **Constraints**: ${manifest.constraints}`);
    }
    lines.push('');
    lines.push(`Once proposers finish, call \`council_seal({ run_id: "${manifest.runId}" })\` (if proposers answered inline without writing files, pass them via \`inline_proposals: { "<seatId>": "<reply text>" }\`; you may also drop extra folders into \`${manifest.rawDir}/<extra-seat>/\`).`);
    return lines.join('\n');
}
export function renderSealGuide(manifest, blindDir, sealedProposals, reviewerEntries) {
    const labels = sealedProposals.map(p => `"${p.label}"`).join(', ');
    const hasInline = sealedProposals.length > 0 && sealedProposals.every(p => p.inlineText !== undefined);
    const lines = [
        `# Council Submissions Blind-Sealed: \`${manifest.runId}\``,
        '',
        `- **Isolated Blind Directory**: \`${blindDir}\` (contains \`MANIFEST.md\` and anonymized subdirectories)`,
        `- **Sealed Submissions (${sealedProposals.length})**: ${sealedProposals.map(p => `Option ${p.label} (${p.fileCount} file${p.fileCount === 1 ? '' : 's'})`).join(' | ')}`,
        '- **Blind Key**: Cryptographically sealed on disk and withheld until `council_tally`. Neither you nor any reviewer knows which seat authored A/B/C.',
        '',
        '## Anonymized Submissions',
    ];
    for (const sp of sealedProposals) {
        lines.push(`- **Option ${sp.label}**: \`${sp.dir}\` (${sp.files.map(f => `\`${f}\``).join(', ')})`);
    }
    if (hasInline) {
        lines.push('');
        lines.push('### Compact Anonymized Content (Already Redacted; Safe to Paste Directly into Reviewer Prompts)');
        for (const sp of sealedProposals) {
            lines.push('');
            lines.push(`#### Option ${sp.label}`);
            lines.push(sp.inlineText.trim());
        }
    }
    lines.push('');
    lines.push('## Phase 2: Dispatch Blind Reviewers / Voters via Native `subagent` Tool (In Parallel)');
    lines.push('');
    lines.push('Spawn all reviewers in parallel using DSH native `subagent`. Pass them ONLY the anonymized submissions or `blindDir` (NEVER reveal raw directories or seat/model names).');
    lines.push('');
    for (const r of reviewerEntries) {
        const eff = r.reasoningEffort ? `, reasoning_effort="${r.reasoningEffort}"` : '';
        lines.push(`- **${r.id}** (${r.label || r.id}): \`provider="${r.provider}"\`, \`model="${r.model}"\`${eff}, \`name="${r.suggestedSubagentName}"\``);
        lines.push(`  - Optional Review File Path: \`${r.reviewOutputPath}\``);
    }
    lines.push('');
    lines.push('### Prompt Notes for Blind Reviewers / Voters');
    if (hasInline) {
        lines.push(`1. Review all anonymized options (${sealedProposals.map(p => `Option ${p.label}`).join(', ')}) either directly from the redacted text above or from \`${blindDir}/MANIFEST.md\`.`);
    }
    else {
        lines.push(`1. Read \`${blindDir}/MANIFEST.md\` and inspect the anonymized subdirectories (${sealedProposals.map(p => `\`proposal-${p.label}/\``).join(', ')}).`);
    }
    if (manifest.criteria.length > 0) {
        lines.push(`2. Evaluate against these criteria: ${manifest.criteria.join(', ')}.`);
    }
    else {
        lines.push('2. Evaluate on the merits that matter most for the topic; match your depth to the question (a brief vote + rationale or a deeper Markdown critique, written to `<reviewOutputPath>` or returned directly).');
    }
    lines.push(`3. End with ONE fenced \`\`\`json block covering the anonymized labels (${labels}). Both pure voting and numeric 1-5 scoring are supported:`);
    if (manifest.criteria.length > 0) {
        const scoreExample = Object.fromEntries(manifest.criteria.map(c => [c, 4]));
        lines.push('```json');
        lines.push(JSON.stringify({
            ranking: sealedProposals.map(p => p.label),
            evaluations: [
                {
                    label: sealedProposals[0]?.label ?? 'A',
                    scores: scoreExample,
                    strengths: ['...'],
                    concerns: ['...'],
                    highlights: ['...'],
                    summary: 'Concise rationale.',
                },
            ],
            synthesisHint: 'Optional recommendation.',
        }, null, 2));
        lines.push('```');
    }
    else {
        lines.push('```json');
        lines.push('{');
        lines.push(`  "ranking": [${labels}],`);
        lines.push('  "evaluations": [');
        lines.push('    { "label": "A", "score": 4, "summary": "Brief rationale." }');
        lines.push('  ],');
        lines.push('  "synthesisHint": "Optional synthesis or tie-break note."');
        lines.push('}');
        lines.push('```');
        lines.push('(For a pure vote, `{"ranking": [' + labels + '], "summary": "..."}` or `{"vote": "A", "summary": "..."}` is also valid.)');
    }
    lines.push('');
    lines.push(`When reviewers finish, call \`council_tally({ run_id: "${manifest.runId}" })\` (or pass inline replies via \`inline_reviews: { "<reviewerId>": "<reply text>" }\`).`);
    return lines.join('\n');
}
export function renderTallyDossier(dossier) {
    const hasScores = dossier.aggregation.scoreboard.some(r => r.allAvgOverall !== null);
    const dims = dossier.aggregation.dimensions;
    const lines = [
        `# Blind Council Tally (\`${dossier.runId}\`)`,
        '',
        `- **Topic**: ${dossier.topic}`,
        `- **Submissions Evaluated**: ${dossier.proposalCount} | **Valid Reviews / Votes**: \`${dossier.reviewQuorum}\``,
        `- **Summary File**: \`${dossier.summaryFile}\``,
        `- **Full Dossier JSON**: \`${dossier.dossierFile}\``,
        '',
        hasScores
            ? '## 1. De-anonymized Scoreboard (Ranked by Peer-Only Avg, then Peer #1 Votes)'
            : '## 1. De-anonymized Vote Tally (Ranked by Peer #1 Votes, excl. Self-Vote)',
        '',
    ];
    if (hasScores) {
        lines.push('| Label | Seat / Model | Peer-Only Avg | All Avg | Self-Bias Δ | Peer #1 Votes | All #1 Votes | Raw Dir |');
        lines.push('| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :--- |');
        for (const row of dossier.aggregation.scoreboard) {
            lines.push(`| **Option ${row.label}** | ${row.seatLabel} (\`${row.route}\`) | **${fmtScore(row.peerAvgOverall)}** | ${fmtScore(row.allAvgOverall)} | ${fmtBias(row.selfBiasDelta)} | ${row.peerRank1Votes} | ${row.rank1Votes} | \`${row.rawDir}\` |`);
        }
    }
    else {
        lines.push('| Label | Seat / Model | Peer #1 Votes (excl. self) | All #1 Votes | Raw Dir |');
        lines.push('| :--- | :--- | :---: | :---: | :--- |');
        for (const row of dossier.aggregation.scoreboard) {
            lines.push(`| **Option ${row.label}** | ${row.seatLabel} (\`${row.route}\`) | **${row.peerRank1Votes}** | ${row.rank1Votes} | \`${row.rawDir}\` |`);
        }
    }
    if (dims.length > 0 && !(dims.length === 1 && dims[0] === 'overall')) {
        lines.push('');
        lines.push('### Per-Dimension Breakdown (Peer-Only Averages, 1-5)');
        lines.push('');
        lines.push(`| Label | Seat | ${dims.join(' | ')} |`);
        lines.push(`| :--- | :--- | ${dims.map(() => ':---:').join(' | ')} |`);
        for (const row of dossier.aggregation.scoreboard) {
            const cells = dims.map(d => fmtScore(row.dimensionPeerAvg[d] ?? null));
            lines.push(`| Option ${row.label} | ${row.seatLabel} | ${cells.join(' | ')} |`);
        }
    }
    lines.push('');
    lines.push('## 2. Consensus & Disagreements');
    lines.push('');
    if (dossier.aggregation.rankingDisagreement) {
        lines.push('- **Top-Pick Split**: Reviewers did not unanimously pick the same #1 option.');
    }
    else {
        lines.push('- **Unanimous Top Pick**: Valid reviewers agreed on #1.');
    }
    for (const dis of dossier.aggregation.disagreements) {
        const detail = Object.entries(dis.scoresByReviewer).map(([r, s]) => `${r}=${s}`).join(', ');
        lines.push(`- **Option ${dis.label} (${dis.seatId}) · \`${dis.dimension}\`** spread=${dis.spread} (${detail})`);
    }
    const hasQualitative = dossier.aggregation.scoreboard.some(r => r.fatalFlaws.length > 0 || r.bestIdeasToSteal.length > 0);
    if (hasQualitative) {
        lines.push('');
        lines.push('## 3. Concerns & Highlights Surfaced in Blind Review');
        lines.push('');
        for (const row of dossier.aggregation.scoreboard) {
            if (row.fatalFlaws.length === 0 && row.bestIdeasToSteal.length === 0)
                continue;
            lines.push(`### Option ${row.label} (${row.seatLabel} / \`${row.route}\`)`);
            if (row.fatalFlaws.length > 0) {
                lines.push('- **Concerns / Risks**:');
                for (const f of row.fatalFlaws) {
                    lines.push(`  - [${f.reviewer}${f.isSelf ? ' (self)' : ''}] ${f.text}`);
                }
            }
            if (row.bestIdeasToSteal.length > 0) {
                lines.push('- **Highlights / Ideas to Reuse**:');
                for (const idea of row.bestIdeasToSteal) {
                    lines.push(`  - [${idea.reviewer}${idea.isSelf ? ' (self)' : ''}] ${idea.text}`);
                }
            }
            lines.push('');
        }
    }
    lines.push('');
    lines.push(hasQualitative ? '## 4. Reviewer Votes & Notes' : '## 3. Reviewer Votes & Notes');
    lines.push('');
    for (const r of dossier.reviews) {
        const name = r.reviewer.label || r.reviewer.id;
        if (r.ok) {
            lines.push(`- **${name}** (\`${r.reviewer.provider}/${r.reviewer.model}\`)${r.reviewPath ? ` -> \`${r.reviewPath}\`` : ''}: rank=[${r.review.ranking.join(' > ')}]${r.review.synthesisHint ? ` | Note: ${r.review.synthesisHint}` : ''}`);
        }
        else {
            lines.push(`- **${name}** [INVALID/MISSING]: ${r.error ?? 'missing review'}${r.reviewPath ? ` (\`${r.reviewPath}\`)` : ''}`);
        }
    }
    lines.push('');
    lines.push('---');
    lines.push('**Chair Synthesis**: Present the final conclusion directly in whatever format best fits the user\'s request.');
    return lines.join('\n');
}
