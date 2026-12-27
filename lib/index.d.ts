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
import type { AllowedRouteConfig, CouncilPluginConfig, CouncilSeatConfig, CouncilTallyDossier, DshCordisContext, ResolvedCouncilConfig, SealedProposalInfo } from './types.js';
export * from './blind.js';
export * from './config-store.js';
export * from './render.js';
export * from './web-routes.js';
export type * from './types.js';
export declare const name = "tool-council";
export declare const inject: string[];
export declare function resolveCouncilConfig(raw?: CouncilPluginConfig): ResolvedCouncilConfig;
/**
 * Fail-closed compliance gate: validate proposer & reviewer rosters against
 * configured `allowedRoutes`.
 */
export declare function assertSeatsAllowed(seats: readonly CouncilSeatConfig[], explicitAllowlist?: readonly AllowedRouteConfig[], options?: {
    readonly minCount?: number;
    readonly roleLabel?: string;
}): void;
export declare function openCouncilRun(ctx: DshCordisContext, config: ResolvedCouncilConfig, input: {
    readonly topic: string;
    readonly cwd: string;
    readonly contextFiles: readonly string[];
    readonly criteria: readonly string[];
    readonly constraints?: string;
    readonly proposers?: readonly CouncilSeatConfig[];
    readonly reviewers?: readonly CouncilSeatConfig[];
    readonly panelists?: readonly CouncilSeatConfig[];
}): {
    runId: string;
    runDir: string;
    rawDir: string;
    reviewsDir: string;
    proposers: {
        outputDir: string;
        suggestedSubagentName: string;
        id: string;
        label?: string;
        provider: string;
        model: string;
        reasoningEffort?: string;
    }[];
    reviewerCount: number;
    warnings: string[];
    rendered: string;
};
export declare function sealCouncilRun(config: ResolvedCouncilConfig, input: {
    readonly runId: string;
    readonly includeSeats?: readonly string[];
    readonly inlineProposals?: Readonly<Record<string, string>>;
}): {
    runId: string;
    blindDir: string;
    reviewsDir: string;
    proposals: readonly SealedProposalInfo[];
    emptySeatsSkipped: string[];
    reviewers: {
        reviewOutputPath: string;
        suggestedSubagentName: string;
        id: string;
        label?: string;
        provider: string;
        model: string;
        reasoningEffort?: string;
    }[];
    rendered: string;
};
export declare function tallyCouncilRun(config: ResolvedCouncilConfig, input: {
    readonly runId: string;
    readonly inlineReviews?: Readonly<Record<string, string>>;
}): {
    dossier: CouncilTallyDossier;
    rendered: string;
};
export declare function apply(ctx: DshCordisContext, rawConfig?: CouncilPluginConfig): void;
