# finfocus-action

![FinFocus](assets/finfocus-logo-horizontal-light.svg#gh-light-mode-only)
![FinFocus](assets/finfocus-logo-horizontal-dark.svg#gh-dark-mode-only)

[![Test](https://github.com/rshade/finfocus-action/actions/workflows/test.yml/badge.svg)](https://github.com/rshade/finfocus-action/actions/workflows/test.yml)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)

GitHub Action for integrating **[finfocus](https://finfocus.dev/)** into CI/CD
workflows. It empowers developers to visualize, track, and enforce cloud cost estimates directly
within their Pull Requests. See the
[CI/CD integration guide](https://finfocus.dev/docs/deployment/cicd-integration/) on finfocus.dev
for setup and examples.

- 💰 **PR Cost Visibility**: Posts a sticky comment with cost estimates directly on your Pull Requests.
- 🌱 **Sustainability Impact**: Visualize the carbon footprint (CO2e) of your infrastructure changes.
- 🛡️ **Cost & Carbon Guardrails**: Automatically fail CI pipelines if cloud cost or carbon footprint
  increases exceed your defined thresholds.
- 🔍 **Pulumi Analyzer Mode**: Integrate deeply with the Pulumi engine for policy enforcement during
  `preview`.
- 🧱 **Terraform and OpenTofu**: Price a saved plan or a state file with the same comment and gates.
- 📅 **Scheduled Reports**: Track drift in one GitHub issue, or push deployed costs to Pulumi Cloud.
- 🔌 **Plugin Support**: Support for various cloud providers and cost estimation plugins.

## Usage

### Standard Configuration (PR Commenter)

This mode runs after you've generated a Pulumi plan JSON. It parses the plan, calculates costs, and
posts a comment to the PR. The job needs `pull-requests: write` to post it.

```yaml
- name: Generate Plan JSON
  run: pulumi preview --json > plan.json
  env:
    PULUMI_ACCESS_TOKEN: ${{ secrets.PULUMI_ACCESS_TOKEN }}

- uses: rshade/finfocus-action@v3
  with:
    pulumi-plan-json: plan.json
    github-token: ${{ secrets.GITHUB_TOKEN }}
    include-sustainability: true # Enable carbon footprint metrics
    fail-on-cost-increase: '100USD' # Fail if cost increase > $100
    fail-on-carbon-increase: '10kg' # Fail if carbon increase > 10kg
    install-plugins: aws-public
```

[Other Inputs](#other-inputs) lists the inputs that the sections below don't cover in a table.

### Configuration with Actual Costs

To display actual (historical) cloud costs alongside your estimates, or to enable sustainability
metrics, configure the following inputs.

| Input | Description | Required | Default |
| :--- | :--- | :--- | :--- |
| `include-actual-costs` | Include actual/historical costs in PR comment (`true`/`false`). | No | `false` |
| `include-anomalies` | Add a Cost Anomalies section from `finfocus cost anomalies` (`true`/`false`). Needs finfocus v0.5.4 or later and a Pulumi plan or state file; otherwise it is skipped with a warning. | No | `false` |
| `anomaly-daily-backfill` | Collect daily costs with `finfocus cost history collect-daily` before looking for anomalies (`true`/`false`). Needs finfocus v0.5.5 or later and `pulumi-state-json`. The store lasts for one run. | No | `false` |
| `actual-costs-period` | Time period for actual costs: `7d`, `30d`, `mtd` (month-to-date), or custom `YYYY-MM-DD`. | No | `7d` |
| `actual-costs-group-by` | Group actual costs by: `resource`, `type`, `provider`, `daily`, `monthly`. | No | `provider` |
| `include-sustainability` | Include carbon footprint and sustainability metrics (`true`/`false`). | No | `true` |
| `utilization-rate` | Assumed utilization rate for sustainability calculations (0.0 to 1.0). | No | `1.0` |
| `sustainability-equivalents` | Show impact equivalents like trees, miles driven (`true`/`false`). | No | `true` |
| `fail-on-carbon-increase` | Threshold (e.g., "10%", "10kg") to fail if carbon increases. Requires finfocus v0.5.16 or later for before-side carbon (`beforeSustainability`); older versions skip the check with a warning. A percent threshold also needs carbon before the change, so it is skipped with a warning for a plan that only creates resources; use an absolute threshold there. A changed resource with no carbon data before or after, such as an IAM role, counts as zero and the log says how many there were. | No | `""` |

### Budget Tracking

Compare the projected monthly cost of a plan with a monthly, quarterly, or yearly budget, and
optionally fail the job when it goes over.

```yaml
- uses: rshade/finfocus-action@v3
  with:
    pulumi-plan-json: plan.json
    github-token: ${{ secrets.GITHUB_TOKEN }}
    budget-amount: 1000
    budget-currency: USD
    budget-period: monthly
    fail-on-budget-breach: true
```

| Input | Description | Required | Default |
| :--- | :--- | :--- | :--- |
| `budget-amount` | Budget amount for cost tracking (e.g., 1000). | No | `""` |
| `budget-currency` | Budget currency code (e.g., USD). | No | `USD` |
| `budget-period` | Budget period: `monthly`, `quarterly`, `yearly`. | No | `monthly` |
| `budget-alerts` | Budget alerts in JSON format with threshold and type. | No | `[{"threshold": 100, "type": "actual"}]` |
| `budget-scope` | Which monthly total `fail-on-budget-breach` checks: `plan` (changed resources only) or `stack` (whole Pulumi stack after the change). | No | `plan` |

**Budget Scope (`plan` vs `stack`):**

- `plan` (default): `fail-on-budget-breach` checks only the resources the plan
  changes (via `finfocus cost projected --exit-on-threshold`). Use this when you
  want to gate on the cost of each pull request's changes without failing
  unrelated PRs for pre-existing stack spend.
- `stack`: `fail-on-budget-breach` checks the whole Pulumi stack after the
  change, unchanged deployed resources included, for both `budget-amount` and
  plugin budgets (using the `stack` total reported by finfocus v0.5.3+). Use
  this when the budget represents the total allowed spend for the entire stack.
  With `stack` (needs finfocus v0.5.3 or later):
  - A no-change (empty) plan fails when the deployed stack is already over
    budget.
  - The job fails with an error (and does not fall back to the plan total) if
    the stack state was not read, the stack has mixed currencies, or the stack
    currency differs from the budget currency. With plugin budgets, it fails
    when none of them is in the stack currency; the others are skipped with a
    warning.
  - `budget-scope: stack` is rejected for inputs that have no Pulumi stack
    total (`terraform-plan-json`, `terraform-state`, `state-only`).
  - The PR comment omits the mismatch note because the gate and the comment
    check the same stack total.

**Budget Alerts Format:**

```json
[
  {"threshold": 80, "type": "actual"}
]
```

- `threshold`: percentage of the budget, above 0 and at most 1000 (the
  finfocus limit). Other entries are dropped with a warning.
- `type`: `actual` or `forecasted`. finfocus compares the plan's projected
  monthly cost with the budget for both types.

With `fail-on-budget-breach: true`, every alert is a fail condition: the
example above fails the job at 80% of the budget. Without `budget-alerts`, the
job fails only when the projected cost reaches `budget-amount`.

### Plugin budgets (no `budget-amount`)

When `budget-amount` is unset, the action runs `finfocus overview --pulumi-json
<plan> --output json` and reads the budgets that installed plugins return (for
example CloudZero or AWS Cost Explorer), plus a `cost.budgets` entry from your
own `config.hujson`. Each budget is compared with the projected monthly cost,
the same way `budget-amount` is. The PR comment shows the first budget and names
its source (for example `(from plugin: cloudzero)`). The workflow log lists up to
five budgets; any others are not shown or checked.

- `budget-amount` always wins: when it is set, no plugin budget is read and the
  output is unchanged.
- With `fail-on-budget-breach: true`, the job fails when the projected cost
  reaches any `budget-alerts` threshold of any plugin budget.
- A plugin that cannot be read logs a warning and leaves the comment without a
  budget section; it never fails the job.
- Terraform input and `state-only` skip the read, because `overview` loads
  Pulumi projects only.
- Plugin budgets with another currency than the projected cost are skipped with
  a warning.

finfocus before v0.5.11 treated the projected cost as month-to-date spend and
extrapolated `forecasted` alerts from the day of the month, so a plan under
budget could fail early in the month. On those releases the action warns when
a `forecasted` alert is combined with `fail-on-budget-breach`.

When configured, the PR comment includes a budget section with the projected
monthly cost, the share of the budget it uses with a progress bar, and each
alert threshold the projected cost reaches. The section is titled
`Budget Warning` from 80% and `Budget Exceeded` from 100%, whatever the alerts
are.

For a Pulumi stack, the projected monthly cost is the whole stack when finfocus
can read its state; see [Stack Total](#stack-total).

> **Note:** The budget health and scoped-budget features were removed because finfocus has no
> `budget status` command in v0.4.0. Budget enforcement works via `--exit-on-threshold` with the
> action-owned exit code 10. The action merges the budget as `cost.budgets.global` into
> `config.hujson` in `$FINFOCUS_HOME`, else `$PULUMI_HOME/finfocus`, else `~/.finfocus`. finfocus
> ignores `config.yaml` once `config.hujson` exists, which plugin install creates.

**Removed inputs and outputs (breaking):**

The following inputs and outputs were removed because the `finfocus budget status`
command does not exist in finfocus v0.4.0:

**Removed Inputs:**

- `budget-alert-threshold` (was: percentage to trigger alert)
- `fail-on-budget-health` (was: fail if health score below threshold)
- `show-budget-forecast` (was: enable/disable forecast display)
- `budget-scopes` (was: scoped budget configuration)
- `fail-on-budget-scope-breach` (was: fail on scope breach)

**Removed Outputs:**

- `budget-health-score` (was: numeric health score 0-100)
- `budget-forecast` (was: projected end-of-period spend)
- `budget-runway-days` (was: days until exhaustion)
- `budget-status` (was: health status string)
- `budget-scopes-status` (was: scoped status array)

The action still supports budget tracking via `budget-amount`, `budget-currency`,
`budget-period`, and `budget-alerts`. Those values are merged into `config.hujson`.
Set `fail-on-budget-breach: true` to fail the job when finfocus reports a
configured alert exceeded (by default, the projected cost reaching the budget). `fail-on-cost-increase` is a separate check: it compares the
projected diff with a value such as `100USD` and does not require a budget.

### Budget Threshold Exit Codes

`fail-on-budget-breach: true` runs
`finfocus cost projected --pulumi-json <plan> --exit-on-threshold --exit-code 10`.
finfocus reserves exit codes 0 (success), 1 (`internal_error`) and 2
(`validation_error`, for example a bad plan path). Exit 10 is owned by the action
and means the budget was breached. A budget alone does not fail the job.

| Exit Code | Meaning | Action behavior |
| :-------- | :------ | :-------------- |
| 0 | Budget not breached | Continue |
| 10 | Budget breached | Log the finfocus `BUDGET STATUS` block, then fail with "Budget exceeded" |
| 1, 2, other | The finfocus call itself failed | Fail with the `message` from the finfocus error envelope on stderr |

`fail-on-cost-increase: '100USD'` never calls finfocus again. It fails when the
projected cost diff is greater than 100 USD, whether or not `budget-amount` is set.

### Bypassing Policy Gates with a PR Label

To allow authorized reviewers to temporarily override `fail-on-cost-increase`,
`fail-on-budget-breach`, or `fail-on-carbon-increase`, configure `bypass-label`
and optionally `bypass-min-permission`. Errors such as plugin install failures,
finfocus CLI errors, or `behavior-on-error` failures are never bypassed.

```yaml
on:
  pull_request:
    types: [opened, synchronize, reopened, labeled, unlabeled]

jobs:
  cost:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      pull-requests: write
    steps:
      - uses: actions/checkout@v7
      # Install your project's dependencies and the Pulumi CLI here.
      - name: Generate Plan JSON
        run: pulumi preview --json > plan.json
        env:
          PULUMI_ACCESS_TOKEN: ${{ secrets.PULUMI_ACCESS_TOKEN }}
      - uses: rshade/finfocus-action@v3
        with:
          pulumi-plan-json: plan.json
          github-token: ${{ secrets.GITHUB_TOKEN }}
          fail-on-cost-increase: '100USD'
          bypass-label: 'cost-override'
          bypass-min-permission: 'write'
```

| Input | Description | Required | Default |
| :--- | :--- | :--- | :--- |
| `bypass-label` | PR label name that bypasses the `fail-on-*` policy gates when present on the PR. Empty disables bypasses. | No | `""` |
| `bypass-min-permission` | Minimum repository permission required for the user who applied the label: `triage`, `write`, `maintain`, or `admin`. | No | `write` |

How verification works:

- The action reads the PR's **current** labels from the GitHub API at run time
  (not from the event payload).
- It looks up the most recent `labeled` event for `bypass-label` via the issue
  events API.
- An approval does not carry over to new commits. A run started by a push or by
  reopening the PR never accepts the label. When a gate fails in such a run, the
  action also removes the earlier label, which needs `pull-requests: write`. Apply
  the label again to approve the new commit.
- On fork PRs the token is read-only, so the old label stays. Remove it yourself
  after a push or reopen: a later label change can otherwise reuse the old approval.
- The actor must be a human GitHub user (`type === "User"`); bot and app actors
  are rejected.
- The actor's repository permission (checked via
  `getCollaboratorPermissionLevel`) must meet or exceed `bypass-min-permission`
  (`triage < write < maintain < admin`).
- On any API error, missing label, missing/bot/unknown actor, or insufficient
  permission, the action fails closed and still fails the job.

When a bypass succeeds, the action records the same marker in the job log
(`core.warning`), the job step summary (so fork PRs still retain the record),
and the PR comment banner, and sets `gate-bypassed`, `gate-bypass-actor`, and
`gate-failures`.

### Terraform State Input

Non-Pulumi users can point the action at a Terraform state file instead of a
Pulumi plan. The action passes it to `finfocus cost projected
--terraform-state`, which is mutually exclusive with `--pulumi-json`:

```yaml
- uses: rshade/finfocus-action@v3
  with:
    terraform-state: terraform.tfstate
    github-token: ${{ secrets.GITHUB_TOKEN }}
```

When both `terraform-state` and an existing Pulumi plan file are present, the
action warns and uses the Terraform state. `fail-on-budget-breach` checks the
same state file, not `pulumi-plan-json`. Cost recommendations are skipped for
a Terraform state input, with an info line in the job log.

Terraform state stores resource attributes, including `sensitive` ones, in
plain text. The action never prints a state file or a plan to the job log,
even with `debug: true`: for the input file it logs only the path, size, and
modification time, and JSON parse errors leave out the input. With `debug:
true` it does log the output of finfocus commands, the cost report with
resource names, types, and prices, as finfocus wrote it.

### Terraform and OpenTofu Plan Input (finfocus v0.5.4)

To price a saved plan rather than deployed state, convert it to JSON in an
earlier step and pass the JSON file. The action runs `finfocus cost projected
--terraform-plan`, so the comment shows what the plan adds, changes, or
removes:

```yaml
- run: |
    terraform plan -out tfplan
    terraform show -json tfplan > tfplan.json
- uses: rshade/finfocus-action@v3
  with:
    terraform-plan-json: tfplan.json
    fail-on-budget-breach: true
    budget-amount: 500
    github-token: ${{ secrets.GITHUB_TOKEN }}
```

OpenTofu works the same way with `tofu show -json tfplan`. Pass the JSON, not
the binary `tfplan` file; the action stops with a hint if it gets the binary
plan. The action never runs Terraform or OpenTofu itself.

- `fail-on-budget-breach`, `fail-on-cost-increase`, `resource-filters` and
  cost recommendations use the same plan.
- The change column and `show-only-changes` use the operation finfocus reports
  for each resource (`create`, `update`, `delete`, `replace`); `same` rows are
  unchanged.
- `include-actual-costs` is skipped with a warning (`cost actual` has no
  Terraform plan input), and `group-by: tag:<key>` falls back to `resource`.
- `terraform-plan-json` cannot be combined with `terraform-state`,
  `analyzer-mode`, or `state-only`. With an existing `pulumi-plan-json` file
  the action warns and uses the Terraform plan.
- The budget gate and the projected total price what the plan creates or
  changes. A plan with no changes prices at $0 and passes
  `fail-on-budget-breach` whatever the stack already costs; use
  `terraform-state` to gate on the deployed total.
- `terraform show -json` without the `tfplan` argument prints the state, not
  a plan. finfocus would price that at $0, so the action fails and says to
  pass the plan or use `terraform-state`. A Terraform plan or state output
  passed as `pulumi-plan-json` fails the same way, naming the right input.
- It needs finfocus v0.5.4 or later. With an older `finfocus-version` the
  action fails right after install and names the installed version.

### Push Deployed Costs to Pulumi Cloud (finfocus v0.5.12)

After `pulumi up`, or on a schedule, `push-costs: true` runs `finfocus cost
push` instead of analyzing a plan. finfocus prices the deployed stack and
writes its projected and month-to-date cost to Pulumi Cloud as stack tags
(`finfocus:projected`, `finfocus:mtd`, `finfocus:unpriced`) and a
`finfocus-cost` stack annotation. The action posts no PR comment in this
mode. [Daily Cost Push to Pulumi Cloud](docs/scheduled-cost-push.md) sets up
a scheduled push and explains why once a day is enough.

```yaml
- uses: pulumi/actions@v7
  with:
    command: up
    stack-name: my-org/my-project/prod
    work-dir: infra
  env:
    PULUMI_ACCESS_TOKEN: ${{ secrets.PULUMI_ACCESS_TOKEN }}
- uses: rshade/finfocus-action@v3
  with:
    push-costs: true
    install-plugins: aws-public
    pulumi-stack: my-org/my-project/prod
    pulumi-project-dir: infra
  env:
    PULUMI_ACCESS_TOKEN: ${{ secrets.PULUMI_ACCESS_TOKEN }}
    GITHUB_TOKEN: ${{ github.token }}
```

- `push-dry-run: true` reports the tags and annotation without writing them.
- `GITHUB_TOKEN` lets `plugin install` call the GitHub API authenticated.
  Without it, the unauthenticated rate limit on shared runners can fail the
  install, and nothing is priced. The action passes `github-token` (which
  defaults to `${{ github.token }}`) as `GITHUB_TOKEN` to `finfocus plugin
  install` when `GITHUB_TOKEN` is not already set in the environment.
- finfocus prices the stack with the plugins in `install-plugins`. When it
  prices none of the resources for `finfocus:projected` or for
  `finfocus:mtd`, as with no pricing plugin, it leaves the stack without
  that tag (removing an earlier one) and still exits 0. The action warns
  and names each such tag.
- `pulumi-project-dir` is the directory with `Pulumi.yaml`; finfocus runs
  there. The `pulumi` CLI must be on `PATH`, with or without
  `pulumi-stack`: finfocus reads the deployed state with `pulumi stack
  export`, and without `pulumi-stack` it also asks the CLI for the selected
  stack. `pulumi/actions` installs it; with no `command` it installs only the
  CLI.
- Give `pulumi-stack` as `<org>/<project>/<stack>`. With a bare name, finfocus
  takes the organization from the Pulumi login, and a job that has not run
  `pulumi login` has none, so the push exits 2 with `not_logged_in`.
- The token needs write permission on the stack. finfocus reads the deployed
  state from Pulumi Cloud, so a self-managed backend (`file://`, S3) fails
  with a message naming the backend.
- The job log lists each tag and the annotation as `written`, `skipped` (dry
  run), or `failed` with the reason. A failed write fails the step after the
  others are attempted, and the `cost-push-result` output still holds every
  outcome.
- `push-costs` cannot be combined with `analyzer-mode`, `state-only`,
  `terraform-plan-json`, `terraform-state`, or `generate-artifact` (push
  mode writes no report to upload). With an older `finfocus-version` the
  action fails right after install and names the installed version.

### Scheduled Drift Report

For `schedule:`, `push:`, and `workflow_dispatch:` workflows, `drift-report: true` runs the
state-only overview, cost anomalies (v0.5.4+), and optional actual costs against a deployed Pulumi
stack state, writes the report to `$GITHUB_STEP_SUMMARY`, and upserts one open tracking issue
located by a hidden marker (`<!-- finfocus-drift-report:<key> -->`). The issue body is rebuilt from
scratch on every run and is never read back as state.

```yaml
name: nightly-cost-drift
on:
  schedule:
    - cron: '17 6 * * *'
  workflow_dispatch:
permissions:
  contents: read
  issues: write
concurrency:
  group: finfocus-drift-report
  cancel-in-progress: false
jobs:
  drift:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - run: pulumi stack export --stack prod > state.json
      - uses: rshade/finfocus-action@v3
        with:
          install-plugins: aws-public,aws-ce
          state-only: true
          pulumi-state-json: state.json
          include-actual-costs: true
          include-anomalies: true
          drift-report: true
```

- `drift-report` requires `state-only: true` and an existing `pulumi-state-json` file (exported
  with `pulumi stack export`). On pull request events it is ignored with an info log.
- `permissions: issues: write` is required to create or update the tracking issue; if missing
  (HTTP 403/404 or empty token), the action warns and keeps the step summary without failing.
- An issue opened by someone without repository access is never updated, even when its body holds the
  marker.
- Use a `concurrency` group so two overlapping runs do not both create a tracking issue.
- Set `drift-report-issue: false` to write only `$GITHUB_STEP_SUMMARY`.
- Use `drift-report-key` to maintain separate tracking issues per stack or environment. When empty,
  the action uses `pulumi-stack`, else the stack in `pulumi-state-json`, else `default`.
- Outputs `drift-report-issue-number` and `drift-report-issue-url` report the tracking issue when
  written.

### What-If Cost Estimates

Estimate the cost of a single resource with specific properties — without changing any Pulumi
code — by setting the `estimate-spec` input. The action runs `finfocus cost estimate` in
single-resource mode. That prices the resource on its own. It does not compare the price with a
resource in the plan, so the comment shows one estimated monthly and hourly cost. For "what would
migrating this resource save", use the recommendations section.

```yaml
- uses: rshade/finfocus-action@v3
  with:
    pulumi-plan-json: plan.json
    github-token: ${{ secrets.GITHUB_TOKEN }}
    estimate-spec: >
      {"provider":"aws","resource_type":"aws:ec2/instance:Instance",
       "properties":{"instanceType":"m5.large"},"region":"us-east-1"}
```

| Input | Description | Required | Default |
| :--- | :--- | :--- | :--- |
| `estimate-spec` | JSON object with `provider` and `resource_type` (Pulumi type token), plus optional `properties` (string:string map) and `region`. Empty disables the feature. | No | `""` |

Invalid JSON or a spec missing `provider`/`resource_type` logs a warning and skips the estimate
without failing the action. The plan-based `--modify` mode of `finfocus cost estimate` is not
exposed.

### Cluster costs

`include-cluster-costs` runs `finfocus cost cluster` and adds a cluster section to the
PR comment. The runner needs a kubeconfig and the `kubernetes` plugin. Group with
`cluster-group-by`: `namespace` (default), `controller`, `pod`, `node`, `pulumi-stack`,
or `label:<key>`.

```yaml
- uses: rshade/finfocus-action@v3
  with:
    pulumi-plan-json: plan.json
    install-plugins: aws-public,kubernetes
    include-cluster-costs: true
    cluster-group-by: namespace
    github-token: ${{ secrets.GITHUB_TOKEN }}
```

`cluster-namespace` limits the report to one namespace (idle is omitted).
`cluster-context` selects a kubeconfig context. `cluster-selector` is a
comma-separated list of `key=value` pod selectors. The output `cluster-total-cost`
is the monthly total.

### Recommendation scoring

`enable-jev-scoring` merges this block into `config.hujson` and leaves
`--no-scoring` off the recommendations command:

```json
{
  "scoring": {
    "enabled": true,
    "plugin": "scorer",
    "identifier_mode": "pseudonymized"
  }
}
```

The plugin is always `scorer`. Install it and pass `SCORER_API_KEY` as an
environment variable. The scorer also reads optional
`SCORER_*` variables, such as `SCORER_BACKEND`; the `clef` backend needs
`SCORER_CLEF_ACCOUNT_ID` as well. The action does not put any key in an input
or in the config file, and it only checks that the variables are set.

```yaml
- uses: rshade/finfocus-action@v3
  env:
    SCORER_API_KEY: ${{ secrets.SCORER_API_KEY }}
  with:
    pulumi-plan-json: plan.json
    install-plugins: aws-public,scorer
    enable-jev-scoring: true
```

Scores (risk, worth acting) show up on the recommendation table. They rank
work for review. They do not dismiss a recommendation. An existing `scoring`
section in the config file is left as it is. When the CLI scores nothing, the
action repeats its scoring warnings as workflow annotations.

**Moving from jev.** finfocus v0.5.0 renamed `jev` to `scorer`, and the `jev`
registry entry has been deprecated since v0.5.1. The action no longer
configures `jev`, and it warns when `install-plugins` still lists it. To move:

1. Replace `jev` with `scorer` in `install-plugins`.
2. Rename the `TYPESAFE_API_KEY` secret or variable to `SCORER_API_KEY`.
3. If a cached finfocus home already has a `scoring` section with
   `"plugin": "jev"`, change it to `"scorer"` or delete it. The action leaves
   an existing section alone.

### Dismissals and snoozes

By default the action does not pass `--include-dismissed`, and it drops any
recommendation whose status is `Dismissed` or `Snoozed`. A PR comment does not
repeat them.

To record a dismissal or snooze on the runner before the comment is built:

```yaml
- uses: rshade/finfocus-action@v3
  with:
    pulumi-plan-json: plan.json
    dismiss-recommendations: >
      [{"id":"rec-123","reason":"business-constraint"}]
    snooze-recommendations: >
      [{"id":"rec-456","until":"2027-04-01","reason":"deferred"}]
```

Reasons are `not-applicable`, `already-implemented`, `business-constraint`,
`technical-constraint`, `deferred`, `inaccurate`, and `other`. `other` requires
`note`. `until` is `YYYY-MM-DD` or RFC3339. Set
`include-dismissed-recommendations: true` to show them anyway.

### State-only overview

`--state-only` is a flag on `finfocus overview`, not on `cost projected`. It
skips `pulumi preview` and prices the exported stack state. Set `state-only`
and `pulumi-state-json`. The output `state-projected-monthly` is the overview
total. When no Pulumi plan and no Terraform state file exist, that total is
also the comment total. Recommendations are skipped in that case because
`cost recommendations` requires `--pulumi-json`.

```yaml
- uses: rshade/finfocus-action@v3
  with:
    state-only: true
    pulumi-state-json: state.json
    github-token: ${{ secrets.GITHUB_TOKEN }}
```

### Plugin names

`install-plugins` is checked against `finfocus plugin list --available` after
the CLI is installed. `kubernetes` and `scorer` are registry names. A plugin that is not in the registry must be a `github.com/owner/repo`
specifier (optional `@version`).

### Plugin decline reasons

When a plugin `Supports()` call declines a resource, finfocus puts the reason
in the resource `notes` field, for example
`(declined by kubernetes: type not served)`. The comment lists those notes
under **Plugin declines** instead of showing the resource as an unexplained $0.
Pricing errors in the report `errors` array stay in **Resources Not Priced**.

### Support lifecycle warnings

The PR comment shows current Extended support and End of life phases for
projected resources, along with transitions due within the next 90 days. The
table shows the version, phase, change date in UTC, and monthly fee change
when finfocus reports both prices and the new phase has a start date. If the
previous phase has an end date, it must match that start date.

Set `lifecycle-warning-days` to a non-negative whole number to change the
lookahead. Use `0` to show current warnings only. The section appears when
the finfocus CLI and pricing plugin report lifecycle data and at least one
resource qualifies. The table shows up to 20 warnings and counts any additional
warnings below it. Analyzer mode runs during `pulumi preview` and skips the PR
comment.

### Resource filters and comment grouping

`resource-filter` is passed to `finfocus cost projected` and `cost actual` as
repeatable `--filter` flags. Separate expressions with commas. finfocus matches
`type`, `provider`, `service`, and `id` as case-insensitive substrings, so
`type=ec2` matches `aws:ec2/instance:Instance`. `tag:env=prod` matches a Pulumi
tag. Several filters are combined with AND. A `*` is a literal character, not
a wildcard. An expression without `=` fails the action before the CLI runs.

`group-by` rolls the comment up by `resource`, `type`, `provider` (the default),
`service`, or one `tag:<key>`. Tag groups read `inputs.tags` from the Pulumi
plan and label missing tags `(untagged)`. This input is not
`actual-costs-group-by` and not `cluster-group-by`.

`min-cost-threshold` (for example `1USD`) drops cheap rows from the tables. The
projected monthly total stays the finfocus total. `max-resources-displayed`
caps the resource table (default 10, `0` shows every row). Group totals are
computed before that cap. `sort-by` is `cost`, `name`, `type`, or `change`.
`show-only-changes` keeps plan steps whose op is create, update, delete,
replace, or import, and prints the plan diff as the net change.

```yaml
- uses: rshade/finfocus-action@v3
  with:
    pulumi-plan-json: plan.json
    install-plugins: aws-public
    resource-filter: type=ec2,tag:Environment=dev
    group-by: service
    min-cost-threshold: 1USD
    max-resources-displayed: 10
    show-only-changes: true
    sort-by: cost
```

### Report artifact

`generate-artifact: true` writes the full projected report as JSON and uploads it as a workflow
artifact, so a later job can read it. The artifact holds every resource, including rows that
`max-resources-displayed` hides from the comment.

```yaml
- uses: rshade/finfocus-action@v3
  with:
    pulumi-plan-json: plan.json
    install-plugins: aws-public
    generate-artifact: true
    artifact-name: cost-report
    artifact-retention-days: 30
```

`output-format: ndjson` also writes one JSON resource per line. The `report-ndjson` output holds
those lines, or the path of the NDJSON file when they are longer than 50,000 characters. The
uploaded artifact is always the JSON report.

### Cost forecasting

Set `include-forecast: true` to add a forecast section to the PR comment and populate `monthly-growth-rate` and `forecast-monthly`:

```yaml
- uses: rshade/finfocus-action@v3
  with:
    install-plugins: aws-public
    include-forecast: true
    forecast-months: 6
    forecast-growth-rate: '0.05'
```

- `forecast-months`: Months ahead to project (integer from `1` to `12`, default `3`).
- `forecast-growth-rate`: Optional monthly growth rate fraction (for example `'0.05'` for 5% per month) passed to `finfocus cost forecast --growth-rate`. Each pricing plugin chooses how the rate applies. Ignored on fallback.
- When `finfocus cost forecast` fails, the action warns and holds the current monthly total for
  every month.
- `growth-model`: Deprecated and ignored; set `forecast-growth-rate` instead.
- `--no-history` is always passed so self-hosted runners never pull state from an earlier job.
- `total-monthly-cost` always remains the `cost projected` total.

### Several comments on one PR

Every job posts to the same PR comment and replaces it on each run. To compare
two configurations side by side, give each extra job its own `comment-tag`. A
tagged job updates only the comment with its tag and labels it with the tag.
Untagged jobs keep sharing the default comment.

```yaml
- uses: rshade/finfocus-action@v3
  with:
    pulumi-plan-json: plan.json
    install-plugins: aws-public
    comment-tag: action-main
```

A tag is 1 to 64 letters, digits, dots, underscores or hyphens; anything else
fails the job. The input needs finfocus-action v3.2.0 or later. An older release
ignores it, with a warning, and replaces the default comment.

### Errors and guardrails

`behavior-on-error` decides what an error does to the job, such as a failed plugin install or a
finfocus error: `fail` (the default) fails it, `warn` adds a warning, and `silent` only logs it.

A guardrail breach always fails the job, whatever `behavior-on-error` says. So does an error that
stops the run before a configured `fail-on-*` gate was checked. Only `bypass-label` can let a
breach through; see [Bypassing Policy Gates with a PR Label](#bypassing-policy-gates-with-a-pr-label).

## Other Inputs

Tables in the sections above cover the actual cost, sustainability, budget, bypass, and what-if
inputs. These are the rest. No input is required.

| Input | Description | Default |
| :--- | :--- | :--- |
| `pulumi-plan-json` | Path to the `pulumi preview --json` output. | `plan.json` |
| `pulumi-state-json` | Path to a Pulumi state file from `pulumi stack export`. | `""` |
| `terraform-plan-json` | Path to the JSON of a saved Terraform or OpenTofu plan. | `""` |
| `terraform-state` | Path to a Terraform state file. | `""` |
| `state-only` | Price `pulumi-state-json` without a preview (`true`/`false`). | `false` |
| `github-token` | Token for PR comments, release lookups, plugin installs, bypass checks, and the drift report issue. | `${{ github.token }}` |
| `finfocus-version` | finfocus release to install. | `latest` |
| `install-plugins` | Comma-separated plugins. Pin a registry plugin with `name@version`. | `""` |
| `analyzer-mode` | Set up finfocus as a Pulumi policy analyzer (`true`/`false`). | `false` |
| `log-level` | finfocus log level in analyzer mode: `debug`, `info`, `warn`, `error`. | `error` |
| `debug` | Log details of what the action does (`true`/`false`). | `false` |
| `behavior-on-error` | What an error does: `fail`, `warn`, `silent`. | `fail` |
| `fail-on-cost-increase` | Fail when the cost diff is above this amount, for example `100USD`. | `""` |
| `fail-on-budget-breach` | Fail when a budget alert threshold is reached (`true`/`false`). | `false` |
| `post-comment` | Post the PR comment (`true`/`false`). | `true` |
| `comment-tag` | Give this job its own PR comment. | `""` |
| `detailed-comment` | Show a detailed breakdown of resources and metadata in the comment (`true`/`false`). | `false` |
| `resource-filter` | Comma-separated finfocus filters, for example `type=ec2`. | `""` |
| `group-by` | Group the comment by `resource`, `type`, `provider`, `service`, or `tag:<key>`. | `provider` |
| `sort-by` | Sort rows by `cost`, `name`, `type`, or `change`. | `cost` |
| `min-cost-threshold` | Hide rows below this monthly cost, for example `1USD`. | `0` |
| `max-resources-displayed` | Most resource rows in the comment. `0` shows every row. | `10` |
| `show-only-changes` | Show only the resources the plan changes (`true`/`false`). | `false` |
| `lifecycle-warning-days` | Days ahead to warn about support lifecycle changes. | `90` |
| `include-recommendations` | Show cost recommendations (`true`/`false`). | `true` |
| `include-dismissed-recommendations` | Show dismissed and snoozed recommendations (`true`/`false`). | `false` |
| `dismiss-recommendations` | JSON array of recommendations to dismiss. | `""` |
| `snooze-recommendations` | JSON array of recommendations to snooze. | `""` |
| `enable-jev-scoring` | Score recommendations with the `scorer` plugin (`true`/`false`). | `false` |
| `include-forecast` | Add a forecast section (`true`/`false`). | `false` |
| `forecast-months` | Months ahead to forecast, `1` to `12`. | `3` |
| `forecast-growth-rate` | Monthly growth rate, for example `0.05`. | `""` |
| `growth-model` | Deprecated and ignored. | `linear` |
| `include-cluster-costs` | Add Kubernetes cluster costs (`true`/`false`). | `false` |
| `cluster-group-by` | Group cluster costs. | `namespace` |
| `cluster-namespace` | Limit cluster costs to one namespace. | `""` |
| `cluster-context` | Kubeconfig context. Empty uses the current one. | `""` |
| `cluster-selector` | Comma-separated pod label selectors (`key=value`). | `""` |
| `generate-artifact` | Upload the full report as a workflow artifact (`true`/`false`). | `false` |
| `artifact-name` | Name of the report artifact. | `cost-report` |
| `artifact-retention-days` | Days to keep the report artifact. | `30` |
| `output-format` | `json`, or `ndjson` to also write one resource per line. | `json` |
| `push-costs` | Push deployed stack costs to Pulumi Cloud (`true`/`false`). | `false` |
| `push-dry-run` | Report what `push-costs` would write without writing it (`true`/`false`). | `false` |
| `pulumi-stack` | Stack for `push-costs`, `anomaly-daily-backfill`, and the default `drift-report-key`. | `""` |
| `pulumi-project-dir` | Directory with `Pulumi.yaml` for `push-costs`. | `""` |
| `drift-report` | Write the scheduled drift report (`true`/`false`). | `false` |
| `drift-report-key` | Name of the drift report tracking issue. | `""` |
| `drift-report-label` | Label for the tracking issue. Created when it is missing. | `finfocus-drift-report` |
| `drift-report-issue` | Create or update the tracking issue (`true`/`false`). | `true` |

## Compatibility

The action needs **finfocus v0.5.0 or later**. An older `finfocus-version`,
or a `latest` that resolves below v0.5.0, fails the install step. It is tested
against **finfocus v0.5.0** (pinned) and **latest** on every pull request and
daily via the contract job in `.github/workflows/test.yml`, which runs
`scripts/contract.sh` against the real released binaries.

- `finfocus-version: latest` resolves to the newest stable CLI release matching
  `v<major>.<minor>.<patch>` (e.g., `v0.5.17`), excluding plugin releases
  (`kubernetes-*`, `scorer-*`), prerelease, and draft tags. This may include
  breaking changes. The lookup uses `github-token` (defaulting to
  `${{ github.token }}`) to avoid unauthenticated GitHub API rate limits,
  retries once without authentication on `401` (for example on GitHub Enterprise
  Server), and retries `403`/`429` rate-limit responses briefly. Pin
  `finfocus-version` (e.g. `v0.5.17`) to skip the lookup and keep a stable
  target.
- `fail-on-cost-increase` uses the cost diff already in the report.

Some features need a newer finfocus than v0.5.0:

| Feature | finfocus | On an older release |
| :--- | :--- | :--- |
| `budget-scope: stack` | v0.5.3 | Fails right after install |
| Stack totals (`stack-monthly-cost`, `stack-carbon-footprint`) | v0.5.3 | The comment shows the plan totals |
| `terraform-plan-json` | v0.5.4 | Fails right after install |
| `include-anomalies` | v0.5.4 | Skipped with a warning |
| Analyzer mode with Pulumi 3.270 or later | v0.5.4 | `pulumi preview` fails: no language plugin `pulumi-language-finfocus` |
| `anomaly-daily-backfill` | v0.5.5 | Skipped with a warning |
| `push-costs` | v0.5.12 | Fails right after install |
| `fail-on-carbon-increase` | v0.5.16 | Skipped with a warning |

### Upgrading to v3.4.0

- `fail-on-carbon-increase` can now fail a job. Earlier action releases never had a carbon figure
  from before the change to compare with.
- `include-forecast` shows finfocus's own forecast, so the numbers change. `growth-model` is
  ignored; use `forecast-growth-rate`.
- The comment's carbon total covers the whole stack when finfocus can read its state. The
  `total-carbon-footprint` output still covers only the resources the plan changes.

## Outputs

| Output | Description |
| :--- | :--- |
| `total-monthly-cost` | The projected monthly cost of the resources the plan changes. |
| `stack-monthly-cost` | The whole Pulumi stack after the change (see below). |
| `cost-diff` | The difference in cost compared to the base state. |
| `currency` | The currency code (e.g., USD). |
| `total-resources` | Number of resources in the report, before the comment cap. |
| `report-json-path` | Path to the full JSON report when `generate-artifact` is true. |
| `report-ndjson` | NDJSON report, or its path when it is long (`output-format: ndjson`). |
| `total-savings` | Total potential monthly savings from recommendations. |
| `recommendation-count` | Number of cost recommendations found. |
| `monthly-growth-rate` | The `forecast-growth-rate` used, or `0`. |
| `forecast-monthly` | Monthly cost in the last forecast month. |
| `actual-total-cost` | Total actual cost for the specified period. |
| `actual-cost-period` | The date range for actual costs (e.g., 2025-01-01 to 2025-01-07). |
| `anomaly-count` | Number of cost anomalies when `include-anomalies` is true. |
| `anomalies-considered` | Number of resources checked for cost anomalies. |
| `total-carbon-footprint` | Total estimated CO2 emissions for the resources the plan changes (kgCO2e/month). |
| `stack-carbon-footprint` | Total estimated CO2 emissions for the whole Pulumi stack after the change (see below). |
| `carbon-intensity` | Carbon intensity per dollar spent (gCO2e/USD), following the displayed total. |
| `budget-spent` | Current budget spend amount. |
| `budget-remaining` | Remaining budget amount. |
| `budget-percent-used` | Percentage of budget used. |
| `budget-source` | Plugin budget source: `from plugin: <name>` or `from config`. |
| `unpriced-resource-count` | Number of resources that could not be priced. |
| `cluster-total-cost` | Monthly cluster cost when `include-cluster-costs` is true. |
| `cost-push-result` | `finfocus cost push` JSON result when `push-costs` is true. |
| `state-projected-monthly` | Projected monthly cost from `overview --state-only`. |
| `gate-bypassed` | `'true'` when failed `fail-on-*` gates were bypassed via `bypass-label`, otherwise `'false'`. |
| `gate-bypass-actor` | Login of the user who applied `bypass-label` when bypassed, otherwise empty. |
| `drift-report-issue-number` | Number of the drift report tracking issue, when written. |
| `drift-report-issue-url` | URL of the drift report tracking issue, when written. |
| `policy-pack-path` | Directory of the policy pack in analyzer mode. |
| `gate-failures` | JSON list of failed policy gates (`{ gate, threshold, observed, message }`). |

### Stack Total

finfocus v0.5.3 and later report two totals for a Pulumi preview when they can
read the stack state: the plan total, over the resources the preview changes,
and the stack total, over the whole stack after the change, unchanged deployed
resources included. Previewing a deployed stack, the plan total leaves out
everything the change does not touch, and a change with nothing to price
reports $0.

The comment's monthly cost, sustainability section, budget section, and
`include-forecast` use the stack total when finfocus read the state and priced
the stack in one currency (the plan's, or any currency when the plan has nothing
to price), and the plan total otherwise. The cost details then add a **Changed
Resources** row with the plan total. **Cost Diff** stays the change, and **%
Change** compares the stack total with the stack before it: the plan's before
total plus the unchanged resources. Unchanged resources finfocus could not price
are listed under **Resources Not Priced** and counted in
`unpriced-resource-count`. Both `stack-monthly-cost` and
`stack-carbon-footprint` are set only in that case, and `carbon-intensity`
follows the displayed total (so numerator and denominator cover the same
resources). A budget in another currency than the stack total is compared with
the plan total, with a warning.

`total-monthly-cost` and `total-carbon-footprint` stay the plan-only figures.
By default (`budget-scope: plan`), `fail-on-budget-breach` also checks the plan
total because finfocus budget exit codes use it; when the two totals differ and
that gate is on, the budget section says which total the gate checks. Set
`budget-scope: stack` to have `fail-on-budget-breach` check the whole stack
total instead, in which case the mismatch note is omitted.

### Unpriced Resources in PR Comments

When the finfocus report includes resources that could not be priced (e.g., due to
missing configuration or unsupported resource types), the action displays a
"Resources Not Priced" section in the PR comment. This collapsible section lists:

- Resource type
- Resource ID (short form)
- Plugin name that attempted to price it
- Error message

The section includes a note: *"These resources could not be priced and are not
included in the cost total above."* This helps users understand that the total
cost estimate may not include all resources in the plan.

## Release Workflow

Releases are automated via [release-please](https://github.com/googleapis/release-please-action).
The workflow has two jobs:

1. **release-please**: Creates or updates a release PR with the version bump and changelog. Merging
   that PR publishes the release.
2. **update-tags**: After a release, moves the floating major and minor tags (such as `v3` and
   `v3.4`), so workflows that use `@v3` get the latest release.

`dist/` is committed to `main` with each change, and the Check dist workflow fails a pull request
whose `dist/` is out of date. A release needs no build step.

A Personal Access Token named `RELEASE_PLEASE_TOKEN` must be a repository secret with
`contents: write` and the `workflows` scope.

## Development

```bash
# Install the exact dependency versions, so dist/ builds the same as in CI
npm ci

# Build the action
npm run build

# Lint and run tests
npm run lint
npm test
```

## License

Apache-2.0
