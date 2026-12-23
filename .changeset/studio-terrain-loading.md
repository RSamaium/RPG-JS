---
"@rpgjs/studio": patch
---

The terrain of a Studio map loads faster and no longer shows its chunks one by one. Several workers paint at once, a chunk leaves out the terrains it does not have, no chunk is painted twice when the camera moves, and the map is ready as soon as what is seen is painted. A sketch of the map lies under the chunks that are missing.
