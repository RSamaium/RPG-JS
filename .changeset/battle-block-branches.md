---
"@rpgjs/studio": minor
---

The battle blocks (`start_battle`, `start_turn_battle`, `start_tactical_battle`) hold three branches in `choiceChildren`, in the order of `BATTLE_BRANCHES` (victory, defeat, escape): after the battle the block writes its outcome variable, then runs the branch of the outcome (an abandoned tactical battle runs the escape branch). A block with a defeat branch or an outcome variable keeps a defeated hero in the game: the `onDead` game over of the Studio is skipped while it plays (`isDefeatHandledByBattleBlock(player)`). Without either, a defeat runs `onDead` of the game (the Studio game over, with Title and Load) once, and ends the event: the blocks after the battle do not run.

A block can end its event by throwing `EventEnded` (exported by `@rpgjs/studio/runtime`): the runners of the event catch it and the event ends normally.

The block runner leaves the children of a battle block to the block: only the branch of the outcome runs, never the `children` it may hold besides.
