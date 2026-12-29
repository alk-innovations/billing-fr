# Agent acceptance tasks

Can a coding agent integrate the library with nothing but its public documentation? These tasks answer.

- `project/` is what the agent receives: a small application that already bills with Stripe, and
  `TASKS.md`, which asks for seven things.
- `checks.test.ts` verifies the result with fakes of Stripe and SUPER PDP. The agent never sees it.
- `reference.ts` is one correct answer. It runs with the other tests, so that the checks stay right.

## Try an agent

1. Copy `project/` to an empty folder outside of this repository.
2. `pnpm build && pnpm pack`, then install the tarball and `stripe` in that folder.
3. Give the agent this folder and the address of the documentation, nothing else: *"Do what TASKS.md asks.
   Use only the documentation at … and the types of the installed package."*
4. Check its work:

```sh
npx tsc --noEmit                                         # in the folder of the agent
AGENT_SOLUTION=/path/to/src/billing.ts pnpm vitest run tests/agent-tasks   # here
```

A failure means that the documentation or the API is unclear. Fix that, not the prompt.
