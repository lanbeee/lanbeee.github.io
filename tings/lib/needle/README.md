# Needle 3 browser runtime

`needle.js` is unmodified Emscripten glue from Cactus Compute's Apache-2.0
Needle 3 distribution, revision `d6c7d6a2e9655505e0f8e23339356dd1705900eb`:

https://huggingface.co/Cactus-Compute/needle3/blob/d6c7d6a2e9655505e0f8e23339356dd1705900eb/wasm/needle.js

Source and model documentation: https://github.com/cactus-compute/needle

`needle.wasm` is the unmodified runtime from the same revision and ships with the
app, so no executable code is downloaded. The model weights are downloaded only
when the user presses download. Their revision, byte sizes and SHA-256 digests are pinned in
`js/assistant-needle.js`. No model weights are committed or precached. The
dedicated `tings-needle-v1` cache survives app-shell updates. Browser storage
eviction or the remove-download button can remove the assets.

## Optional settings index

The first browser search loads `field-index.json` on demand. It contains the
pinned WASM model's normalized Float32 embeddings for static setting descriptions.
The worker checks file integrity, model revision and exact description text.
Missing entries and all user queries are embedded locally. An unavailable index
leaves the ordinary WASM search in place. The native bridge handles its own search.

To rebuild after changing settings or Needle, serve the app locally and run
`node lib/needle/build-field-index.cjs` from the app root with `HABITS_URL`,
`NEEDLE_WASM_PATH` and `NEEDLE_MODEL_PATH` set as for the live assistant tests.
Copy the printed integrity value into `needleLoadFieldIndex`, bump the service
worker cache and run the live field jobs test to compare rankings.
