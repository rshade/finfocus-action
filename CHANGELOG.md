# Changelog

## [3.4.1](https://github.com/rshade/finfocus-action/compare/v3.4.0...v3.4.1) (2026-12-25)


### Documentation

* update README and project docs for v3.4.0 ([#226](https://github.com/rshade/finfocus-action/issues/226)) ([cdd14da](https://github.com/rshade/finfocus-action/commit/cdd14dacd66dd05addb808a28436f213d61b9a45))

## [3.4.0](https://github.com/rshade/finfocus-action/compare/v3.3.0...v3.4.0) (2026-12-22)


### Added

* **anomalies:** add opt-in cost anomalies section ([#222](https://github.com/rshade/finfocus-action/issues/222)) ([6dee755](https://github.com/rshade/finfocus-action/commit/6dee7557dc044d56de98c1faceb45ea9e9a52f64)), refs [#152](https://github.com/rshade/finfocus-action/issues/152)
* **budget:** add budget-scope input for stack-level gating ([#218](https://github.com/rshade/finfocus-action/issues/218)) ([f72cac1](https://github.com/rshade/finfocus-action/commit/f72cac18c3c5f2d3c889489a2c7157e172b40b76)), refs [#212](https://github.com/rshade/finfocus-action/issues/212)
* **forecast:** delegate include-forecast to finfocus cost forecast ([#221](https://github.com/rshade/finfocus-action/issues/221)) ([11e64ff](https://github.com/rshade/finfocus-action/commit/11e64ff8be01811d58ea1c29c78b57a1c867503d)), refs [#151](https://github.com/rshade/finfocus-action/issues/151)
* **guardrails:** add bypass-label override with recorded marker ([#220](https://github.com/rshade/finfocus-action/issues/220)) ([08c99b2](https://github.com/rshade/finfocus-action/commit/08c99b2f5275a77ed18bec9e07d21927bd46fe14)), refs [#139](https://github.com/rshade/finfocus-action/issues/139)
* **report:** add scheduled drift report to step summary and tracking issue ([#223](https://github.com/rshade/finfocus-action/issues/223)) ([059ab44](https://github.com/rshade/finfocus-action/commit/059ab44e9c661c6532ab4d9474834570623ea976)), refs [#153](https://github.com/rshade/finfocus-action/issues/153)
* **sustainability:** compute carbon diff from beforeSustainability ([#219](https://github.com/rshade/finfocus-action/issues/219)) ([188366d](https://github.com/rshade/finfocus-action/commit/188366d1395d81390f6ac07e6316df40808c8f1f)), refs [#194](https://github.com/rshade/finfocus-action/issues/194)


### Fixed

* **guardrails:** handle beforeError in fail-on-cost-increase ([#217](https://github.com/rshade/finfocus-action/issues/217)) ([8abd3e8](https://github.com/rshade/finfocus-action/commit/8abd3e8f7f298645ec52b895a4637c2b03746610)), refs [#209](https://github.com/rshade/finfocus-action/issues/209)
* **install:** authenticate GitHub release lookups and plugin installs ([#214](https://github.com/rshade/finfocus-action/issues/214)) ([5fbf550](https://github.com/rshade/finfocus-action/commit/5fbf550aaa205ae59022f5267f5a2c2ef482991d)), refs [#211](https://github.com/rshade/finfocus-action/issues/211)
* **sustainability:** include unchanged stack resources in carbon total ([#216](https://github.com/rshade/finfocus-action/issues/216)) ([857c167](https://github.com/rshade/finfocus-action/commit/857c167d9ca27604dc06a8d286fcd98585fa2520)), refs [#206](https://github.com/rshade/finfocus-action/issues/206)

## [3.3.0](https://github.com/rshade/finfocus-action/compare/v3.2.0...v3.3.0) (2026-12-21)


### Added

* **comment:** show support-lifecycle warnings in the PR comment ([#213](https://github.com/rshade/finfocus-action/issues/213)) ([a90ccb4](https://github.com/rshade/finfocus-action/commit/a90ccb4872db24b4f40be49e5bf03297f30ad426)), refs [#179](https://github.com/rshade/finfocus-action/issues/179)


### Fixed

* apply behavior-on-error to errors, never to guardrails ([#193](https://github.com/rshade/finfocus-action/issues/193)) ([29cf635](https://github.com/rshade/finfocus-action/commit/29cf6359dd5c38703f4e23d6da1d2a047710f73e))


### Documentation

* **readme:** link the finfocus.dev docs page ([#189](https://github.com/rshade/finfocus-action/issues/189)) ([3999ec5](https://github.com/rshade/finfocus-action/commit/3999ec5a901060b204849bd4f1886b6732339a24))

## [3.2.0](https://github.com/rshade/finfocus-action/compare/v3.1.1...v3.2.0) (2026-12-07)


### Added

* add comment-tag to give a job its own PR comment ([#181](https://github.com/rshade/finfocus-action/issues/181)) ([772df96](https://github.com/rshade/finfocus-action/commit/772df963f0dd63937de1a546c137c45dd62725fe))
* show plugin budgets in the PR comment when budget-amount is unset ([#188](https://github.com/rshade/finfocus-action/issues/188)) ([121b5cb](https://github.com/rshade/finfocus-action/commit/121b5cb2f9af380710400fcc2693a7ed3d3d2fd9)), closes [#187](https://github.com/rshade/finfocus-action/issues/187)


### Documentation

* add the FinFocus logo to the README ([#186](https://github.com/rshade/finfocus-action/issues/186)) ([8d451d2](https://github.com/rshade/finfocus-action/commit/8d451d20c58d65c65242ef28dffe518437d18c83))
* **push:** pin aws-public v0.3.1 in the daily cost push guide ([#182](https://github.com/rshade/finfocus-action/issues/182)) ([d12df0e](https://github.com/rshade/finfocus-action/commit/d12df0ef128db0ced21092998773e83ba46db3a3))

## [3.1.1](https://github.com/rshade/finfocus-action/compare/v3.1.0...v3.1.1) (2026-12-04)


### Fixed

* show the Pulumi stack total as the projected monthly cost ([#180](https://github.com/rshade/finfocus-action/issues/180)) ([0396032](https://github.com/rshade/finfocus-action/commit/0396032c24acdb0eae6a71b4cfe27a857fe3ac89))


### Documentation

* **claude:** say finfocus reads the stack version twice ([#178](https://github.com/rshade/finfocus-action/issues/178)) ([913c1b1](https://github.com/rshade/finfocus-action/commit/913c1b141b07c15ca2bf636770192f0df945dbf2))
* **push:** add a daily cost push guide and correct the pulumi CLI requirement ([#176](https://github.com/rshade/finfocus-action/issues/176)) ([7ccc29d](https://github.com/rshade/finfocus-action/commit/7ccc29d58c2da73c6bc130b4921346e7336ddf49))

## [3.1.0](https://github.com/rshade/finfocus-action/compare/v3.0.0...v3.1.0) (2026-12-02)


### Added

* **push:** publish deployed stack costs to Pulumi Cloud with push-costs ([#175](https://github.com/rshade/finfocus-action/issues/175)) ([3acb1ed](https://github.com/rshade/finfocus-action/commit/3acb1ed176b7f6c532b145710a0e3b76a2f65fb7)), closes [#163](https://github.com/rshade/finfocus-action/issues/163)
* **terraform:** price Terraform and OpenTofu plans with terraform-plan-json ([#172](https://github.com/rshade/finfocus-action/issues/172)) ([647d850](https://github.com/rshade/finfocus-action/commit/647d850a66d0fd64c0cb7beefbcce715a66e2505)), closes [#150](https://github.com/rshade/finfocus-action/issues/150)


### Fixed

* **budget:** default to one 100% alert so the budget gate fails only over budget ([#171](https://github.com/rshade/finfocus-action/issues/171)) ([4e9675b](https://github.com/rshade/finfocus-action/commit/4e9675b5fdcc01311fb1597f622775460b89f2ac)), closes [#155](https://github.com/rshade/finfocus-action/issues/155)
* **terraform-state:** keep state out of debug logs and gate on the state file ([#170](https://github.com/rshade/finfocus-action/issues/170)) ([e924151](https://github.com/rshade/finfocus-action/commit/e924151042f844a4ec5a7a539e3f95a24cb75cdd)), closes [#148](https://github.com/rshade/finfocus-action/issues/148)

## [3.0.0](https://github.com/rshade/finfocus-action/compare/v2.1.1...v3.0.0) (2026-12-02)


### ⚠ BREAKING CHANGES

* require finfocus v0.5.0 and configure only the scorer plugin ([#167](https://github.com/rshade/finfocus-action/issues/167))

### Added

* require finfocus v0.5.0 and configure only the scorer plugin ([#167](https://github.com/rshade/finfocus-action/issues/167)) ([721e63e](https://github.com/rshade/finfocus-action/commit/721e63e900e0b7ab7272829d0d41148883800144))

## [2.1.1](https://github.com/rshade/finfocus-action/compare/v2.1.0...v2.1.1) (2026-12-02)


### Fixed

* **analyzer:** install pulumi-language-finfocus for Pulumi 3.270+ ([#166](https://github.com/rshade/finfocus-action/issues/166)) ([7122257](https://github.com/rshade/finfocus-action/commit/7122257d6659011c7408f5a612764a92866c2776))
* **scoring:** use the scorer plugin on finfocus v0.5+ ([#165](https://github.com/rshade/finfocus-action/issues/165)) ([5162b30](https://github.com/rshade/finfocus-action/commit/5162b306d290849bf25d94f20d9f4299a42088da)), closes [#149](https://github.com/rshade/finfocus-action/issues/149)


### Documentation

* fix registry plugin names in setup examples ([#147](https://github.com/rshade/finfocus-action/issues/147)) ([f0d78ff](https://github.com/rshade/finfocus-action/commit/f0d78fff275e8b272f550d350b191f97e60c4882))
* sync roadmap with shipped releases and refresh CONTEXT.md bound… ([#143](https://github.com/rshade/finfocus-action/issues/143)) ([c00ad83](https://github.com/rshade/finfocus-action/commit/c00ad839581f62e59fd0e91ab67621e1a5eb184e))
* track finfocus v0.5.x catch-up issues and correct CLAUDE.md ([#154](https://github.com/rshade/finfocus-action/issues/154)) ([4d5c10a](https://github.com/rshade/finfocus-action/commit/4d5c10a046878c82f328b123d27543a8908d7df0))

## [2.1.0](https://github.com/rshade/finfocus-action/compare/v2.0.0...v2.1.0) (2026-10-22)


### Added

* filter and group cost comments ([#106](https://github.com/rshade/finfocus-action/issues/106)) ([0dab1f4](https://github.com/rshade/finfocus-action/commit/0dab1f4bdc686ed130c3e417b6dd01620d2302c7)), closes [#20](https://github.com/rshade/finfocus-action/issues/20)
* **forecast:** hold the current monthly total when there is no history ([#133](https://github.com/rshade/finfocus-action/issues/133)) ([74fc107](https://github.com/rshade/finfocus-action/commit/74fc107053b15a8a53b33572200992a8ee7f4f41))
* **output:** add NDJSON reports and name the artifact when rows are capped ([#132](https://github.com/rshade/finfocus-action/issues/132)) ([ea77c2b](https://github.com/rshade/finfocus-action/commit/ea77c2ba72c0464205bf889004f9e756dc3a5911))
* **output:** write the projected report as a JSON artifact ([#131](https://github.com/rshade/finfocus-action/issues/131)) ([89fe9af](https://github.com/rshade/finfocus-action/commit/89fe9af84071c4d436601dfc2d1b2409c975bdd9))


### Fixed

* **budget:** drop the unused budget status parser ([#130](https://github.com/rshade/finfocus-action/issues/130)) ([e0a6e40](https://github.com/rshade/finfocus-action/commit/e0a6e401501af0a15a66b69bb8cfe61fa549f1d8))
* **budget:** merge cost.budgets into config.hujson ([#122](https://github.com/rshade/finfocus-action/issues/122)) ([c6360d5](https://github.com/rshade/finfocus-action/commit/c6360d5d6ac14431f8b4de3dfe5e1ef0a041378f))
* **comment:** normalize carbon units and use one savings figure ([#121](https://github.com/rshade/finfocus-action/issues/121)) ([5e8e2c5](https://github.com/rshade/finfocus-action/commit/5e8e2c5a789d28a59e3e8939c9af1013f477a66d))
* **comment:** reject inherited carbon units and mixed-currency savings totals ([#127](https://github.com/rshade/finfocus-action/issues/127)) ([073ac4f](https://github.com/rshade/finfocus-action/commit/073ac4fd9a2bfb0f74fb1d903408fd4bda0b536a))
* **deps:** update dependency typescript to v6 ([#108](https://github.com/rshade/finfocus-action/issues/108)) ([8e25b6f](https://github.com/rshade/finfocus-action/commit/8e25b6f68169b9289d0d804aa5281238fd92b90d))
* **guardrails:** compare fail-on-cost-increase to the cost diff ([#123](https://github.com/rshade/finfocus-action/issues/123)) ([904949b](https://github.com/rshade/finfocus-action/commit/904949bebb462715da2197854c9f07f4658e9c30))
* **sustainability:** omit a carbon diff finfocus does not report ([#124](https://github.com/rshade/finfocus-action/issues/124)) ([82668da](https://github.com/rshade/finfocus-action/commit/82668dae3e4775206c5542a9bf8e4f8bad5c267d))


### Documentation

* pin README examples at v2 and drop the zero estimate baseline ([#125](https://github.com/rshade/finfocus-action/issues/125)) ([591c60a](https://github.com/rshade/finfocus-action/commit/591c60a7bcbdd380beca0d95d7e940ad2efdad45))

## [2.0.0](https://github.com/rshade/finfocus-action/compare/v1.2.2...v2.0.0) (2026-10-05)


### ⚠ BREAKING CHANGES

* **analyze:** removed the inputs budget-alert-threshold, fail-on-budget-health, show-budget-forecast, budget-scopes and fail-on-budget-scope-breach, and the outputs budget-health-score, budget-forecast, budget-runway-days, budget-status and budget-scopes-status. The budget-amount, budget-currency, budget-period and budget-alerts inputs are now written to config as cost.budgets.global (finfocus ignored the previous top-level budget key).

### Added

* **analyze:** add cost estimate what-if input and comment section (AC-4.1) ([d881699](https://github.com/rshade/finfocus-action/commit/d88169938e9c6c9438cf730ae4307c92960d29d5))
* **analyze:** support terraform state input for cost projected (AC-4.2) ([471faf5](https://github.com/rshade/finfocus-action/commit/471faf59f89db6b8afb210ffdfe8121a5ed9e69e))
* **comment:** list resources finfocus could not price (AC-4.4) ([e0d31e1](https://github.com/rshade/finfocus-action/commit/e0d31e121aa473d5475aff92cfcd68321d4c7866))
* expose finfocus v0.4 cluster, scoring, and state-only ([#103](https://github.com/rshade/finfocus-action/issues/103)) ([c445cb7](https://github.com/rshade/finfocus-action/commit/c445cb7644d34a21435af86cfd38b8cd5426ef01)), closes [#89](https://github.com/rshade/finfocus-action/issues/89)


### Fixed

* **analyze:** remove dead budget status calls and unusable features (AC-3.2) ([d636181](https://github.com/rshade/finfocus-action/commit/d6361818812fe75347d389a96ebe2d2a9e7a4298))
* **ci:** make contract script executable (AC-1.2) ([fde192f](https://github.com/rshade/finfocus-action/commit/fde192f843ed88d18c584bb665e999fd3aec81f4))
* **comment:** read the v0.4.1 diff shape without any casts (AC-4.4) ([5f753d2](https://github.com/rshade/finfocus-action/commit/5f753d2640f31007b1a3d48ff4ca6a4d9dafadf9))
* **contract:** run finfocus from scratch dir to avoid repo artifacts (AC-1.1) ([9f0fd05](https://github.com/rshade/finfocus-action/commit/9f0fd05359c848bf524b1c9afc37df1ebefa879b))
* **guardrails:** parse finfocus error envelope on non-zero exit (AC-2.1) ([fbd1411](https://github.com/rshade/finfocus-action/commit/fbd1411ccee918f2f97c44bf9de8c0d19ab9e272))
* **guardrails:** use --pulumi-json and action-owned --exit-code 10 (AC-2.2) ([fc1ee8e](https://github.com/rshade/finfocus-action/commit/fc1ee8e1402f64f8d05b6b043b2ed6541bbe989e))
* **install:** resolve latest to the newest v* release (AC-2.4) ([feefeda](https://github.com/rshade/finfocus-action/commit/feefeda70d1eb97bc53f1ce0b14e82559574c788))


### Documentation

* document removed inputs, drop stale test counts and lint config (AC-3.2) ([642313a](https://github.com/rshade/finfocus-action/commit/642313aaaaacea8b5b66ef478cf9b7e1032d2afb))
* fill spec-gap log for run 1 (AC-4.2) ([fe353b0](https://github.com/rshade/finfocus-action/commit/fe353b01de5b0b7c4543cb604571682c3e6bc7c3))
* mark AC-2.4 done in TASKS.md (AC-2.4) ([cf212c7](https://github.com/rshade/finfocus-action/commit/cf212c7aaaca764a93917a3fe49ed343660ea8ac))
* record budget source findings for v0.4.0 (AC-3.1) ([970964f](https://github.com/rshade/finfocus-action/commit/970964f1e9ec558fbe7563619471860bf730b079))
* state tested finfocus range and latest caveat (AC-2.4) ([91c7ca9](https://github.com/rshade/finfocus-action/commit/91c7ca9eae3117e1c98e887fc4d57eef1c068714))

## [1.2.2](https://github.com/rshade/finfocus-action/compare/finfocus-action-v1.2.1...finfocus-action-v1.2.2) (2026-02-09)


### Fixed

* **ci:** commit dist/ to main and simplify release workflow ([#71](https://github.com/rshade/finfocus-action/issues/71)) ([c513366](https://github.com/rshade/finfocus-action/commit/c513366b28ac1da0e20bbeeae0154ae0d29c3b63)), closes [#58](https://github.com/rshade/finfocus-action/issues/58)

## [1.2.1](https://github.com/rshade/finfocus-action/compare/finfocus-action-v1.2.0...finfocus-action-v1.2.1) (2026-02-07)


### Fixed

* **ci:** use npm install instead of npm ci in update-tags job ([#67](https://github.com/rshade/finfocus-action/issues/67)) ([0481f70](https://github.com/rshade/finfocus-action/commit/0481f70125c21d3b7872c29b31b22dc42346a80c))

## [1.2.0](https://github.com/rshade/finfocus-action/compare/finfocus-action-v1.1.0...finfocus-action-v1.2.0) (2026-02-05)


### Added

* **budget:** support scoped budgets (per-provider, per-type, per-tag) ([#59](https://github.com/rshade/finfocus-action/issues/59)) ([f822ce7](https://github.com/rshade/finfocus-action/commit/f822ce709490eda88f691cbeb5a4a9fe1210f133)), closes [#47](https://github.com/rshade/finfocus-action/issues/47)


### Fixed

* **ci:** prevent changelog duplication by building dist into release PR ([#61](https://github.com/rshade/finfocus-action/issues/61)) ([de0869e](https://github.com/rshade/finfocus-action/commit/de0869e63e9110d541cf5a5f6d21e23852434899)), closes [#58](https://github.com/rshade/finfocus-action/issues/58)
* **deps:** update dependency @actions/exec to v3 ([#41](https://github.com/rshade/finfocus-action/issues/41)) ([d2c4935](https://github.com/rshade/finfocus-action/commit/d2c4935cb80d88b8e4b7a10813d01b6c83eafa7a))
* **formatter:** calculate achievable savings excluding mutually exclu… ([#57](https://github.com/rshade/finfocus-action/issues/57)) ([a1da5b9](https://github.com/rshade/finfocus-action/commit/a1da5b9c3525f4a5f65aebeedd88d28919185b74))

## [1.1.0](https://github.com/rshade/finfocus-action/compare/finfocus-action-v1.0.0...finfocus-action-v1.1.0) (2026-02-03)


### Features

* **actual-costs:** add historical cost tracking with actual cost data ([#25](https://github.com/rshade/finfocus-action/issues/25)) ([0137ff6](https://github.com/rshade/finfocus-action/commit/0137ff6b83fd4d1835ad66fbaed789bbe7945d04)), closes [#16](https://github.com/rshade/finfocus-action/issues/16)
* add extensive debugging logs for troubleshooting ([2a5a7a1](https://github.com/rshade/finfocus-action/commit/2a5a7a1a80c66ca2f6f7b3c454097355619a3246))
* adding include-recommendations, total-savings to output ([8a7d1e5](https://github.com/rshade/finfocus-action/commit/8a7d1e5999b6b99ddbb91005c14b248c381895fa))
* **budget:** implement calculateBudgetStatus for budget tracking ([5588305](https://github.com/rshade/finfocus-action/commit/558830591478da75fdaf314f80574ee0484b8efe))
* **budget:** integrate budget health suite from finfocus v0.2.5 ([#54](https://github.com/rshade/finfocus-action/issues/54)) ([dc32758](https://github.com/rshade/finfocus-action/commit/dc3275824d4f61d1ad76d366749439cfdc21a00d))
* **core:** enhance action logic and integrate speckit commands ([54fc891](https://github.com/rshade/finfocus-action/commit/54fc891063e81dbdc149c3e70daafb27d1c71f39))
* **core:** enhance action logic and integrate speckit commands ([29ed15f](https://github.com/rshade/finfocus-action/commit/29ed15feab5c9fc29f8fc47dba3d33e9bf282c94))
* **core:** initial implementation of finfocus-action ([7415785](https://github.com/rshade/finfocus-action/commit/7415785120efa691a91c77a4ecb9baa2c8f6d8d2))
* **core:** initial implementation of finfocus-action ([1da9b4e](https://github.com/rshade/finfocus-action/commit/1da9b4e50b67b6e0269c746e0bf0ffd0e2121eba)), closes [#1](https://github.com/rshade/finfocus-action/issues/1)
* default recommendations and sustainability to true ([2bbfa3a](https://github.com/rshade/finfocus-action/commit/2bbfa3a07d43a4741d8c7f8efb6f57daa68ac888))
* **formatter:** add TUI-style budget display with box-drawing characters ([#34](https://github.com/rshade/finfocus-action/issues/34)) ([a123393](https://github.com/rshade/finfocus-action/commit/a123393afb4b0d7b5b299e0f204c95fed42aeffa)), closes [#18](https://github.com/rshade/finfocus-action/issues/18)
* **recommendations:** add cost optimization recommendations to PR co… ([#24](https://github.com/rshade/finfocus-action/issues/24)) ([43228f1](https://github.com/rshade/finfocus-action/commit/43228f15bf510b96577bf22157c9d912c967427e))
* **sustainability:** add carbon footprint and sustainability metrics ([#28](https://github.com/rshade/finfocus-action/issues/28)) ([84f61f0](https://github.com/rshade/finfocus-action/commit/84f61f0d6fdbe3904d47f302917e19cf3ffeb392)), closes [#17](https://github.com/rshade/finfocus-action/issues/17)


### Bug Fixes

* adding log_level to actions ([1cac53e](https://github.com/rshade/finfocus-action/commit/1cac53e306387de09af94341dd348d76e2130c42))
* adding underscore ([0e9b40e](https://github.com/rshade/finfocus-action/commit/0e9b40ee28c01d9ea0ad63bcb94efb43b6c7cfa2))
* analyzer mode ([67728be](https://github.com/rshade/finfocus-action/commit/67728beef8de45bd76b7ab172c76e7692a612de0))
* appending analyzer to pulumi yaml ([58b827c](https://github.com/rshade/finfocus-action/commit/58b827c714c83d5ead5ec451dbc61a84e2206fa1))
* configuring jess correctly ([727a705](https://github.com/rshade/finfocus-action/commit/727a705929b199579def2acdddeb3064a25f67b7))
* configuring jest correctly ([c32a908](https://github.com/rshade/finfocus-action/commit/c32a908150b495abecace0613059e740dcd830f7))
* disable debug logging ([cea5cf5](https://github.com/rshade/finfocus-action/commit/cea5cf54c57f988e14500d7f63cf6246d08a1e2b))
* fixing boolean inputs ([551e857](https://github.com/rshade/finfocus-action/commit/551e857e89cf7d02c2b8ac434286219a6aebd053))
* fixing lint issues ([2a6fb72](https://github.com/rshade/finfocus-action/commit/2a6fb723e1af92e7047af7f79ca7c88a8afeb986))
* moving log level to warn ([d249a74](https://github.com/rshade/finfocus-action/commit/d249a74d0a17d898027b3d70b70bed50f5c23470))
* plugin loading is fixed ([5711934](https://github.com/rshade/finfocus-action/commit/5711934d6c9b4b8d3bdedbcf01ae6c7ba3d2e84e))
* updating code for test failures ([7183757](https://github.com/rshade/finfocus-action/commit/7183757b4c953f5c1dbcc06a46a59e0fb9fc1c8e))
* updating node version and release please ([b69675f](https://github.com/rshade/finfocus-action/commit/b69675f476af25c67260a0dae52126ffaa08c6fd))
* updating peer dependencies in package-lock.json ([30b0c9c](https://github.com/rshade/finfocus-action/commit/30b0c9ca8a896d0e1f7a9625b14b59b9bc4498a5))
* updating projected cost path ([7df72a3](https://github.com/rshade/finfocus-action/commit/7df72a35531e781b69f800b1dbf9c9cde68ea396))
