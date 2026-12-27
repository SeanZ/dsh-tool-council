/**
 * Domain- and scale-agnostic guidance renderer for `council_open`,
 * `council_seal`, and `council_tally`.
 */
import type { CouncilRunManifest, CouncilSeatConfig, CouncilTallyDossier, SealedProposalInfo } from './types.js';
export declare function buildSubagentName(runId: string, phase: 'p1' | 'p2', seatId: string): string;
export declare function renderOpenGuide(manifest: CouncilRunManifest, proposerEntries: readonly (CouncilSeatConfig & {
    readonly outputDir: string;
    readonly suggestedSubagentName: string;
})[], warnings: readonly string[]): string;
export declare function renderSealGuide(manifest: CouncilRunManifest, blindDir: string, sealedProposals: readonly SealedProposalInfo[], reviewerEntries: readonly (CouncilSeatConfig & {
    readonly reviewOutputPath: string;
    readonly suggestedSubagentName: string;
})[]): string;
export declare function renderTallyDossier(dossier: CouncilTallyDossier): string;
