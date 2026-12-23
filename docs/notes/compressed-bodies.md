# Compressed request bodies

Body parsers take `gzip`, `deflate`, `br` and `zstd`. Other formats answer 415, as does `zstd` on Nest's Node adapter. Browsers send none of these by themselves; services and telemetry agents do.

`limit` counts the bytes that come out, so a small request cannot fill the memory: unpacking stops at the limit with a 413. At most four bodies are unpacked at a time; others wait for their turn. Never set `limit: Infinity` for clients you do not trust.

A `zstd` body may ask for a window of 8 MB at most, as RFC 9659 says for HTTP; a larger one answers 400. Compressors stay below that at their usual levels.

`app.useBodyParser('json', { inflate: false })` refuses compressed bodies with a 415, for a service whose clients never send them.
