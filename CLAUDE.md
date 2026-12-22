# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Build, Lint, and Test Commands

```bash
npm run build        # Build action into dist/ using ncc
npm run lint         # Lint TypeScript files with ESLint
npm run format       # Format with Prettier
npm test             # Run all tests with Jest
npm test -- __tests__/unit/analyze.test.ts  # Run single test file
npm test -- --testNamePattern="pattern"     # Run matching tests
npm test -- --coverage                      # With coverage report
```

## Project Overview

finfocus-action is a GitHub Action that integrates [finfocus](https://github.com/rshade/finfocus)
into CI/CD workflows. It posts cloud cost estimates and carbon footprint metrics to Pull Requests.

### Three Operational Modes

1. **Standard Mode** (default): Parses a Pulumi plan JSON, runs cost analysis via finfocus CLI, and
   posts a PR comment
2. **Analyzer Mode** (`analyzer-mode: true`): Sets up finfocus as a Pulumi policy analyzer for
   `pulumi preview` integration
3. **Push Mode** (`push-costs: true`): Runs `finfocus cost push` after a deploy or on a schedule,
   which writes the deployed stack's cost tags and annotation to Pulumi Cloud. No PR comment

## Architecture

The action is a TypeScript ES module project using the GitHub Actions toolkit. It's compiled with
`@vercel/ncc` into `dist/index.js` and runs as a composite action.

### Core Components (`src/`)

| File | Class | Responsibility |
|------|-------|----------------|
| `main.ts` | — | Entry point, config parsing, orchestration |
| `install.ts` | `Installer` | Downloads finfocus binary from GitHub releases, caches with `@actions/tool-cache`. Rejects any release before v0.5.0 (`MIN_FINFOCUS_VERSION`) before the cache lookup |
| `plugins.ts` | `PluginManager` | Installs finfocus plugins via CLI. Names are checked against `plugin list --available`; `kubernetes` and `scorer` are registry names |
| `plugin-specs.ts` | — | Parses registry and `github.com/owner/repo` plugin specifiers |
| `cost-push.ts` | — | Push mode: `validateCostPushInputs()` (before install), `runCostPush()` runs `cost push --output json` with `pulumi-project-dir` as the working directory and sets `cost-push-result` |
| `v04.ts` | — | `cost cluster`, `--no-scoring`, dismiss/snooze, `overview --state-only`, Supports() decline notes |
| `budget-status.ts` | — | `buildBudgetStatus()`: compares a budget limit with the projected cost and marks alert thresholds. Shared by `budget-amount` and plugin budgets |
| `vendor-budgets.ts` | — | Plugin budgets when `budget-amount` is unset: `vendorBudgetSkipReason()`, `parseVendorBudgets()` (overview `budgets`), `readVendorBudgetStatuses()`. Failures warn and never fail the job |
| `budget-alerts.ts` | — | `parseBudgetAlerts()` (default `[100% actual]`), used by `ConfigManager` and `calculateBudgetStatus`; the `forecasted` warning for finfocus before v0.5.11 |
| `config.ts` | `ConfigManager` | Merges the budget and scoring into `config.hujson` (`$FINFOCUS_HOME`, else `$PULUMI_HOME/finfocus`, else `~/.finfocus`) |
| `analyze.ts` | `Analyzer` | Runs `finfocus cost projected` (with `--pulumi-json`, `--terraform-plan`, or `--terraform-state`), `recommendations`, `actual`, `estimate`, `cost cluster`, and `overview --state-only`; calculates sustainability metrics and budget status |
| `comment.ts` | `Commenter` | Upserts PR comments with marker `<!-- finfocus-action-comment -->` |
| `projected-input.ts` | — | `resolveProjectedInput()`: the one place that picks the `cost projected` input (`--terraform-plan`, then `--terraform-state`, then `--pulumi-json`), used by `runAnalysis`, recommendations, and the budget gate. `validateProjectedInputs()` rejects Terraform plan input with `terraform-state`, `analyzer-mode`, or `state-only` before install |
| `display.ts` | — | Resource filters (`--filter`), comment grouping, min cost, display cap, change-only rows |
| `formatter.ts` | — | Formats markdown tables for cost, recommendations, sustainability, actual costs, budget status |
| `guardrails.ts` | — | Threshold checking for cost (`100USD`) and carbon (`10kg`, `10%`) guardrails; budget threshold checks via `--exit-on-threshold --exit-code 10` (action-owned code) |
| `types.ts` | — | All TypeScript interfaces (`ActionConfiguration`, `FinfocusReport`, `BudgetStatus`, etc.) |

### Data Flow

```text
main.ts
  └─> Installer.install()           # Download/cache finfocus binary
  └─> PluginManager.installPlugins() # Optional plugin installation
  └─> ConfigManager.writeConfig()   # Optional: merge cost.budgets.global into config.hujson
  └─> ConfigManager.writeScoringConfig() # Optional: scoring.plugin scorer in config.hujson
  └─> [Analyzer Mode Branch]
  │     └─> Analyzer.setupAnalyzerMode()  # Creates policy pack, sets PULUMI_POLICY_PACK
  └─> [Push Mode Branch]
  │     └─> runCostPush()                 # finfocus cost push; no plan, no comment
  └─> [Standard Mode Branch]
        └─> Analyzer.runStateOnly()       # optional: finfocus overview --state-only
        └─> Analyzer.runAnalysis()        # finfocus cost projected (skipped when state-only and no plan)
        └─> Analyzer.calculateSustainabilityMetrics()
        └─> Analyzer.runCluster()         # optional: finfocus cost cluster (kubernetes plugin)
        └─> Analyzer.applyRecommendationLifecycle() # optional dismiss/snooze
        └─> Analyzer.runRecommendations() # finfocus cost recommendations (--no-scoring unless scoring is enabled)
        └─> Analyzer.runEstimate()        # finfocus cost estimate (opt-in via estimate-spec)
        └─> Analyzer.runActualCosts()     # finfocus cost actual
        └─> Analyzer.calculateBudgetStatus() # Local budget math (no CLI call)
        └─> Analyzer.extractBudgetStatus() # Optional: extract budget info from output
        └─> Commenter.upsertComment()     # GitHub API (includes budget status)
        └─> checkBudgetThreshold()  # Guardrails (runs cost projected with --exit-on-threshold --exit-code 10, JSON fallback for older)
```

### Key Interfaces (types.ts)

- `ActionConfiguration`: All action inputs parsed from `core.getInput()`, including budget options
- `FinfocusReport`: Cost analysis output with `summary`, `resources`, `diff`
- `RecommendationsReport`: Cost optimization suggestions
- `ActualCostReport`: Historical cost data
- `SustainabilityReport`: Carbon footprint metrics (kgCO2e)
- `BudgetConfiguration`: Budget settings with amount, currency, period, and alerts
- `BudgetStatus`: Current budget status with spent, remaining, percent used, and triggered alerts
- `BudgetAlert`: Individual budget alert with threshold and type
- `BudgetExitCode`: Enum for threshold check exit codes (0=pass, 10=threshold breached; 10 is
  action-owned via `--exit-code`, finfocus v0.4.0 reserves 1=internal_error and 2=validation_error)
- `BudgetThresholdResult`: Result of budget threshold check with severity and message
- `EstimateSpec`/`EstimateReport`: What-if single-resource estimate input and output
  (`finfocus cost estimate`, v0.4.0; plan-based `--modify` not exposed)

## Code Conventions

### Imports

- ES module imports with `.js` extensions (NodeNext resolution)
- Namespace imports for external packages: `import * as core from '@actions/core'`
- Named imports for local: `import { Analyzer } from './analyze.js'`

### Naming

- Classes: `PascalCase` (Analyzer, Commenter)
- Interfaces: `PascalCase` with `I` prefix (IAnalyzer, ICommenter)
- Files: kebab-case (analyze.ts, comment.ts)

### Error Handling

- Use `try-catch` for async operations
- Check `error instanceof Error` before accessing properties
- Use `core.setFailed()` for fatal errors, `core.warning()` for non-fatal

### Testing

- Jest with esbuild-jest transform
- Unit tests: `__tests__/unit/*.test.ts`
- Integration tests: `__tests__/integration/*.test.ts`
- Mock external deps with `jest.mock()`, reset with `jest.clearAllMocks()` in `beforeEach()`

## Important Notes

- The `dist/` folder is committed and must be rebuilt with `npm ci` and `npm run build` in that worktree before committing changes. Use the `@vercel/ncc` version in the lockfile (0.45.0). A stale `node_modules` (for example 0.38.4), or a symlink to another checkout's `node_modules`, changes webpack module ids including the async chunk number and fails the Check dist workflow. ncc leaves old chunks in place, so do not delete them unless a following rebuild diff is empty.
- ESLint 10 recommended rules include `preserve-caught-error` and `no-useless-assignment`. A `new Error` thrown inside `catch` must pass `{ cause }`. Do not take `typescript` 7: that npm package is the native compiler and does not export the JS API that ncc and typescript-eslint use. `typescript-eslint` 8.71 requires `typescript` `<6.1.0`.
- The finfocus contract job must pass `GITHUB_TOKEN` into `scripts/contract.sh`. `plugin install` reads that variable. `GH_TOKEN` is only for the `gh` CLI download step. Without `GITHUB_TOKEN`, the unauthenticated rate limit fails the v0.4.0 aws-public install and the budget breach check exits 0. The same job runs `dist/index.js` against that release. `FINFOCUS_COMMENT_PATH` writes the PR comment body and skips the GitHub API. `total-monthly-cost` must be greater than zero. finfocus v0.4.0 `plugin install` writes plugins under `$HOME/.finfocus` and ignores `FINFOCUS_HOME`, so the action run in the contract uses `HOME` only. A separate `FINFOCUS_HOME` prices the v0.4.0 plan at $0.
- `scripts/contract.sh` runs some `finfocus` commands, including `plugin install`, in the caller's
  `HOME`. Run it locally with a throwaway `HOME`, one per parallel run: otherwise it installs
  plugins into the real `~/.finfocus`, and a budget in that config fails the guardrail check. A
  check that simulates a non-PR event must clear `GITHUB_EVENT_PATH`, because CI's file holds the
  pull request payload.
- Renovate PRs need no review: `main` requires a PR with 0 approvals, and `renovate.json` sets
  `automerge` with `platformAutomerge: false`, so Renovate merges only after every check on the
  branch is green, `check-dist` included. No status check is required in branch protection,
  because `check-dist` skips markdown-only PRs and would strand them. A bump to a bundled runtime
  dependency changes `dist/` and fails `check-dist`, so it stays open until someone rebuilds
  `dist/` on that branch. Two limits apply on top. `minimumReleaseAge` is 3 days, so a new
  version waits before Renovate opens a PR, which gives a hijacked npm release time to be pulled.
  Major GitHub Actions updates never automerge: no PR check runs `release-please-action` or the
  `upload-artifact` step in `action.yml` (#101 and #135 were such bumps).
- `CONTEXT.md` holds the project boundaries. Its "Arithmetic vs. Cost Logic"
  table is the test for new features: arithmetic on numbers finfocus reported
  is allowed, prices or emission factors are not. `ROADMAP.md` is kept in sync
  with `/roadmap sync`.
- PR comments use a marker (`<!-- finfocus-action-comment -->`) for upsert behavior
- Sustainability metrics are calculated from resource-level `sustainability.carbon_footprint` data
  in the finfocus report
- The analyzer mode creates a Pulumi policy pack at `~/.finfocus/analyzer/` with a binary named `pulumi-analyzer-policy-finfocus`
  (Pulumi before 3.270) and, for finfocus v0.5.4+, a copy named `pulumi-language-finfocus` (the
  language host Pulumi 3.270+ launches). finfocus before v0.5.4 fails when launched under that name,
  even on Pulumi 3.268, so the entry is version-gated in `policyPackEntries()`
- Plugin budgets (issue #187): with no `budget-amount`, the action runs `finfocus overview
  --pulumi-json <plan> --output json` and reads its `budgets` array. Probed on the released
  v0.5.12 binary (2026-12-06): exit 0 with no Pulumi login and no `pulumi` on PATH (it prints a
  "Stack state unavailable" warning); `budgets` is omitted when there are none; `budgetDisplay`
  is always present. The config fallback returns `provider: "config"`, which is how the comment
  labels the source (`from config`). Only `overview` fetches plugin budgets: `cost projected
  --exit-on-threshold` reads `cost.budgets` from config alone. So the plugin breach gate is an
  action-side comparison of the projected monthly total with each plugin limit, using the
  `budget-alerts` thresholds. Plugin `currentSpend` is actual spend and is not used for the gate.
- Budget tracking is opt-in: ConfigManager only runs when `budget-amount` is provided
- Budget configuration is merged as `cost.budgets.global` into `config.hujson` (the file finfocus
  v0.4 and v0.5 read). `$FINFOCUS_HOME` wins, then `$PULUMI_HOME/finfocus`, then `~/.finfocus`. A
  top-level `budget:` key is ignored. `config.yaml` is ignored once `config.hujson` exists, which
  `plugin install` creates, so writing only the yaml file never arms `--exit-on-threshold`. An
  existing `config.hujson` is parsed as HuJSON (comments and trailing commas) and other keys,
  including `installed_plugins`, are preserved. Scoring is the same file: `scoring.enabled`
  and `scoring.plugin`. `fail-on-cost-increase` compares the projected diff locally
  (`100USD` fails a +137 diff and passes a +50 diff). `fail-on-budget-breach` is the
  only input that runs `--exit-on-threshold --exit-code 10`. Every `budget-alerts` entry is a
  fail condition for that gate, so the default is one `100% actual` alert. finfocus compares
  the projected monthly cost with every alert; before v0.5.11 it extrapolated `forecasted`
  alerts from the day of the month (rshade/finfocus#2271), so the action warns about that
  combination on older releases. On exit 10 the action logs the finfocus `BUDGET STATUS` block.
  The comment's alert lines are the action's own comparison of the projected cost with each
  threshold, whatever the type.
- finfocus v0.4.0 has no `budget status` command; budget health and scoped-budget features were
  removed. Budget enforcement works via `--exit-on-threshold --exit-code 10` (action-owned)
- Budget status extraction returns undefined when using `--output json` (forward compatible for
  future finfocus CLI support)
- **JSON format compatibility**: finfocus v0.2.4+ wraps JSON output in a `"finfocus"` key. The
  action handles both wrapped and unwrapped formats for backward compatibility (see
  `src/analyze.ts:131`)
- **Exit code support**: for budget thresholds the action runs `finfocus cost projected
  <input> --exit-on-threshold --exit-code 10`, with the input from `resolveProjectedInput()`. Exit 10 is action-owned; finfocus v0.4.0
  exits 1 (`internal_error`) or 2 (`validation_error`) on failures, and the action surfaces the
  error envelope `message` for those. `src/main.ts` always takes the exit-code path.
  `supportsExitCodes()` has no callers. `Installer.install` enforces the v0.5.0 floor on the
  resolved tag, so `latest` and pinned versions are both covered. Features newer than v0.5.0
  check the installed binary's `finfocus --version` through `getFinfocusVersion()` and
  `isAtLeastVersion()`: analyzer mode's `pulumi-language-finfocus` entry (v0.5.4,
  `supportsLanguageHost`) and the forecasted-alert warning (v0.5.11). Inputs that need a newer
  finfocus are rows in `INPUT_MIN_VERSIONS` in `install.ts` (`terraform-plan-json` v0.5.4,
  `push-costs` v0.5.12); `main.ts` checks `versionedInputsInUse()` right after install.
- **finfocus v0.5.12** is the latest stable GitHub release (published 2026-12-02 UTC). v0.5.x
  shipped roughly weekly from v0.5.0 (2026-10-19), so re-check `gh release list --repo
  rshade/finfocus` instead of trusting this line. v0.4.3 was the release checked for issue #89.
  The action needs v0.5.0 or later. `scripts/contract.sh` passes against v0.5.0 and v0.5.12,
  including check 17, a second action run with `enable-jev-scoring`, `scorer`, and no key. The
  contract matrix is `v0.5.0` and `latest`. Against v0.4.x the action now fails at install by
  design. Run it locally with `TMPDIR` on a real disk: each action run installs aws-public into
  its own HOME. v0.5.0 renamed
  the `jev` scoring plugin to `scorer` and replaced `TYPESAFE_API_KEY` with `SCORER_API_KEY`.
  Do not verify flags against the sibling finfocus checkout
  when that tree is a dirty feature branch. v0.4.3 `cost projected` JSON adds `diff` and
  `errors` under `.finfocus`. v0.5.1 adds `diff` and `profile` there. Those keys are additive.
  `--state-only` exists on `finfocus overview` only.
  It is not a `cost projected` flag. `cost cluster --group-by` accepts `namespace`,
  `controller`, `pod`, `node`, `pulumi-stack`, and `label:<key>`.
- Scoring is opt-in. When `enable-jev-scoring` is false, `cost recommendations` runs
  with `--no-scoring`. When it is true, the action writes `scoring.enabled: true` and
  `scoring.plugin: scorer` and omits `--no-scoring`. finfocus matches `scoring.plugin` against
  the name the plugin reports, with no alias. The action never configures the deprecated `jev`
  plugin; it warns when `install-plugins` lists `jev`. Environment warnings in
  `src/scoring.ts` cover `SCORER_API_KEY`, a `TYPESAFE_API_KEY` that should be renamed, and
  `SCORER_CLEF_ACCOUNT_ID` for `SCORER_BACKEND=clef`. An existing scoring section is never
  rewritten. If it names `jev` (a runner that kept it from an older run), the warning names
  that stale section. Keys stay environment variables; the action only checks that they are
  set. When the
  CLI scores nothing, its `scoring.warnings` become workflow annotations. Scores do not
  dismiss recommendations.
- Dismissals: the action does not pass `--include-dismissed` unless asked, and it drops
  recommendations with status `Dismissed` or `Snoozed`. `dismiss-recommendations` and
  `snooze-recommendations` run `cost recommendations dismiss|snooze --force` first.
- Terraform plan input (`terraform-plan-json`) is the JSON of `terraform show -json tfplan`
  (OpenTofu's `tofu show -json` has the same shape), priced with `cost projected
  --terraform-plan`. It needs finfocus v0.5.4: the flag exists from v0.5.2, but v0.5.2 and
  v0.5.3 print text, not JSON, for a plan with no changes. A Terraform plan passed as
  `pulumi-plan-json` prices at a silent $0, and so does `terraform show -json` state output
  (`values`, no `planned_values`) given as `terraform-plan-json`.
  `projectedInputDocumentError()` rejects both before finfocus runs. A no-change plan
  prices at $0, so the budget gate on a Terraform plan only sees what the plan adds. Each resource carries a finfocus `operation`
  (`create`, `update`, `delete`, `replace`, `same`); the comment's change column and
  `show-only-changes` use it. `cost actual` has no `--terraform-plan` and is skipped with a
  warning; dismiss and snooze run without a plan flag. Tag grouping falls back to `resource`.
  Fixtures from Terraform 1.16.1 and finfocus v0.5.11 are in
  `__tests__/fixtures/finfocus-v0.5.11/`. `main.ts` keeps only the wiring: the input
  decisions are pure functions in `projected-input.ts` (`prepareProjectedInput`,
  `dismissalPlanPath`, `actualCostsSkipReason`) and `display.ts`
  (`annotateReportForComment`), because no test imports `main.ts`.
- `finfocus cost push` (v0.5.12) prints its JSON result unwrapped (no `finfocus` key); each
  outcome is `written`, `removed`, `already_absent`, `skipped` (dry run) or `failed`, and a
  failed write exits 1 with the JSON still on stdout. It finds the Pulumi project in its working
  directory and ignores the global `--project-dir`, so `runCostPush` sets the process `cwd`.
  Without `--stack` it runs `pulumi stack ls`, so the contract passes `pulumi-stack` and needs no
  pulumi CLI; with no login it exits 2 (`not_logged_in`). `scripts/contract.sh` unsets
  `PULUMI_ACCESS_TOKEN` and `PULUMI_BACKEND_URL` for every action run.
  A real push needs the `pulumi` CLI on `PATH` even with `--stack`: finfocus
  reads deployed state through `pulumi stack export` (a v0.5.12 dry run with
  no `pulumi` fails `pulumi CLI not found in PATH`). The contract never gets
  that far because it stops at `not_logged_in`. A bare `--stack dev` with a
  valid token also exits 2 `not_logged_in` when no `pulumi` command has
  written `credentials.json` (an install-only `pulumi/actions` step); finfocus
  then has no organization. Use `org/project/stack` by default. A prior
  `pulumi up` in the job makes a bare name work only when the recorded login
  names an organization. finfocus reads the stack version before pricing and
  again before its first write, not between the tag and annotation writes.
  `docs/scheduled-cost-push.md` is the scheduled-push guide.
- Supports() decline reasons are the `notes` text `(declined by <plugin>: <reason>)` on a
  resource. They are not the report `errors` array.
- Resource filters are finfocus `--filter` expressions (`type=ec2` is a case-insensitive
  substring, `tag:env=prod` matches plan tags). They are passed to `cost projected`, `cost
  actual`, and the budget threshold check. `*` is not a wildcard. Comment `group-by`
  (`resource`, `type`, `provider`, `service`, `tag:<key>`) is action-side. `cost projected`
  has no `--group-by`. `min-cost-threshold`, `max-resources-displayed`, `sort-by`, and
  `show-only-changes` change the comment only. The projected monthly total stays the CLI total.
- `output-format: ndjson` with `generate-artifact: true` writes one JSON resource per
  line. The comment cap is `max-resources-displayed`. When that cap hides rows and an
  artifact is generated, the comment names the artifact. `include-forecast` projects the
  current monthly total. With no historical series the growth rate is 0, so linear,
  exponential, and average all hold that total.

## Active Technologies

- TypeScript 5.9+ (ES2022 target, NodeNext module resolution) + @actions/core ^2.0.2, @actions/exec
  ^2.0.0, @actions/github ^7.0.0, @actions/tool-cache ^3.0.0 (001-budget-health-suite)
- N/A (stateless action) (001-budget-health-suite)
- N/A (stateless action - config written to ~/.finfocus/config.yaml) (001-scoped-budgets)
- GitHub Actions YAML + Bash + googleapis/release-please-action@v4, actions/checkout@v6,
  actions/setup-node@v6 (001-fix-release-dist)

- TypeScript 5.9+ (ES modules) + @actions/core, @actions/exec (for running finfocus CLI)

## Recent Changes

- 001-budget-health-suite: Implemented comprehensive budget health suite integration for finfocus v0.2.5+:
  - Added `BudgetHealthStatus` type, `BudgetHealthReport` and `FinfocusBudgetStatusResponse` interfaces
  - Added `runBudgetStatus()` method to Analyzer with fallback for older versions
  - Added `formatBudgetHealthSection()` to formatter with visual health indicators (🟢/🟡/🔴/⛔)
  - Added `checkBudgetHealthThreshold()` to guardrails for fail-on-budget-health
  - New action inputs: budget-alert-threshold, fail-on-budget-health, show-budget-forecast
  - New action outputs: budget-health-score, budget-forecast, budget-runway-days, budget-status
  - TUI box display with progress bar and runway information

- 001-guardrails-exit-codes: Implemented budget threshold checking with finfocus exit codes
  (v0.2.5+). Added `BudgetExitCode` enum, `BudgetThresholdResult` interface,
  `checkBudgetThreshold()` orchestrator, and backward-compatible JSON fallback for older versions.

- 001-scoped-budgets: Implemented scoped budget support for finfocus v0.2.6+:
  - Added `BudgetScopeType`, `BudgetScope`, `ScopedBudgetStatus`, `ScopedBudgetAlert`,
    `ScopedBudgetReport`, `ScopedBudgetFailure`, `FinfocusScopedBudgetResponse`,
    `FinfocusScopeEntry` types
  - Added `parseBudgetScopes()` function in config.ts for YAML multiline input parsing
  - Extended `generateYaml()` to include `budget.scopes` section
  - Added `runScopedBudgetStatus()` and `parseScopedBudgetResponse()` to Analyzer
  - Added `formatScopedBudgetSection()` and `getScopeStatusIcon()` to formatter
  - Added `checkScopedBudgetBreach()` to guardrails for fail-on-budget-scope-breach
  - New action inputs: budget-scopes, fail-on-budget-scope-breach
  - New action output: budget-scopes-status
  - Version check fails action if scopes configured but CLI < v0.2.6
  - Soft limit warning at >20 scopes
