# @rpgstudio/harness

What turns a language model into an agent: providers for the Anthropic and OpenAI-compatible formats, validated tool
calls, the agent loop, and compaction for long conversations. It knows nothing about RPG Studio; the editor supplies the
instructions and the tools.

```ts
import { createAgent, createProvider, defineTool } from '@rpgstudio/harness'
```

Rules, file map and pitfalls: [AGENTS.md](AGENTS.md). How the editor uses it: [docs/ai-assistant.md](../../docs/ai-assistant.md).
