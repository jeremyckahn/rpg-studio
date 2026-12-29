# Events

**Events** make a map come alive: characters who talk, doors that lead somewhere, chests that open once, cutscenes. An event is a small script attached to a cell on a map.

You build events with forms: place one on the map, open it, and add what it does from a menu. If you prefer to describe what you want in words, the [AI assistant](ai-assistant.md) can write events for you, and there is a [JSON view](#the-json-view) for advanced use.

## The big picture

```
Map
└── Event (id, name, x, y)             one per interactive thing
    └── Page 1, Page 2, … (1 to 32)    the event looks and behaves differently per page
        ├── conditions   when this page is eligible
        ├── trigger      what starts it (action / touch / autorun / parallel)
        ├── graphic      its picture (or none)
        ├── solid        whether it blocks walking
        └── commands     what it does, in order
```

- An event sits on **one cell** (`x`, `y`, counted from 0 at the top-left).
- It has one or more **pages**. At any moment the event uses the **highest-numbered page whose conditions are all true**. If **no** page qualifies, the event is **inert and invisible**.
- That is how a chest changes after you open it, or an NPC says something new after a quest: later pages have conditions on switches or variables.

## Placing events on the map

Pick the **Events** tool (the waving person) in the map toolbar.

| To…    | Mouse                                                               | Touch                 |
| ------ | ------------------------------------------------------------------- | --------------------- |
| Place  | Click an empty cell                                                 | Tap an empty cell     |
| Select | Click an event; it turns yellow                                     | Tap it                |
| Move   | Drag it                                                             | Drag it               |
| Edit   | Double-click it, or **Edit** in the bar that appears over the map   | **Edit** in the bar   |
| Delete | **Delete** (or Backspace) on the keyboard, or **Delete** in the bar | **Delete** in the bar |

An event cannot be dropped on another one: it stays on the last free cell and a message says so. Double-clicking an empty cell places an event and opens it.

The **Events** list in the **Properties** panel shows the same events with their cells. Click one to select it, use the pencil to edit it and the trash button to delete it. **Add event** places a new one on a free cell near the middle of the map and opens it.

Each of these is one step for **Undo**.

## The event editor

At the top are the event's **name** (a label for you) and its cell. Below are the **pages** as tabs, with buttons to add, copy, move and delete a page. Each page has:

- **Conditions**: when the page can be used. **Add condition** adds a check of a [switch, a variable, an item or gold](#conditions); all of them must be true.
- **Behaviour**: the [trigger](#triggers) and whether the event is **solid**.
- **Graphic**: a character sheet from your project, the size of one frame, and the frame. Click a frame in the picture to use it. **None** makes the event invisible.
- **Commands**: what happens, from top to bottom.

To build the commands:

- **Add command** opens the menu of commands and adds the one you choose at the end. A **Conditional branch** has its own **Add command** under **Then** and under **Else**, and branches can hold more branches. **Start battle** has one for each way it can end. **Choices** has one for each answer; add, rename and delete the answers in its form.
- Click a command to open its form, and again to close it. Under the form are **Insert below**, move up, move down, duplicate and delete.
- Maps, sounds, switches, variables, items, actors and enemies are picked from lists. Sounds come from your [assets](assets.md#audio-formats), so add the file first.

**Save event** stores everything as **one undo step**. If something is missing or impossible, a red box says what and where (for example `Page 1, command 2, text: Too small`, or a transfer to a cell outside the map), and nothing is changed until you fix it. **Cancel** or Escape leaves the event as it was, and asks first if you changed something. Saving the project (Ctrl+S) waits until you have saved or cancelled the event.

## The JSON view

Events are stored as JSON, and **Events (JSON)** in the **Properties** panel, folded away at first, shows all events of the map that way. It is handy for copying events between maps and for the [recipes](#recipes) below. Nobody has to use it.

1. Open **Events (JSON)**. The box holds this map's events as a JSON array (`[]` for a new map).
2. Edit the text. The **Apply events** button turns on when the text differs from what is stored.
3. Click **Apply events**. Either:
   - everything is accepted, and the whole list is replaced in **one undo step**; or
   - a red box lists up to three problems with their location (for example `events.0.pages.0.commands.0.text: Too small`). Nothing changes until it is fixed.

Rules the editor enforces: valid JSON; every field has the right type and range; **unknown fields are rejected** (so a typo like `"triger"` is caught instead of being silently ignored); event ids are unique on the map; events sit inside the map; any `TransferPlayer` targets a map and cell that exist; items, actors and enemies exist in the database.

The rest of this page describes the parts of an event and shows them as JSON. The forms have the same fields under the same names, written as words (`TransferPlayer` is **Transfer player**).

## An event, field by field

```json
[
  {
    "id": 1,
    "name": "Innkeeper",
    "x": 12,
    "y": 7,
    "pages": [
      {
        "conditions": [],
        "trigger": "action",
        "graphic": {
          "sheet": "img/characters/npc.png",
          "frameWidth": 16,
          "frameHeight": 16,
          "frame": 0
        },
        "solid": true,
        "commands": [
          { "command": "ShowText", "face": "Innkeeper", "text": "Rest well, traveller." }
        ]
      }
    ]
  }
]
```

| Field        | Meaning                                                                                  |
| ------------ | ---------------------------------------------------------------------------------------- |
| `id`         | Positive whole number, unique on this map                                                |
| `name`       | A label for you (shown nowhere in the game)                                              |
| `x`, `y`     | The cell, inside the map                                                                 |
| `pages`      | 1 to 32 pages                                                                            |
| `conditions` | List; **all** must be true for the page to be eligible. Default: none (always eligible). |
| `trigger`    | `action`, `touch`, `autorun` or `parallel`. Default `action`.                            |
| `graphic`    | A picture, or `null` for invisible (the default)                                         |
| `solid`      | `true` (default): blocks movement. `false`: the player can walk onto the cell.           |
| `commands`   | The script (see below). Default: nothing.                                                |

### Triggers

| Trigger    | Starts when                                                                                                                                      | Typical use                            |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------- |
| `action`   | The player presses **confirm** (Enter, Space, Z or the on-screen **A**) while facing a **solid** event, or while standing on a **non-solid** one | Talking, opening chests, reading signs |
| `touch`    | The player **walks onto** a non-solid event's cell, or **bumps into** a solid one                                                                | Doors, traps, cutscene tiles           |
| `autorun`  | Immediately, whenever nothing else is running, and **again and again** until the page stops being eligible                                       | Opening cutscenes, forced scenes       |
| `parallel` | Runs in the background every tick, alongside everything else, and restarts when it finishes                                                      | Ambient effects and timers             |

A **parallel** page cannot show messages, ask questions or start battles: the player could never answer them. Set a switch there and let an autorun page do the talking.

> **Autorun warning:** an autorun page keeps starting until it is no longer eligible, and the player cannot move while it runs. **Always** end an autorun page by setting a switch that a condition on that page checks (see the cutscene recipe), or the game will be stuck.

While an event is running, the player cannot move; it blocks input until its commands finish. `ShowText` waits for the player to confirm.

### Giving an event a picture

`graphic` points at a [character sheet](assets.md#character-sheets) you added to the project:

```json
{ "sheet": "img/characters/npc.png", "frameWidth": 16, "frameHeight": 16, "frame": 0 }
```

- `sheet` is the asset's path.
- `frameWidth` / `frameHeight` is the size of one frame in pixels.
- `frame` counts frames left to right, top to bottom, from 0. On a sheet with at least 3 columns and 4 rows, **frame 0** means "use the walking layout", so the character turns to face the way it moves. **Any other number** shows exactly that frame (use `1` or higher for a chest, a sign or an open door).

Events with no `graphic` are invisible but still work: useful for trigger zones.

## Conditions

A condition checks a [switch or variable](#switches-and-variables), or what the party carries:

```json
[
  { "type": "switch", "switchId": 1, "equals": true },
  { "type": "variable", "variableId": 2, "comparator": ">=", "value": 3 },
  { "type": "item", "itemId": 1, "count": 2 },
  { "type": "gold", "amount": 50 }
]
```

- `switch`: `equals` is `true` (the default) or `false`.
- `variable`: `comparator` is one of `==`, `!=`, `>`, `>=`, `<`, `<=`; `value` is a whole number.
- `item`: the party has **at least** `count` (default 1) of the item.
- `gold`: the party has **at least** `amount` gold.

Put conditions in a page's `conditions` list (all must hold) or inside a `ConditionalBranch` command.

## Switches and variables

- A **switch** is a numbered on/off flag. They all start **off**.
- A **variable** is a numbered whole number. They all start at **0**.

There is nothing to create first: pick a number that is already in use, or **New switch** / **New variable** in the event editor. Give it a **name** right beside the number (for example, switch 1 = "Met the king") so you remember what it is for; the name is saved together with the event. To name or rename them all in one place, open **Switches** or **Variables** in the **Properties** panel; clear a name to remove it. They are shared across all maps and are part of saved games.

## Commands

Commands run from top to bottom.

### ShowText

```json
[{ "command": "ShowText", "face": "Mara", "text": "The bridge is out." }]
```

Shows a message box and waits for the player to confirm. `text` is 1 to 2000 characters. The optional `face` is shown as a name before the text (`Mara: The bridge is out.`).

### SetSwitch

```json
[{ "command": "SetSwitch", "switchId": 1, "value": true }]
```

### SetVariable

```json
[
  { "command": "SetVariable", "variableId": 2, "operation": "set", "value": 10 },
  { "command": "SetVariable", "variableId": 2, "operation": "add", "value": 1 }
]
```

`operation` is `set` (the default), `add`, `subtract` or `multiply`. Results are capped at ±99,999,999.

### TransferPlayer

```json
[{ "command": "TransferPlayer", "mapId": 2, "x": 5, "y": 8, "direction": "up" }]
```

Moves the player to cell (`x`, `y`) on map `mapId`, optionally turning them to `up`, `down`, `left` or `right`. The map and cell must exist, or the editor refuses the events. Other events on the old map stop; the new map's events start fresh.

### PlayBGM, PlayBGS, PlayME, PlaySE

```json
[
  { "command": "PlayBGM", "name": "town", "volume": 80 },
  { "command": "PlaySE", "name": "door", "volume": 90, "pitch": 100 }
]
```

`name` is the file name without extension (see [Assets](assets.md#audio-formats)). `volume` is 0 to 100 (default 90) and `pitch` is 50 to 150 (default 100).

### Wait

```json
[{ "command": "Wait", "frames": 60 }]
```

Pauses the event for that many frames; the game runs at **60 frames per second**, so 60 is one second. The range is 1 to 36,000.

### ConditionalBranch

```json
[
  {
    "command": "ConditionalBranch",
    "condition": { "type": "switch", "switchId": 1, "equals": true },
    "then": [{ "command": "ShowText", "text": "You already have the key." }],
    "else": [{ "command": "ShowText", "text": "Come back when you have the key." }]
  }
]
```

Runs `then` if the condition holds, otherwise `else` (optional, defaults to nothing). Branches can contain any commands, including more branches.

### Choices

```json
[
  {
    "command": "Choices",
    "face": "Innkeeper",
    "text": "Stay the night?",
    "cancelOption": 2,
    "options": [
      { "text": "Yes", "commands": [{ "command": "Heal" }] },
      { "text": "No", "commands": [{ "command": "ShowText", "text": "Another time, then." }] }
    ]
  }
]
```

Asks a question with **2 to 6** answers and waits for the player, who moves with up and down and confirms. The commands of the chosen answer run, then the event goes on with what comes after the question.

- `text` is the question and `face` the speaker; both are optional.
- `cancelOption` (**Cancel button** in the form) is the number of the answer that the cancel button gives, counted from 1. Leave it out and the player has to choose.
- An answer is 1 to 64 characters. One without commands simply goes on.

### ChangeItems

```json
[
  { "command": "ChangeItems", "operation": "give", "itemId": 1, "count": 3 },
  { "command": "ChangeItems", "operation": "take", "itemId": 1 }
]
```

Gives the party items from the [database](database.md) or takes them away. `operation` is `give` (the default) or `take`, and `count` is 1 to 99 (default 1). The party carries at most 99 of each item; taking more than it has leaves none. The player is not told, so add a message. An item that an event uses cannot be deleted from the database.

### ChangeGold

```json
[{ "command": "ChangeGold", "operation": "take", "amount": 30 }]
```

Gives (`give`, the default) or takes gold. The party never has less than 0: check with a `gold` condition first if it must be able to pay.

### ChangeParty

```json
[
  { "command": "ChangeParty", "operation": "add", "actorId": 1 },
  { "command": "ChangeParty", "operation": "remove", "actorId": 1 }
]
```

An actor joins the end of the party or leaves it. The first time, they come at their initial level; someone who left and returns is as they were. The last member never leaves. The player looks like the party's first member.

### Heal

```json
[{ "command": "Heal" }, { "command": "Heal", "actorId": 1, "restore": "hp", "amount": 50 }]
```

Restores HP and MP. Everyone is healed unless `actorId` names one party member, and fully unless `amount` says how much. `restore` is `all` (HP and MP, the default), `hp` or `mp`.

### StartBattle

```json
[
  {
    "command": "StartBattle",
    "enemyIds": [1, 1, 2],
    "canFlee": false,
    "win": [{ "command": "ShowText", "text": "The road is free again." }],
    "lose": [{ "command": "TransferPlayer", "mapId": 1, "x": 5, "y": 5 }, { "command": "Heal" }]
  }
]
```

Starts a battle against 1 to 6 enemies from the [database](database.md#enemies), then runs the commands under `win`, `lose` or `flee` and goes on with what comes after. With an **empty `lose`, losing is game over**. `canFlee` is true unless you say otherwise. Everything about it is on its own page: [Battles](battles.md).

## Recipes

Each recipe is a complete value for [**Events (JSON)**](#the-json-view), and you can build the same thing in the event editor. Adjust the coordinates, sheet paths and ids to your map. For recipes that use a picture, add the character sheet first (see [Assets](assets.md)).

### A character who talks

```json
[
  {
    "id": 1,
    "name": "Villager",
    "x": 12,
    "y": 7,
    "pages": [
      {
        "trigger": "action",
        "solid": true,
        "graphic": {
          "sheet": "img/characters/npc.png",
          "frameWidth": 16,
          "frameHeight": 16,
          "frame": 0
        },
        "commands": [
          { "command": "ShowText", "face": "Villager", "text": "Lovely weather today." },
          { "command": "ShowText", "face": "Villager", "text": "Mind the lava to the east!" }
        ]
      }
    ]
  }
]
```

Walk next to the villager, face them and press confirm.

### A door to another map

Create a second map first (it will be map 2). On map 1:

```json
[
  {
    "id": 1,
    "name": "House door",
    "x": 6,
    "y": 4,
    "pages": [
      {
        "trigger": "touch",
        "solid": false,
        "commands": [
          { "command": "PlaySE", "name": "door" },
          { "command": "TransferPlayer", "mapId": 2, "x": 5, "y": 8, "direction": "up" }
        ]
      }
    ]
  }
]
```

Stepping on the door cell starts the transfer. On map 2, add an event on the exit cell with `"mapId": 1`. Put the player's arrival cell **one step away** from the return door so they are not sent straight back.

### A treasure chest that opens once

Page 1 is the closed chest; page 2 takes over once switch 1 is on. This chest uses frames 1 (closed) and 2 (open) of a small sheet:

```json
[
  {
    "id": 2,
    "name": "Chest",
    "x": 3,
    "y": 3,
    "pages": [
      {
        "trigger": "action",
        "solid": true,
        "graphic": {
          "sheet": "img/characters/objects.png",
          "frameWidth": 16,
          "frameHeight": 16,
          "frame": 1
        },
        "commands": [
          { "command": "PlaySE", "name": "chest" },
          { "command": "ChangeItems", "itemId": 1 },
          { "command": "SetSwitch", "switchId": 1, "value": true },
          { "command": "ShowText", "text": "You found a Potion!" }
        ]
      },
      {
        "conditions": [{ "type": "switch", "switchId": 1, "equals": true }],
        "trigger": "action",
        "solid": true,
        "graphic": {
          "sheet": "img/characters/objects.png",
          "frameWidth": 16,
          "frameHeight": 16,
          "frame": 2
        },
        "commands": [{ "command": "ShowText", "text": "The chest is empty." }]
      }
    ]
  }
]
```

### A shop

A question with the prices, and a check that the party can pay:

```json
[
  {
    "id": 6,
    "name": "Shopkeeper",
    "x": 10,
    "y": 4,
    "pages": [
      {
        "commands": [
          {
            "command": "Choices",
            "face": "Shopkeeper",
            "text": "A potion for 20 gold?",
            "cancelOption": 2,
            "options": [
              {
                "text": "Buy",
                "commands": [
                  {
                    "command": "ConditionalBranch",
                    "condition": { "type": "gold", "amount": 20 },
                    "then": [
                      { "command": "ChangeGold", "operation": "take", "amount": 20 },
                      { "command": "ChangeItems", "itemId": 1 },
                      { "command": "ShowText", "face": "Shopkeeper", "text": "Thank you!" }
                    ],
                    "else": [
                      {
                        "command": "ShowText",
                        "face": "Shopkeeper",
                        "text": "Come back with gold."
                      }
                    ]
                  }
                ]
              },
              { "text": "Leave", "commands": [] }
            ]
          }
        ]
      }
    ]
  }
]
```

### A locked door

Page 1 is locked. Page 2 needs the key (item 1 here) and opens the way:

```json
[
  {
    "id": 7,
    "name": "Locked door",
    "x": 6,
    "y": 2,
    "pages": [
      { "commands": [{ "command": "ShowText", "text": "It is locked." }] },
      {
        "conditions": [{ "type": "item", "itemId": 1 }],
        "trigger": "touch",
        "solid": false,
        "commands": [{ "command": "ShowText", "text": "The key fits." }]
      }
    ]
  }
]
```

### An opening cutscene that plays once

```json
[
  {
    "id": 3,
    "name": "Intro",
    "x": 10,
    "y": 7,
    "pages": [
      {
        "conditions": [{ "type": "switch", "switchId": 9, "equals": false }],
        "trigger": "autorun",
        "solid": false,
        "commands": [
          { "command": "PlayBGM", "name": "theme" },
          { "command": "Wait", "frames": 60 },
          { "command": "ShowText", "text": "A long time ago, in a quiet village..." },
          { "command": "SetSwitch", "switchId": 9, "value": true }
        ]
      }
    ]
  }
]
```

Switch 9 starts off, so the page runs when the game starts. It turns the switch on at the end, which makes the page ineligible, so it never repeats. This pattern, **an autorun page that switches itself off**, is the safe way to use autorun.

### A character who changes what they say

```json
[
  {
    "id": 4,
    "name": "Guide",
    "x": 8,
    "y": 5,
    "pages": [
      {
        "trigger": "action",
        "solid": true,
        "commands": [
          { "command": "SetVariable", "variableId": 1, "operation": "add", "value": 1 },
          {
            "command": "ConditionalBranch",
            "condition": { "type": "variable", "variableId": 1, "comparator": ">=", "value": 3 },
            "then": [{ "command": "ShowText", "text": "You again? Fine. The cave is north." }],
            "else": [{ "command": "ShowText", "text": "I have nothing to say." }]
          }
        ]
      }
    ]
  }
]
```

Variable 1 counts conversations; from the third one on, the guide helps.

### An invisible trigger zone

```json
[
  {
    "id": 5,
    "name": "Draft",
    "x": 14,
    "y": 9,
    "pages": [
      {
        "trigger": "touch",
        "solid": false,
        "commands": [{ "command": "ShowText", "text": "A cold draught blows from the cave." }]
      }
    ]
  }
]
```

No `graphic` means invisible. It still triggers when the player steps on it.

## Tips and gotchas

- **Test often.** Use the [Play tab](playtesting.md), or have the [AI assistant](ai-assistant.md) play it through; small steps keep errors easy to find.
- Keep ids unique within a map. The same ids can be reused on different maps.
- A solid event (`solid: true`) with the `touch` trigger starts when the player **bumps** into it.
- A message waits for the player's confirm. A `parallel` event never receives that confirm, so **do not use `ShowText` in a `parallel` page**: the message would stay on screen and that page would stop.
- If an event never starts, check: Is its page's `conditions` list true? Is `trigger` what you expect? Is another event running (an autorun that never ends blocks everything)? Is the event inside the map?
- **Undo** (Ctrl+Z) reverts **Save event** or **Apply events** in one step.
