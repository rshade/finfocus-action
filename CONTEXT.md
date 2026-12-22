# finfocus-action Context & Boundaries

<!-- markdownlint-configure-file { "MD013": { "tables": false } } -->

## Core Architectural Identity

**finfocus-action** is a **GitHub Actions integration layer** that brings cloud
cost and sustainability insights into pull request workflows. It orchestrates
the [finfocus CLI](https://github.com/rshade/finfocus) to analyze Pulumi plans
(and, through finfocus, Pulumi or Terraform state) and surfaces cost estimates,
recommendations, budget status, and environmental impact metrics in PR
comments, step outputs, and report artifacts.

**Key Principle**: This action is a **thin orchestration wrapper**—it handles
GitHub integration (PR comments, guardrails, workflow outputs) while delegating
all cost analysis, pricing logic, and domain expertise to the finfocus CLI.

## Technical Boundaries ("Hard No's")

### What This Action Does NOT Do

| Boundary | Rationale |
| --- | --- |
| ❌ **Does NOT call cloud provider APIs directly** | Delegates to finfocus CLI; avoids credential management complexity |
| ❌ **Does NOT implement cost calculation logic** | finfocus CLI owns all pricing models; action only does arithmetic on finfocus numbers (see below) |
| ❌ **Does NOT manage infrastructure** | Purely analytical; reads plans but never creates/modifies/deletes resources |
| ❌ **Does NOT persist state between runs** | No databases or storage; runner-local files only (see exceptions below) |
| ❌ **Does NOT run Pulumi, Terraform, or OpenTofu commands** | Expects a pre-generated plan JSON (`pulumi preview --json`, `terraform show -json`, `tofu show -json`) or state file from upstream workflow steps; analyzer mode only exports `PULUMI_POLICY_PACK` |
| ❌ **Does NOT enforce its own budgets** | finfocus decides a `budget-amount` breach on the plan total via `--exit-on-threshold`. For plugin budgets and `budget-scope: stack`, which that flag does not cover, the action compares finfocus totals with the limit |
| ❌ **Does NOT calculate carbon footprint** | Reads `carbon_footprint` from finfocus; sums, normalizes units, displays equivalents |
| ❌ **Does NOT approve/reject PRs** | Posts comments; guardrails fail the workflow if thresholds are exceeded |
| ❌ **Does NOT query billing APIs** | finfocus plugins handle cloud billing authentication |
| ❌ **Does NOT provide custom pricing engines** | Extensibility via finfocus plugins, not action code |

### Arithmetic vs. Cost Logic

The "no cost calculation" boundary is about **where numbers come from**, not
whether the action may add them up. Every number the action works with must
originate in finfocus output or in a user input.

| ✅ Allowed (arithmetic on finfocus output) | ❌ Not allowed (cost logic) |
| --- | --- |
| Summing per-resource carbon and normalizing `g`/`kg`/`t` units | Emission factors or grid-intensity models |
| Ratios such as carbon intensity or budget percent used | Unit prices, rate tables, or SKU lookups |
| Comparing a finfocus diff against a user threshold (`fail-on-cost-increase`) | Pricing a resource finfocus left unpriced |
| Grouping, sorting, filtering, and capping comment rows | Replacing the finfocus projected total with a recomputed one |
| Holding the current total when `finfocus cost forecast` fails (`include-forecast`) | Inventing history to derive a growth rate |

The projected monthly total shown and exported is always the CLI total, even
when `min-cost-threshold`, `max-resources-displayed`, or `show-only-changes`
hide rows from the comment.

### What This Action DOES

- **Install & Cache**: Downloads the finfocus binary from GitHub releases and
  caches it with `@actions/tool-cache`; installs registry or
  `github.com/owner/repo` plugins through `finfocus plugin install`
- **Configure**: Merges `cost.budgets.global` and `scoring` keys into
  finfocus `config.hujson` (`$FINFOCUS_HOME`, else `$PULUMI_HOME/finfocus`,
  else `~/.finfocus`), preserving every other key, including
  `installed_plugins`
- **Orchestrate**: Invokes `finfocus cost projected`, `cost recommendations`
  (plus `dismiss`/`snooze`), `cost actual`, `cost anomalies` (plus optional
  `cost history collect-daily` against a fresh run-scoped
  `FINFOCUS_HISTORY_DIR`), `cost forecast`, `cost estimate`, `cost cluster`,
  `cost push`, and `overview` (`--state-only`, or a plan for plugin budgets)
- **Format**: Generates markdown tables, TUI-style budget boxes, progress bars,
  and plugin decline notes
- **Comment**: Upserts PR comments with cost analysis (via GitHub API)
- **Drift Report**: On non-PR events with `drift-report: true`, writes the
  cost drift report to `$GITHUB_STEP_SUMMARY` and upserts one open tracking
  issue identified by a hidden marker (via GitHub API, `issues: write`)
- **Guard**: Fails the workflow when `fail-on-cost-increase`,
  `fail-on-budget-breach`, or `fail-on-carbon-increase` is exceeded, unless
  `bypass-label` was applied by a person with enough access. It removes that
  label when a gate fails after a push or reopen
- **Export**: Sets step outputs and, with `generate-artifact`, writes a JSON or
  NDJSON report that the composite step uploads with `actions/upload-artifact`

## Data Source of Truth

**Upstream (Inputs)**:

- **Pulumi Plan JSON**: Generated by upstream workflow (`pulumi preview --json`)
- **Terraform or OpenTofu Plan JSON**: Optional instead of the Pulumi plan,
  from `terraform show -json tfplan` or `tofu show -json tfplan`, priced with
  `--terraform-plan`
- **Pulumi or Terraform State**: Optional, for `cost actual`, state-only
  overview, or `--terraform-state` projections
- **Estimate Spec**: Optional single-resource what-if input for `cost estimate`
- **Kubeconfig**: Optional, read by the finfocus kubernetes plugin for
  `cost cluster`
- **Action Inputs**: Configuration from workflow YAML (thresholds, features,
  plugins)

**Authoritative Data Sources (via finfocus)**:

- **Cloud Pricing**: finfocus plugins (aws-public, azure-public, etc.)
- **Billing Data**: Cloud provider APIs (via finfocus plugin credentials)
- **Carbon Intensity**: Sustainability metrics from finfocus resource analysis
- **Recommendation Scores**: The scorer plugin, when enabled

**Outputs**:

- **PR Comments**: Markdown-formatted cost analysis in GitHub
- **Action Outputs**: Structured data for downstream jobs (cost, savings,
  carbon, budget, cluster, forecast)
- **Report Artifact**: JSON or NDJSON report, uploaded by the composite step
- **Workflow Failure**: `core.setFailed` when a guardrail is exceeded
- **Pulumi Cloud Stack Tags** (push mode only): finfocus `cost push` writes
  the deployed stack's cost tags and `finfocus-cost` annotation. finfocus
  makes the write with the workflow's `PULUMI_ACCESS_TOKEN`; the action only
  runs the command and reports each outcome

## Interaction Model

### Inbound Interfaces

```text
GitHub Workflow (YAML)
  └─> finfocus-action (this project)
       ├─ Inputs: plan.json path, state paths, thresholds, features
       └─ Environment: GITHUB_TOKEN, plugin credentials, SCORER_API_KEY
```

### Outbound Interfaces

```text
finfocus-action
  ├─> finfocus CLI (local subprocess)
  │    ├─ Commands: cost projected | recommendations | actual | anomalies
  │    │            | history collect-daily | forecast | estimate | cluster
  │    │            | push, overview, plugin install | list
  │    └─ Plugins: aws-public, azure-public, kubernetes, scorer, vantage, opencost
  │
  ├─> GitHub Releases API (`github-token`, retried without it on 401)
  │    └─ Resolve finfocus-version: latest
  │
  ├─> GitHub API (via @actions/github)
  │    ├─ Read: PR number, existing comments, labels, label events,
  │    │        collaborator permission, open drift report issues
  │    └─ Write: Create/update PR comments, remove a stale bypass label,
  │             drift report tracking issue/label (`issues: write`)
  │
  └─> GitHub Actions Runtime (via @actions/core)
       ├─ Inputs: Read workflow configuration
       ├─ Outputs: Export cost metrics for downstream
       ├─ Artifacts: Composite step runs actions/upload-artifact
       └─ Failures: Set exit code for guardrails
```

### Three Operational Modes

**Standard Mode (default)**:

```text
Install finfocus → Run cost analysis → Post PR comment (or drift report) → Check guardrails
```

With `drift-report: true` on non-PR events (`schedule`, `push`,
`workflow_dispatch`), standard mode uses the same analysis flow with a step
summary and tracking-issue sink instead of a PR comment. It is not a separate
CLI mode, and the previous tracking issue body is never read back as state.

**Analyzer Mode** (`analyzer-mode: true`):

```text
Install finfocus → Setup Pulumi policy pack → Skip PR comment
```

Analyzer mode integrates finfocus as a Pulumi policy analyzer, running during
`pulumi preview` instead of as a separate step. The action writes the policy
pack and exports `PULUMI_POLICY_PACK`; the user's own `pulumi preview` runs it.

**Push Mode** (`push-costs: true`):

```text
Install finfocus → finfocus cost push (deployed Pulumi Cloud stack) → Skip PR comment
```

Push mode is for post-deploy and scheduled workflows. It is the one mode that
changes something outside the runner: finfocus writes stack tags and an
annotation to Pulumi Cloud. That stays within the boundaries because finfocus
owns the pricing and the write, the action holds no credentials of its own,
and it keeps no state between runs. `push-dry-run` makes it read-only.

## Verification: Does a Feature Violate Boundaries?

Use this checklist to evaluate new feature proposals:

### ✅ Within Boundaries

- ✅ Adds new PR comment formatting options (still just displaying data)
- ✅ Integrates new finfocus CLI command (delegates logic to CLI), including
  one that writes to a system finfocus supports, such as `cost push` to
  Pulumi Cloud, when the user opts in
- ✅ Adds GitHub Actions output for downstream consumption (within GH
  integration)
- ✅ Installs new finfocus plugin (plugin owns logic, action orchestrates)
- ✅ Writes config file for finfocus to read (config delegation pattern)
- ✅ Reads PR labels or collaborator permissions to decide whether a guardrail
  fails the job (GitHub integration; re-checked every run; the only write is
  removing a bypass label that no longer applies)
- ✅ Aggregates or compares numbers finfocus already reported (see Arithmetic
  vs. Cost Logic)

### 🚫 Violates Boundaries - Consider Alternatives

| Proposed Feature | Violation | Alternative |
| --- | --- | --- |
| "Calculate custom pricing rules in TypeScript" | ❌ Implements cost logic in action | ✅ Create finfocus plugin |
| "Price unpriced resources with a fallback rate table" | ❌ Implements cost logic in action | ✅ Report `unpriced-resource-count`; add pricing to a plugin |
| "Query AWS Cost Explorer directly" | ❌ Calls cloud APIs | ✅ Use finfocus plugin with credentials |
| "Store historical cost data in S3" | ❌ Persists state | ✅ Downstream workflow job stores artifacts |
| "Run `pulumi preview` automatically" | ❌ Manages infrastructure | ✅ Document upstream workflow step |
| "Approve PRs based on cost thresholds" | ❌ PR decision logic | ✅ Use branch protection + required checks |
| "Implement FOCUS export format" | ❌ Cost data transformation | ✅ Add to finfocus CLI, action passes through |

## Extension Model

Extensibility **should** happen through:

1. **finfocus Plugins** - Add new cost sources, pricing models,
   recommendations
2. **Action Inputs** - Configure existing features without code changes
3. **Formatter Functions** - Customize PR comment appearance (stay in
   formatter.ts and display.ts)
4. **Workflow Composition** - Chain actions for advanced pipelines

Extensibility **should NOT** require:

- Forking finfocus-action to add cost calculation logic
- Modifying analyze.ts to add pricing intelligence
- Implementing cloud provider SDKs in the action codebase

## Differentiation

- **Pulumi-First**: First-class Pulumi support, with Terraform and OpenTofu
  plans and state priced through the same comment and budget gate
- **Analyzer Mode**: Integrates as Pulumi policy pack for inline enforcement
- **Sustainability**: Carbon footprint + environmental equivalents
- **Budget Tracking**: Budget status and threshold alerts in the PR comment
- **Actual Costs**: Compare projected vs real spending via state/billing APIs
- **Plugin Ecosystem**: Extensible via finfocus plugins (not hardcoded
  providers)

## Architectural Rationale

### Why Separate CLI from Action?

**Benefits**:

- **Local Development**: Developers can run finfocus CLI locally before pushing
- **Testing**: CLI logic testable independently of GitHub Actions runtime
- **Reusability**: CLI works in GitLab CI, CircleCI, local scripts
- **Release Cadence**: CLI and action can version independently
- **Focused Codebase**: Action stays small (orchestration) vs CLI (domain
  logic)

**Trade-offs**:

- Requires binary download step (mitigated by caching)
- Two release streams to coordinate. The contract job in
  `.github/workflows/test.yml` runs `scripts/contract.sh` and the built action
  against real finfocus releases to catch CLI drift

### Why No State Persistence?

**Philosophy**: GitHub Actions workflows are ephemeral. State should live in
durable systems:

- **Historical Data**: Store in S3, BigQuery, or FinOps platforms (via
  downstream jobs)
- **Budget Tracking**: Write finfocus config each run, let the CLI enforce
- **Trend Analysis**: Fetch via `cost actual` from billing APIs (no local DB)

**Exceptions** (runner-local, not semantic state):

- Tool caching (`@actions/tool-cache`) for performance
- finfocus `config.hujson` and plugins under the finfocus home, plus the
  analyzer policy pack. On GitHub-hosted runners these vanish with the job; on
  self-hosted runners they survive between jobs, so the action must never rely
  on a value left by an earlier run

## Version Compatibility

| finfocus-action | finfocus CLI | Key Compatibility Notes |
| --- | --- | --- |
| v1.x | v0.1.3+ | Sustainability metrics, recommendations, actual costs |
| v2.x | v0.4.0+ (contract-tested on v0.4.0, v0.4.3, v0.5.1) | estimate, cluster, scoring, dismissals, Terraform state, state-only overview, `config.hujson` budgets |
| v3.x | v0.5.0+ (contract-tested on v0.5.0 and latest) | Older finfocus releases fail the install step; scoring uses only the scorer plugin; `budget-scope: stack` needs v0.5.3+, `terraform-plan-json` v0.5.4+, and `push-costs` v0.5.12+, and each fails with a version message on older releases; anomalies (v0.5.4+) and the carbon gate (v0.5.16+) are skipped with a warning |

finfocus v0.4.0 removed `budget status`, so budget health and scoped budgets
are no longer available. When finfocus CLI adds breaking changes, the action
should gracefully degrade or version-gate features.

## Summary

**finfocus-action is the GitHub Actions voice for finfocus CLI**. It translates
workflow inputs into CLI invocations, formats outputs into PR comments, and
enforces guardrails—but never reimplements cost analysis logic. New cost
intelligence belongs in finfocus CLI (or its plugins); new GitHub integrations
belong here.
