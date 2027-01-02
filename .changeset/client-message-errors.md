---
"@rpgjs/server": patch
---

Security: a client message whose handling fails no longer stops the Node process. Any client could disconnect every player with one malformed message (`gui.interaction`, `gui.exit` or `action`). The error is logged and the message is dropped. The names of the built-in properties of an object (`__proto__`, `constructor`) are not GUI ids anymore. A WebSocket upgrade request with a malformed `Host` header or path, which stopped the process too, is closed.
