/**
 * Authenticated HTTP API routes mounted on `ctx.webServer` (`auth: 'required'`)
 * to power DSH Desktop/Web's native `dsh-tool-council` Settings UI.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
const MAX_BODY_BYTES = 64 * 1024;
function sendJson(res, status, payload) {
    res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
    });
    res.end(JSON.stringify(payload));
}
async function readJsonBody(req) {
    const chunks = [];
    let total = 0;
    for await (const raw of req) {
        const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw));
        total += buf.length;
        if (total > MAX_BODY_BYTES) {
            throw Object.assign(new Error('Request payload exceeds 64KB limit'), { statusCode: 413 });
        }
        chunks.push(buf);
    }
    const text = Buffer.concat(chunks).toString('utf8').trim();
    if (!text)
        return {};
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw Object.assign(new Error('Expected JSON object body'), { statusCode: 400 });
    }
    return parsed;
}
async function listAvailableModels(llm) {
    if (!llm || typeof llm.listProviders !== 'function' || typeof llm.listModels !== 'function') {
        return [];
    }
    const options = [];
    for (const provider of llm.listProviders()) {
        let models;
        try {
            models = await llm.listModels(provider.id);
        }
        catch {
            continue;
        }
        for (const model of models) {
            let efforts = [];
            let defaultEffort;
            try {
                const info = await llm.resolveModelInfo?.(provider.id, model.id);
                if (info?.reasoning?.efforts)
                    efforts = info.reasoning.efforts.map(e => String(e.id));
                if (info?.reasoning?.defaultEffort)
                    defaultEffort = String(info.reasoning.defaultEffort);
            }
            catch {
                // Ignore
            }
            options.push({
                provider: provider.id,
                providerName: provider.name || provider.id,
                model: model.id,
                label: model.name || model.id,
                efforts,
                ...(defaultEffort ? { defaultEffort } : {}),
            });
        }
    }
    options.sort((a, b) => a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model));
    return options;
}
function listRecentRuns(runsDir, limit = 10) {
    try {
        if (!existsSync(runsDir))
            return [];
        const entries = readdirSync(runsDir);
        const items = [];
        for (const entry of entries) {
            const full = join(runsDir, entry);
            let st;
            try {
                st = statSync(full);
            }
            catch {
                continue;
            }
            if (!st.isDirectory())
                continue;
            const dossierPath = join(full, 'dossier.json');
            const manifestPath = join(full, 'manifest.json');
            try {
                if (existsSync(dossierPath)) {
                    const d = JSON.parse(readFileSync(dossierPath, 'utf8'));
                    items.push({
                        mtime: st.mtimeMs,
                        summary: {
                            runId: String(d.runId ?? entry),
                            createdAt: String(d.createdAt ?? ''),
                            status: 'tallied',
                            topic: String(d.topic ?? '').slice(0, 140),
                            proposalCount: Number(d.proposalCount ?? 0),
                            reviewQuorum: String(d.reviewQuorum ?? '?'),
                            leaderSeatId: d.aggregation?.consensusLeaderSeatId ?? null,
                            rankingDisagreement: Boolean(d.aggregation?.rankingDisagreement),
                        },
                    });
                }
                else if (existsSync(manifestPath)) {
                    const m = JSON.parse(readFileSync(manifestPath, 'utf8'));
                    items.push({
                        mtime: st.mtimeMs,
                        summary: {
                            runId: String(m.runId ?? entry),
                            createdAt: String(m.createdAt ?? ''),
                            status: String(m.status ?? 'open'),
                            topic: String(m.topic ?? '').slice(0, 140),
                            proposalCount: Array.isArray(m.proposers) ? m.proposers.length : 0,
                            reviewQuorum: 'pending',
                            leaderSeatId: null,
                            rankingDisagreement: false,
                        },
                    });
                }
            }
            catch {
                // Skip malformed run dir
            }
        }
        items.sort((a, b) => b.mtime - a.mtime);
        return items.slice(0, limit).map(x => x.summary);
    }
    catch {
        return [];
    }
}
export function registerCouncilWebRoutes(webServer, controller) {
    return webServer.register({
        name: 'tool-council-api',
        kind: 'prefix',
        path: '/tool-council/api',
        auth: 'required',
        handler: async (req, res) => {
            const url = new URL(req.url ?? '/tool-council/api', 'http://localhost');
            const pathname = url.pathname;
            try {
                if (req.method === 'GET' && pathname === '/tool-council/api/state') {
                    const snap = controller.getSnapshot();
                    const [availableModels, recentRuns] = await Promise.all([
                        listAvailableModels(controller.getLlm()),
                        Promise.resolve(listRecentRuns(snap.effective.runsDir)),
                    ]);
                    sendJson(res, 200, {
                        ...snap,
                        availableModels,
                        recentRuns,
                    });
                    return;
                }
                if ((req.method === 'PUT' || req.method === 'POST') && pathname === '/tool-council/api/config') {
                    const body = await readJsonBody(req);
                    const effective = controller.saveOverrides(body);
                    const snap = controller.getSnapshot();
                    sendJson(res, 200, { ok: true, effective, overrides: snap.overrides, hasOverrides: snap.hasOverrides });
                    return;
                }
                if (req.method === 'POST' && pathname === '/tool-council/api/reset') {
                    const effective = controller.resetOverrides();
                    const snap = controller.getSnapshot();
                    sendJson(res, 200, { ok: true, effective, overrides: snap.overrides, hasOverrides: snap.hasOverrides });
                    return;
                }
                sendJson(res, 404, { error: `Unknown endpoint: ${req.method} ${pathname}` });
            }
            catch (err) {
                const statusCode = (err && typeof err === 'object' && 'statusCode' in err && typeof err.statusCode === 'number')
                    ? err.statusCode
                    : 400;
                sendJson(res, statusCode, { error: err instanceof Error ? err.message : String(err) });
            }
        },
    });
}
