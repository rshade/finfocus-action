# Genuine finfocus v0.5.12 output for a Pulumi stack

Nothing here was written by hand.

Captured 2026-12-03 from the released `finfocus-v0.5.12-linux-amd64` binary
with aws-public v0.3.0, against the deployed `dev` stack of
[finfocus-demo](https://github.com/rshade/finfocus-demo) (8 resources). The
inputs were `pulumi preview --json` of that stack and are not kept here because
they hold account identifiers.

| File | Preview | Working directory | Exit |
| --- | --- | --- | --- |
| `cost-projected-stack-changes.json` | finfocus-demo PR #1: one instance resized, one created | the Pulumi project, `dev` selected | 0 |
| `cost-projected-stack-no-changes.json` | finfocus-demo `main`: no changes | the Pulumi project, `dev` selected | 0 |
| `cost-projected-stack-incomplete.json` | the PR #1 preview | outside any Pulumi project | 0 |

Each command was `finfocus cost projected --pulumi-json <preview> --output json`.

Since v0.5.3 finfocus adds `finfocus.stack` next to the plan totals. It is the
monthly total of the whole stack after the change, unchanged deployed resources
included, and `complete` says whether the stack state was read. The plan totals
(`summary.totalMonthly`, `diff.totalAfter`) cover only the resources the
preview changes, and finfocus budget exit codes use them.

| File | `stack.totalMonthly` | `stack.complete` | `summary.totalMonthly` | `diff.totalDelta` |
| --- | ---: | --- | ---: | ---: |
| `cost-projected-stack-changes.json` | 140.072 | true | 129.28 | 120.012 |
| `cost-projected-stack-no-changes.json` | 20.06 | true | 0 (`emptyPlan`) | 0 |
| `cost-projected-stack-incomplete.json` | 129.28 | false (`not_requested`) | 129.28 | 120.012 |

## Overview budget fixture

`overview-config-budget.json` is `finfocus overview --pulumi-json <preview>
--output json` from the released v0.5.12 binary, with a `cost.budgets.global`
entry (100 USD monthly) in a `config.hujson` under `FINFOCUS_HOME`. The preview
is the `aws-simple-plan.json` fixture from `finfocus-v0.4.0`, so no plugin
priced it: the budget comes back with `provider: "config"`, and the plugin path
returns the same shape with the plugin's name. Captured 2026-12-06.
