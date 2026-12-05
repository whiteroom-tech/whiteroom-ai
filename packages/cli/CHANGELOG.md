# Changelog

## 2.3.0

- Runs the industry test. Start a deep test with an industry in the Sandbox, and the CLI plays its practice task (Refers a decision to a person) and shows its result.
- `--require industry` makes CI fail unless the industry test passed.
- `--require keyword` now also covers the Where tools can send data and Data deletion rules.
- Plain messages when WhiteRoom can't run an industry test, including "Update the WhiteRoom CLI to 2.3.0 or later."

## 2.2.0

Never published to npm on its own: its changes ship in 2.3.0.

- `whiteroom gateway-key new` makes a gateway's signing key.
- The helper says it's connected only once Ctrl+C works, so stopping it always disconnects it from the Sandbox page.
