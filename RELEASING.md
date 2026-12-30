# Releasing

For maintainers. A release needs no command: merging the release pull request publishes it.

## Every release

1. Merge pull requests as usual. [Release Please](https://github.com/googleapis/release-please) keeps a
   pull request `chore: release x.y.z` up to date, with the version and the changelog.
2. Read the changelog. For each change of tax rule, it must give the source, the effective date and what
   users have to do. To correct an entry, add this to the description of the merged pull request it comes
   from, then run the last run of **Release** again:

   ```txt
   BEGIN_COMMIT_OVERRIDE
   fix(tax): correct the rate of Malta

   BREAKING CHANGE: what changes, from which date, the source, and what to do.
   END_COMMIT_OVERRIDE
   ```

3. Run `pnpm test:sandbox` with the key of a Stripe sandbox and the credentials of a SUPER PDP one: the first lines of
   [its tests](tests/sandbox/superpdp.test.ts) say which. CI has none, and only the real services know what they do.
4. Merge. [`release.yml`](.github/workflows/release.yml) then creates the tag and the GitHub release, runs
   every check again, builds one tarball, tests it, publishes that same file to npm with its provenance, and
   tests what npm serves.

Step 1 needs the [release app](#the-release-app). Without it, open the release pull request by hand:

- branch `release-please--branches--main--components--billing-fr`, title `chore: release x.y.z` and label
  `autorelease: pending`. If one of them differs, Release Please ignores the pull request;
- the version in `package.json` and `.release-please-manifest.json`, and its section at the top of `CHANGELOG.md`;
- in the description, that same section between two lines `---`.

The rest is the same.

| Commit | Version while 0.x |
|---|---|
| `fix`, `perf` | Patch |
| `feat` | Minor |
| `feat!`, `fix!` or a `BREAKING CHANGE:` footer | Minor, with a section of its own in the changelog |

Version 1.0 waits for the conditions of the [roadmap](docs/project/roadmap.md). Then a breaking change is a
major version: remove `bump-minor-pre-major` from `release-please-config.json`. Decide then how a change of tax rule
is announced: its `BREAKING CHANGE:` paragraph would make each one a major version.

## When publication fails

The GitHub release exists and npm does not have the version. Do not make a new version.

Open the run of the release commit, in **Actions**, then **Release**, and choose **Re-run failed jobs**. After
a few days the tested tarball is gone: choose **Re-run all jobs**, which builds the same one again.

Both are safe to repeat. [`publish-package.ts`](scripts/publish-package.ts) first looks at npm: it stops
quietly if the same content is there, and fails if the content is different.

A version with a serious defect is deprecated, never deleted: `npm deprecate`, then a fix.

## The first time

Once, by an owner of the npm account. Nothing here can be automated, and nobody else can do it. Do steps 3
to 5 on the same day: npm drops a trusted publisher that has not published within 48 hours.

1. On npmjs.com, enable two-factor authentication.
2. Create the free organization `alk-innovations`. It gives the scope `@alk-innovations`.
3. Create the package, from an up-to-date `main` with npm 11.15 or later. This reserves the name publicly with
   an empty version `0.0.0-stage`:

   ```sh
   pnpm install && pnpm build
   npm login
   npm stage publish --access public --provenance=false   # provenance only exists on GitHub Actions
   npm stage list                                         # gives the identifier
   npm stage reject <id>                                  # the real version comes from GitHub
   ```

   If npm removes the package when the only version is rejected, approve it instead and deprecate it.

4. Trust the workflow:

   ```sh
   npm trust github @alk-innovations/billing-fr --repo alk-innovations/billing-fr \
     --file release.yml --env npm --allow-publish
   ```

5. Check that the first release pull request removes "not on npm yet" from both READMEs, because npm will show
   them. Then merge it.
6. When it is on npm, open the settings of the package, then **Publishing access**, and choose **Require
   two-factor authentication and disallow tokens**. Trusted publishing still works.

| Setting | Value |
|---|---|
| Package | `@alk-innovations/billing-fr` |
| Repository | `alk-innovations/billing-fr` |
| Workflow | `release.yml` |
| Environment | `npm` |
| Permission | Publish |

There is no npm token, in GitHub or elsewhere. To approve each version by hand on npm instead, replace
`--allow-publish` by `--allow-stage-publish` and `npm publish` by `npm stage publish` in
`scripts/publish-package.ts`.

## The release app

Our organization does not let GitHub Actions open pull requests, so Release Please needs an identity of its
own. Once, by an owner of the organization:

1. Create a private GitHub App in the organization, without webhook, with these repository permissions:
   contents, issues and pull requests, read and write.
2. Install it on this repository only.
3. In the app, [trust GitHub Actions](https://github.com/actions/create-github-app-token#create-a-token-using-github-actions-oidc)
   for this repository, the branch `main` and the workflow `release.yml`. No private key is needed.
4. Save its client ID in the repository variable `RELEASE_APP_CLIENT_ID`.

## GitHub settings this relies on

- **Variable `RELEASE_APP_CLIENT_ID`**: the release app, when it exists.
- **Environment `npm`**: only the branch `main`, which only changes through pull requests.
- **Pages**: deployed from GitHub Actions, after each publication, so that the site describes the version on
  npm. To correct the documentation between two versions, or if a publication was interrupted, run
  **Documentation** by hand. Not when `main` holds a feature that is not published.
- **Label `watch`**: issues opened by the monthly [watch](scripts/watch.sh) of the official rates and sources.
- **Rulesets**: `main` accepts squashed pull requests with `All checks`, `PR title` and `Dependency review`.
  Tags `v*` cannot be moved or deleted.
