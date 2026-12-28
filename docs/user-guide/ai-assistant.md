# AI Assistant

RPG Studio has an optional **AI assistant**: a chat in which you describe what you want, and it builds it in your project while you watch. It can make one tile or a whole game. Everything it does you can also do by hand, before, after or in between, so use it for all of your game, some of it, or none.

RPG Studio does not come with an AI model. You connect one with your own account, or run one on your computer.

## Connecting a model

1. Click **Assistant** in the menu bar (a sparkle icon on a phone), then **Connect a model**.
2. Choose a **Provider**. This fills in the **Endpoint URL**.
3. Paste your **API key**. Models on your own computer usually need none.
4. Choose a **Model**. Open the list to see what your account offers, or type a name.
5. Click **Test connection**, then **Save**.

| Provider               | What you need                                                                             |
| ---------------------- | ----------------------------------------------------------------------------------------- |
| **Claude (Anthropic)** | A key from <https://platform.claude.com>                                                  |
| **OpenAI**             | A key from <https://platform.openai.com>                                                  |
| **OpenRouter**         | A key from <https://openrouter.ai/keys>; one key for models from many companies           |
| **Ollama**             | [Ollama](https://ollama.com) running on your computer ([setup](#models-on-your-computer)) |
| **LM Studio**          | [LM Studio](https://lmstudio.ai) with its local server running and CORS turned on         |
| **Another endpoint**   | Any address that speaks the OpenAI chat-completions or the Anthropic messages format      |

**Which model?** It must support **tools** (also called function calling); **Test connection** warns you if it does not seem to. Larger, newer models make much better games. A model that can **see pictures** checks its own drawings and maps; for one that cannot, turn off **Send pictures**.

**What does it cost?** RPG Studio charges nothing. Your provider bills you for what the assistant reads and writes; the total for the chat is shown above the message box. A whole game is many requests, so set a spending limit with your provider if you are unsure.

### Other settings

| Setting                             | What it does                                                                                                                                    |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| **Remember the key on this device** | Off: the key is forgotten when you close the tab. On: it stays in this browser until you click **Disconnect**.                                  |
| **Ask me**                          | When the assistant needs your permission. See [Staying in control](#staying-in-control).                                                        |
| **Thinking**                        | How hard the model thinks. **Low** is quicker and cheaper; **High** is more careful. Leave it on the default if your endpoint does not know it. |
| **Context size**                    | How much the model can keep in mind, in tokens. Only needed when the endpoint does not say, which is common for local models.                   |
| **Send pictures**                   | Whether the model may be sent images.                                                                                                           |

## What you can ask for

- _"Make a complete short game about a lighthouse keeper who has lost the light."_
- _"Turn this map into a village with a pond and three houses."_ It knows which map you have open.
- _"Draw a hero with a red cape, and use it for the main character."_
- _"The boss room needs tense music."_
- _"Write a quest where the baker has lost her ring, and test that it can be finished."_
- _"Look over my game and tell me what is broken or unfinished."_

You can attach pictures with the paperclip, or paste them: a sketch of a map, a style to follow, or art to put in the game.

It can work with every part of RPG Studio:

| Area         | What it does                                                                                                            |
| ------------ | ----------------------------------------------------------------------------------------------------------------------- |
| **Maps**     | Creates, paints, resizes and deletes maps; layers, collision (one-way ledges too), tilesets, music; looks at the result |
| **Events**   | Characters, doors, chests, quests and cutscenes                                                                         |
| **Database** | Actors, classes, items, skills and enemies                                                                              |
| **Art**      | Draws tiles, characters and pictures as pixel art that you can go on editing in the [Sprite Editor](sprite-editor.md)   |
| **Sound**    | Composes music and ambience, and makes jingles and effects                                                              |
| **Testing**  | Plays the game in the background step by step, finds paths, and checks the project for mistakes                         |
| **Plugins**  | Writes [plugins](plugins.md) for behaviour the event commands do not cover. Always asks you first                       |
| **Project**  | Settings, starting position and party, switch names, design notes, a new project, saving, exporting the game            |

For bigger jobs it shows a **plan** at the top of the chat. It keeps a summary of your game's story and rules in the project's **Design notes** (in the **Properties** panel), which you can read and change.

It is bound by the same [limitations](current-limitations.md) as you are; for example, there is no battle system to use yet.

## Following along

- Each thing it does is a line in the chat. Click a line to see exactly what was sent and what came back.
- The editor updates live, so you can watch a map take shape, or keep the **Play** tab open.
- **Stop** ends the work at once and keeps what is done. **Continue** picks it up again.
- You can close the chat while it works. The button in the menu bar shows **working…**, or **needs you** when there is a question.
- You can edit while it works, too. It is told what you changed.

## Staying in control

**Undo.** All changes from one message are **one undo step** (Ctrl+Z).

**Revert to before this.** The button under each of your messages puts the project back to how it was before that message, **including art and sound files**, which Undo does not cover. It also takes back edits you made yourself since then. Undo brings the project's data back, but not the files.

**Permission.** **Ask me** in the settings decides when it stops to ask:

| Choice                        | It asks before                                                                                   |
| ----------------------------- | ------------------------------------------------------------------------------------------------ |
| **Before risky actions**      | Starting a new project, saving, exporting, deleting files, and plugin code. This is the default. |
| **Before every change**       | Anything that changes the project                                                                |
| **Never, except plugin code** | Plugin code only                                                                                 |

When it asks you can **Allow**, allow that kind of action **Always in this chat**, or refuse and say what to do instead. Plugin code always asks, because it is a program that runs in your browser: read it, or ask the assistant to explain it, before you allow it.

**Checks.** Every edit goes through the same checks as your own. Invalid edits are refused, and the assistant is told why so that it can correct itself.

AI models make mistakes. Play your game before you share it, and save often: the editor [does not autosave](projects-and-saving.md).

## Privacy and your key

- **What is sent:** your messages and pictures, and the parts of the project the assistant reads to do its work. They go **straight from your browser to the endpoint you chose**. RPG Studio has no server in between and sees nothing.
- Nothing is sent until you connect a model and write a message.
- **Your key** is kept in this browser and sent only to that endpoint. It is never put in the project, a saved folder, a zip or an exported game.
- A key in a browser can be read by other code on the same page. The Play tab runs a project's plugins there, so it [asks you first](playtesting.md#when-it-asks-about-plugins). **Do not allow plugins from people you do not trust.** Use a key that has a spending limit and that you can revoke.
- **The chat is not saved.** It is gone when you reload the page or click **New chat**. What it made is in your project.

## Models on your computer

**Ollama** only answers web pages it has been told to trust. Start it with the address you use for RPG Studio:

```bash
OLLAMA_ORIGINS=https://rpg-studio.com ollama serve
```

Ollama gives models a small context by default, often too small for the assistant's instructions, and quietly drops the rest. Set it to 32,000 tokens or more (`OLLAMA_CONTEXT_LENGTH=32000`), and enter the same number as **Context size**.

**LM Studio:** start the server from the **Developer** tab, turn on **CORS**, and load the model with a context of 32,000 tokens or more.

Some browsers ask before a website may reach your local network; allow it. Small local models often struggle with long jobs, so ask for one thing at a time.

## Troubleshooting

| What you see                                       | What to do                                                                                                                                                                                                 |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The key was refused                                | Check that the key belongs to the chosen provider, and paste it again.                                                                                                                                     |
| It cannot reach the endpoint                       | Check the address and your connection. For a model on your computer, see [above](#models-on-your-computer). Some providers do not allow use from web pages at all; OpenRouter offers most of their models. |
| Too many requests, or no credit                    | It waits and tries again by itself a few times. If that is not enough, wait and click **Continue**, or check your account with the provider.                                                               |
| It talks about changes but makes none              | The model does not use tools, or does so badly. Choose another one.                                                                                                                                        |
| It forgets things in a long chat                   | Older messages are summarised when the model's memory fills up. Start a **New chat**; the design notes carry the important parts over.                                                                     |
| "This image was changed outside the sprite editor" | The assistant redrew the picture you have open. **Load it** shows the new one; saving in the Sprite Editor instead keeps yours.                                                                            |

## The browser console

For your own scripts, the editor also has a small API in the browser's developer console. It works without a model:

```js
RPGStudio.query({ type: 'GET_PROJECT_SUMMARY' })
RPGStudio.query({ type: 'GET_MAP_DATA', id: 1 })
RPGStudio.query({ type: 'GET_PREVIEW_STATE' }) // what the Play tab is doing
RPGStudio.dispatch({ type: 'project/renameMap', payload: { mapId: 1, name: 'Village' } })
```

Edits made this way go through the same checks and undo as everything else. All queries and actions are listed in the [developer documentation](../ai-assistant.md#8-the-console-api).
