#!/usr/bin/env bash
# AC-1.1: real-binary contract test for finfocus-action.
#
# Runs the finfocus commands the action runs against a real finfocus binary
# and asserts exit codes and JSON key shapes against the owner-owned fixtures
# in __tests__/fixtures/finfocus-v0.4.0/. Totals are never asserted.
#
# Usage:
#   FINFOCUS_BIN=/path/to/finfocus scripts/contract.sh
#
# Environment:
#   FINFOCUS_BIN           Path to the finfocus binary (default: finfocus from PATH)
#   CONTRACT_FIXTURE_DIR   Fixture directory to compare shapes against
#                          (default: __tests__/fixtures/finfocus-v0.4.0)

set -uo pipefail

BIN="${FINFOCUS_BIN:-finfocus}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FIXTURE_DIR="${CONTRACT_FIXTURE_DIR:-$ROOT/__tests__/fixtures/finfocus-v0.4.0}"
PLAN="$FIXTURE_DIR/aws-simple-plan.json"
# Resolve a relative/binary path to absolute: finfocus commands run from a
# scratch directory so the CLI cannot drop artifacts into the repository.
if [ "$BIN" != "finfocus" ] && [ -e "$BIN" ]; then
  BIN="$(cd "$(dirname "$BIN")" && pwd)/$(basename "$BIN")"
fi

failures=0
pass() { printf 'PASS: %s\n' "$1"; }
fail() { printf 'FAIL: %s\n' "$1" >&2; failures=$((failures + 1)); }

check_prereqs() {
  if ! command -v jq >/dev/null 2>&1; then
    echo "contract.sh: jq is required" >&2
    exit 2
  fi
  if [ ! -x "$BIN" ] && ! command -v "$BIN" >/dev/null 2>&1; then
    echo "contract.sh: finfocus binary not found: $BIN" >&2
    exit 2
  fi
  for f in aws-simple-plan.json cost-projected-aws-public.json plugin-list.txt; do
    if [ ! -f "$FIXTURE_DIR/$f" ]; then
      echo "contract.sh: missing fixture: $FIXTURE_DIR/$f" >&2
      exit 2
    fi
  done
}

# Version of the release named by FINFOCUS_BIN, as <major>.<minor>.<patch>.
release_version() {
  "$BIN" --version | grep -Eo '[0-9]+\.[0-9]+\.[0-9]+' | head -n1
}

version_at_least() {
  [ "$(printf '%s\n' "$1" "$2" | sort -V | head -n1)" = "$2" ]
}

# Run dist/index.js with the release named by FINFOCUS_BIN in its own HOME
# under $1, keeping its output in $1/action.log. Extra NAME=value arguments
# override the default inputs. With ACTION_EXPECT_FAIL=1 the run must fail.
invoke_action() {
  local tmp="$1"
  local expect_fail="${ACTION_EXPECT_FAIL:-0}"
  shift
  local version node_bin
  if [ ! -f "$ROOT/dist/index.js" ]; then
    fail "action: dist/index.js is missing. Commit the ncc build."
    return 1
  fi
  if ! node_bin=$(command -v node); then
    fail "action: node is required to run dist/index.js"
    return 1
  fi
  version=$(release_version)
  if [ -z "$version" ]; then
    fail "action: could not parse a version from $BIN --version"
    return 1
  fi

  local home="$tmp/action-home"
  local tool_cache="$tmp/tool-cache"
  local runner_temp="$tmp/runner-temp"
  mkdir -p "$home" "$tool_cache" "$runner_temp"
  : >"$tmp/github-output"
  : >"$tmp/github-path"
  : >"$tmp/github-state"

  # Do not set FINFOCUS_HOME. finfocus v0.4.0 plugin install writes plugins
  # under $HOME/.finfocus and ignores FINFOCUS_HOME, so a separate home would
  # price the plan at $0. Scoring keys and Pulumi Cloud credentials are unset so
  # no run calls a backend or writes to a stack.
  if ! (
    cd "$ROOT" || exit 1
    env -u PULUMI_HOME -u FINFOCUS_HOME -u SCORER_API_KEY -u TYPESAFE_API_KEY \
      -u PULUMI_ACCESS_TOKEN -u PULUMI_BACKEND_URL \
      HOME="$home" \
      RUNNER_TOOL_CACHE="$tool_cache" \
      RUNNER_TEMP="$runner_temp" \
      GITHUB_OUTPUT="$tmp/github-output" \
      GITHUB_PATH="$tmp/github-path" \
      GITHUB_STATE="$tmp/github-state" \
      FINFOCUS_COMMENT_PATH="$tmp/comment.md" \
      GITHUB_TOKEN="${GITHUB_TOKEN:-}" \
      INPUT_PULUMI_PLAN_JSON="$PLAN" \
      INPUT_FINFOCUS_VERSION="$version" \
      INPUT_INSTALL_PLUGINS="aws-public" \
      INPUT_POST_COMMENT="false" \
      INPUT_GITHUB_TOKEN="" \
      INPUT_INCLUDE_RECOMMENDATIONS="true" \
      INPUT_INCLUDE_SUSTAINABILITY="true" \
      INPUT_INCLUDE_ACTUAL_COSTS="false" \
      INPUT_BUDGET_AMOUNT="100" \
      INPUT_BUDGET_CURRENCY="USD" \
      INPUT_GENERATE_ARTIFACT="true" \
      INPUT_ARTIFACT_NAME="cost-report" \
      INPUT_OUTPUT_FORMAT="ndjson" \
      "$@" \
      "$node_bin" "$ROOT/dist/index.js" | tee "$tmp/action.log"
  ); then
    [ "$expect_fail" = 1 ] && return 0
    fail "action: dist/index.js failed for finfocus $version"
    return 1
  fi
  if [ "$expect_fail" = 1 ]; then
    fail "action: dist/index.js passed for finfocus $version, but a failure was expected"
    return 1
  fi
}

run_action() {
  local tmp="$1"
  invoke_action "$tmp" || return

  local cost currency carbon
  cost=$(output_value "$tmp/github-output" total-monthly-cost)
  currency=$(output_value "$tmp/github-output" currency)
  carbon=$(output_value "$tmp/github-output" total-carbon-footprint)
  if awk -v c="$cost" 'BEGIN { exit !(c+0 > 0) }' && [ -n "$currency" ]; then
    pass "action: total-monthly-cost=$cost $currency"
  else
    fail "action: expected a non-zero total-monthly-cost, got cost='$cost' currency='$currency'"
  fi
  if awk -v c="$carbon" 'BEGIN { exit !(c+0 > 0) }'; then
    pass "action: total-carbon-footprint=$carbon kg"
  else
    fail "action: total-carbon-footprint is not a positive number: '$carbon'"
  fi
  if [ -s "$tmp/comment.md" ] \
    && grep -q 'finfocus-action-comment' "$tmp/comment.md" \
    && grep -q 'Monthly Cost' "$tmp/comment.md"; then
    pass "action: wrote a PR comment body with a monthly cost"
  else
    fail "action: comment body missing marker or monthly cost"
  fi
  local report_json
  report_json=$(output_value "$tmp/github-output" report-json-path)
  if [ -n "$report_json" ] && jq -e '.summary.totalMonthly > 0' "$report_json" >/dev/null; then
    pass "action: wrote report JSON at $report_json"
  else
    fail "action: report JSON missing or empty: '$report_json'"
  fi
  local ndjson resources
  ndjson=$(output_value "$tmp/github-output" report-ndjson)
  resources=$(output_value "$tmp/github-output" total-resources)
  if [ -n "$ndjson" ] && printf '%s\n' "$ndjson" | head -n1 | jq -e '.resourceType' >/dev/null \
    && awk -v n="$resources" 'BEGIN { exit !(n+0 > 0) }'; then
    pass "action: ndjson report has $resources resources"
  else
    fail "action: ndjson output missing: resources='$resources'"
  fi
  if grep -q 'Budget Status' "$tmp/comment.md" && grep -q '100.00' "$tmp/comment.md"; then
    pass "action: budget section is populated from budget-amount"
  else
    fail "action: budget section missing from the comment"
  fi
  if grep -R -n -E "budget status --|finfocus budget" "$ROOT/src" --include='*.ts' >/dev/null; then
    fail "action: src still invokes finfocus budget status"
  else
    pass "action: src does not call finfocus budget status"
  fi
}

# Scoring with no key: scorer starts and every call is unauthenticated, which
# is enough to show scoring.plugin names an installed plugin.
run_scoring_action() {
  local tmp="$1/scoring"
  local version
  version=$(release_version)
  mkdir -p "$tmp"
  invoke_action "$tmp" \
    INPUT_INSTALL_PLUGINS="aws-public,scorer" \
    INPUT_ENABLE_JEV_SCORING="true" \
    INPUT_GENERATE_ARTIFACT="false" || return
  if grep -q 'Scoring (scorer)' "$tmp/comment.md" \
    && ! grep -q 'not found' "$tmp/comment.md"; then
    pass "action: scoring.plugin scorer resolves on finfocus $version"
  else
    fail "action: comment lacks 'Scoring (scorer)' or says not found: $(grep -m1 'Scoring' "$tmp/comment.md")"
  fi
}

# Terraform state with debug and the budget gate (issue #148). No Pulumi plan
# exists, so the gate must price the state file, recommendations (on by
# default) must be skipped, and the state's content must never reach the log.
run_terraform_state_action() {
  local tmp="$1/terraform-state"
  local marker="CONTRACT-STATE-MARKER-7f3c"
  local state="$tmp/marker.tfstate"
  mkdir -p "$tmp"
  # An explicit "actual" alert keeps the gate independent of the date: the old
  # default "forecasted" alert extrapolates by the day of the month before
  # finfocus v0.5.11 (issue #155).
  jq --arg m "$marker" '.resources[0].instances[0].attributes.user_data = $m' \
    "$1/min.tfstate" >"$state"
  invoke_action "$tmp" \
    INPUT_TERRAFORM_STATE="$state" \
    INPUT_PULUMI_PLAN_JSON="$tmp/no-such-plan.json" \
    INPUT_DEBUG="true" \
    INPUT_FAIL_ON_BUDGET_BREACH="true" \
    INPUT_BUDGET_ALERTS='[{"threshold": 100, "type": "actual"}]' \
    INPUT_GENERATE_ARTIFACT="false" || return

  if grep -q 'Skipping cost recommendations' "$tmp/action.log"; then
    pass "terraform-state action: recommendations skipped instead of reading plan.json"
  else
    fail "terraform-state action: recommendations were not skipped"
  fi
  if grep -q 'Budget within the configured amount' "$tmp/action.log"; then
    pass "terraform-state action: budget gate priced the state file"
  else
    fail "terraform-state action: budget gate did not report a pass"
  fi
  if grep -q -- "--pulumi-json" "$tmp/action.log"; then
    fail "terraform-state action: a command used --pulumi-json"
  else
    pass "terraform-state action: no command used --pulumi-json"
  fi
  if grep -q "$marker" "$tmp/action.log"; then
    fail "terraform-state action: state file content reached the job log"
  else
    pass "terraform-state action: debug log has no state file content"
  fi
}

# Debug with a Pulumi plan (issue #148): the plan's content must never reach
# the job log. The marker is the first key, so a truncated dump shows it too.
run_debug_plan_action() {
  local tmp="$1/debug-plan"
  local marker="CONTRACT-PLAN-MARKER-41d9"
  local plan="$tmp/marker-plan.json"
  mkdir -p "$tmp"
  jq --arg m "$marker" '{contractMarker: $m} + .' "$PLAN" >"$plan"
  # This run also sets comment-tag, which needs no extra action run.
  invoke_action "$tmp" \
    INPUT_PULUMI_PLAN_JSON="$plan" \
    INPUT_DEBUG="true" \
    INPUT_INCLUDE_RECOMMENDATIONS="false" \
    INPUT_GENERATE_ARTIFACT="false" \
    INPUT_COMMENT_TAG="contract-tag" || return

  if grep -q "$marker" "$tmp/action.log"; then
    fail "debug plan action: Pulumi plan content reached the job log"
  else
    pass "debug plan action: debug log has no Pulumi plan content"
  fi

  if [ "$(head -n1 "$tmp/comment.md")" = '<!-- finfocus-action-comment:contract-tag -->' ] \
    && ! grep -qF '<!-- finfocus-action-comment -->' "$tmp/comment.md"; then
    pass "comment tag: the comment carries only the tagged marker"
  else
    fail "comment tag: first line is $(head -n1 "$tmp/comment.md")"
  fi
}

# Over-budget gate with a forecasted alert (issue #155): the job fails, and the
# log shows the finfocus BUDGET STATUS block even without debug. Releases
# before v0.5.11 extrapolate forecasted alerts by the day of the month, so the
# action must warn on those and stay quiet from v0.5.11.
run_budget_breach_action() {
  local tmp="$1/budget-breach"
  local version
  version=$(release_version)
  mkdir -p "$tmp"
  # behavior-on-error warn must not soften a guardrail breach.
  ACTION_EXPECT_FAIL=1 invoke_action "$tmp" \
    INPUT_BUDGET_AMOUNT="1" \
    INPUT_BUDGET_ALERTS='[{"threshold": 100, "type": "forecasted"}]' \
    INPUT_FAIL_ON_BUDGET_BREACH="true" \
    INPUT_BEHAVIOR_ON_ERROR="warn" \
    INPUT_INCLUDE_RECOMMENDATIONS="false" \
    INPUT_GENERATE_ARTIFACT="false" || return

  # A breach fails as a GuardrailError, never as an error that left the
  # guardrail unchecked.
  if grep -q 'Budget exceeded' "$tmp/action.log" \
    && grep -q 'BUDGET STATUS' "$tmp/action.log" \
    && ! grep -q 'does not apply' "$tmp/action.log"; then
    pass "budget-breach action: failed and logged the finfocus BUDGET STATUS block"
  else
    fail "budget-breach action: log lacks 'Budget exceeded' or the BUDGET STATUS block, or calls the breach unchecked"
  fi

  local warned=0 want=0
  grep -q 'forecasts a plan.s projected cost from the day of the month' "$tmp/action.log" && warned=1
  [ "$(printf '%s\n' "$version" 0.5.11 | sort -V | head -n1)" != 0.5.11 ] && want=1
  if [ "$warned" = "$want" ]; then
    pass "budget-breach action: forecasted-alert warning matches finfocus $version (warned=$warned)"
  else
    fail "budget-breach action: forecasted-alert warning=$warned, want $want on finfocus $version"
  fi
}

# behavior-on-error warn tolerates an error, but never one that stops the run
# before a set guardrail is checked. A missing plan stops it before the
# guardrails, and leaves no report for the artifact upload to find.
run_tolerated_error_action() {
  local tmp="$1/tolerated-error"
  mkdir -p "$tmp/warn" "$tmp/guardrail" "$tmp/push"
  invoke_action "$tmp/warn" \
    INPUT_PULUMI_PLAN_JSON="$tmp/missing-plan.json" \
    INPUT_BEHAVIOR_ON_ERROR="warn" \
    INPUT_INCLUDE_RECOMMENDATIONS="false" || return
  if [ "$(output_value "$tmp/warn/github-output" tolerated-error)" = true ]; then
    pass "tolerated-error action: warn passed the job and set tolerated-error"
  else
    fail "tolerated-error action: warn passed the job without setting tolerated-error"
  fi

  ACTION_EXPECT_FAIL=1 invoke_action "$tmp/guardrail" \
    INPUT_PULUMI_PLAN_JSON="$tmp/missing-plan.json" \
    INPUT_BEHAVIOR_ON_ERROR="warn" \
    INPUT_FAIL_ON_BUDGET_BREACH="true" \
    INPUT_INCLUDE_RECOMMENDATIONS="false" || return
  if grep -q 'does not apply: the run stopped before fail-on-budget-breach was checked' \
    "$tmp/guardrail/action.log"; then
    pass "tolerated-error action: an unchecked fail-on-budget-breach failed the job under warn"
  else
    fail "tolerated-error action: failure log does not say fail-on-budget-breach was unchecked"
  fi

  # Push mode never checks fail-on-budget-breach, so warn tolerates an input
  # error there, even one raised before the action knows its mode.
  invoke_action "$tmp/push" \
    INPUT_PUSH_COSTS="true" \
    INPUT_FAIL_ON_BUDGET_BREACH="true" \
    INPUT_BEHAVIOR_ON_ERROR="warn" \
    INPUT_GROUP_BY="nope" \
    INPUT_GENERATE_ARTIFACT="false" || return
  pass "tolerated-error action: push mode tolerated an input error despite fail-on-budget-breach"
}

# Terraform plan input (issue #150). From v0.5.4 the action prices a committed
# `terraform show -json` plan, and the budget gate breaches on it with
# --terraform-plan. Earlier releases must fail with the version-gate message.
run_terraform_plan_action() {
  local tmp="$1/terraform-plan"
  local fixture="$ROOT/__tests__/fixtures/finfocus-v0.5.11/terraform-plan.json"
  local version
  version=$(release_version)
  mkdir -p "$tmp"

  if [ "$(printf '%s\n' "$version" 0.5.4 | sort -V | head -n1)" != 0.5.4 ]; then
    ACTION_EXPECT_FAIL=1 invoke_action "$tmp" \
      INPUT_TERRAFORM_PLAN_JSON="$fixture" \
      INPUT_GENERATE_ARTIFACT="false" || return
    if grep -q "terraform-plan-json needs finfocus v0.5.4 or later (installed v$version)" \
      "$tmp/action.log"; then
      pass "terraform-plan action: finfocus $version fails with the version-gate message"
    else
      fail "terraform-plan action: no version-gate message on finfocus $version"
    fi
    return
  fi

  invoke_action "$tmp" \
    INPUT_TERRAFORM_PLAN_JSON="$fixture" \
    INPUT_PULUMI_PLAN_JSON="$tmp/no-such-plan.json" \
    INPUT_FAIL_ON_BUDGET_BREACH="true" \
    INPUT_SHOW_ONLY_CHANGES="true" \
    INPUT_GENERATE_ARTIFACT="false" || return

  local cost
  cost=$(output_value "$tmp/github-output" total-monthly-cost)
  if awk -v c="$cost" 'BEGIN { exit !(c+0 > 0) }' \
    && grep -q 'finfocus-action-comment' "$tmp/comment.md" \
    && grep -q 'aws_instance.web.*✨ Create' "$tmp/comment.md"; then
    pass "terraform-plan action: total-monthly-cost=$cost and a comment row for the created instance"
  else
    fail "terraform-plan action: cost='$cost' or the comment lacks aws_instance.web as Create"
  fi
  if grep -q 'Budget within the configured amount' "$tmp/action.log"; then
    pass "terraform-plan action: budget gate priced the plan under the 100 USD budget"
  else
    fail "terraform-plan action: budget gate did not report a pass"
  fi

  # terraform show -json without a plan file prints the state, which finfocus
  # prices at zero with exit 0 and every gate would pass.
  local state_tmp="$1/terraform-plan-state-output"
  mkdir -p "$state_tmp"
  ACTION_EXPECT_FAIL=1 invoke_action "$state_tmp" \
    INPUT_TERRAFORM_PLAN_JSON="$ROOT/__tests__/fixtures/finfocus-v0.5.11/terraform-show-state.json" \
    INPUT_PULUMI_PLAN_JSON="$state_tmp/no-such-plan.json" \
    INPUT_GENERATE_ARTIFACT="false" || return
  if grep -q 'is Terraform state output, not a plan' "$state_tmp/action.log"; then
    pass "terraform-plan action: state output given as a plan fails instead of pricing at zero"
  else
    fail "terraform-plan action: state output given as a plan did not fail with the state message"
  fi

  local home="$tmp/action-home"
  if (
    cd "$ROOT" || exit 1
    env -u PULUMI_HOME FINFOCUS_HOME="$home/.finfocus" BUDGET_AMOUNT=5 \
      "$ROOT/node_modules/.bin/tsx" "$ROOT/scripts/write-budget-config.ts"
  ); then
    run_cmd "$tmp/breach.txt" "$tmp/err" \
      env -u FINFOCUS_HOME HOME="$home" "$BIN" cost projected --terraform-plan "$fixture" \
      --exit-on-threshold --exit-code 10
    if [ "$EXIT" -eq 10 ] && grep -q 'BUDGET STATUS' "$tmp/breach.txt"; then
      pass "terraform-plan budget breach: exit 10 with --terraform-plan and a 5 USD budget"
    else
      fail "terraform-plan budget breach: exit=$EXIT (want 10) err=$(tail -n1 "$tmp/err")"
    fi
  else
    fail "terraform-plan budget breach: could not write the budget with ConfigManager"
  fi
}

# Push mode (issue #163). finfocus cost push needs v0.5.12 and a Pulumi Cloud
# login, which the contract never has. From v0.5.12 the action must run cost
# push in pulumi-project-dir and surface the not_logged_in error; finfocus only
# reaches that check when it found the project. Earlier releases must fail with
# the version-gate message. pulumi-stack keeps the pulumi CLI out of the run.
run_cost_push_action() {
  local tmp="$1/cost-push"
  local project="$tmp/project"
  local version
  version=$(release_version)
  mkdir -p "$project"
  printf 'name: contract-push\nruntime: yaml\n' >"$project/Pulumi.yaml"

  ACTION_EXPECT_FAIL=1 invoke_action "$tmp/conflict" \
    INPUT_PUSH_COSTS="true" \
    INPUT_GENERATE_ARTIFACT="true" || return
  if grep -q 'remove generate-artifact or push-costs' "$tmp/conflict/action.log" \
    && ! grep -q 'Installing finfocus' "$tmp/conflict/action.log"; then
    pass "cost-push action: push-costs with generate-artifact fails before install"
  else
    fail "cost-push action: push-costs with generate-artifact did not fail before install"
  fi

  ACTION_EXPECT_FAIL=1 invoke_action "$tmp" \
    INPUT_PUSH_COSTS="true" \
    INPUT_PUSH_DRY_RUN="true" \
    INPUT_PULUMI_STACK="dev" \
    INPUT_PULUMI_PROJECT_DIR="$project" \
    INPUT_PULUMI_PLAN_JSON="$tmp/no-such-plan.json" \
    INPUT_GENERATE_ARTIFACT="false" \
    INPUT_DEBUG="true" || return

  if [ "$(printf '%s\n' "$version" 0.5.12 | sort -V | head -n1)" != 0.5.12 ]; then
    if grep -q "push-costs needs finfocus v0.5.12 or later (installed v$version)" \
      "$tmp/action.log"; then
      pass "cost-push action: finfocus $version fails with the version-gate message"
    else
      fail "cost-push action: no version-gate message on finfocus $version"
    fi
    return
  fi

  if grep -q 'cost push requires a Pulumi Cloud login' "$tmp/action.log" \
    && ! grep -q 'Running cost analysis' "$tmp/action.log"; then
    pass "cost-push action: ran cost push in the project and surfaced the login error"
  else
    fail "cost-push action: no Pulumi Cloud login error, or the plan analysis ran"
  fi
  # debug makes exec echo the command line, so this proves push-dry-run and
  # pulumi-stack reach finfocus; a lost --dry-run would write to a real stack.
  if grep -qF 'cost push --output json --dry-run --stack dev' "$tmp/action.log"; then
    pass "cost-push action: push-dry-run and pulumi-stack reach finfocus"
  else
    fail "cost-push action: finfocus cost push ran without --dry-run --stack dev"
  fi
}

# Read one GITHUB_OUTPUT value. @actions/core writes name=value, or
# name<<DELIM / value / DELIM when the toolkit uses a delimiter.
output_value() {
  local file="$1" name="$2"
  awk -v name="$name" '
    index($0, name "=") == 1 {
      print substr($0, length(name) + 2)
      exit
    }
    index($0, name "<<") == 1 {
      delim = substr($0, length(name) + 3)
      while ((getline line) > 0) {
        if (line == delim) exit
        print line
      }
      exit
    }
  ' "$file"
}

# run_cmd <outfile> <errfile> <cmd...> — captures exit code in EXIT
run_cmd() {
  local out="$1" err="$2"
  shift 2
  "$@" >"$out" 2>"$err"
  EXIT=$?
}

# assert_keys <label> <json-file> <jq-path> <fixture-file>
# Every key in the fixture at <jq-path> must still be present. Extra keys are
# additive finfocus changes: they are reported as a NOTE and do not fail.
assert_keys() {
  local label="$1" file="$2" path="$3" fixture="$4"
  local got exp missing extra
  if ! got=$(jq -Sc "$path | keys" "$file" 2>/dev/null); then
    fail "$label: output is not JSON with keys at '$path'"
    return
  fi
  exp=$(jq -Sc "$path | keys" "$fixture")
  missing=$(jq -nc --argjson g "$got" --argjson e "$exp" '$e - $g')
  extra=$(jq -nc --argjson g "$got" --argjson e "$exp" '$g - $e')
  if [ "$missing" != "[]" ]; then
    fail "$label: keys at '$path' missing $missing (got $got, fixture $exp)"
    return
  fi
  pass "$label: fixture keys at '$path' all present ($exp)"
  if [ "$extra" != "[]" ]; then
    echo "NOTE: $label: new keys at '$path': $extra (additive; consider updating the fixture)"
  fi
}

main() {
  check_prereqs
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  cd "$tmp" || exit 1

  echo "contract: binary=$BIN fixtures=$FIXTURE_DIR"

  # 1. --version
  run_cmd "$tmp/out" "$tmp/err" "$BIN" --version
  if [ "$EXIT" -eq 0 ] && grep -Eq 'v?[0-9]+\.[0-9]+\.[0-9]+' "$tmp/out"; then
    pass "--version: exit 0, version string: $(head -n1 "$tmp/out")"
  else
    fail "--version: exit=$EXIT out=$(head -n1 "$tmp/out")"
  fi

  # 2. plugin install aws-public (idempotent: an existing install is fine)
  run_cmd "$tmp/out" "$tmp/err" "$BIN" plugin install aws-public
  if [ "$EXIT" -eq 0 ]; then
    pass "plugin install aws-public: exit 0"
  elif grep -q 'already installed' "$tmp/err"; then
    pass "plugin install aws-public: already installed (exit=$EXIT accepted)"
  else
    fail "plugin install aws-public: exit=$EXIT err=$(tail -n1 "$tmp/err")"
  fi

  # 3. plugin list — header columns must match the fixture header
  run_cmd "$tmp/out" "$tmp/err" "$BIN" plugin list
  local fixture_header live_header
  fixture_header=$(head -n1 "$FIXTURE_DIR/plugin-list.txt" | awk '{print $1, $2, $3}')
  live_header=$(head -n1 "$tmp/out" | awk '{print $1, $2, $3}')
  if [ "$EXIT" -eq 0 ] && [ "$live_header" = "$fixture_header" ]; then
    pass "plugin list: exit 0, header '$live_header'"
  else
    fail "plugin list: exit=$EXIT header='$live_header' fixture='$fixture_header'"
  fi
  if grep -q 'aws-public' "$tmp/out"; then
    pass "plugin list: aws-public present"
  else
    fail "plugin list: aws-public missing from output"
  fi

  # 4. cost projected --pulumi-json <plan> --output json
  run_cmd "$tmp/proj.json" "$tmp/err" \
    "$BIN" cost projected --pulumi-json "$PLAN" --output json
  if [ "$EXIT" -ne 0 ]; then
    fail "cost projected: exit=$EXIT err=$(tail -n1 "$tmp/err")"
  else
    pass "cost projected: exit 0"
    assert_keys "cost projected" "$tmp/proj.json" "." \
      "$FIXTURE_DIR/cost-projected-aws-public.json"
    assert_keys "cost projected" "$tmp/proj.json" ".finfocus" \
      "$FIXTURE_DIR/cost-projected-aws-public.json"
    assert_keys "cost projected" "$tmp/proj.json" ".finfocus.summary" \
      "$FIXTURE_DIR/cost-projected-aws-public.json"
    if jq -e '.finfocus.summary.totalMonthly | type == "number"' "$tmp/proj.json" >/dev/null; then
      pass "cost projected: .finfocus.summary.totalMonthly is a number"
    else
      fail "cost projected: .finfocus.summary.totalMonthly is not a number"
    fi
  fi

  # 5. cost recommendations --pulumi-json <plan> --output json
  run_cmd "$tmp/rec.json" "$tmp/err" \
    "$BIN" cost recommendations --pulumi-json "$PLAN" --output json
  if [ "$EXIT" -ne 0 ]; then
    fail "cost recommendations: exit=$EXIT err=$(tail -n1 "$tmp/err")"
  else
    if jq -e '
      (.summary | type == "object")
      and (.summary.total_count | type == "number")
      and (.summary.total_savings | type == "number")
      and (.summary.currency | type == "string")
      and (.summary.count_by_action_type | type == "object")
      and (.recommendations | type == "array")
    ' "$tmp/rec.json" >/dev/null; then
      pass "cost recommendations: exit 0, summary/recommendations shape OK"
    else
      fail "cost recommendations: unexpected JSON shape: $(head -c 200 "$tmp/rec.json")"
    fi
  fi

  # 6. cost actual --pulumi-json <plan> --from <d> --to <d> --output json
  run_cmd "$tmp/act.json" "$tmp/err" \
    "$BIN" cost actual --pulumi-json "$PLAN" --from 2026-09-26 --to 2026-10-03 --output json
  if [ "$EXIT" -ne 0 ]; then
    fail "cost actual: exit=$EXIT err=$(tail -n1 "$tmp/err")"
  else
    if jq -e 'type == "array" and (all(.[]; has("resourceType") and has("monthly")))' \
      "$tmp/act.json" >/dev/null; then
      pass "cost actual: exit 0, JSON array of costed resources"
    else
      fail "cost actual: unexpected JSON shape: $(head -c 200 "$tmp/act.json")"
    fi
  fi

  # 7. guardrail call shape (AC-2.2): the exact arguments guardrails.ts uses
  # for threshold checks. With no budget configured this must exit 0.
  run_cmd "$tmp/guard.json" "$tmp/err" \
    "$BIN" cost projected --pulumi-json "$PLAN" \
    --exit-on-threshold --exit-code 10 --output json
  if [ "$EXIT" -eq 0 ] && jq -e '.finfocus.summary.totalMonthly | type == "number"' \
    "$tmp/guard.json" >/dev/null; then
    pass "guardrail call shape: --pulumi-json --exit-on-threshold --exit-code 10 exits 0"
  else
    fail "guardrail call shape: exit=$EXIT err=$(tail -n1 "$tmp/err")"
  fi

  # 8. budget breach after plugin install has created config.hujson.
  # finfocus migrates config.yaml only when config.hujson does not exist yet.
  # A yaml budget written afterwards is ignored, so --exit-on-threshold never
  # fires. ConfigManager must merge cost.budgets.global into the hujson file
  # and leave installed_plugins in place.
  local home="$tmp/finfocus-home"
  mkdir -p "$home"
  if [ -d "$HOME/.finfocus/plugins" ]; then
    cp -r "$HOME/.finfocus/plugins" "$home/plugins"
  fi
  cat > "$home/config.hujson" <<'EOF'
{
  // plugin install records this before the action writes the budget
  "installed_plugins": [
    {"name": "aws-public", "version": "v0.2.0", "url": "https://example.com/aws-public"},
  ],
}
EOF
  cat > "$home/config.yaml" <<'EOF'
cost:
  budgets:
    global:
      amount: 5.00
      currency: USD
      period: monthly
      alerts:
        - threshold: 80
          type: actual
        - threshold: 100
          type: forecasted
EOF
  run_cmd "$tmp/breach.txt" "$tmp/err" \
    env FINFOCUS_HOME="$home" "$BIN" cost projected --pulumi-json "$PLAN" \
    --exit-on-threshold --exit-code 10
  if [ "$EXIT" -eq 0 ]; then
    pass "budget yaml ignored once config.hujson exists (exit 0)"
  else
    fail "budget yaml was honored beside config.hujson: exit=$EXIT (want 0)"
  fi

  if [ ! -x "$ROOT/node_modules/.bin/tsx" ]; then
    fail "budget write: $ROOT/node_modules/.bin/tsx is missing. Run npm ci before scripts/contract.sh"
  elif ! (
    cd "$ROOT" || exit 1
    env -u PULUMI_HOME FINFOCUS_HOME="$home" \
      BUDGET_AMOUNT=5 \
      BUDGET_CURRENCY=USD \
      BUDGET_PERIOD=monthly \
      BUDGET_ALERTS='[{"threshold":80,"type":"actual"},{"threshold":100,"type":"forecasted"}]' \
      "$ROOT/node_modules/.bin/tsx" "$ROOT/scripts/write-budget-config.ts"
  ); then
    fail "budget write: ConfigManager.writeConfig failed"
  elif jq -e '
    .installed_plugins[0].name == "aws-public"
    and .cost.budgets.global.amount == 5
    and .cost.budgets.global.currency == "USD"
    and .cost.budgets.global.period == "monthly"
  ' "$home/config.hujson" >/dev/null; then
    pass "budget write: merged cost.budgets.global into config.hujson and kept installed_plugins"
  else
    fail "budget write: config.hujson missing budget or plugins: $(cat "$home/config.hujson")"
  fi

  run_cmd "$tmp/breach.txt" "$tmp/err" \
    env FINFOCUS_HOME="$home" "$BIN" cost projected --pulumi-json "$PLAN" \
    --exit-on-threshold --exit-code 10
  if [ "$EXIT" -eq 10 ] && grep -q 'BUDGET STATUS' "$tmp/breach.txt"; then
    pass "budget breach: exit 10 with BUDGET STATUS block after hujson merge"
  else
    fail "budget breach: exit=$EXIT (want 10) out=$(grep -c 'BUDGET STATUS' "$tmp/breach.txt") BUDGET STATUS block(s) err=$(tail -n1 "$tmp/err")"
  fi

  # Issue #155: with no budget-alerts, the $23.03 plan (92.1% of $25) passes.
  # PostgreSQL 18 stays in RDS standard support through February 2031,
  # keeping Extended Support fees out of this case until then (#191).
  if [ -x "$ROOT/node_modules/.bin/tsx" ] && (
    cd "$ROOT" || exit 1
    env -u PULUMI_HOME FINFOCUS_HOME="$home" BUDGET_AMOUNT=25 \
      "$ROOT/node_modules/.bin/tsx" "$ROOT/scripts/write-budget-config.ts"
  ); then
    run_cmd "$tmp/under.txt" "$tmp/err" \
      env FINFOCUS_HOME="$home" "$BIN" cost projected \
      --pulumi-json "$ROOT/__tests__/fixtures/contract/aws-budget-under-threshold-plan.json" \
      --exit-on-threshold --exit-code 10
    if [ "$EXIT" -eq 0 ] && grep -q 'BUDGET STATUS' "$tmp/under.txt"; then
      pass "default budget alerts: the under-budget plan passes the gate (exit 0)"
    else
      fail "default budget alerts: exit=$EXIT (want 0) $(grep -E 'Projected|Status' "$tmp/under.txt" | tr '\n' ' ')"
    fi
  else
    fail "default budget alerts: could not write the budget with ConfigManager"
  fi

  # v0.4.0 prints the budgets struct with fmt's default format, which does not
  # include the amount. A missing budget is the single token <nil>. Exit 10
  # above is what proves the amount was loaded.
  run_cmd "$tmp/get.txt" "$tmp/err" \
    env FINFOCUS_HOME="$home" "$BIN" config get cost.budgets
  local got
  got=$(tr -d '[:space:]' < "$tmp/get.txt")
  if [ "$EXIT" -eq 0 ] && [ -n "$got" ] && [ "$got" != "<nil>" ]; then
    pass "config get cost.budgets returns a budget (not <nil>)"
  else
    fail "config get cost.budgets: exit=$EXIT out=$(head -c 200 "$tmp/get.txt") err=$(tail -n1 "$tmp/err")"
  fi

  # 9. subcommand existence: every finfocus subcommand the action runs must
  # exist in the binary's help. Guards against dead calls like the removed
  # `finfocus budget status` (no such command in v0.4.0).
  local subcommands=(
    "cost projected"
    "cost recommendations"
    "cost recommendations dismiss"
    "cost recommendations snooze"
    "cost cluster"
    "cost actual"
    "cost estimate"
    "overview"
    "plugin install"
    "plugin list"
  )
  for sub in "${subcommands[@]}"; do
    # shellcheck disable=SC2086 # intentional word splitting of the subcommand
    run_cmd "$tmp/out" "$tmp/err" "$BIN" $sub --help
    if [ "$EXIT" -eq 0 ]; then
      pass "subcommand exists: $sub --help exits 0"
    else
      fail "subcommand missing: '$sub' --help exited $EXIT: $(tail -n1 "$tmp/err")"
    fi
  done

  # 10. cost estimate single-resource shape (AC-4.1): the exact arguments
  # analyze.ts runEstimate builds from the estimate-spec input. Only the
  # single-resource mode is exposed; plan-based --modify cannot match Pulumi
  # URNs in v0.4.0.
  run_cmd "$tmp/est.json" "$tmp/err" \
    "$BIN" cost estimate --provider aws \
    --resource-type aws:ec2/instance:Instance \
    --property instanceType=m5.large --region us-east-1 --output json
  if [ "$EXIT" -ne 0 ]; then
    fail "cost estimate: exit=$EXIT err=$(tail -n1 "$tmp/err")"
  else
    if jq -e '
      (.resource | type == "object")
      and (.baseline | type == "object")
      and (.modified | type == "object")
      and (.totalChange | type == "number")
      and (.deltas | type == "array")
      and (.modified.monthly | type == "number")
    ' "$tmp/est.json" >/dev/null; then
      pass "cost estimate: exit 0, estimate report shape OK"
    else
      fail "cost estimate: unexpected JSON shape: $(head -c 200 "$tmp/est.json")"
    fi
  fi

  # 11. terraform state input (AC-4.2): cost projected --terraform-state must
  # exit 0 with the same envelope shape. The tfstate below is test INPUT
  # (hand-written minimal v4 state, one t3.micro aws_instance), not captured
  # finfocus output.
  cat > "$tmp/min.tfstate" <<'EOF'
{
  "version": 4,
  "terraform_version": "1.5.0",
  "serial": 1,
  "lineage": "00000000-0000-0000-0000-000000000000",
  "outputs": {},
  "resources": [
    {
      "mode": "managed",
      "type": "aws_instance",
      "name": "web",
      "provider": "provider[\"registry.terraform.io/hashicorp/aws\"]",
      "instances": [
        {
          "schema_version": 0,
          "attributes": {
            "id": "i-0123456789abcdef0",
            "arn": "arn:aws:ec2:us-east-1:123456789012:instance/i-0123456789abcdef0",
            "instance_type": "t3.micro",
            "ami": "ami-04681a1dbd79675a5",
            "region": "us-east-1"
          }
        }
      ]
    }
  ],
  "check_results": null
}
EOF
  run_cmd "$tmp/tf.json" "$tmp/err" \
    "$BIN" cost projected --terraform-state "$tmp/min.tfstate" --output json
  if [ "$EXIT" -eq 0 ] && jq -e '
      (.finfocus | type == "object")
      and (.finfocus.summary.totalMonthly | type == "number")
      and (.finfocus.resources | type == "array")
    ' "$tmp/tf.json" >/dev/null; then
    pass "terraform-state: exit 0, finfocus envelope shape OK"
  else
    fail "terraform-state: exit=$EXIT err=$(tail -n1 "$tmp/err")"
  fi

  # 12. issue #89 flags that exist on v0.4.0 and v0.4.3. --state-only is an
  # overview flag. cost projected must not grow that flag or the action would
  # pass it to the wrong command.
  run_cmd "$tmp/out" "$tmp/err" "$BIN" cost cluster --help
  if [ "$EXIT" -eq 0 ] && grep -q -- '--group-by' "$tmp/out" && grep -q -- '--selector' "$tmp/out"; then
    pass "cost cluster: --group-by and --selector are listed"
  else
    fail "cost cluster --help missing --group-by or --selector (exit=$EXIT)"
  fi

  run_cmd "$tmp/out" "$tmp/err" "$BIN" cost recommendations --help
  if [ "$EXIT" -eq 0 ] && grep -q -- '--no-scoring' "$tmp/out" && grep -q -- '--include-dismissed' "$tmp/out"; then
    pass "cost recommendations: --no-scoring and --include-dismissed are listed"
  else
    fail "cost recommendations --help missing scoring or dismissal flags (exit=$EXIT)"
  fi

  run_cmd "$tmp/out" "$tmp/err" "$BIN" overview --help
  if [ "$EXIT" -eq 0 ] && grep -q -- '--state-only' "$tmp/out" && grep -q -- '--pulumi-state' "$tmp/out"; then
    pass "overview: --state-only and --pulumi-state are listed"
  else
    fail "overview --help missing --state-only (exit=$EXIT)"
  fi

  run_cmd "$tmp/out" "$tmp/err" "$BIN" cost projected --help
  if [ "$EXIT" -eq 0 ] && ! grep -Eq '^[[:space:]]+--state-only' "$tmp/out"; then
    pass "cost projected: --state-only is not a projected flag"
  else
    fail "cost projected --help lists --state-only; the action must not pass it there"
  fi

  # 13. kubernetes and scorer are registry names the action accepts.
  run_cmd "$tmp/plugins.json" "$tmp/err" "$BIN" plugin list --available --output json
  if [ "$EXIT" -eq 0 ] && jq -e '
      (map(.name) | index("kubernetes")) != null
      and (map(.name) | index("scorer")) != null
    ' "$tmp/plugins.json" >/dev/null; then
    pass "plugin registry: kubernetes and scorer are listed"
  else
    fail "plugin list --available missing kubernetes or scorer (exit=$EXIT)"
  fi

  # 14. break check: an unknown flag must fail. A finfocus release that starts
  # accepting every flag, or a wrapper that ignores exit codes, fails this.
  run_cmd "$tmp/out" "$tmp/err" "$BIN" cost projected --not-a-real-flag
  if [ "$EXIT" -ne 0 ]; then
    pass "break check: cost projected --not-a-real-flag exits $EXIT"
  else
    fail "break check: unknown flag exited 0"
  fi

  # A missing plan is a finfocus validation_error (exit 2), never the
  # action-owned budget breach code 10.
  run_cmd "$tmp/bad-plan.json" "$tmp/err" \
    "$BIN" cost projected --pulumi-json "$tmp/does-not-exist.json" \
    --exit-on-threshold --exit-code 10 --output json
  if [ "$EXIT" -eq 2 ] && grep -q 'validation_error' "$tmp/err"; then
    pass "bad plan: exit 2 validation_error, not a budget breach"
  else
    fail "bad plan: exit=$EXIT (want 2 validation_error) err=$(head -c 240 "$tmp/err")"
  fi

  # 15. resource filter (issue #20): --filter is a cost projected flag.
  # type= matches a case-insensitive substring. The aws-simple plan has one EC2
  # instance, so type=ec2 keeps exactly that resource.
  run_cmd "$tmp/out" "$tmp/err" "$BIN" cost projected --help
  if [ "$EXIT" -eq 0 ] && grep -q -- '--filter' "$tmp/out"; then
    pass "cost projected: --filter is listed"
  else
    fail "cost projected --help missing --filter (exit=$EXIT)"
  fi

  run_cmd "$tmp/filtered.json" "$tmp/err" \
    "$BIN" cost projected --pulumi-json "$PLAN" --filter 'type=ec2' --output json
  if [ "$EXIT" -eq 0 ] && jq -e '
      (.finfocus.resources | length) == 1
      and (.finfocus.resources[0].resourceType | test("ec2"; "i"))
    ' "$tmp/filtered.json" >/dev/null; then
    pass "cost projected --filter type=ec2: one ec2 resource"
  else
    fail "cost projected --filter type=ec2: exit=$EXIT err=$(tail -n1 "$tmp/err")"
  fi

  # 16. Run the built action against this finfocus release. The action downloads
  # that release, installs aws-public, and writes the PR comment body to
  # FINFOCUS_COMMENT_PATH instead of calling GitHub.
  run_action "$tmp"

  # 17. Scoring resolves the plugin the release ships (issue #149).
  run_scoring_action "$tmp"

  # 18. Terraform state with debug and fail-on-budget-breach (issue #148).
  run_terraform_state_action "$tmp"

  # 19. Debug with a Pulumi plan never logs the plan (issue #148).
  run_debug_plan_action "$tmp"

  # 20. Over-budget gate logs why it failed (issue #155).
  run_budget_breach_action "$tmp"

  # 21. behavior-on-error tolerates errors, never an unchecked guardrail.
  run_tolerated_error_action "$tmp"

  # 22. Terraform plan input, or its version gate (issue #150).
  run_terraform_plan_action "$tmp"

  # 23. Push mode reaches Pulumi Cloud login, or its version gate (issue #163).
  run_cost_push_action "$tmp"

  # 24. cost forecast shape check (issue #151). On finfocus v0.4.5+, assert
  # exit 0, a forecast series of length 4 (months 0..3), and numeric values.
  local version
  version=$(release_version)
  if version_at_least "$version" "0.4.5"; then
    run_cmd "$tmp/forecast.json" "$tmp/err" \
      "$BIN" cost forecast --pulumi-json "$PLAN" --months 3 --no-history --output json
    if [ "$EXIT" -eq 0 ] && jq -e '
      (.finfocus // .) |
      [.series[] | select(.name == "forecast")] |
      length == 1 and (.[0].points | length == 4 and all(.[]; (.value | type) == "number" and (.time | type) == "string"))
    ' "$tmp/forecast.json" >/dev/null; then
      pass "cost forecast: exit 0, forecast series of length 4 with numeric values"
    else
      fail "cost forecast: exit=$EXIT err=$(tail -n1 "$tmp/err")"
    fi
  else
    pass "cost forecast: skipped CLI call on finfocus $version (< 0.4.5)"
  fi

  # 25. Cost anomalies shape check on v0.5.4+ or version-gate warning on older releases (issue #152).
  local state_fixture="$ROOT/__tests__/fixtures/contract/aws-simple-state.json"
  if version_at_least "$version" "0.5.4"; then
    run_cmd "$tmp/anomalies.json" "$tmp/err" \
      "$BIN" cost anomalies --pulumi-state "$state_fixture" --pulumi-json "$PLAN" --output json
    if [ "$EXIT" -eq 0 ] && jq -e '
        (.considered | type == "number")
        and (.anomalies | type == "array")
      ' "$tmp/anomalies.json" >/dev/null; then
      pass "cost anomalies: exit 0, considered numeric and anomalies array"
    else
      fail "cost anomalies: exit=$EXIT err=$(tail -n1 "$tmp/err")"
    fi
  else
    local anom_tmp="$tmp/anomalies-old"
    mkdir -p "$anom_tmp"
    invoke_action "$anom_tmp" \
      INPUT_INCLUDE_ANOMALIES="true" \
      INPUT_INCLUDE_RECOMMENDATIONS="false" \
      INPUT_GENERATE_ARTIFACT="false"
    if grep -q 'include-anomalies needs finfocus v0.5.4 or later' "$anom_tmp/action.log"; then
      pass "cost anomalies: warned and completed on finfocus $version"
    else
      fail "cost anomalies: missing version-gate warning on finfocus $version"
    fi
  fi

  # 26. Scheduled drift report contract check on v0.5.4+ (issue #153).
  if version_at_least "$version" "0.5.4"; then
    local drift_tmp="$tmp/drift-report"
    mkdir -p "$drift_tmp"
    local drift_summary="$drift_tmp/step-summary.md"
    : > "$drift_summary"
    GITHUB_REPOSITORY="${GITHUB_REPOSITORY:-local/contract}" \
    GITHUB_EVENT_NAME="schedule" \
    GITHUB_EVENT_PATH="" \
    GITHUB_STEP_SUMMARY="$drift_summary" \
    invoke_action "$drift_tmp" \
      INPUT_GITHUB_TOKEN="" \
      INPUT_STATE_ONLY="true" \
      INPUT_PULUMI_STATE_JSON="$state_fixture" \
      INPUT_PULUMI_PLAN_JSON="$drift_tmp/no-plan.json" \
      INPUT_DRIFT_REPORT="true" \
      INPUT_INCLUDE_ANOMALIES="true" \
      INPUT_INCLUDE_RECOMMENDATIONS="false" \
      INPUT_GENERATE_ARTIFACT="false"
    if grep -q 'Scheduled Cost Drift Report' "$drift_summary" && grep -q 'Cost Anomalies' "$drift_summary"; then
      pass "drift report: summary contains heading and anomalies section"
    else
      fail "drift report: summary missing heading or anomalies section"
    fi
  else
    pass "drift report: skipped contract run on finfocus $version (< 0.5.4)"
  fi

  echo
  if [ "$failures" -gt 0 ]; then
    echo "contract: $failures check(s) FAILED"
    exit 1
  fi
  echo "contract: all checks passed"
}

main "$@"
