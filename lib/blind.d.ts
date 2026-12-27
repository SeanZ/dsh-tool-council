/**
 * Pure, deterministic blind-review & directory sealing engine:
 * - Recursive multi-file directory sealing (`raw/<seatId>/` -> `blind/<runId>/proposal-A, B, C/`)
 * - Cryptographic Fisher-Yates shuffle + text/filename identity redaction
 * - Markdown blind-review scorecard extraction
 * - Peer-Only score aggregation (excluding self-seat AND same provider/model bias)
 *   + Self-Bias Delta + High-Variance Disagreement detection.
 */
import { type BlindKeyEntry, type BlindReviewOutput, type CouncilAggregation, type CouncilSeatConfig, type ParsedReviewerReport, type SealedProposalInfo } from './types.js';
export declare function redactIdentityText(text: string, regexes: readonly RegExp[]): string;
export declare function listFilesRecursive(dir: string): string[];
export interface RawSeatProposalDir {
    readonly seat: CouncilSeatConfig;
    readonly rawDir: string;
    readonly files: readonly string[];
}
/**
 * Cryptographically shuffle raw multi-file proposal directories into isolated
 * anonymized `blindDir/proposal-A/`, `proposal-B/`, `proposal-C/` directories,
 * stripping model/provider identity from text files and filenames.
 */
export declare function sealProposalDirectories(rawSeats: readonly RawSeatProposalDir[], blindRunDir: string, options?: {
    readonly extraRedactionPatterns?: readonly string[];
    readonly randomIndex?: (maxExclusive: number) => number;
}): {
    readonly blindKey: readonly BlindKeyEntry[];
    readonly sealedProposals: readonly SealedProposalInfo[];
};
/**
 * Extract the last valid JSON scorecard object from a Markdown blind review,
 * preferring fenced ```json ... ``` blocks.
 */
export declare function extractJsonObject(raw: string): Record<string, unknown> | undefined;
export declare function parseBlindReviewOutput(raw: string, expectedLabels: readonly string[]): {
    ok: true;
    value: BlindReviewOutput;
} | {
    ok: false;
    error: string;
};
/**
 * Aggregate blind reviews / votes with strict Peer-Only accounting (excluding
 * each reviewer's score and #1 vote on its own submission by seatId OR matching
 * provider/model) and high-variance disagreement detection across any shared
 * scoring dimension.
 */
export declare function aggregateBlindReviews(blindKey: readonly BlindKeyEntry[], reviews: readonly ParsedReviewerReport[]): CouncilAggregation;
