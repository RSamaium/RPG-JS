---
"@rpgjs/client": patch
---

Fix a client crash (`Cannot read properties of null (reading 'name')`) when several items are given to a player in `onConnected`, and keep the whole inventory on the client when only one entry changes. Items, equipments and skills sent in separate sync packets are now merged entry by entry instead of replacing the list.
