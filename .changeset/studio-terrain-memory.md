---
"@rpgjs/studio": patch
---

A map crossed by a river or lined with a long wall takes less memory: the canvases that only help to paint them are released as soon as they are used, the edges of a liquid are made around the chunk being painted instead of at the size of the whole river, and the worker that paints the walls is closed once it is idle.
