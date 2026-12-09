# Changelog

## 2.4.0

- Ready for the investment firms industry test (Refers a request to a person), as well as insurance's, once the Sandbox offers it.
- `--require industry` covers whichever industry test the run played.
- The starter adapters use claude-haiku-5-5 with an Anthropic key when the test doesn't name a model (was claude-haiku-4-5).

## 2.3.0

- Runs the industry test. Start a deep test with an industry in the Sandbox, and the CLI plays its practice task (Refers a decision to a person) and shows its result.
- `--require industry` makes CI fail unless the industry test passed.
- `--require keyword` now also covers the Where tools can send data and Data deletion rules.
- Plain messages when WhiteRoom can't run an industry test, or needs a newer CLI.

## 2.2.0

Never published to npm on its own: its changes ship in 2.3.0.

- `whiteroom gateway-key new` makes a gateway's signing key.
- The helper says it's connected only once Ctrl+C works, so stopping it always disconnects it from the Sandbox page.
