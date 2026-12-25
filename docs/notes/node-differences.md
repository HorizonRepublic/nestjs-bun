# Differences from `NodeAdapter`

What an application that moves from `@nestjs/platform-node` may notice in its requests and answers. Limits, files and gateways have notes of their own.

## Requests

- **`originalUrl` and `url` come from Bun, which escapes some characters** that a client should have escaped: `"`, `<` and `>`, in the path also `^`, `{`, `}` and the backtick, in the query also `'`. A signature over the URL as it was typed has to count with that.
- **Body parsers go by the headers as sent.** Middleware that changes `headers['content-type']` does not make a parser take the body; give the parser the `type` instead.
- **A path with dot segments** (`/a/../b`, `/a/%2e`) or a backslash is a 404. No middleware runs for it, and it carries no CORS headers.
- **A header sent twice is joined with a comma**, also `User-Agent`, `Referer` and `Content-Type`, of which Node takes the first.
- **`httpVersion` is always `1.1`**, and `trailers` are empty: Bun does not tell.
- **A GET or HEAD has no body**, whatever the client sends.
- **Reading a body after the reply** fails, as Bun drops the rest of it with the answer: read it to its end first.
- **Paths with other text beside a param than `-` or `.`**, as in `/:user@:host` or `/:id@admin`. Of two that match, the one with longer text before its first param wins, then the one with longer text after its last, then the one added first; Node goes by the order alone. When a path goes on after that segment, this holds against all others: `/user-:id@:host/edit` wins against `/user-:id/edit`, and `/user-:id/:tab` against `/u:id@:host/:tab`. Node looks at how the whole path ends there, which is not known yet when the segment is matched.
- **`next('router')`** ends in the 404 of the application, which passes the exception filters; on Node a plain text answers.

## Answers

- **Buffers given to `write()`** must stay as they are until its callback runs, also when it returned `true`.
- **A status from 600 to 999** is answered with a 500, as Bun sends none of them: change it before you pass on the status of another site.
- **`statusMessage`** has no effect: Bun sends the standard text of a status.
- **`return new Response('text')`** goes out as `application/octet-stream`, as Bun does not tell its type: set `content-type`, or return the text itself.
- **`getHeader()`** gives text, also for a number, and one text for a list, except for `Set-Cookie`. The length of a whole answer is not among the headers.
- **`end('text')` without a type** goes out as `text/plain`, where Node sends no type and a browser guesses one. Set the type for HTML.
- **`flushHeaders()` on a HEAD request** sends nothing until the answer ends.
- **`writeEarlyHints()`, `writeContinue()` and `writeProcessing()`** send nothing, and `addTrailers()` throws. A client that asks with `Expect: 100-continue` hears from Bun itself.
- **A `content-length` set for an answer in parts**, by `write()` or `pipe()`, is not sent unless the parts are all there at once: the answer goes out chunked, so a client cannot tell how much is still to come.
- **`socket.destroy()` after an answer** leaves the connection open for the next request.
- **A `toJSON()` that changes its neighbours** in the same object comes too late: they have been read by then.
