---
"@rpgjs/client": patch
---

Stopping a game (`RpgClientEngine.clear()`) no longer breaks the other Pixi applications of the page. They could stop drawing with "Cannot read properties of null (reading 'clear')".
