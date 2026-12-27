/**
 * Version-agnostic DeepSeek Harness (Cordis) contracts and Council v0.3 domain
 * types for `dsh-tool-council` (`council_open`, `council_seal`, `council_tally`).
 *
 * Intentionally carries ZERO runtime `@deepseek-ai/*` dependencies.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
export interface CouncilSeatConfig {
    /** Stable short identifier for this seat (e.g. "alpha", "beta", "gamma"). */
    readonly id: string;
    /** Optional display label shown only AFTER de-anonymization. */
    readonly label?: string;
    /** DSH LLM provider id (e.g. "openai", "anthropic", "deepseek"). */
    readonly provider: string;
    /** Model id within that provider (e.g. "gpt-5", "claude-sonnet-4", "deepseek-chat"). */
    readonly model: string;
    /** Optional reasoning effort id (e.g. "low", "medium", "high"). */
    readonly reasoningEffort?: string;
}
export interface AllowedRouteConfig {
    readonly provider: string;
    readonly model: string;
}
export interface CouncilPluginConfig {
    readonly enabled?: boolean;
    /** Default Phase 1 seats (proposers / participants). */
    readonly defaultProposers?: readonly CouncilSeatConfig[];
    /** Default Phase 2 blind-review / voting seats. Mirrors `defaultProposers` when omitted. */
    readonly defaultReviewers?: readonly CouncilSeatConfig[];
    /** When true (default when `defaultReviewers` is omitted), reviewers mirror proposers. */
    readonly reviewersMatchProposers?: boolean;
    /** Optional fail-closed route allowlist enforced on `council_open`. */
    readonly allowedRoutes?: readonly AllowedRouteConfig[];
    /** Minimum non-empty submissions required to seal a blind round (default 2). */
    readonly minQuorum?: number;
    /** Base directory for durable council archives (default "$DSH_HOME/council-runs"). */
    readonly runsDir?: string;
    /** Separate base directory for sandbox-writable proposer/reviewer staging (default "$TMPDIR/dsh-council-work"). */
    readonly workBaseDir?: string;
    /** Separate base directory for anonymized blind copies (default "$TMPDIR/dsh-council-blind"). */
    readonly blindBaseDir?: string;
    /** Optional path to persisted user overrides JSON (default "$DSH_HOME/tool-council.config.json"). */
    readonly configFilePath?: string;
    /** Mount `/tool-council/api/*` authenticated routes on `ctx.webServer` when available (default true). */
    readonly enableWebConsole?: boolean;
    /** Optional extra regex patterns to redact from text files during blind sealing. */
    readonly extraRedactionPatterns?: readonly string[];
}
/** User-editable overrides persisted to `~/.dsh/tool-council.config.json`. */
export interface CouncilUserOverrides {
    readonly enabled?: boolean;
    readonly proposers?: readonly CouncilSeatConfig[];
    readonly reviewersMatchProposers?: boolean;
    readonly reviewers?: readonly CouncilSeatConfig[];
    readonly minQuorum?: number;
}
export interface ResolvedCouncilConfig {
    readonly enabled: boolean;
    readonly defaultProposers: readonly CouncilSeatConfig[];
    readonly reviewersMatchProposers: boolean;
    readonly defaultReviewers: readonly CouncilSeatConfig[];
    readonly allowedRoutes?: readonly AllowedRouteConfig[];
    readonly minQuorum: number;
    readonly runsDir: string;
    readonly workBaseDir: string;
    readonly blindBaseDir: string;
    readonly configFilePath: string;
    readonly enableWebConsole: boolean;
    readonly extraRedactionPatterns: readonly string[];
}
export interface CouncilRunManifest {
    readonly version: 3;
    readonly runId: string;
    readonly createdAt: string;
    readonly status: 'open' | 'sealed' | 'tallied';
    readonly cwd: string;
    readonly topic: string;
    readonly contextFiles: readonly string[];
    readonly criteria: readonly string[];
    readonly constraints?: string;
    readonly runDir: string;
    readonly rawDir: string;
    readonly reviewsDir: string;
    readonly blindDir?: string;
    readonly proposers: readonly CouncilSeatConfig[];
    readonly reviewers: readonly CouncilSeatConfig[];
    readonly sealedAt?: string;
    readonly talliedAt?: string;
}
export interface BlindKeyEntry {
    /** Neutral blind label: "A", "B", "C", ... */
    readonly label: string;
    readonly seatId: string;
    readonly seatLabel: string;
    readonly provider: string;
    readonly model: string;
    readonly rawDir: string;
    readonly blindDir: string;
    readonly files: readonly string[];
}
export interface SealedProposalInfo {
    readonly label: string;
    readonly dir: string;
    readonly fileCount: number;
    readonly files: readonly string[];
    /** Populated when all sealed submissions are compact single text files, enabling fast inline blind review. */
    readonly inlineText?: string;
}
export interface ProposalReviewEntry {
    readonly label: string;
    /** Flexible 1-5 scores keyed by any dimension name (or empty for pure voting/ranking). */
    readonly scores: Readonly<Record<string, number>>;
    readonly strengths: readonly string[];
    readonly fatalFlaws: readonly string[];
    readonly bestIdeasToSteal: readonly string[];
    readonly summary: string;
}
export interface BlindReviewOutput {
    readonly evaluations: readonly ProposalReviewEntry[];
    readonly ranking: readonly string[];
    readonly synthesisHint: string;
}
export interface ParsedReviewerReport {
    readonly reviewer: CouncilSeatConfig;
    readonly reviewPath?: string;
    readonly ok: boolean;
    readonly review?: BlindReviewOutput;
    readonly error?: string;
}
export interface ProposalScoreSummary {
    readonly label: string;
    readonly seatId: string;
    readonly seatLabel: string;
    readonly route: string;
    readonly rawDir: string;
    readonly blindDir: string;
    readonly files: readonly string[];
    readonly peerAvgOverall: number | null;
    readonly allAvgOverall: number | null;
    readonly selfScoreOverall: number | null;
    readonly selfBiasDelta: number | null;
    readonly dimensionPeerAvg: Readonly<Record<string, number | null>>;
    readonly rank1Votes: number;
    readonly peerRank1Votes: number;
    readonly fatalFlaws: readonly {
        readonly reviewer: string;
        readonly isSelf: boolean;
        readonly text: string;
    }[];
    readonly bestIdeasToSteal: readonly {
        readonly reviewer: string;
        readonly isSelf: boolean;
        readonly text: string;
    }[];
}
export interface HighVarianceDisagreement {
    readonly label: string;
    readonly seatId: string;
    readonly dimension: string;
    readonly minScore: number;
    readonly maxScore: number;
    readonly spread: number;
    readonly scoresByReviewer: Readonly<Record<string, number>>;
}
export interface CouncilAggregation {
    /** Union of all numeric scoring dimensions used across valid reviews (empty for pure votes). */
    readonly dimensions: readonly string[];
    readonly scoreboard: readonly ProposalScoreSummary[];
    readonly disagreements: readonly HighVarianceDisagreement[];
    readonly consensusLeaderLabel: string | null;
    readonly consensusLeaderSeatId: string | null;
    readonly rankingDisagreement: boolean;
}
export interface CouncilTallyDossier {
    readonly runId: string;
    readonly createdAt: string;
    readonly talliedAt: string;
    readonly cwd: string;
    readonly topic: string;
    readonly proposalCount: number;
    readonly reviewQuorum: string;
    readonly blindKey: readonly BlindKeyEntry[];
    readonly reviews: readonly ParsedReviewerReport[];
    readonly aggregation: CouncilAggregation;
    readonly summaryFile: string;
    readonly dossierFile: string;
}
export interface DshSessionHandle {
    readonly id?: string;
    readonly header?: {
        readonly id?: string;
        readonly cwd?: string;
        readonly origin?: string;
        readonly delegationDepth?: number;
    };
}
export interface DshAgent {
    readonly id?: string;
    readonly cwd?: string;
    readonly session?: DshSessionHandle;
}
export interface DshLlmModelInfo {
    readonly id?: string;
    readonly name?: string;
    readonly reasoning?: {
        readonly efforts?: readonly {
            readonly id: string;
        }[];
        readonly defaultEffort?: string;
    };
}
export interface DshLlmService {
    listProviders?(): readonly {
        readonly id: string;
        readonly name?: string;
    }[];
    listModels?(providerId: string): Promise<readonly {
        readonly id: string;
        readonly name?: string;
    }[]>;
    resolveModelInfo?(providerId: string, modelId: string): Promise<DshLlmModelInfo | undefined>;
}
export interface DshToolRunContext {
    readonly callId?: string;
    readonly signal: AbortSignal;
    readonly agent?: DshAgent;
}
export interface DshJsonSchemaNode {
    readonly type?: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | 'null';
    readonly properties?: Readonly<Record<string, DshJsonSchemaNode>>;
    readonly required?: readonly string[];
    readonly additionalProperties?: boolean;
    readonly items?: DshJsonSchemaNode;
    readonly enum?: readonly (string | number | boolean | null)[];
    readonly description?: string;
}
export interface DshToolDefinition {
    readonly name: string;
    readonly description: string;
    readonly host?: 'bound' | 'explicit' | 'independent';
    readonly parameters: DshJsonSchemaNode;
    readonly output: {
        readonly schema: DshJsonSchemaNode;
        render(args: unknown, value: unknown): {
            readonly type: 'text';
            readonly text: string;
        }[];
        presentationMeta?(args: unknown, value: unknown): unknown;
    };
    isConcurrencySafe?(args: unknown): boolean;
    presentCall?(args: unknown): {
        readonly card: 'generic';
        readonly title: string;
        readonly kind: 'read' | 'edit' | 'execute' | 'search' | 'fetch' | 'think' | 'other';
        readonly rawInput?: unknown;
    } | undefined;
    execute(args: unknown, exec: DshToolRunContext): Promise<unknown>;
}
export interface DshToolsService {
    register(tool: DshToolDefinition): () => void;
}
export interface DshSubagentModelSelectionService {
    current?(): {
        readonly enabled: boolean;
        readonly allowedModels: readonly AllowedRouteConfig[];
    };
    allowedRoutes?(): readonly AllowedRouteConfig[] | undefined;
}
export interface DshWorkingDirectoryService {
    readonly defaultDirectory?: string;
    get?(session: DshSessionHandle): string;
}
export interface DshSystemPromptService {
    section(spec: {
        readonly name: string;
        readonly order: number;
        readonly text: string | ((ctx: unknown) => string);
        readonly retirement?: string;
    }): () => void;
    getSectionOrder?(name: string): number;
}
export interface DshWebServerService {
    register(route: {
        readonly name: string;
        readonly kind: 'exact' | 'prefix';
        readonly path: string;
        readonly auth?: 'required' | 'anonymous' | 'deny';
        handler(req: IncomingMessage, res: ServerResponse, peer?: unknown): void | Promise<void>;
    }): () => void;
}
export interface DshLogger {
    info(msg: string, ...args: unknown[]): void;
    warn(msg: string, ...args: unknown[]): void;
    error(msg: string, ...args: unknown[]): void;
}
export interface DshCordisContext {
    readonly tools: DshToolsService;
    readonly llm: DshLlmService;
    readonly workingDirectory?: DshWorkingDirectoryService;
    readonly systemPrompt?: DshSystemPromptService;
    readonly webServer?: DshWebServerService;
    readonly logger?: DshLogger;
    get?(name: string): unknown;
    effect(fn: () => (() => void | Promise<void>), label?: string): () => void;
    inject?(deps: readonly string[], callback: (ctx: DshCordisContext) => void): void;
}
