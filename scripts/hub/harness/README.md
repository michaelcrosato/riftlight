# The AI Hub's session harness (vendored)

`harness.html`, `bridge.js`, `round.js` and `smooth.js` (which measures how smoothly the other
players move) are the AI Hub's own conformance harness for its Session
Protocol v1, copied unmodified from
https://github.com/michaelcrosato/52in1/tree/main/lib/hub, published at
https://52in1.com/lib/hub/ (52in1 runs the same checks when a game joins its library). The e2e
suite `hub` (`scripts/e2e-hub.mjs`) serves them next to the built page and plays it in each session
mode (docs/game/session.md); the suite `bundle` plays the engine kit's Gem Rush page in one round. Refresh them from that folder when the hub's protocol moves on, with
`scripts/hub/session.js`, `scripts/hub/companion.js`, `scripts/hub/webgpu-webgl.js` and
`scripts/hub/catalogue-check.mjs`; never edit them here.

`scripts/hub/companion.js` is the script 52in1's Worker puts first in every game page it serves (its
`cloudflare/worker.js`): the hub's side inside the game's frame (the hush under the hub's cards, the
wake band, the pads, the player's settings as `window.AIHubSettings`, the DualSense). The `hub`
suite serves the built page with it, as the Worker does (`scripts/e2e-hub-companion.mjs`, which also
plays the hub page's side, 52in1's `assets/js/ui/frames.js`, at the same commit; docs/game/hub.md
*In 52in1's frame*).

`scripts/hub/webgpu-webgl.js` is the hub's helper for a game that needs WebGPU on a device without it: the
companion fetches it in a frame named `hub-webgl` and draws the game with three's WebGL half. The suite
plays the page that way too (`scripts/e2e-hub-webgl.mjs`).

`scripts/hub/LICENSE` is `lib/hub/LICENSE` (MIT, blob `3b9c8c68416f194a1a1a6aa3327a4bd952b96145`, added in 52in1 `b59a5fcd`): the
licence of every file here.

All nine are 52in1's `lib/hub/` at commit `a04e178bf2d09a6b1a7b8d021cc94250f3c34298` (`main`,
2027-01-01; session client 1.6.0), byte for byte: `git hash-object` on each gives that commit's blob.

| File | Blob |
| --- | --- |
| `session.js` | `5ec130a844c3c510a90ad590804b159c81379bc3` |
| `companion.js` | `592098d17a530ed2a42bb68f8233c113e30a31eb` |
| `webgpu-webgl.js` | `11692bcb8436cf5769561f3bbcd78e253c81f834` |
| `catalogue-check.mjs` | `cca452814c24c5dd0f511de209829cade7604e18` |
| `harness/harness.html` | `e558645c597fd245f2a0d101742cb62f50ff3a83` |
| `harness/bridge.js` | `2e87d6a793a6871782d669967086997e512ebf88` |
| `harness/round.js` | `82e3e41487dbfb197f997405e263cf64199e609d` |
| `harness/smooth.js` | `aaca04c91f9689109bec066b226c774b936543e1` |
| `LICENSE` | `3b9c8c68416f194a1a1a6aa3327a4bd952b96145` |
