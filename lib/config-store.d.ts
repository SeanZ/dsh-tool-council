/**
 * Atomic JSON persistence for user-editable `dsh-tool-council` settings
 * (`~/.dsh/tool-council.config.json`). Stores ZERO credentials or tokens.
 */
import type { CouncilSeatConfig, CouncilUserOverrides, ResolvedCouncilConfig } from './types.js';
export declare function resolveCouncilConfigFilePath(explicitPath?: string): string;
export declare function sanitizeSeatList(raw: unknown): CouncilSeatConfig[] | undefined;
export declare function sanitizeUserOverrides(raw: unknown): CouncilUserOverrides;
export declare function loadCouncilUserOverrides(filePath: string): CouncilUserOverrides;
export declare function saveCouncilUserOverrides(filePath: string, raw: unknown): CouncilUserOverrides;
export declare function resetCouncilUserOverrides(filePath: string): void;
export declare function mergeCouncilConfig(base: ResolvedCouncilConfig, overrides: CouncilUserOverrides): ResolvedCouncilConfig;
