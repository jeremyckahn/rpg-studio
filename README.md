# RPG Studio

An open-source, web-native, PWA-first alternative to RPG Maker, engineered for
authoring by hand, with an optional AI assistant, or any mix of the two.

**Try it:** <https://rpg-studio.com> · **User guide:** [`docs/user-guide`](docs/user-guide/README.md)

## Principles

- **Strict TypeScript everywhere.** JavaScript is only a build artifact.
- **Immutable state.** `functional/immutable-data` is an ESLint error. Every
  state change produces a new object reference. Exceptions are explicit and
  narrow: the ECS tick (rule 5 below) and scratch memory that cannot escape a
  single call (the A\* heap). Each carries a justification comment.
- **Strict JSON, never YAML.** All project data and wire payloads are JSON.
- **Zod is the source of truth.** Every data model is a Zod schema and its
  TypeScript type is `z.infer`red from it. Inputs from files, plugins and AI
  agents are validated with `safeParse` at the boundary.
- **ECS with boundary validation.** The engine runs on `miniplex` with plain
  objects. Systems mutate components during a tick without validation overhead.
- **Pixel-perfect rendering.** PixiJS with nearest-neighbour scaling and
  `@pixi/tilemap` batching.
- **Two-headed plugins.** `shared.ts` + `editor.ts` + `engine.ts`, coordinated by
  a `manifest.json`. The exported game never loads editor code.

## Packages

| Package                                  | Purpose                                                                                |
| ---------------------------------------- | -------------------------------------------------------------------------------------- |
| [`@rpgstudio/core`](packages/core)       | Zod schemas, plugin manager, typed event bus, grid math, A\*, RNG                      |
| [`@rpgstudio/engine`](packages/engine)   | ECS runtime, headless simulation harness, PixiJS renderer, audio                       |
| [`@rpgstudio/editor`](packages/editor)   | React/MUI authoring shell, Redux store, map canvas, sprite editor, export, PWA         |
| [`@rpgstudio/harness`](packages/harness) | AI agent harness: Anthropic and OpenAI-compatible providers, tool calls, agent loop    |
| [`@rpgstudio/e2e`](packages/e2e)         | Playwright end-to-end tests of the built editor, an exported game and the AI assistant |

## Documentation

- **[User guide](docs/user-guide/README.md)**: how to use the app: maps, events, sprites, exporting, mobile, the AI assistant. The app links to it from the **?** button.
- [`AGENTS.md`](AGENTS.md): start here if you are an AI agent or new to the codebase (commands, rules, gotchas).
- [`docs/`](docs/README.md): architecture, the decision log, the data model, per-area guides, extension recipes, testing, deployment and troubleshooting.
- Each package has its own `AGENTS.md` with a file map and local rules.

## Getting started

Requires Node.js 22+ and pnpm 12+.

```sh
pnpm install
pnpm dev          # builds the engine player, then starts the editor dev server
```

## AI assistant

The editor is a complete tool on its own, and an optional AI harness. Give it an endpoint and a key (Claude, OpenAI,
OpenRouter, a local Ollama or LM Studio, or anything that speaks those formats) and a chat panel can use every part of it:
maps, events, the database, pixel art, music, plugins, test plays and export. Every edit is validated like a person's, each request
is one undo step, and requests go straight from the browser to the chosen endpoint. See the
[user guide](docs/user-guide/ai-assistant.md) and [how it works](docs/ai-assistant.md).

## Scripts

| Command          | What it does                                                       |
| ---------------- | ------------------------------------------------------------------ |
| `pnpm lint`      | ESLint across the workspace, failing on any warning                |
| `pnpm typecheck` | `tsc --noEmit` in every package                                    |
| `pnpm test`      | Vitest across every package                                        |
| `pnpm test:e2e`  | Playwright end-to-end tests (after `pnpm build && pnpm build:app`) |
| `pnpm build`     | Builds every package (libraries, engine player, declarations)      |
| `pnpm build:app` | Builds the editor PWA into `packages/editor/dist-app`              |

`vercel.json` deploys `packages/editor/dist-app` using `pnpm build && pnpm build:app`.

## The npm package

[`rpg-studio`](https://www.npmjs.com/package/rpg-studio) on npm is the built editor, ready to host on any static web
server. It has no JavaScript API and no dependencies. Install it, then copy or serve `node_modules/rpg-studio/dist`:

```sh
npm install rpg-studio
```

It works at a domain root or in a subfolder. Serve it over HTTPS (or from `localhost`), which offline support requires.
To release a new version, see [Releasing to npm](docs/tooling-and-deployment.md#6c-releasing-to-npm).

## Workspace conventions

Packages expose their sources through a `source` export condition, which Vite,
Vitest and `tsc` all enable. Tests and dev servers therefore never depend on
build order, while published consumers receive `dist/`.

## License

[CC BY-NC-SA 4.0](LICENSE). Builds include [Pixel Pal](https://github.com/jeremyckahn/pixel-pal), which is GPL-2.0;
`licenses.md` and `licenses-pixel-pal.md` in the build hold its license and those of everything else inside.
