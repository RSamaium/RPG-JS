---
"@rpgjs/studio": patch
---

Three corrections of a Studio map played online:

- The main actor gets its class and the skills of its class. The records are read from the published map, no longer from the draft of the project, which an online server cannot read.
- A streamed map with several terrain sets is drawn with all of them, as in standalone mode. It was drawn with the first one only.
- The ground no longer stays black until the player moves: when the camera moved while the chunks were painted, the ones it sees now stay shown.
