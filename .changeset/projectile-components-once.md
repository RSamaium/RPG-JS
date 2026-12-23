---
"@rpgjs/client": patch
---

The component of a projectile is set up once. Before, each projectile that appeared or disappeared set up the components of all the others again, which replayed their sounds.
