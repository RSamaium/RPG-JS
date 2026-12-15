---
"@rpgjs/vite": patch
"@rpgjs/server": patch
---

Remove dependencies that games installed without using them. `@rpgjs/vite` no longer depends on `@hono/vite-dev-server`, which nothing imported: a game no longer installs `@hono/node-server`, `minimatch`, `hono`, `wrangler`, `miniflare` and `workerd`, and `npm audit` stops reporting them. `@rpgjs/testing` moves to the development dependencies of `@rpgjs/server`, as only its tests use it.
 A game that uses `@rpgjs/testing` without declaring it must now install it: `npm install --save-dev @rpgjs/testing`.
