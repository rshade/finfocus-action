export const id = 617;
export const ids = [617];
export const modules = {

/***/ 6617:
/***/ ((__unused_webpack_module, __webpack_exports__, __webpack_require__) => {

/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   carbonPercentHasNoBaseline: () => (/* binding */ carbonPercentHasNoBaseline),
/* harmony export */   checkBudgetThreshold: () => (/* binding */ checkBudgetThreshold),
/* harmony export */   checkBudgetThresholdWithExitCodes: () => (/* binding */ checkBudgetThresholdWithExitCodes),
/* harmony export */   checkCarbonThreshold: () => (/* binding */ checkCarbonThreshold),
/* harmony export */   checkPluginBudgets: () => (/* binding */ checkPluginBudgets),
/* harmony export */   checkStackBudget: () => (/* binding */ checkStackBudget),
/* harmony export */   isCarbonThreshold: () => (/* binding */ isCarbonThreshold),
/* harmony export */   pluginStackCurrencyError: () => (/* binding */ pluginStackCurrencyError),
/* harmony export */   stackTotalError: () => (/* binding */ stackTotalError)
/* harmony export */ });
/* unused harmony exports BudgetThresholdMessages, checkBudgetThresholdWithJson, checkThreshold */
/* harmony import */ var _actions_core__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(2398);
/* harmony import */ var _actions_exec__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(5260);
/* harmony import */ var _types_js__WEBPACK_IMPORTED_MODULE_2__ = __webpack_require__(6141);
/* harmony import */ var _errors_js__WEBPACK_IMPORTED_MODULE_3__ = __webpack_require__(3916);
/* harmony import */ var _display_js__WEBPACK_IMPORTED_MODULE_4__ = __webpack_require__(4857);
/* harmony import */ var _projected_input_js__WEBPACK_IMPORTED_MODULE_5__ = __webpack_require__(7002);
/* harmony import */ var _totals_js__WEBPACK_IMPORTED_MODULE_6__ = __webpack_require__(8340);
/* harmony import */ var _budget_status_js__WEBPACK_IMPORTED_MODULE_8__ = __webpack_require__(9141);
/* harmony import */ var _budget_alerts_js__WEBPACK_IMPORTED_MODULE_7__ = __webpack_require__(9128);









/**
 * Human-readable messages for each budget threshold result.
 */
const BudgetThresholdMessages = {
    PASS: 'Budget thresholds passed',
    EXCEEDED: 'Budget exceeded',
};
const BREACH_FALLBACK_LINES = 10;
/**
 * The part of finfocus `cost projected` output that says which alert fired:
 * its BUDGET STATUS block, or the last lines when the block is missing.
 */
function budgetBreachDetails(stdout) {
    const lines = stdout.trimEnd().split('\n');
    const start = lines.findIndex((line) => line.trim() === 'BUDGET STATUS');
    const block = start >= 0 ? lines.slice(start) : lines.slice(-BREACH_FALLBACK_LINES);
    const text = block.join('\n').trim();
    return text || undefined;
}
/**
 * Check budget thresholds using a finfocus exit code the action owns.
 *
 * Runs `finfocus cost projected` on the configured input (`--terraform-state
 * <state>` or `--pulumi-json <plan>`) with `--exit-on-threshold --exit-code
 * 10`. Exit code 10 is owned by this action (it cannot collide with finfocus
 * codes: 0 = success, 1 = internal_error, 2 = validation_error), so exit 10
 * unambiguously means "budget threshold breached".
 *
 * Any other non-zero exit is a command failure, not a budget result: the
 * error envelope on stderr is surfaced as the failure message, and unknown
 * codes fail with the raw stderr.
 *
 * @param config - Action configuration
 * @returns BudgetThresholdResult with pass/fail status and severity
 */
async function checkBudgetThresholdWithExitCodes(config) {
    try {
        const result = await _actions_exec__WEBPACK_IMPORTED_MODULE_1__/* .getExecOutput */ .H('finfocus', [
            'cost',
            'projected',
            ...(0,_projected_input_js__WEBPACK_IMPORTED_MODULE_5__/* .projectedInputArgs */ .O_)((0,_projected_input_js__WEBPACK_IMPORTED_MODULE_5__/* .resolveProjectedInput */ .fG)(config)),
            '--exit-on-threshold',
            '--exit-code',
            String(_types_js__WEBPACK_IMPORTED_MODULE_2__/* .BudgetExitCode */ .T.THRESHOLD_BREACH),
            ...(0,_display_js__WEBPACK_IMPORTED_MODULE_4__/* .filterArgs */ .et)(config.resourceFilters),
        ], {
            ignoreReturnCode: true,
            silent: !config.debug,
        });
        if (config.debug) {
            _actions_core__WEBPACK_IMPORTED_MODULE_0__/* .debug */ .Yz(`Budget threshold check exit code: ${result.exitCode}`);
            _actions_core__WEBPACK_IMPORTED_MODULE_0__/* .debug */ .Yz(`Budget threshold check stdout: ${result.stdout}`);
        }
        if (result.exitCode === _types_js__WEBPACK_IMPORTED_MODULE_2__/* .BudgetExitCode */ .T.PASS) {
            return {
                passed: true,
                severity: 'none',
                exitCode: _types_js__WEBPACK_IMPORTED_MODULE_2__/* .BudgetExitCode */ .T.PASS,
                message: BudgetThresholdMessages.PASS,
            };
        }
        if (result.exitCode === _types_js__WEBPACK_IMPORTED_MODULE_2__/* .BudgetExitCode */ .T.THRESHOLD_BREACH) {
            return {
                passed: false,
                severity: 'exceeded',
                exitCode: _types_js__WEBPACK_IMPORTED_MODULE_2__/* .BudgetExitCode */ .T.THRESHOLD_BREACH,
                message: BudgetThresholdMessages.EXCEEDED,
                details: budgetBreachDetails(result.stdout),
            };
        }
        // Not a budget result: the finfocus call itself failed. Surface the error
        // envelope message when present, otherwise the raw stderr.
        const envelope = (0,_errors_js__WEBPACK_IMPORTED_MODULE_3__/* .parseErrorEnvelope */ .aL)(result.stderr);
        if (envelope) {
            throw new Error((0,_errors_js__WEBPACK_IMPORTED_MODULE_3__/* .formatEnvelopeError */ .uK)(envelope, result.exitCode));
        }
        throw new Error(`finfocus cost projected exited with code ${result.exitCode}: ` +
            (result.stderr.trim() || '(no stderr output)'));
    }
    catch (error) {
        if (error instanceof Error &&
            (error.message.startsWith('finfocus cost projected exited') ||
                error.message.startsWith('finfocus '))) {
            throw error;
        }
        throw new Error(`Failed to run budget threshold check: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
}
/**
 * Check budget threshold using JSON parsing (fallback for finfocus < v0.2.5).
 * Uses the existing checkThreshold() function to compare cost difference against threshold.
 *
 * @param config - Action configuration
 * @param report - Finfocus report with cost data
 * @returns BudgetThresholdResult with pass/fail status
 */
function checkBudgetThresholdWithJson(config, report) {
    if (!config.threshold) {
        return {
            passed: true,
            severity: 'none',
            message: 'No threshold configured',
        };
    }
    if (!report.diff) {
        return {
            passed: true,
            severity: 'none',
            message: 'No cost diff data available',
        };
    }
    const unpricedBefore = (0,_totals_js__WEBPACK_IMPORTED_MODULE_6__/* .unpricedBeforeCounts */ .co)(report);
    if (unpricedBefore.updates > 0) {
        const noun = unpricedBefore.updates === 1 ? 'resource has' : 'resources have';
        const message = `Cost change is unavailable: ${unpricedBefore.updates} updated ${noun} no old price ` +
            '(beforeError). Skipping fail-on-cost-increase.';
        _actions_core__WEBPACK_IMPORTED_MODULE_0__/* .warning */ .$e(message);
        return {
            passed: true,
            severity: 'none',
            skipped: true,
            message,
        };
    }
    const currency = report.summary?.currency ?? report.currency ?? 'USD';
    // Extract cost change, handling both v0.4.0 (legacy) and v0.4.1 formats using type guard
    const costChange = (0,_types_js__WEBPACK_IMPORTED_MODULE_2__/* .isV041Diff */ .k)(report.diff)
        ? report.diff.totalDelta
        : (report.diff.monthly_cost_change ?? 0);
    const failed = checkThreshold(config.threshold, costChange, currency);
    if (failed) {
        return {
            passed: false,
            severity: 'exceeded',
            message: `Cost increase of ${costChange} ${currency} exceeds threshold ${config.threshold}`,
        };
    }
    return {
        passed: true,
        severity: 'none',
        message: `Cost within budget threshold (${costChange} ${currency} < ${config.threshold})`,
    };
}
/**
 * Compare `fail-on-cost-increase` with the projected cost diff.
 *
 * This does not call finfocus. Budget enforcement is
 * `checkBudgetThresholdWithExitCodes`, and only when `fail-on-budget-breach`
 * is set.
 */
function checkBudgetThreshold(config, report) {
    return checkBudgetThresholdWithJson(config, report);
}
function checkThreshold(threshold, diff, currency) {
    if (!threshold)
        return false;
    const regex = /^(\d+(\.\d{1,2})?)([A-Z]{3})$/;
    const match = threshold.match(regex);
    if (!match) {
        _actions_core__WEBPACK_IMPORTED_MODULE_0__/* .warning */ .$e(`Malformed threshold input: "${threshold}". Expected format like "100USD". Skipping guardrail.`);
        return false;
    }
    const limitValue = parseFloat(match[1]);
    const limitCurrency = match[3];
    if (limitCurrency !== currency) {
        _actions_core__WEBPACK_IMPORTED_MODULE_0__/* .warning */ .$e(`Currency mismatch in threshold. Threshold: ${limitCurrency}, Report: ${currency}. Skipping guardrail.`);
        return false;
    }
    if (diff > limitValue) {
        return true;
    }
    return false;
}
/** Absolute carbon thresholds: "10", "10kg", "10.5kgCO2e". */
const CARBON_ABSOLUTE = /^(\d+(\.\d{1,2})?)(kg|kgCO2e)?$/i;
/** Percent carbon thresholds: "10%". */
const CARBON_PERCENT = /^(\d+(\.\d{1,2})?)%$/;
/** Whether `checkCarbonThreshold` can evaluate this threshold. */
function isCarbonThreshold(threshold) {
    return CARBON_ABSOLUTE.test(threshold) || CARBON_PERCENT.test(threshold);
}
/**
 * Determines whether a carbon threshold is exceeded.
 *
 * Accepts absolute thresholds (e.g., "10kg" or "10.5kgCO2e") or percent thresholds (e.g., "10%").
 *
 * @param threshold - Threshold string to evaluate; absolute values are interpreted in kilograms and percent values compare (diff / baseTotal) * 100.
 * @param diff - Change in carbon emissions (in kilograms).
 * @param baseTotal - Base total emissions (in kilograms) used for percent comparisons.
 * @returns `true` if the provided `diff` exceeds the parsed threshold, `false` otherwise. Malformed thresholds or percent checks with `baseTotal <= 0` return `false`.
 */
function checkCarbonThreshold(threshold, diff, baseTotal) {
    if (!threshold)
        return false;
    const absMatch = threshold.match(CARBON_ABSOLUTE);
    const pctMatch = threshold.match(CARBON_PERCENT);
    if (absMatch) {
        const limitValue = parseFloat(absMatch[1]);
        return diff > limitValue;
    }
    if (pctMatch) {
        const limitPct = parseFloat(pctMatch[1]);
        if (baseTotal <= 0)
            return false; // Avoid division by zero or nonsensical checks
        const currentPct = (diff / baseTotal) * 100;
        return currentPct > limitPct;
    }
    _actions_core__WEBPACK_IMPORTED_MODULE_0__/* .warning */ .$e(`Malformed carbon threshold input: "${threshold}". Expected format like "10kg" or "10%". Skipping guardrail.`);
    return false;
}
/**
 * Whether a percent carbon threshold cannot judge this increase because the
 * baseline is zero, as with a plan that only creates resources.
 */
function carbonPercentHasNoBaseline(threshold, diff, baseTotal) {
    return threshold.trim().endsWith('%') && diff > 0 && baseTotal <= 0;
}
/**
 * Returns why `budget-scope: stack` cannot evaluate a report's stack total, or
 * undefined when `totals.stack` is available.
 */
function stackTotalError(report) {
    const totals = (0,_totals_js__WEBPACK_IMPORTED_MODULE_6__/* .monthlyTotals */ .Pp)(report);
    if (totals.stack !== undefined) {
        return undefined;
    }
    const stack = report.stack;
    if (stack?.complete === true) {
        if (!stack.currency) {
            return 'budget-scope is "stack", but the stack total has mixed currencies and cannot be compared against the budget.';
        }
        const planCurrency = report.summary?.currency ?? report.currency ?? 'USD';
        if (stack.currency !== planCurrency && report.emptyPlan !== true) {
            return `budget-scope is "stack", but the stack total currency (${stack.currency}) differs from the plan currency (${planCurrency}).`;
        }
    }
    if (stack?.incompleteReason) {
        return `budget-scope is "stack", but the Pulumi stack total is unavailable: ${stack.incompleteReason}.`;
    }
    return 'budget-scope is "stack", but the Pulumi stack total is unavailable (stack state was not read).';
}
/**
 * Returns why `budget-scope: stack` cannot enforce any plugin budget, or
 * undefined when there are none or at least one is in the stack currency.
 */
function pluginStackCurrencyError(budgetCurrencies, stackCurrency) {
    if (budgetCurrencies.length === 0 || budgetCurrencies.includes(stackCurrency)) {
        return undefined;
    }
    const currencies = [...new Set(budgetCurrencies)].join(', ');
    return `budget-scope is "stack", but the stack total is in ${stackCurrency} and every plugin budget is in another currency (${currencies}).`;
}
/**
 * Evaluates `budget-amount` against the whole Pulumi stack total using
 * `buildBudgetStatus`. Never falls back to the plan total when the stack total
 * is missing, has mixed currencies, or uses a different currency than the budget.
 */
function checkStackBudget(config, report) {
    const missing = stackTotalError(report);
    if (missing) {
        return {
            passed: false,
            severity: 'exceeded',
            message: missing,
        };
    }
    const totals = (0,_totals_js__WEBPACK_IMPORTED_MODULE_6__/* .monthlyTotals */ .Pp)(report);
    const stackTotal = totals.stack;
    const currency = config.budgetCurrency || 'USD';
    if (totals.currency !== currency) {
        return {
            passed: false,
            severity: 'exceeded',
            message: `budget-scope is "stack", but the stack total is in ${totals.currency} and budget-currency is ${currency}.`,
        };
    }
    const period = config.budgetPeriod || 'monthly';
    const alerts = (0,_budget_alerts_js__WEBPACK_IMPORTED_MODULE_7__/* .parseBudgetAlerts */ .w_)(config.budgetAlerts, () => { });
    const status = (0,_budget_status_js__WEBPACK_IMPORTED_MODULE_8__/* .buildBudgetStatus */ .E)({ amount: config.budgetAmount, currency, period }, alerts, stackTotal);
    const triggered = status.alerts?.filter((alert) => alert.triggered) ?? [];
    if (triggered.length > 0) {
        const summary = triggered.map((alert) => `${alert.threshold}% (${alert.type})`).join(', ');
        return {
            passed: false,
            severity: 'exceeded',
            message: `${BudgetThresholdMessages.EXCEEDED}: stack total ${stackTotal.toFixed(2)} ${currency} triggered alert(s) ${summary} for budget ${config.budgetAmount} ${currency}`,
        };
    }
    return {
        passed: true,
        severity: 'none',
        message: BudgetThresholdMessages.PASS,
    };
}
/**
 * Check the plugin budgets `fail-on-budget-breach` compares when `budget-amount`
 * is unset. A budget breaches when any of its alerts triggered; the message
 * names each breached budget's source and amount.
 */
function checkPluginBudgets(statuses) {
    const breached = statuses.filter((status) => status.alerts?.some((alert) => alert.triggered));
    if (breached.length === 0) {
        return { passed: true, message: '' };
    }
    return {
        passed: false,
        message: `Budget exceeded: ${breached.map((status) => `${status.source} (${status.amount} ${status.currency})`).join(', ')}`,
    };
}


/***/ })

};

//# sourceMappingURL=617.index.js.map