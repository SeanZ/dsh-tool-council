/**
 * Authenticated HTTP API routes mounted on `ctx.webServer` (`auth: 'required'`)
 * to power DSH Desktop/Web's native `dsh-tool-council` Settings UI.
 */
import type { CouncilUserOverrides, DshLlmService, DshWebServerService, ResolvedCouncilConfig } from './types.js';
export interface CouncilWebModelOption {
    readonly provider: string;
    readonly providerName: string;
    readonly model: string;
    readonly label: string;
    readonly efforts: readonly string[];
    readonly defaultEffort?: string;
}
export interface CouncilRunSummary {
    readonly runId: string;
    readonly createdAt: string;
    readonly status: string;
    readonly topic: string;
    readonly proposalCount: number;
    readonly reviewQuorum: string;
    readonly leaderSeatId: string | null;
    readonly rankingDisagreement: boolean;
}
export interface CouncilWebStateController {
    getSnapshot(): {
        readonly baseDefaults: ResolvedCouncilConfig;
        readonly overrides: CouncilUserOverrides;
        readonly effective: ResolvedCouncilConfig;
        readonly configPath: string;
        readonly hasOverrides: boolean;
    };
    saveOverrides(raw: unknown): ResolvedCouncilConfig;
    resetOverrides(): ResolvedCouncilConfig;
    getLlm(): DshLlmService | undefined;
}
export declare function registerCouncilWebRoutes(webServer: DshWebServerService, controller: CouncilWebStateController): () => void;
