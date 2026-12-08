---
"@rpgjs/studio": minor
---

Add `refreshStudioDatabase(map)` to `@rpgjs/studio/server`: it reads the database of the project again, past the cache of the data provider, and registers its records in a map room, so a record the Studio saved after a player joined the map is found without reloading the map.
