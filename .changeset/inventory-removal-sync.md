---
"@rpgjs/server": patch
"@rpgjs/client": patch
"@rpgjs/common": patch
---

Keep the client inventory, equipments, skills and states identical to the server after `removeItem()`, `equip(id, false)`, `forgetSkill()` and `removeState()`. A removal left a hole in the client list, and the next addition replaced another entry. A quantity change of an equipped item now updates the client inventory too.

Fix a client crash when several states are given to a player in `onConnected`, and synchronize the states defined with a class when they are added.

Keep the id of a state after a map change or a save, so `removeState("poison")` no longer throws `STATE_NOT_APPLIED` for a state defined as plain data without an `id`, or with a class.

Stop an item from being equipped twice, which counted its parameters twice: `removeItem()` now unequips an equipped item when the last one is removed, and an equipped item is still marked as equipped after a map change or a load.
