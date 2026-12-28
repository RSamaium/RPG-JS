---
"@rpgjs/physic": minor
"@rpgjs/common": patch
---

The step of the physics costs much less on maps with many walls. The walls of a map are no longer compared with their previous position at every step: `updateHitbox()` and `setBodyPosition()` already tell the engine when one changes. Code that changes the body of a wall directly (`map.getBody(id).position.set(...)`) must now call `map.physic.updateEntity(body)`. In `@rpgjs/physic`, the new `manualSync` option of an entity does the same; it is off by default.
