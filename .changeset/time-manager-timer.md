---
"@rpgjs/server": patch
---

The Time Manager goes on calling `onTimeChange`, `onDayChange` and the lighting and weather hooks when the time is resumed, or its scale changed, while one of these hooks runs. Its timer stayed off until the next change, and it now stops at once when a hook pauses the time.
