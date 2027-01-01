---
"@rpgjs/studio": minor
---

A game can register its own ground drawings, instead of patching the terrain painter of Studio:

- `registerTerrainDrawings({ presets })` from `@rpgjs/studio/terrain` draws the textures whose render mode is `{ type: "custom", shaderKey }`, from plain RGBA pixels.
- The `terrainWorker` option of `provideStudioGame` starts a worker of the game that imports the same drawings, then `@rpgjs/studio/terrain-worker`. Without it, the page paints the maps that use a registered drawing.
- The fields of a terrain texture that RPGJS does not know are kept under `extra`, for the drawings to read.
- A `shaderKey` that no drawing has now warns once in the console. The ground is painted as before.

A game that registers nothing keeps the same pixels and the same worker.
