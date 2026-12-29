# AGENTS.md

Orientation for any agent (or human) working in this repository. Read this first;
it links to the deeper documents. Package-level rules live in each package's own
`AGENTS.md`, and the closest one to the file you are editing wins.

## What this is

RPG Studio is an open-source, browser-based alternative to RPG Maker. A human (or an
AI agent) authors a game in the **editor**, a PWA; the **engine** runs the game; the
editor exports a static web bundle. Everything is TypeScript, all data is strict JSON,
and every data shape is a Zod schema.

```
packages/core              schemas, plugin manager, event bus, math, PNG/Piskel codecs   (no DOM, no UI)
packages/engine            ECS game runtime, headless harness, PixiJS renderer, audio, player
packages/editor            React/MUI authoring app, Redux store, map canvas, Pixel Pal, export, PWA
packages/harness           provider-neutral AI agent harness: model providers, tool calls, agent loop   (no DOM, no UI)
packages/e2e               Playwright end-to-end tests of the built editor, an exported game and the AI assistant
tooling/                   shared Vite/Vitest config helpers and the docs checker
docs/                      architecture, decisions, guides (start at docs/README.md)
docs/user-guide/           the guide for people using the app (Markdown)
```

Dependency direction is strictly `core ← engine ← editor`, and `core ← harness ← editor`.
`core` must never import from another package, and `harness` knows nothing about RPG Studio. `e2e` depends on nothing at
runtime: it drives the built app in a browser, with a scripted stand-in for the AI model.

## Commands

Requires Node.js 22+ and pnpm 12 (`packageManager` is pinned in `package.json`).

| Command                                              | Purpose                                                                  |
| ---------------------------------------------------- | ------------------------------------------------------------------------ |
| `pnpm install`                                       | Install (must exit 0; see Gotchas on blocked build scripts)              |
| `pnpm dev`                                           | Build the engine player, then serve the editor on `:5173`                |
| `pnpm lint`                                          | ESLint, zero warnings allowed                                            |
| `pnpm typecheck`                                     | `tsc --noEmit` for the root and every package                            |
| `pnpm test`                                          | Vitest for every package (and the docs checker)                          |
| `pnpm test:e2e`                                      | Playwright end-to-end tests (needs `pnpm build && pnpm build:app` first) |
| `pnpm test:e2e:ui`                                   | Rebuild, then open Playwright's UI to pick, run, watch and replay tests  |
| `pnpm build`                                         | Build every package in dependency order                                  |
| `pnpm build:app`                                     | Build the editor PWA to `packages/editor/dist-app`                       |
| `pnpm preview`                                       | Serve the built editor PWA locally                                       |
| `pnpm prepack`                                       | Build the npm package's `dist/` (npm runs it on pack and publish)        |
| `pnpm format` / `pnpm format:check`                  | Prettier                                                                 |
| `pnpm --filter @rpgstudio/<pkg> <script>`            | Run a script in one package                                              |
| `pnpm exec vitest run test/x.test.ts` (in a package) | Run one test file                                                        |

Vercel runs `pnpm build && pnpm build:app` and publishes `packages/editor/dist-app`.

### The verification gate

Before declaring any change done, all of these must pass with no warnings:

```sh
pnpm install --frozen-lockfile && pnpm lint && pnpm typecheck && pnpm test && pnpm build && pnpm build:app && pnpm test:e2e
```

Also confirm the user guide is up to date (see below) and that the feature has end-to-end coverage (see below). The first
time on a machine, install the browser the end-to-end tests use:
`pnpm --filter @rpgstudio/e2e exec playwright install --with-deps chromium`. GitHub Actions runs `pnpm test` and `pnpm test:e2e` on
every pull request and every push to `main` (`.github/workflows/tests.yml`), so a pull request is always covered and a change that breaks either cannot be merged quietly.
Check **exit codes**, not just output. Piping a command through `tail`/`grep` hides its
failure, which once hid a failing `pnpm install` in this repo.

## The rules (and where they are enforced)

1. **Strict TypeScript.** Strictness flags live in `tsconfig.base.json`, including
   `noUncheckedIndexedAccess`. JavaScript only exists as build output, with
   one exception, the hand-written `eslint.config.js`.
2. **Immutability.** `functional/immutable-data` is an ESLint **error**. It flags array
   mutators, property assignment, `Map`/`Set` mutation and `Object.assign`-style calls.
   Write new state with spreads, `map`, `filter`, `toSorted`, `toSpliced`, `toReversed`.
   The few allowed exceptions are listed in [docs/decisions.md](docs/decisions.md#adr-002-immutability-by-lint-with-narrow-documented-exceptions)
   and in `eslint.config.js`. Do not add new ones casually; if you must, prefer a
   file-level `/* eslint-disable functional/immutable-data -- <reason> */` with a real reason.
3. **Strict JSON, never YAML.** All project files and wire messages are JSON.
4. **Zod is the source of truth.** Define a schema, then `z.infer` the type. Use
   `z.strictObject` so unknown (hallucinated) fields are rejected. Validate with
   `safeParse` at every boundary (file load, save restore, plugin registration,
   anything an AI sends). Never hand-write an interface that duplicates a schema.
   The exceptions, `ConditionalBranchCommand`, `ChoicesCommand` and `StartBattleCommand`, are explained in [docs/data-model.md](docs/data-model.md).
5. **ECS boundary validation.** Inside the engine tick there is no validation and
   systems mutate component objects directly. Validation happens where data enters.
6. **Pixel-perfect rendering.** `scaleMode: 'nearest'`, no antialiasing, integer zoom.
7. **Two-headed plugins.** `shared` + `editor` + `engine` entries behind a
   `manifest.json`. The exported game must never load editor code. Details in [docs/plugins.md](docs/plugins.md).
8. **The assistant can do what the user can, and the user what the assistant can.** AI is optional, never required. A new
   editor or engine feature gets a tool (or a field on one) in `packages/editor/src/ai`, and a control in the UI
   ([docs/ai-assistant.md](docs/ai-assistant.md#3-tools-packageseditorsrcaitools)).
9. **End-to-end coverage for every non-trivial feature.** Stability is a requirement, and unit tests cannot see a canvas
   that stops redrawing or a menu that stops opening. See the next section.

## Where to look

| I want to…                                 | Read                                                             |
| ------------------------------------------ | ---------------------------------------------------------------- |
| Understand the whole system                | [docs/architecture.md](docs/architecture.md)                     |
| Know _why_ something is the way it is      | [docs/decisions.md](docs/decisions.md)                           |
| Change a data shape or project file format | [docs/data-model.md](docs/data-model.md)                         |
| Work on game simulation, rendering, audio  | [docs/engine.md](docs/engine.md)                                 |
| Work on the editor, store, undo, export    | [docs/editor.md](docs/editor.md)                                 |
| Document a user-visible change             | [docs/user-guide/README.md](docs/user-guide/README.md)           |
| Write or load a plugin                     | [docs/plugins.md](docs/plugins.md)                               |
| Work on the AI assistant                   | [docs/ai-assistant.md](docs/ai-assistant.md)                     |
| Add an action, command, query, panel, …    | [docs/extending.md](docs/extending.md)                           |
| Write or fix tests                         | [docs/testing.md](docs/testing.md)                               |
| Write or fix an end-to-end test            | [packages/e2e/AGENTS.md](packages/e2e/AGENTS.md)                 |
| Build, lint, deploy, Vercel, pnpm          | [docs/tooling-and-deployment.md](docs/tooling-and-deployment.md) |
| Something is broken in a confusing way     | [docs/troubleshooting.md](docs/troubleshooting.md)               |

## The user guide: keep it current

[`docs/user-guide/`](docs/user-guide/README.md) is the guide for people **using** the app; the rest of `docs/` is for people
changing the code. The app links to it (the **?** button in the menu bar and the assistant's settings;
`packages/editor/src/links.ts`). The old GitHub wiki is retired and must not be edited.

**Rule: whenever a change affects anything a user can see or do, update the user guide in the same commit, before
you call it done.** That includes menu items and labels, tools, panels, gestures and keyboard shortcuts, event commands
and their fields, file and folder formats, export contents, supported file types, limits and validation messages,
mobile behaviour, AI assistant setup, and anything added to or removed from the "Current Limitations" page. Removing a
limitation is as important as documenting a feature. Unsure whether a change is user-visible? Update the guide.

How:

1. Edit the Markdown pages in `docs/user-guide/`. File names are lowercase and hyphenated (`building-maps.md`); link
   pages with relative links (`building-maps.md#collision`); keep `docs/user-guide/README.md` listing every page.
2. Run `pnpm test`: `tooling/user-guide.test.ts` validates links and heading anchors, index coverage, the pages the app
   links to, and that every `json` example is accepted by the real Zod schemas. Do not weaken it; write examples that are true.

Which page covers what:

| Area changed                                     | Page(s)                                                                               |
| ------------------------------------------------ | ------------------------------------------------------------------------------------- |
| Menu bar, panels, shortcuts, layout              | `the-interface`, `mobile-and-touch`                                                   |
| Save, open, zip, browser support                 | `projects-and-saving`, `project-file-format`                                          |
| Map tools, layers, collision, map properties     | `building-maps`                                                                       |
| Asset kinds, folders, formats, tilesets, sprites | `assets`, `sprite-editor`                                                             |
| Database tables and fields                       | `database`                                                                            |
| Event commands, triggers, conditions             | `events`                                                                              |
| Battle rules, screen, levels                     | `battles`                                                                             |
| Export, player, controls                         | `playing-and-exporting`, `mobile-and-touch`                                           |
| AI assistant, console API                        | `ai-assistant`                                                                        |
| Plugin system                                    | `plugins`                                                                             |
| New features, fixed gaps, new gaps               | `current-limitations`, `troubleshooting-and-faq`, `README` (index), `getting-started` |

Renaming or removing a page: update `docs/user-guide/README.md`, every link to it, and `USER_GUIDE_PAGES` in
`packages/editor/src/links.ts`.

## End-to-end tests: cover every non-trivial feature

`packages/e2e` holds Playwright tests that run the **built editor** (and an exported game, and the AI assistant) in
real Chromium. They are what stops a refactor from quietly breaking something a user does. Details and traps:
[packages/e2e/AGENTS.md](packages/e2e/AGENTS.md); the suite as a whole: [docs/testing.md](docs/testing.md#7-end-to-end-tests-playwright).

**Rule: whenever you add or change a non-trivial feature, add or update end-to-end tests for it in the same piece of work,
before you call it done.** "Non-trivial" means anything with behaviour a user can see or do: a menu item, tool, panel,
dialog, gesture, keyboard shortcut, workspace, project action, event command, file or export format, asset type, assistant tool,
query or action, mobile or offline behaviour, and every bug fix whose symptom was visible in the browser (the test is the
regression test). A copy change or a pure refactor with no behaviour change does not need one; unsure means write it.

What a good one looks like:

1. **Put it in the spec for that area** (`packages/e2e/test/<area>.e2e.ts`, listed in the package's `AGENTS.md`), or add a
   new spec and list it there. Reuse `support/` (the `studio` page object, the folder picker stub, the game server);
   extend it rather than writing one-off helpers in a spec.
2. **Cover the happy path, the refusals and the undo.** What the user does, what the project then contains (read it back
   with `studio.map()`, `studio.table()`, `studio.assets()`), the message shown when it is refused and that nothing changed,
   and that Undo (or Cancel) puts things back. Cover the compact (phone) layout when the feature has UI.
3. **Make it deterministic.** No fixed sleeps as synchronisation; wait for the outcome. Run the new spec several times
   (`playwright test test/<area> --repeat-each 5`) and with the whole suite before committing. A flaky test is a failing test.
4. **Prove it can fail.** Break the feature once and watch the test go red, as for any regression test.
5. **Found a bug while writing it?** Write the test for the correct behaviour and mark it `test.fixme(...)` with a comment
   naming the cause, then report the bug in your final message. Do not bend the assertion to match the bug.

CI runs the suite in four shards that are balanced by each spec file's measured time (`packages/e2e/support/timings.json`). **When
you add or remove specs, change one a lot, or the same shard is the slowest over several runs, refresh the timings and commit
them** (`pnpm --filter @rpgstudio/e2e timings`;
[packages/e2e/AGENTS.md](packages/e2e/AGENTS.md#keeping-the-shards-balanced)). One slow shard in one run is not a reason: CI
runners differ in speed by up to 2x, which moves a shard's time more than any split can.

Never delete, skip or loosen an end-to-end test to get green; fix the cause. Update the test in the same commit as the
behaviour it describes when the behaviour is meant to change. If the change affects what the user guide documents, the user
guide rule above applies too.

## Conventions

- **Style:** Prettier (`semi: false`, single quotes, width 100, trailing commas). Run
  `pnpm format`. Imports use explicit `.ts`/`.tsx` extensions inside `src` (the
  `allowImportingTsExtensions` option is on); tests import from `../src` without them.
- **Type imports:** `import { type Foo }` inline (enforced by lint).
- **Errors as values at boundaries:** use `Result<T, E>` (`ok`/`fail` from core) for
  operations that can legitimately be refused (project actions, queries, restore). Throw
  only for programmer errors and unrecoverable failures, with a specific message.
- **Naming:** schemas end in `Schema`; their types drop it (`ActorSchema` → `Actor`).
  Action creators are `projectActions.*`; action `type` strings are `project/<name>`.
- **Comments** explain _why_, not what. Keep the justification comment on every lint
  exception.
- **Commits:** Conventional Commits (`feat(scope):`, `fix:`, `test:`, `docs:`, `build:`,
  `refactor:`), small and atomic, each leaving the tree passing. Check `git status` before
  committing so nothing is left unstaged.
- **Rebase, don't merge.** To bring a branch up to date with `main`, rebase it (`git rebase origin/main`) rather than
  merging `main` in, so the history stays linear. Rebasing rewrites the branch, so push it with
  `git push --force-with-lease` (never plain `--force`), and only rebase a branch you own: on someone else's branch, merge
  or ask. Re-run the checks after a rebase, before the push.
- **Pull request descriptions stay current.** When you push to a branch that has an open pull
  request, check whether the description is still true (what it adds, the test counts, the
  fixes, what is left undone) and update it in the same piece of work. Describe what the
  branch does now, not the history of how it got there, and check each claim against the code
  or the commit rather than from memory.

## Gotchas that cost real time

These are all documented in detail in [docs/troubleshooting.md](docs/troubleshooting.md).

- **Scripted edits silently miss after Prettier.** Prettier re-wraps lines, so a
  `str.replace(old, new)` that worked yesterday may match nothing today. Use an editor
  tool that fails loudly, and run `pnpm format` before and after.
- **`pnpm install` can fail with `ERR_PNPM_IGNORED_BUILDS`** when a new dependency has a
  blocked postinstall script. Record the decision with `pnpm approve-builds` (see
  `allowBuilds` in `pnpm-workspace.yaml`); never leave install exiting non-zero.
- **Vercel restores stale build caches.** `vercel.json` has a self-cleaning
  `installCommand` for this reason. Do not "simplify" it.
- **Tests resolve workspace packages from source**, not `dist`, through the `source`
  export condition. New packages and new vitest configs must copy the pattern in `tooling/vite.ts`.
- **The engine's root entry must not import PixiJS** (it has to run in Node). A test
  enforces it; PixiJS code lives behind `@rpgstudio/engine/renderer|audio|player`.
- **Declaration emit** chokes on inferred Redux slices and on recursive Zod schemas. The
  fixes (explicit action-creator types, explicit types of those commands) are
  load-bearing; read the comments before touching them.
- **The end-to-end tests run the production build**, not `pnpm dev`. After changing source, run
  `pnpm build && pnpm build:app` before `pnpm test:e2e`, or you are testing the old code (the suite fails fast only when
  the build is missing, not when it is stale).
- **Restart the editor dev server** after updating the `pixel-pal` package (Vite pre-bundles dependencies at startup).

## Things not to do

- Do not patch the sprite editor's files here. It is the [`pixel-pal`](https://github.com/jeremyckahn/pixel-pal) npm
  package, shipped unmodified; change it in its own repository and update the version.
- Do not make the editor or an agent write project data except through a validated
  project action (`applyProjectAction`). That single path is what keeps undo, validation
  and the AI assistant consistent.
- Do not import `@rpgstudio/editor` code from the engine, or React/MUI from `core`/`engine`.
- Do not disable lint rules, loosen `tsconfig`, or skip tests to get green. Fix the cause. That includes the
  end-to-end tests: `test.fixme` is only for a documented, reported bug in the product.
- Do not commit generated output (`dist/`, `dist-app/`, `dist-player/`), `.env*`, or `.vercel/`.

## Local-only tooling

`.claude/launch.json` (git-excluded) defines preview servers for browser verification.
It is a developer convenience, not part of the repo. If you verify UI in a browser, take a
fresh screenshot immediately before clicking by coordinates: pane resizes shift them.
