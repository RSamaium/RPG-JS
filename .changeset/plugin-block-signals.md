---
"@rpgjs/script": minor
"@rpgjs/studio": minor
---

Link the blocks of events of the plugins of a Studio project to the scripts. `ScriptService.setSignals(signals)` sets the signals added while the game runs (the ones of the game and of the constructor stay). `StudioPlugin` gets `blocks`; with `scripts` given to `provideStudioGame`, the signal `<pluginId>.<name>` of each block is added before the scripts of the plugins are installed, and a workflow that runs the block (type `<pluginId>_<name>`) emits it for its player with the fields of the form. A disabled plugin's blocks no longer run. New exports: `studioPluginBlockType`, `studioPluginBlockSignal`, `studioPluginBlockSignals`, `studioPluginBlockExecutors`. `setSignals` returns the names it accepted: a block whose signal is a signal of the game emits nothing, and a block of a plugin never replaces a block type of Studio. Two blocks with the same type: the first one keeps it, with a warning.
