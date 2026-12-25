# Differences from `NodeAdapter`

What an application that moves from `@nestjs/platform-node` may notice in its requests and answers. Limits, files and gateways have notes of their own.

## Requests

- **`originalUrl` and `url` come from Bun, which escapes some characters**: `{`, `}` and `'` arrive as `%7B`, `%7D` and `%27`. A signature over the URL as it was typed has to count with that.
- **A path with dot segments** (`/a/../b`, `/a/%2e`) or a backslash is a 404. No middleware runs for it, and it carries no CORS headers.
- **A header sent twice is joined with a comma**, also `User-Agent`, `Referer` and `Content-Type`, of which Node takes the first.
- **`httpVersion` is always `1.1`**, and `trailers` are empty: Bun does not tell.
- **A GET or HEAD has no body**, whatever the client sends.
- **Reading a body after the reply** fails, as Bun drops the rest of it with the answer: read it to its end first.

## Answers

- **`statusMessage`** has no effect: Bun sends the standard text of a status.
- **`return new Response('text')`** goes out as `application/octet-stream`, as Bun does not tell its type: set `content-type`, or return the text itself.
- **`getHeader()`** gives text, also for a number, and one text for a list, except for `Set-Cookie`. The length of a whole answer is not among the headers.
- **`end('text')` without a type** goes out as `text/plain`, where Node sends no type and a browser guesses one. Set the type for HTML.
- **`flushHeaders()` on a HEAD request** sends nothing until the answer ends.
- **`writeEarlyHints()`** sends nothing, and `addTrailers()` throws.
- **`socket.destroy()` after an answer** leaves the connection open for the next request.
- **A `toJSON()` that changes its neighbours** in the same object comes too late: they have been read by then.
