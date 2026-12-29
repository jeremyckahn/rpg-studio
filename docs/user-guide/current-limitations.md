# Current Limitations

RPG Studio is young. This page lists what is **not built yet** or works differently from what you might expect, so you can plan around it. It is kept up to date as features land.

## Saving and safety

- **No autosave.** The editor warns before you leave the page or replace a project with unsaved changes, but it keeps no draft: unsaved work cannot be recovered after a crash or a confirmed discard. See [Projects and Saving](projects-and-saving.md#unsaved-changes).
- Saving to a folder needs a Chromium-based desktop browser. Everywhere else, use zip download and import.

## Maps

- **New maps** always start on the default tileset, whose tiles are 16 pixels; choose another in the **Properties** panel afterwards.
- The Collision tool only toggles solid cells; **one-way ledges** need a hand-edited map file or the AI assistant.
- No auto-tiling, copy and paste, or rectangle and ellipse tools. (Flood fill exists, and the AI assistant can fill rectangles.)

## Events and game systems

- [Battles](battles.md) have **no equipment, elements or lasting effects** (such as poison): weapons, armor, `statBonuses` and `element` do nothing yet. You cannot save during a battle.
- No menus, inventory or equipment screens, shop screens, or a save/load screen in the player. A shop or an inn can be built from a [question](events.md#a-shop) in an event.
- Events have commands for **messages, switches, variables, map transfers, sound and music, waiting, branches, questions, items, gold, the party, healing and battles**. Not yet: moving or turning events, showing pictures, loops, and labels.
- In the event editor, commands move up and down within their own list. To move one into or out of a branch, add it again there or use the [JSON view](events.md#the-json-view).
- The map marks events with a box; it does not draw their pictures. Use the Play tab to see them.
- The game view is **20×15 tiles**, the same in portrait and landscape.

## The Play tab

- The game is closed when you leave the tab; there is no resume across visits. Use **Pause** to keep a game while you stay on the tab.
- No volume or mute control yet.
- The Debug panel is read-only: you cannot flip a switch or change a variable while playing.
- A plugin's game-side code runs in the editor's page, so a plugin that never finishes would freeze the editor ([details](playtesting.md#how-it-differs-from-an-exported-game)).
- It checks that the game plays, not that the export works: still export and play before you publish.

## Art and sound

- **Sprite Editor:** there is no "new sprite" command; start from an existing PNG. Each frame can be at most 1024×1024 pixels; larger images cannot be opened.
- No button to delete or rename an asset inside the editor (the AI assistant can).
- Audio playback is tested in Chromium only; if another browser misbehaves, [report it](https://github.com/jeremyckahn/rpg-studio/issues).

## Plugins

- The editor does not yet auto-load a project's `plugins/<id>/editor.js`; game-side plugins work. See [Plugins](plugins.md#what-works-today).

## AI assistant

- You need your own model: RPG Studio does not include one. It must support tools, and its provider must allow use from web pages.
- The chat is not saved; it is gone when you reload the page.
- It has the same limits as the editor and engine: it cannot add equipment or menus, except as [plugins](plugins.md) it writes.
- Its test plays do not run plugins, and it cannot hear the music it writes.
- External agents can no longer connect to the editor; the earlier "companion bridge" has been removed.

## Mobile

- The **Database** grid and **Sprite Editor** are the least comfortable parts on a phone. Everything else has a compact layout and touch gestures. See [Mobile and Touch](mobile-and-touch.md).

## Where progress is tracked

Known gaps for developers are listed in the repository's [`docs/README.md`](../README.md#known-gaps-and-limitations-single-list).
