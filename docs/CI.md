# Running CI for this repo

Automatic workflow triggers in this repository are **gated**, with one
exception: `spec-check.yml` runs on every pull request and on pushes to
`master`, and can still be started by hand. It costs nothing: the repository
is public, and the job runs on a standard GitHub-hosted runner, which GitHub
does not bill for public repositories. No other workflow starts on a push or a
pull request. Other checks run on local hardware, and the other workflows are
started deliberately.

Why: GitHub Actions was costing the org $563/month, almost all of it hosted
compute for checks that run just as well on hardware we already own.

Starting a gated workflow needs the [`gh` CLI](https://cli.github.com) and push
access. `--ref` matters - the workflow file is read from that branch, so a
workflow that only exists on your feature branch must be dispatched against it.

Full cross-repo runbook: `CI-Local-CICD/RUNBOOK.md` (regenerate with
`ci-local docs`). This file is generated - do not hand-edit.

---

Default branch: `master`

### Test locally

```bash
ci-local run --repo CI-Hermes
```

Equivalent to:

```bash
npm ci
npm run --silent test:unit
```

### Run a check workflow on GitHub

**CI** — `ci.yml`

```bash
gh workflow run ci.yml --repo companionintelligence/CI-Hermes --ref master
```

**Spec check** — `spec-check.yml`

```bash
gh workflow run spec-check.yml --repo companionintelligence/CI-Hermes --ref master
```

### Cut a release

**Docker Build and Push** — `docker-publish.yml`

```bash
gh workflow run docker-publish.yml --repo companionintelligence/CI-Hermes --ref master -f tag=<string>
```

Required inputs: `tag` (Existing release tag to build and push (for example v2026.10.29))

**CI-Hermes Release PR** — `hermes-release-pr.yml`

```bash
gh workflow run hermes-release-pr.yml --repo companionintelligence/CI-Hermes --ref master
```

**Publish memory plugin** — `npm-publish.yml`

```bash
gh workflow run npm-publish.yml --repo companionintelligence/CI-Hermes --ref master -f tag=<string> -f dry_run=false
```

Required inputs: `tag` (Existing release tag to publish (for example v2026.8.1))

**Tag CI-Hermes Version On Merge** — `tag-on-hermes-merge.yml`

```bash
gh workflow run tag-on-hermes-merge.yml --repo companionintelligence/CI-Hermes --ref master
```

### Still automatic

These run without being asked - no action needed:

- `spec-check.yml` on pull_request, push
