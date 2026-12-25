---
"@rpgjs/studio": patch
---

A player can join an online server that holds several Studio projects again. The module `database`, which the lobby now loads before `onConnected`, asked for the records of a project that is not known yet and the connection was closed: it is empty there, and the map brings its database. It also reads the `dataProvider` given to `provideStudioGame()` instead of the default one.
