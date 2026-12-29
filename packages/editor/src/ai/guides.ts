import { DEFAULT_TILESET_PATH } from '@rpgstudio/core'
import { type Tool, defineTool } from '@rpgstudio/harness'
import { z } from 'zod'

import { DEFAULT_TILE_LEGEND } from './tools/maps.ts'

const events = `
An event sits on one cell of a map and has 1 to 32 pages. The highest-numbered page whose conditions are ALL true is in effect; with none, the event is invisible and does nothing. That is how things change: page 1 is the closed chest, page 2 (needs switch 5) the open one.

Page: {conditions: [], trigger: "action", graphic: null, solid: true, commands: []} (these are the defaults).
- trigger "action": the player presses confirm facing a solid event, or standing on one that is not solid.
- trigger "touch": the player steps on it (solid: false) or walks into it (solid: true). Doors: touch, solid false.
- trigger "autorun": starts by itself and repeats until its page is out of effect; the player cannot move meanwhile. It MUST end by setting a switch or variable that its own conditions check, or the game freezes.
- trigger "parallel": repeats in the background. Never use ShowText, Choices or StartBattle in it.
- graphic: {sheet: "img/characters/x.png", frameWidth, frameHeight, frame}. On a sheet of at least 3 columns and 4 rows, frame 0 means a walking character that turns to face the player's way; any other number shows exactly that frame. For objects, use frame 1 or more, or a sheet with fewer rows.

Conditions: {type: "switch", switchId, equals: true|false} or {type: "variable", variableId, comparator: "==" "!=" ">" ">=" "<" "<=", value} or {type: "item", itemId, count?: 1} (the party has at least that many) or {type: "gold", amount} (at least that much).
Switches start off, variables start at 0. Both are shared by all maps. Pick the next free id, and name it with update_project (switchNames, variableNames).

Commands:
- {command: "ShowText", text, face?}: face is the speaker's name shown before the text, not a picture. Up to 2000 characters, but keep a box to about 150. Waits for confirm.
- {command: "SetSwitch", switchId, value: true|false}
- {command: "SetVariable", variableId, operation: "set"|"add"|"subtract"|"multiply", value}
- {command: "TransferPlayer", mapId, x, y, direction?}: the map must exist first, so create both maps before their doors.
- {command: "PlayBGM"|"PlayBGS"|"PlayME"|"PlaySE", name, volume?: 0-100, pitch?: 50-150}: name without folder or extension.
- {command: "Wait", frames}: 60 frames are one second.
- {command: "ConditionalBranch", condition, then: [commands], else: [commands]}
- {command: "Choices", text?, face?, options: [{text, commands: [commands]}, …], cancelOption?}: a question with 2 to 6 answers and what happens after each; then the event goes on. cancelOption is the number of the option (from 1) that the cancel button picks. Put the question in text rather than in a ShowText before it.
- {command: "ChangeItems", operation: "give"|"take", itemId, count?: 1-99} and {command: "ChangeGold", operation, amount}: the item must be in the database first. Nothing is shown, so add a ShowText. Taking more than there is leaves none.
- {command: "ChangeParty", operation: "add"|"remove", actorId}: whoever comes back has the level they left with. The last member always stays.
- {command: "Heal", actorId?, restore?: "all"|"hp"|"mp", amount?}: everyone when actorId is left out, fully without amount.

- {command: "StartBattle", enemyIds: [1 to 6 enemy ids, repeats allowed], canFlee?: true, win: [commands], lose: [commands], flee: [commands]}: a turn-based battle on its own screen. Read the battles guide first. An EMPTY lose list means losing is game over and the game starts again.

There are no commands for moving events, pictures or shop screens. Do those with switches, variables and text, or, if the game really needs it, a plugin.

Patterns:
- Door: touch, solid false, PlaySE then TransferPlayer. Put the arrival cell NEXT TO the door back, never on it, or the player bounces. Doors need a walkable cell.
- Chest or pickup: page 1 action with graphic, commands ChangeItems, PlayME, ShowText, SetSwitch; page 2 needs that switch and shows the open chest (or has graphic null and solid false for a thing that is gone).
- Locked door: page 1 action, solid, "It is locked."; page 2 needs the key (condition item), touch, solid false, transfers.
- Shop or inn: Choices with the prices in the options; each checks {type: "gold"} with a ConditionalBranch, takes the gold and gives the item or heals, else says it is too expensive.
- Enemy on the map: page 1 action or touch, graphic, StartBattle with win: SetSwitch N; page 2 needs that switch, graphic null, solid false. After flee it is still there.
- Quest: one variable per quest as its stage (0 not begun, 1 accepted, 2 found it, 3 done), and pages on the giver for each stage with comparator ==.
- Fetch several: each pickup adds 1 to a variable; the giver branches on >=.
- Intro: autorun with condition switch N equals false, ending with SetSwitch N true.
- Ending: an autorun page that needs the last quest's switch, long text, a Wait, then sets a "the end" switch.
- Blocker: a solid character with a second page (graphic null, solid false, no commands) for when the way opens.
`

const battles = `
StartBattle puts the whole party against 1 to 6 enemies. Each round the player gives every member an order, then everyone acts from the highest speed to the lowest. Orders: Attack, Skill (what the class has learned by the member's level), Item (consumables with effects), Defend (half damage that round), Flee.

Numbers (all vary by 10%, never below 1; luck is the chance in percent, up to 30, of a critical hit for 1.5 times as much):
- Attack: attack × 2 − the target's defense.
- Skill with damageHp: value + magic − half the target's defense. With recoverHp or recoverMp: value + magic. Costs mpCost.
- Item: exactly the value of its effects.
- Flee works half the time at equal speed, better when the party is faster, and better with each try.
- Level n needs 50 × n experience for the next level. Every member gets all the experience of the enemies. Stats are baseStats + growth × (level − 1).

After a win the party gets experience, gold and drops, keeps its HP and MP, and fallen members have 1 HP. After a loss everyone has 1 HP and the lose list runs, or the game is over if it is empty. HP and MP do not come back by themselves: place inns, healing springs or potions.

Balance: an ordinary enemy falls after 2 to 3 attacks and needs 8 or more to beat a member; a boss lasts 6 to 10 rounds and has a skill. Example for a level 1 hero with maxHp 120, attack 12, defense 8, speed 10: slime {maxHp: 45, maxMp: 0, attack: 9, defense: 4, magic: 0, speed: 6, luck: 0}, experience 20, gold 8.
Enemies choose at random between attacking and the skills that would help now; without skills they only attack. For enemy skills, "enemy" as target means the party.
Enemies need a sprite {sheet, frameWidth, frameHeight}: 32x32 or 48x48 looks good, one frame is enough. A sheet in the walking layout shows the character facing the player.
Not built: status effects, elemental weaknesses, equipment. element, statBonuses, weapons and armor do nothing.

Music: PlayBGM before the battle, and the map's music again in each list after it.
Test every important battle with playtest: {do: "fight", tactic: "attack", result: "win"}, and "skills" if that is how it should be won. The report shows every line and what HP is left.
`

const art = `
The style is pixel art, drawn with draw_image and shown enlarged with hard edges. The screen is 20x15 tiles.

Style that works: one palette of 12 to 24 colours for the whole game (write it in the design notes), three shades per material (shadow, base, light), light from the top left, a darker outline of the same hue rather than black, and no pillow shading. Shift shadows towards blue or purple and lights towards yellow.

Method: small art (16x16 to 24x32) is best as "pixels" rows, one character per pixel, because you decide every pixel. Build textures from fill and noise with a seed, then add detail with pixels, rect and line. Use symmetry for front views, then break the symmetry. Look at the returned picture and be critical: is the outline readable at this size, does it stand out against the ground, does it look like the thing? Redraw with keep and at to fix single frames.

Layouts:
- Tileset: img/tilesets/name.png, frame size = the map's tile size (16, 24, 32 or 48), 8 columns, one frame per tile. Tile id = frame number + 1; tile 0 is empty. Never reorder the tiles of a tileset a map uses; add new ones at the end with keep. Ground tiles must be opaque and repeat without seams: keep detail off the edges, and make 2 or 3 variants. Object tiles (layer 1) and overhead tiles (layer 2) are transparent around the object. Trees and houses take several tiles; the part a character can walk behind goes on layer 2. Write the list of tile ids and what they are into the design notes.
- Built-in tileset ${DEFAULT_TILESET_PATH}, 16px: ${DEFAULT_TILE_LEGEND}. Good for a first draft.
- Walking character: img/characters/name.png, exactly 3 columns and 4 rows = 12 frames. Rows from the top: down, left, right, up. Columns: step, stand, step. Frames of 16x16, 16x24 or 24x32 suit 16px tiles; taller frames stand on the cell with their feet at the bottom. Draw the standing frames first (at 1, 4, 7, 10), then the steps in a second call with keep: copyFrame 1, and move the legs and arms by a pixel. copyFrame takes any cell with a smaller number, or with keep the cell itself is already there to change.
- The right-facing row is the left row mirrored: copyFrame, then mirror.
- Objects: one row of frames, at img/characters/objects.png. Use frame 1 or more in events.
- The hero on screen is the first actor of the starting party: set its sprite {sheet, frameWidth, frameHeight} with save_records.
`

const audio = `
compose_music turns notes into a chiptune WAV; create_sound makes effects. You cannot hear them, so stay with what is known to sound good.

Notes: PITCH:BEATS separated by spaces, e.g. "C4 E4:0.5 G4:0.5 R:1 C4+E4+G4:2". # and b for sharps and flats. R rests, (…)x4 repeats, | is only for reading. Drums in their own track: K S H O T.

A good loop: 3 or 4 tracks of exactly the same number of beats (8 or 16 bars of 4), so that it repeats cleanly.
1. Melody: pulse or square, volume 0.35, decay 0.3, a little vibrato. Mostly steps with a few leaps, a 2-bar idea that returns, rests to breathe.
2. Harmony: triangle or sine, volume 0.25, chords or slow arpeggios one octave below.
3. Bass: triangle, volume 0.5, roots and fifths in octave 2.
4. Drums: volume 0.3, e.g. "(K:0.5 H:0.5 S:0.5 H:0.5)x8". Leave out for calm places.
Chord progressions: town I-V-vi-IV in C or G at 100-120; field I-IV-V-I at 125-140; cave i-VI-iv-V in A minor at 70-85, sparse; danger i-bII-i-V in E minor at 140-160 with sawtooth bass; sad vi-IV-I-V at 65-75 with sine.
Jingles (tier me) are 1 to 4 seconds, end on the root chord and do not loop.

Sounds (layers with from and to in Hz, duration in seconds):
- pickup: pulse 0.25, from 660, arpeggio [0,7,12]
- chest: noise 0.15 from 400 to 200, then square 0.4, start 0.12, from 523, arpeggio [0,4,7,12]
- door: noise 0.25 from 300 to 80, punch 0.8
- hit: noise 0.15 from 3000 to 300, plus square 0.12 from 220 to 60
- step: noise 0.05 from 800, volume 0.2
- magic: sine 0.6 from 400 to 1600, vibrato 0.6, echo 0.4
Play music by setting a map's bgm (it carries on when the next map has the same one), or with PlayBGM.
`

const plugins = `
A plugin is JavaScript that runs inside the game: use one only for rules that events cannot express (an inventory screen, day and night, moving characters). The user reads and approves the code, so keep it short and clear.

engine.js is an ES module that cannot import anything:

export default {
  initialize(ctx) {
    ctx.ecs.addSystem((game, input) => {
      // Runs 60 times a second, after the built-in systems. Never loop without an end.
    })
    ctx.onDispose(() => {}) // Remove everything you added: elements, listeners, timers.
  },
}

What you get depends on the capabilities you declare; using another throws.
- ecs: ctx.ecs.state and ctx.ecs.addSystem(fn), ctx.ecs.world. state has map (id, name, width, height, events…), switches, variables, gold, inventory ({itemId: count}), party ([{actorId, level, hp, mp, …}]), message, foreground (an event is running), player.position ({x, y, direction}). input is {direction, confirm, cancel}.
  To change something, write into it: state.switches[3] = true; state.variables[1] = 5; state.gold += 10. After changing a switch, variable, item or gold also set state.pagesDirty = true, or events will not notice.
- events: ctx.events.on("message" | "messageClosed" | "choices" | "choicesClosed" | "itemsChanged" | "goldChanged" | "partyChanged" | "battleStarted" | "battleEnded" | "gameOver" | "mapLoaded", fn).
- audio: ctx.audio.play("se", {name, volume: 90, pitch: 100}); ctx.audio.stop("bgm").
- log: ctx.log.info(text).

Talk to events through switches and variables: an event sets variable 20 to 1 to mean "open screen 1", the plugin sees it, does its work, sets it back to 0 and writes the outcome to variable 21, which event pages check.

Screens: a plugin may build HTML over the game with document.createElement, positioned fixed, with a high z-index, and must remove it in onDispose. Only add it when it is needed, not in initialize, because the code also runs in the editor's Play tab and in a try-out without a screen. To hold the player still while a screen is open, let the event that opened it wait in a loop of its own: an autorun page that is in effect while variable 20 is not 0, with a single Wait command.
Listen for keys with window.addEventListener("keydown", fn, true) and stop those you use.
Database records (items, skills, enemies) are not in state. Write the numbers the plugin needs into its code, or keep them in variables.

playtest runs without plugins. To test one, open the Play tab with open_in_editor and read play_state.
`

const playtesting = `
Two ways to make sure the game works. Use both before you say something is finished.
1. check_project finds broken references, unreachable places and endless cutscenes.
2. playtest plays. Steps run in order and stop at the first that fails:
{do: "walkTo", x, y}, {do: "interact", eventId} (walks there and uses it), {do: "finishEvent"} (confirms every message until the event ends; stops at a question or a battle), {do: "choose", option} (confirms messages until the event asks, then picks the option with that text), {do: "fight", tactic?: "attack"|"skills"|"defend"|"flee", result?: "win"|"lose"|"flee"} (confirms messages until a battle starts, then plays all of it), {do: "move", direction, tiles}, {do: "confirm"}, {do: "wait", ticks}, {do: "expect", mapId?, x?, y?, switches?, variables?, items?, gold?, levels?, party?, message?, eventRunning?}. items is {itemId: count}, party is the list of actor ids.

Write one playtest per quest: from the start of the game to its end, with an expect after each important step. Begin with {do: "wait", ticks: 5} and {do: "finishEvent"} when there is an intro. A walk stops when an event starts on the way (a door, a trigger); follow it with finishEvent. After a transfer, coordinates belong to the new map.
With setup you can begin in the middle: {mapId, x, y, switches: {"3": true}, items: {"1": 2}, gold: 100}. Play every answer to a question that matters. Test the unhappy ways too: talking twice, coming without the key.
When it fails, read the transcript, find the cause and mend the game, not the test.
`

const design = `
How to go from an idea to a finished game with this engine. It is made for exploration, story, puzzles, quests and turn-based battles; a game does not need battles.

1. Pitch: one sentence, a goal, an obstacle and an ending. If the user gave little, choose something specific and charming yourself, and say what you chose. A first game of 3 to 5 maps and 10 to 20 minutes that is finished beats a large one that is not.
2. Notes: write the design notes with update_project: story, maps and how they connect, quests with their switches and variables, characters and how they speak, palette, tile list. Keep them up to date; they are your memory.
3. Grey box: create all maps, connect their doors, put in the main quest with simple events, playtest it from start to end. Only then make it pretty.
4. Art: one tileset that fits the palette, the hero, the characters. Then paint maps again with variety.
5. Life: more to find off the main path, people with something of their own to say that changes as the story moves, a reason for each room.
6. Sound: a theme for each kind of place, sounds for doors, chests and pickups, a jingle for success.
7. Check, playtest, and tell the user how to play it and what they could change.

Maps: 20x15 fits the screen; towns 30x25; rooms 10x8 to 14x10. Close every edge with something solid, or the player walks along the border of nothing. Break up straight lines and big empty areas: clusters of 3 to 5 flowers or trees, paths that bend, a landmark in view of each entrance. Paths 2 tiles wide. Never place anything needed behind something solid. Interiors: a wall row at the top 2 tiles high, floor, a door at the bottom centre.
Writing: short lines, one idea per box, each character with a voice. Tell the player where to go next, at least twice.
`

export const GUIDES = { design, events, battles, art, audio, plugins, playtesting } as const
export type GuideTopic = keyof typeof GUIDES

const TOPICS = Object.keys(GUIDES) as [GuideTopic, ...GuideTopic[]]

/** Reference pages the model opens when it needs them, instead of paying for them every time. */
export const guideTool = (): Tool =>
  defineTool({
    name: 'read_guide',
    description:
      'How to do things well in RPG Studio. design: from idea to finished game. events: pages, triggers, conditions, every command, patterns. battles: the rules, balancing enemies. art: styles and sheet layouts. audio: writing music and sounds. plugins: game code. playtesting: proving it works. Read the one for the work ahead, once.',
    kind: 'read',
    parameters: z.strictObject({ topic: z.enum(TOPICS) }),
    summarize: ({ topic }) => `Reads the ${topic} guide`,
    execute: ({ topic }) => GUIDES[topic].trim(),
  })
