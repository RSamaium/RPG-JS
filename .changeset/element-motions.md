---
"@rpgjs/studio": minor
---

Placed elements can move: `registerElementMotions` from `@rpgjs/studio/terrain` adds motions, and an element takes the one its `motion` field names. A motion receives the time, the wind of the weather and the characters near, and returns how much the element leans or stretches around its foot. Only the elements in view are moved, and none when the player asks for reduced motion.

The frame loop and the cleanup of Studio maps run again. They were lost since the map component had two roots: the looping effects of the elements did not play, their lights did not flicker, and a map left its walls and its lights behind when it was removed.
