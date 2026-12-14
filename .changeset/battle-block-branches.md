---
"@rpgjs/studio": minor
---

The battle blocks (`start_battle`, `start_turn_battle`, `start_tactical_battle`) hold three branches in `choiceChildren`, in the order of `BATTLE_BRANCHES` (victory, defeat, escape): after the battle the block writes its outcome variable, then runs the branch of the outcome (an abandoned tactical battle runs the escape branch). A defeat with an empty branch and no outcome variable calls `player.callGameover()`, unless the player is already at 0 HP.
