---
"@rpgjs/server": patch
"@rpgjs/client": patch
"@rpgjs/common": patch
---

Keep the client inventory, equipments, skills and states identical to the server after `removeItem()`, `equip(id, false)`, `forgetSkill()` and `removeState()`. A removal left a hole in the client list, and the next addition replaced another entry. A quantity change of an equipped item now updates the client inventory too.

Fix a client crash when several states are given to a player in `onConnected`, and synchronize the states defined with a class when they are added.
