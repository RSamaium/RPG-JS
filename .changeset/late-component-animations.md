---
"@rpgjs/client": patch
---

The component animations registered by a module are shown again with CanvasEngine 2.8. The map is now drawn before the modules are loaded, and it only kept the animations known at that time: the damage numbers of `@rpgjs/action-battle`, the grid of `@rpgjs/tactical-rpg` and the animations of a game were never displayed.
