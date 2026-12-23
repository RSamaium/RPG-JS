---
"@rpgjs/studio": patch
---

A map opens faster: its terrain is painted around the hero from the start, and a hole that crosses the map (the streets of a city) is only drawn around the chunk being painted instead of at the size of the map in every worker.
