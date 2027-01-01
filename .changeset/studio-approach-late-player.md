---
"@rpgjs/studio": patch
---

An enemy that does not fight in real time (`enemyInteraction`) moves as its page says: its movement was ignored. An event whose movement is `approach` follows the player even when the map was created before they came: it stayed where it was. It turns to the player who arrives when the one it followed has left. When its page runs on touch, or the `enemyInteraction` of the enemy is a touch, it comes until it touches them, and stays there while its blocks or the interaction run.
