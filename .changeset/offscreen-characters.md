---
"@rpgjs/client": minor
---

The characters out of the screen are no longer drawn (`hideOffscreenCharacters: false` in the client global config draws them all), and the images of the characters are read and sent to the graphics card a part at a time instead of freezing the game.
