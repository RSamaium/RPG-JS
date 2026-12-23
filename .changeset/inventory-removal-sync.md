---
"@rpgjs/server": patch
"@rpgjs/client": patch
---

Keep the client inventory, equipments and skills identical to the server after `removeItem()`, `equip(id, false)` and `forgetSkill()`. A removal left a hole in the client list, and the next addition replaced another entry. A quantity change of an equipped item now updates the client inventory too.
