import { FinfocusResource } from './types.js';
export declare const DEFAULT_LIFECYCLE_WARNING_DAYS = 90;
export declare function parseLifecycleWarningDays(value: string): {
    days: number;
    warning?: string;
};
export declare function formatSupportLifecycleSection(resources: FinfocusResource[], warningDays?: number): string;
