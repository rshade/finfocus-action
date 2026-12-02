# Genuine finfocus v0.5.11 output for a Terraform plan

Owner-owned ground truth. Read-only for agents. Nothing here was written by
hand.

Captured 2026-12-02 from the released `finfocus-v0.5.11-linux-amd64` binary
with aws-public v0.3.0. The plans come from Terraform v1.16.1 (`terraform
plan -out=tfplan`, then `terraform show -json tfplan`), with the AWS provider
run on mock credentials so no account was involved.

| File | Command | Exit |
| --- | --- | --- |
| `terraform-plan.json` | input: one `aws_instance` (`m5.large`, `us-west-2a`, tag `env=prod`) to create | n/a |
| `terraform-plan-no-changes.json` | input: a configuration with no resources | n/a |
| `cost-projected-terraform-plan.json` | `finfocus cost projected --terraform-plan terraform-plan.json --output json` | 0 |
| `cost-projected-terraform-plan-no-changes.json` | `finfocus cost projected --terraform-plan terraform-plan-no-changes.json --output json` | 0 |
| `terraform-show-state.json` | input: `terraform show -json min.tfstate`, state output instead of a plan | n/a |
| `cost-projected-terraform-show-state.json` | `finfocus cost projected --terraform-plan terraform-show-state.json --output json` | 0 |

The plan output uses the same `.finfocus` document as a Pulumi plan:
`summary`, `resources`, `diff`, and `profile`. Each resource has the
Terraform address as `resourceId` (`aws_instance.web`), the resolved type
(`aws:ec2/instance:Instance`), and an `operation` (`create`). The instance
prices at 70.08 USD/month.

The no-change output has `emptyPlan: true` and a zero `diff`. finfocus writes
`No changes. Projected monthly cost is zero.` to stderr, not stdout, from
v0.5.4 on.

`terraform-show-state.json` is what `terraform show -json` prints for a state
file instead of a saved plan: `values` and no `planned_values`. It comes from
`scripts/contract.sh`'s minimal state with `schema_version` set to 2 for the
installed AWS provider. finfocus accepts it as a plan and prices it at zero
with exit 0 (`emptyPlan: true`), so the action rejects it before calling
finfocus.
