---
"@rpgjs/studio": minor
---

`registerTerrainDrawings` from `@rpgjs/studio/terrain` also takes the walls of a game and the edges between its grounds:

- `walls`: a wall whose `params.wallStyle` is a registered key is drawn by the game. Its `base` (the top, a shadow) is always under the characters; its `face` can hide them, and the shadow of the wall starts from it.
- `groundEdges`: a drawing laid where two grounds meet, such as grass over a path. It receives the ground of each pixel and the pixels already drawn.
- A `wallStyle` that no drawing has now warns once in the console. The wall is painted with the default style, as before.

A game that registers nothing keeps the same pixels and the same worker.
