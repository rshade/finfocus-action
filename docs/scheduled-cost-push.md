# Daily Cost Push to Pulumi Cloud

This guide sets up a GitHub Actions workflow that publishes each deployed
stack's cost to Pulumi Cloud once a day, and explains why you want that
schedule and why once a day is enough.

## Summary

- `push-costs: true` runs `finfocus cost push`. It prices the **deployed**
  stack and writes the result to Pulumi Cloud as three stack tags and one
  stack annotation. It posts no PR comment.
- Push in two places: **right after every `pulumi up`**, and **once a day on a
  schedule**. The post-deploy push keeps the projected cost current. The daily
  push keeps month-to-date cost current, catches deploys that happen outside
  your workflow, and repairs any push that failed.
- Daily is enough. The projected cost changes only when the stack or its
  prices change. Month-to-date changes with time, but its tag is stamped with
  a date, not a time, and the billing data behind it refreshes about once a
  day. Pushing more often republishes the same numbers, costs more, and buys
  no history.

## What a Push Writes

A read-only dry run against a small demo stack (finfocus v0.5.12, `aws-public`
plugin) reported:

```json
"tags": {
  "finfocus:mtd": "0.69 USD as of 2026-12-03",
  "finfocus:projected": "20.06 USD",
  "finfocus:unpriced": "0"
}
```

<!-- markdownlint-disable MD013 -->

| Target | Kind | Value | Changes when |
| --- | --- | --- | --- |
| `finfocus:projected` | Tag | Projected monthly cost of what is deployed | The deployed resources change, or the pricing source changes |
| `finfocus:mtd` | Tag | Month-to-date cost, stamped with the UTC date | Every day, as the month goes on |
| `finfocus:unpriced` | Tag | How many deployed resources had no price | The deployed resources or the plugins change |
| `finfocus-cost` | Annotation | One entry per deployed resource with its projected and month-to-date cost, plus totals and coverage | Any of the above |

<!-- markdownlint-enable MD013 -->

Things to know about what gets written:

- finfocus writes only these three tag names and never touches your other
  tags.
- The annotation is replaced in place. Pulumi Cloud has no API to list an
  annotation's history, so only the latest push is stored.
- The Pulumi Cloud console shows tags but not annotations. Programs and agents
  read the annotation through the REST API.
- The month-to-date window is the **UTC** month. In the example above the run
  happened on the evening of December 2 in US Central time, and the tag
  already says `2026-12-03`.
- finfocus does all the pricing and makes the write. The action only runs the
  command and reports each outcome.

## Why Push Costs to Pulumi Cloud

Cost belongs next to the stack. Without a push, a stack's cost lives in a PR
comment that was accurate when the PR merged, or in a billing console that
knows accounts and services but not Pulumi stacks. With a push:

- **People see cost where they already look.** Stack tags appear in the
  Pulumi Cloud console. You can filter the stack list by tag in the console,
  and from the CLI with `pulumi stack ls --all --tag finfocus:unpriced=0`.
- **Agents and scripts read one structured document.** The `finfocus-cost`
  annotation gives a per-resource breakdown keyed by Pulumi URN, so a script
  or agent can answer "what does this stack cost and which resource drives
  it?" without installing finfocus or holding cloud credentials.
- **It reports what is deployed, not what a PR proposes.** A PR comment
  prices the plan. A push prices the stack's deployed state, so it reflects
  deploys from any source: CI, a laptop, Pulumi Deployments, or another repo.
- **No new system to run.** The data lives in Pulumi Cloud, which you already
  use and already secure. There is no database, dashboard, or extra
  credential beyond a Pulumi token.

## Why a Schedule, Not Only After Deploys

A push after `pulumi up` is the natural first step, and the
[README](../README.md#push-deployed-costs-to-pulumi-cloud-finfocus-v0512)
shows it.
It's not enough on its own, for four reasons.

1. **Month-to-date cost freezes between deploys.** A push writes a
   snapshot. If a stack goes three weeks without a deploy, `finfocus:mtd`
   still shows the figure from three weeks ago. At the start of a new month it
   still shows last month's partial total under last month's date. Only a
   scheduled push moves it forward.
2. **Deploys happen outside your workflow.** A `pulumi up` from a laptop, a
   Pulumi Deployments run, or another repository changes the stack without
   triggering your post-deploy step. finfocus prices whatever is deployed, so
   the next scheduled push picks it up.
3. **A failed push repairs itself.** finfocus deliberately writes nothing if a
   deployment is in progress, or if the stack changed while it was pricing.
   Pulumi Cloud can also throttle or fail a request. With only a post-deploy
   push, a failure leaves stale tags until the next deploy, which could be
   weeks away. With a daily push, the error is gone by the next day.
4. **The price source changes without a deploy.** Upgrading the pricing plugin
   (for example, a new `aws-public` release with newer AWS prices), switching
   the usage profile, or adding a plugin that prices resources that were
   unpriced all change the projected cost of an unchanged stack.

## Why Daily Is Enough

Ask, for each tag, what new information a more frequent push could carry.

### `finfocus:projected` changes only with the stack or its prices

The projected cost changes only when the deployed resources or the price
source change. The post-deploy push covers the first case immediately. The
second happens when a plugin release changes prices. Pin the plugin version
and it happens only when you upgrade on purpose. Either way, a daily run
covers it within a day. A more frequent schedule would publish the same number.

### `finfocus:mtd` is the only value that moves with time, and it moves by the day

- **The tag records a date, not a time.** Its format is
  `<amount> <currency> as of <YYYY-MM-DD>`. Two pushes on the same UTC day
  carry the same date, and with billing data that refreshes daily they
  usually carry the same amount too.
- **Billing data refreshes about once a day.** With a billing plugin, the
  month-to-date figure comes from the cloud provider's billing data, which
  isn't real time:
  - AWS Cost Explorer refreshes at least once every 24 hours, and
    resource-level data can lag up to 48 hours (see the `aws-ce` plugin's
    notes on billing delay).
  - Azure Cost Management data typically arrives 8 to 24 hours after use, and
    Microsoft recommends at most one Usage Details API request per day.

  An hourly push against these sources republishes the same figure about 23
  times out of 24.
- **With `aws-public`, the figure is arithmetic.** That plugin estimates
  month-to-date cost as the hourly rate times the hours since the later of the
  UTC month start and the resource's creation (an imported resource from the
  month start), as if the resource ran the whole time (a stopped instance
  keeps accruing). Between two daily pushes the published figure trails the
  true estimate by at most one day of spend: about 1/30 (3.3%) of the
  projected monthly cost. For the example stack, that is 20.06 × 24 / 730 ≈
  $0.66. The bound holds within a month; across a month boundary, see [Month
  boundaries](#month-boundaries). Nothing is learned by pushing more often.
  The value is predictable from the last push.

### More pushes don't build history

The annotation is replaced in place and Pulumi Cloud keeps no history of it.
Tags hold one value. Pushing every hour doesn't give you a trend line. It
overwrites the same slot 24 times. For trends, keep `finfocus cost actual`
reports or the billing console.
[Issue #153](https://github.com/rshade/finfocus-action/issues/153) tracks a
scheduled drift report for this purpose.

### More pushes cost more

Every run installs finfocus and its plugins, exports the stack, prices every
resource, and makes four writes to Pulumi Cloud. An hourly schedule spends
about 24 times the Actions minutes and Pulumi Cloud API calls of a daily one.
With the `aws-ce` plugin it also spends real money: each Cost Explorer request
costs $0.01, and an uncached query needs at least three requests. That
multiplies by every stack you push.

### Daily tolerates GitHub's scheduling

GitHub runs scheduled workflows on a best-effort basis: a run can be delayed
when Actions is under heavy load, or dropped. A daily push that starts an hour
late still lands on the right date. A push meant to run every 15 minutes
doesn't keep its promise.

### Month boundaries

Daily also bounds the month-rollover gap. On the first run of a new UTC month,
`finfocus:mtd` resets to a small figure under the new date, which is correct.
A weekly schedule would leave last month's figure in place for up to six days.
Expect the month-to-date figure to be near zero on the first of the month.

### When daily isn't enough

- **You need an alert when spend spikes.** Tags aren't an alerting system.
  Use your cloud provider's budgets and anomaly detection, the action's
  `fail-on-budget-breach` gate on pull requests, or its
  [scheduled drift report](../README.md#scheduled-drift-report), which keeps
  one GitHub issue up to date with costs and anomalies.
- **Stacks deploy often from outside CI.** Add a push wherever those deploys
  run, rather than shortening the schedule.

## Set It Up

### Prerequisites

- **finfocus v0.5.12 or later.** Push mode was added there. Pin
  `finfocus-version`, and pin the pricing plugin with `name@version` in
  `install-plugins`. The plugin owns the prices, so an unpinned plugin
  release can move `finfocus:projected` on a day when nothing was deployed.
- **A Pulumi Cloud backend.** finfocus reads deployed state from Pulumi
  Cloud. A self-managed backend (`file://`, S3) fails with a message naming
  the backend.
- **A `PULUMI_ACCESS_TOKEN` with write permission on each stack.** Store it as
  a repository secret. An environment secret works only in a job that names
  that environment with `environment:`, which the examples here don't. Prefer
  a team or organization token over a personal one.
- **The `pulumi` CLI on the runner**, even when you set `pulumi-stack`.
  finfocus runs `pulumi stack export` to read the deployed state. `pulumi
  stack export` doesn't run your program, so the job doesn't need the
  program's dependencies (`npm ci`, `pip install`, and so on).
- **A pricing plugin in `install-plugins`.** If no plugin prices the stack,
  finfocus removes the `finfocus:projected` and `finfocus:mtd` tags and the
  action warns. Choose a plugin:

<!-- markdownlint-disable MD013 -->

| Plugin | Credentials | Month-to-date quality |
| --- | --- | --- |
| `aws-public` | None | Estimate: on-demand price × hours since the later of the UTC month start and creation (an imported resource from the month start). Ignores Reserved Instances, Savings Plans, Spot, stopped instances, and credits |
| `aws-ce` | AWS credentials with Cost Explorer read access | Billed cost, 24 to 48 hours behind. Costs $0.01 per Cost Explorer request. Resource-level costs need the Cost Explorer resource-level opt-in in the management account and cover only the last 14 days: the plugin rejects a resource-level query that starts earlier, so from about the 15th of the month those resources can show `no_cost_data:error` for month-to-date. Test it with a dry run late in a month before relying on it |

<!-- markdownlint-enable MD013 -->

Your team reads these tags as fact, so state which plugin produced them. For
`aws-public`, treat month-to-date as an estimate.

### The scheduled workflow

Save as `.github/workflows/cost-push.yml`. Each run pushes one stack, so list
your stacks in the matrix. Replace `my-org/my-project` with your Pulumi
organization and project.

```yaml
name: cost-push

on:
  schedule:
    # 07:17 UTC daily. Cron times are UTC; an off-the-hour minute avoids the
    # busiest scheduling times.
    - cron: '17 7 * * *'
  workflow_dispatch:

permissions:
  contents: read

jobs:
  push:
    runs-on: ubuntu-latest
    strategy:
      fail-fast: false
      matrix:
        stack: [dev, prod]
    # Pushes of the same stack never overlap. Don't share this group with
    # the deploy workflow: a newly queued run cancels the pending one, which
    # could be a deploy.
    concurrency:
      group: cost-push-${{ matrix.stack }}
      cancel-in-progress: false
    steps:
      - uses: actions/checkout@v7
      # With no command, pulumi/actions installs the CLI and stops.
      - uses: pulumi/actions@v7
      - uses: rshade/finfocus-action@v3
        id: cost-push
        with:
          push-costs: true
          finfocus-version: v0.5.12
          install-plugins: aws-public@v0.3.1
          pulumi-stack: my-org/my-project/${{ matrix.stack }}
          pulumi-project-dir: infra
        env:
          PULUMI_ACCESS_TOKEN: ${{ secrets.PULUMI_ACCESS_TOKEN }}
          GITHUB_TOKEN: ${{ github.token }}
```

Notes on the choices:

- **Checkout is required.** finfocus finds the Pulumi project
  (`Pulumi.yaml`) in `pulumi-project-dir`.
- **Name the stack in full** (`<org>/<project>/<stack>`). The install-only
  `pulumi/actions` step never logs in, so finfocus has no organization for a
  bare name like `prod` and exits 2 with `not_logged_in`, even with a valid
  token. After `pulumi up`, a bare name works only when the recorded login
  names an organization, so the examples use the full name everywhere.
- **`GITHUB_TOKEN`** lets `plugin install` download the plugin with an
  authenticated GitHub API call. Without it, the unauthenticated rate limit
  on shared runner addresses can fail the install, and nothing is priced.
- **`fail-fast: false`** keeps one stack's failure from cancelling the
  others.
- **Pick any fixed time.** The date on `finfocus:mtd` is the UTC date of the
  run, so the time of day only decides which local morning the team sees the
  new figure. Avoid minute `0`.
- **`workflow_dispatch`** lets you run it by hand after a plugin upgrade or to
  test a change.

### The post-deploy push

Add the push as a step after `pulumi up` in your deploy job. It runs only
after the deploy step succeeds, so it never overlaps its own deploy:

```yaml
jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: pulumi/actions@v7
        with:
          command: up
          stack-name: my-org/my-project/prod
          work-dir: infra
        env:
          PULUMI_ACCESS_TOKEN: ${{ secrets.PULUMI_ACCESS_TOKEN }}
      - uses: rshade/finfocus-action@v3
        id: cost-push
        with:
          push-costs: true
          finfocus-version: v0.5.12
          install-plugins: aws-public@v0.3.1
          pulumi-stack: my-org/my-project/prod
          pulumi-project-dir: infra
        env:
          PULUMI_ACCESS_TOKEN: ${{ secrets.PULUMI_ACCESS_TOKEN }}
          GITHUB_TOKEN: ${{ github.token }}
```

### When a scheduled push meets a deploy

The scheduled push doesn't need to wait for deploys, so don't put it in the
same concurrency group as your deploy workflow. GitHub keeps at most one
pending run per group, and a newly queued run cancels the pending one, from
whichever workflow it came. A push that arrives while one deploy runs and
another waits would cancel the waiting deploy.

finfocus already handles the overlap, including with deploys from a laptop
or another repository. It reads the stack's update version before it prices
and again just before its first write, and writes nothing if a deployment is
running or the stack changed. That run fails with nothing written, and the
next push, after the deploy or the next day, publishes. finfocus doesn't
check again between its four writes, but those take seconds. A newer push
would need a whole deploy and its own pricing to finish inside that window.

### First run

1. Add `push-dry-run: true` to the scheduled workflow and run it with
   **Run workflow**. The job log lists each tag and the annotation size with
   status `skipped`, and nothing is written.
2. Check the values look right, and that the log has no warning about a
   missing total.
3. Remove `push-dry-run` and run it again. Each target should report
   `written`.
4. Check the stack's tags in the Pulumi Cloud console, or run
   `pulumi stack tag ls --stack prod`.

## Operate It

### Reading the results

```bash
# Tags for one stack
pulumi stack tag ls --stack prod

# Stacks in every project with all resources priced
pulumi stack ls --all --tag finfocus:unpriced=0

# The per-resource annotation
pulumi api -X GET \
  "/api/stacks/<org>/<project>/<stack>/annotations/finfocus-cost?source=finfocus&version=1"
```

In a later step of the same job, `steps.cost-push.outputs.cost-push-result`
holds the full JSON result, including each outcome. The examples give the
action step `id: cost-push` for this.

### Failures and what they mean

<!-- markdownlint-disable MD013 -->

| Symptom | Cause | Fix |
| --- | --- | --- |
| `pulumi CLI not found in PATH` | No `pulumi` on the runner | Add `pulumi/actions@v7` with no `command` |
| Exit 2, `not_logged_in` | `PULUMI_ACCESS_TOKEN` missing or empty, or a bare stack name in a job where no `pulumi` command has run | Pass the secret in `env`, and use `<org>/<project>/<stack>` in `pulumi-stack` |
| Failure naming stack write permission | Token can read but not write the stack | Use a token with stack write access |
| Fails naming a non-cloud backend | Stack uses `file://` or S3 | Push mode needs Pulumi Cloud |
| Run fails, nothing written, deployment in progress | Push overlapped a deploy | Nothing; the post-deploy push or the next daily run publishes |
| Warning: no total for `finfocus:projected` or `finfocus:mtd` | No installed plugin priced those resources | Add a plugin that covers the stack's provider and region |
| A tag reverts after `pulumi up` | `pulumi:tags` in `Pulumi.<stack>.yaml` uses a `finfocus:` name | Remove those keys from stack config |
| Schedule stopped running | GitHub disables schedules in public repositories after 60 days with no activity | Re-enable the workflow on the Actions tab |

<!-- markdownlint-enable MD013 -->

## Sources

finfocus and this action:

- `README.md`, section "Push Deployed Costs to Pulumi Cloud", and
  `src/cost-push.ts` in this repository
- finfocus guide
  [Publish Stack Costs to Pulumi Cloud](https://github.com/rshade/finfocus/blob/main/docs/src/content/docs/guides/pulumi-cloud-cost-push.md)
- [`aws-public` actual cost estimation](https://github.com/rshade/finfocus-plugin-aws-public/blob/main/docs/actual-cost-estimation.md)
- [`aws-ce` plugin README](https://github.com/rshade/finfocus-plugin-aws-ce),
  "Things to know about the data"

Cloud billing latency:

- [AWS: Analyzing your costs with Cost Explorer](https://docs.aws.amazon.com/console/billing/costexplorer)
- [Microsoft: Understand Cost Management data](https://learn.microsoft.com/azure/cost-management-billing/costs/understand-cost-mgt-data)
- [Microsoft: Azure Cost Management connector](https://learn.microsoft.com/en-us/power-query/connectors/azurecostmanagement)

GitHub and Pulumi:

- [GitHub: Disable and enable workflows](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/disable-and-enable-workflows)
- [GitHub community: No assurance on scheduled jobs](https://github.com/orgs/community/discussions/27130)
- [`pulumi stack ls`](https://www.pulumi.com/docs/iac/cli/commands/pulumi_stack_list/)
  and [`pulumi stack tag`](https://www.pulumi.com/docs/iac/cli/commands/pulumi_stack_tag/)
- [GitHub: Control workflow concurrency](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency)
- [`pulumi/actions` README](https://github.com/pulumi/actions/blob/main/README.md)
  (omit `command` to install only the CLI)
