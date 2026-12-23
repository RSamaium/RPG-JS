---
"@rpgjs/client": patch
"@rpgjs/studio": patch
---

The weather of a Studio map was drawn twice, by the map scene of `@rpgjs/client` and by the map component of `@rpgjs/studio`, with two movements. The scene alone draws it now; a view without a scene (`<MapView />`) still draws its own. The scene also draws the weather whose `preset` is `custom` (the effect with its own params), and applies `params.opacity`.
