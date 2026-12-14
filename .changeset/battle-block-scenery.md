---
"@rpgjs/studio": minor
"@rpgjs/tactical-rpg": minor
---

The battle blocks set the scenery of their battle: `start_battle` and `start_turn_battle` get the optional `background` (a `battle-background` media id) and `bgm`, and `start_tactical_battle` the optional `bgm`. The block gives them to the hook of the battle system after the troop, `{ background?, bgm? }`, only when it sets one. `startTacticalBattle(player, encounter, { bgm })` plays a music over the map music for the length of the battle (`state.meta.bgm`), as the turn-based battle does.
