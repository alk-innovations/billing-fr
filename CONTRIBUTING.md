# Contributing

Thank you for helping. Bug reports, tax rule corrections, documentation fixes and code are all
welcome.

## Before you start

- **A wrong tax decision?** Open a
  [tax rule correction](https://github.com/alk-innovations/stripe-france/issues/new?template=tax-rule.yml)
  with an official source. You do not need to write code.
- **A new e-invoicing platform?** Open a
  [provider request](https://github.com/alk-innovations/stripe-france/issues/new?template=provider.yml)
  first, so that we agree on its scope.
- **A security problem?** Do not open an issue. See [SECURITY.md](SECURITY.md).

Never paste a real invoice, customer or credential in an issue, a test or a fixture. Use made-up
data, and test keys only.

## Set up

You need Node.js 24 and pnpm (the exact version is in `package.json`).

```bash
pnpm install
pnpm test          # unit, integration and contract tests, no network
pnpm typecheck
pnpm lint          # pnpm format fixes most findings
```

Some checks need more than Node.js:

```bash
pnpm build && pnpm test:package    # installs the packed package with npm and pnpm
DATABASE_URL=postgres://… pnpm test:postgres   # a disposable database
```

## Commits and pull requests

- Work on a branch and open a pull request against `main`.
- Pull requests are squashed. **The title becomes the commit message**, so it must follow
  [Conventional Commits](https://www.conventionalcommits.org/): `feat(tax): support Saint-Martin`.
- `fix` releases a patch and `feat` a minor version. Add `!` for a breaking change. Before 1.0, a
  breaking change releases a minor version.
- Add a test for every change of behavior, and a regression test for every bug.
- Keep one topic per pull request.

## Changing a tax rule

A change of tax treatment is a visible change for every user, even when it fixes a bug.

1. Find the primary source: BOFiP, impots.gouv.fr, the code itself or EU legislation. Blog posts and
   AI answers do not count.
2. Never edit the outcome of a rule that was right in the past. End it on its last day of effect and
   add a new one, so that old transactions keep their old treatment.
3. Add regression tests on both sides of the date.
4. In the pull request, give the source, the effective date and what users have to do.

## License

By contributing, you agree that your work is published under the [MIT license](LICENSE).
