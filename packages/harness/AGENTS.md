# AGENTS.md: `@rpgstudio/harness`

What turns a language model into an agent: providers, messages, validated tool calls, the loop and compaction. Read the
[root AGENTS.md](../../AGENTS.md) first, then [docs/ai-assistant.md](../../docs/ai-assistant.md).

## Hard rules for this package

- **Nothing about RPG Studio, no DOM, no React.** It runs in browsers and Node. Instructions, tools and storage belong to the editor.
  The only workspace import is `core` (JSON types, base64).
- **The conversation stays valid.** Every tool call gets exactly one result, also when the run is stopped, refused or fails.
- **Append only.** Never edit earlier messages outside `compaction.ts`: providers cache by prefix, and Claude rejects altered thinking blocks.
- **Never put a key in an error, an event or a log.** Error text can end up in the chat and in screenshots.
- **Everything a server sends is untrusted.** Parse defensively; a strange chunk is an error message, not a crash.
- Fetch is injected (`FetchLike`), so tests never touch the network.

## Map

```
src/index.ts                 the public API
src/messages.ts              provider-neutral messages, token estimate
src/tool.ts                  defineTool: Zod schema → JSON Schema and validation; ToolError; tool kinds
src/agent.ts                 createAgent: the loop, events, approvals, steps, stop and resume
src/compaction.ts            replacing a long conversation with notes the model writes (the caller may supply the prompts)
src/settings.ts              ProviderSettingsSchema and the provider presets
src/sse.ts                   server-sent events → messages
src/providers/index.ts       createProvider
src/providers/types.ts       ModelProvider, requests, events
src/providers/anthropic.ts   the Claude API through its SDK (loaded on first use)
src/providers/openai.ts      chat completions, and tolerance for servers that only nearly speak it
src/providers/errors.ts      ProviderError and what each kind means for the loop
src/providers/json.ts        reading partial and imperfect JSON
test/helpers.ts              scripted fetch and streams; one test file per area beside it
```

## Extending

- **A preset:** add it to `PROVIDER_PRESETS` and to the table in the user guide's `docs/user-guide/ai-assistant.md`.
- **A provider:** implement `ModelProvider`, map its failures to `ProviderErrorKind`, add it to `ProtocolSchema` and `createProvider`, and test it
  against recorded responses, including one cut off half way.

## Pitfalls

- Look up a provider's current API before changing its request. Model names, limits and accepted parameters change, and memory is out of date.
- `openai` servers differ in small ways. Optional parameters that a server rejects are dropped for the rest of the session; keep it that way rather
  than listing servers.
- Token counts are estimates until the provider reports usage.
