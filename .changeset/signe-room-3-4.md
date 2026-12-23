---
"@rpgjs/client": patch
"@rpgjs/common": patch
"@rpgjs/server": patch
"@rpgjs/vite": patch
---

RPGJS now uses `@signe/room` 3.4.0, `@signe/sync` 3.2.1 and `@signe/reactive` 3.2.1:

- `npm audit` no longer reports `zod` and `fflate`: they move to patched versions (`zod` 4, `fflate` 0.8.4).
- `@Action` and `@Request` accept a Zod 3 or a Zod 4 schema, so a game keeps the version it uses.
- a `@Request` route matches the whole path: `/status` no longer answers `/status/extra`. A game that relied on the start of the path only must declare the full route.
