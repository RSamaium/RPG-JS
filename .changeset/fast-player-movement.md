---
"@rpgjs/common": patch
"@rpgjs/server": patch
---

A player or an event whose `speed` changes really moves at this speed. Above 5, it stayed limited to the speed it had when it appeared on the map: in MMORPG mode the client and the server did not have the same limit, and the player kept jumping back while it walked.
