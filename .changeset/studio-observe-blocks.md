---
"@rpgjs/studio": minor
---

Add `observeBlockExecution` (from `@rpgjs/studio/server`, the client entry and the runtime): it tells each block a workflow runs (`start`, `end`), a block whose executor throws (`error`, once, by the block that threw it) and a block with no executor (`missing`). An observer that throws does not stop the game.
