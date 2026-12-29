# Battles

A battle is started by an [event](events.md): the player talks to a monster, steps on a trap or meets a boss, and the **Start battle** command opens the battle screen. What happens afterwards is up to the event.

## Setting one up

1. In the **Database**, add an [enemy](database.md#enemies): its stats, a sprite, and the experience, gold and items it gives.
2. In the **Map** tab, place an event and add the command **Start battle**.
3. Pick **1 to 6 enemies**. The same enemy can come more than once; the game calls them _Bat A_, _Bat B_ and so on.
4. Choose whether **the party can flee**.
5. Under the command, fill in what happens **When won**, **When lost** and **When fled**.

**If "When lost" is empty, losing is game over**: the game starts again from the beginning. If it has commands, they run with the whole party at 1 HP, so you can wake them up at an inn.

A monster that is gone after you beat it is an event with two pages:

```json
[
  {
    "id": 8,
    "name": "Slime",
    "x": 7,
    "y": 5,
    "pages": [
      {
        "commands": [
          {
            "command": "StartBattle",
            "enemyIds": [1, 1],
            "canFlee": true,
            "win": [{ "command": "SetSwitch", "switchId": 12, "value": true }],
            "lose": [],
            "flee": [{ "command": "ShowText", "text": "It lets you go." }]
          }
        ]
      },
      {
        "conditions": [{ "type": "switch", "switchId": 12 }],
        "solid": false,
        "commands": []
      }
    ]
  }
]
```

For music, put **Play music** before the battle and again in each list after it. A **parallel** page cannot start battles.

## How a battle is played

The controls are those of the rest of the game: move the cursor, confirm, and go back with the [cancel button](playing-and-exporting.md#controls). Cancel also takes back the order given to the member before.

Each round you give every member an order. Then everyone, on both sides, acts from the highest **speed** to the lowest.

| Order      | What it does                                                                                             |
| ---------- | -------------------------------------------------------------------------------------------------------- |
| **Attack** | Hits one enemy                                                                                           |
| **Skill**  | Uses a skill the member's class has learned, if there is enough MP                                       |
| **Item**   | Uses up a **consumable** item that has effects                                                           |
| **Defend** | Halves the damage the member takes this round, however slow they are                                     |
| **Flee**   | The whole party runs. If it fails, only the enemies act this round, and the next try has a better chance |

What happens is shown line by line. The lines pass by themselves; confirm skips ahead.

Enemies pick at random between attacking and those of their skills that would help just then, such as healing a friend who is hurt.

## The numbers

| What           | How it is worked out                                                                                         |
| -------------- | ------------------------------------------------------------------------------------------------------------ |
| Attack         | `attack × 2 − defense` of the target                                                                         |
| Damaging skill | the effect's value `+ magic − defense ÷ 2` of the target                                                     |
| Healing skill  | the effect's value `+ magic`                                                                                 |
| Item           | exactly the effect's value                                                                                   |
| Variation      | attacks and damaging skills do up to 10% more or less, and always at least 1                                 |
| Critical hit   | half as much again; the chance is the attacker's **luck** in percent, 30% at most                            |
| Fleeing        | works half the time at equal speed; more often when the party is faster, and 20 points better with every try |

## After a win

- The party gets the enemies' experience, gold and drops. Every member gets all of the experience, also those who fell.
- To get from level _n_ to the next takes **50 × _n_** experience: 50 for level 2, then 100 more for level 3. A new level raises the stats by the class's `growth` and may teach a skill.
- HP and MP stay as they are, so place an inn or a spring ([Heal](events.md#heal)), or sell potions. Members who fell have 1 HP.

## Balancing

Start from an ordinary enemy that falls to two or three attacks, and a boss that lasts six to ten rounds. Then play it in the [Play tab](playtesting.md), or ask the [AI assistant](ai-assistant.md) to fight it for you: it can play whole battles in the background and report every line.

## Not built yet

Weapons, armor and `statBonuses`, elements and weaknesses, and lasting effects such as poison do nothing in battle. You cannot save during one. See [Current Limitations](current-limitations.md).
