---
"@rpgjs/server": minor
"@rpgjs/client": minor
"@rpgjs/script": minor
"@rpgjs/action-battle": patch
---

Add two hooks for player actions that could not be heard. `onSkillUse(player, { skillId, skill, targets })` of the player is called once per skill used with success, by the native rule or by a battle system (`registerSkillUseHandler`, or `notifySkillUse` for a use outside `player.useSkill`, such as the skill key, hotbar and action bar of Action Battle), and scripts hear it with the `player.skillUse` signal. `targets` lists the targets the battle system aimed at, also when `useSkill` was called without one. Turn-based and tactical battles resolve skills with their own rules and do not call it. `onControlsChange(engine, { action, keys, previous })` of the client is called when the player changes a control in the options menu.
