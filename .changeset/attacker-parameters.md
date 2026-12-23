---
"@rpgjs/server": patch
---

Damage: a parameter that only the attacker has, such as an attack value added with `addParameter()`, counts in the damage formulas. It was read as 0 when its opponent did not have it.
