import { ActionConfiguration, FinfocusReport, FinfocusResource } from './types.js';
import { ProjectedInput } from './projected-input.js';
export interface DisplaySelection {
    shown: FinfocusResource[];
    /** Rows left after change and cost filters, before the display cap. Group totals use this set. */
    grouped: FinfocusResource[];
    hiddenByChange: number;
    hiddenByCost: number;
    hiddenByCap: number;
    missingChangeData: boolean;
}
export declare function parseResourceFilters(raw: string | undefined): string[];
export declare function filterArgs(filters: string[] | undefined): string[];
export declare function parseGroupBy(raw: string | undefined): string;
export declare function parseSortBy(raw: string | undefined): 'cost' | 'name' | 'type' | 'change';
export declare function parseMinCostThreshold(raw: string | undefined): number;
export declare function parseMaxResourcesDisplayed(raw: string | undefined): number;
export declare function usesDisplayControls(config?: ActionConfiguration): boolean;
export declare function providerOf(resourceType: string): string;
export declare function serviceOf(resourceType: string): string;
export declare function resourceName(resourceId: string): string;
/**
 * The report the comment shows, with each resource's change: finfocus's own
 * operation for a Terraform plan, the Pulumi plan op otherwise.
 */
export declare function annotateReportForComment(report: FinfocusReport, input: ProjectedInput, config: ActionConfiguration): FinfocusReport;
/**
 * For a Terraform plan input, finfocus reports each resource's plan operation
 * itself, so the comment's change column comes from that field instead of a
 * Pulumi plan. `same` is not a change, so show-only-changes hides it.
 */
export declare function annotateReportFromOperations(report: FinfocusReport): FinfocusReport;
export declare function annotateReportFromPlan(report: FinfocusReport, planPath: string | undefined, needed: boolean): FinfocusReport;
export declare function selectResources(resources: FinfocusResource[], config: ActionConfiguration): DisplaySelection;
export declare function formatDisplaySections(report: FinfocusReport, config: ActionConfiguration, currency: string): {
    resourceTable: string;
    groupTable: string;
    filteredResources: FinfocusResource[];
};
export declare function markdownTableCell(value: string): string;
