# Compressed request bodies

Body parsers take `gzip`, `deflate` and `br`, as Nest's Node adapter does. Other formats answer 415.

`limit` counts the bytes that come out, so a small request cannot fill the memory: unpacking stops at the limit with a 413. At most four bodies are unpacked at a time; others wait for their turn.

`app.useBodyParser('json', { inflate: false })` refuses compressed bodies with a 415, for a service whose clients never send them.
