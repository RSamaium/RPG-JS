---
"@rpgjs/action-battle": minor
---

A melee blow on the map draws the trail of the blade, an arc that sweeps in front of the hero, instead of three rectangles. To the left and to the right, it never goes past the zone that the blow hits, the one of the equipped weapon included. It follows the height of the character's picture and lasts 240 ms by default (`attack.previewDurationMs`).

**The default blow of a player now reaches 32 pixels past its body on every side.** It reached 16 pixels to the right and down, and 48 pixels to the left and up, because its zones were counted from the middle of the body instead of its corner. Zones given in `attack.hitboxes` or in an attack profile do not change. To keep the former ones:

```ts
attack: {
  hitboxes: {
    up: { offsetX: -16, offsetY: -48, width: 32, height: 32 },
    down: { offsetX: -16, offsetY: 16, width: 32, height: 32 },
    left: { offsetX: -48, offsetY: -16, width: 32, height: 32 },
    right: { offsetX: 16, offsetY: -16, width: 32, height: 32 }
  }
}
```
