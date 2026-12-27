# Differences from `NodeAdapter`

Accepted on purpose, for whoever reviews: do not report them again, but check that they still hold. What an application usually meets is on the documentation site, in `apps/docs/`, with limits, files and gateways.

## Requests

- **`originalUrl` and `url` come from Bun, which escapes some characters** that a client should have escaped: `"`, `<` and `>`, in the path also `^`, `{`, `}` and the backtick, in the query also `'`. A signature over the URL as it was typed has to count with that.
- **Body parsers go by the headers as sent.** Middleware that changes `headers['content-type']` does not make a parser take the body; give the parser the `type` instead.
- **A path with dot segments** (`/a/../b`, `/a/%2e`) or a backslash is a 404. No middleware runs for it, and it carries no CORS headers.
- **A header sent twice is joined with a comma**, also `User-Agent`, `Referer` and `Content-Type`, of which Node takes the first.
- **`httpVersion` is always `1.1`**, and `trailers` are empty: Bun does not tell.
- **`socket.address()`** gives the address the server listens on, as `::` for all of them, not that of this connection; behind a server of `node:http` it is empty.
- **`complete`** is false for a body that nobody has read, also when all of it has come; for a request used as a stream, until the answer is out.
- **A URL with a host**, as clients send it to a proxy (`GET http://host/path`), has lost the host in `url` and `originalUrl`.
- **A GET or HEAD has no body**, whatever the client sends, and its `headers` name neither `content-length` nor `transfer-encoding`; `is()` gives null.
- **Reading a body after the reply** fails, as Bun drops the rest of it with the answer: read it to its end first.
- **Paths whose text after a param begins with neither `-` nor `.`**, as in `/:user@:host`, do not always win or lose against the same paths as on Node when a request matches several. `/user-:id@:host/edit` wins against `/user-:id/edit` here, `/user-:id/:tab` against `/u:id@:host/:tab`, and `/user-:id{@:host}` against `/us:name`; on Node it is the other way round, as it also looks at how the whole path ends and at the other forms of the route. Where the order matters, give such a param a segment of its own.
- **Several handlers of `/:name{.:ext}`**, or of another path with a group within a segment, read `params` of their own: Node passes on what the first has changed there.
- **`app.use()` refuses an empty list among other paths**, as in `app.use([config.paths, '/internal'], check)`: Node takes it for all paths, Express for none. Leave it out when it is empty: `[...config.paths, '/internal']`.
- **A middleware path without a `/` at its start gets one**, so `app.use('admin', check)` runs for `/admin`, and `'{cats/}*path'` reads `/cats/a` as its first form; on Node such forms never match. Do not rely on it: a path that begins with a group and has a wildcard is not always read so. Write the slash.
- **Middleware without a path has no `params`**, also after middleware that has some: Node leaves those of the last path on the request.
- **A path below a global prefix that no route has** reaches exception filters with the whole `url`; on Node the prefix is in `baseUrl` instead.
- **An answer that middleware has begun, and that no route takes after `next()`**, may still be ended: it is cut once nothing has been written or taken for 5 seconds, or for 2 minutes while the client has parts to take; `response.setTimeout()` sets another limit, and 0 none. Compression holds small parts back: flush it. Node cuts such an answer at once.
- **`next('router')`** ends in the 404 of the application, which passes the exception filters; on Node a plain text answers.

## Answers

- **Buffers given to `write()`** must stay as they are until its callback runs, also when it returned `true`.
- **A status from 600 to 999** is answered with a 500, as Bun sends none of them: change it before you pass on the status of another site.
- **Setting `statusMessage`** has no effect: Bun sends the standard text of a status.
- **`return new Response('text')`** goes out as `application/octet-stream`, as Bun does not tell its type: set `content-type`, or return the text itself.
- **`getHeader()`** gives text, also for a number, and one text for a list, except for `Set-Cookie`. The length of a whole answer is not among the headers.
- **`end()` without a type** sends a text as `text/plain` and bytes as `application/octet-stream`, where Node sends no type and a browser guesses one. Set the type for HTML and images.
- **`response.destroy()` on an answer that has ended** does nothing to one sent whole, as by `send()` or `end(body)`. One sent in parts gets 10 ms to go out. A client that does not read keeps its connection a few seconds longer, though the answer is `closed`.
- **A `statusCode` of 400 or more set after `writeHead()`** still counts until the first part of the body goes out or `send()`, `json()` or `redirect()` has ended the answer, so an error after it is not sent as a success. Behind `compression` one set right after `response.end(text)` counts as well: return after you have answered.
- **A HEAD request whose answer is destroyed** gets an empty 500, and its connection stays open.
- **`redirect()` in middleware on a path** puts `/.` before a URL that begins with `//` when the request has two slashes behind that path, so that `redirect(req.url)` stays on the site. A `location` you set yourself goes out as it is, as on Node.
- **`flushHeaders()` on a HEAD request** sends nothing until the answer ends.
- **`writeEarlyHints()`, `writeContinue()` and `writeProcessing()`** send nothing, and `addTrailers()` throws. A client that asks with `Expect: 100-continue` hears from Bun itself.
- **A `content-length` set for an answer in parts**, by `write()` or `pipe()`, is sent only for a small answer whose parts are there at nearly the same time, as behind `compression`, or `express-session` with its store in memory. Others go out chunked, so a client cannot tell how much is still to come.
- **What middleware adds to a file in an `end()` of its own** is left out, as the file goes out with its length. On Node it follows a `StreamableFile` without a `length`. Replace `write()` too, and the file comes in parts.
- **"close" of `request.socket`** comes when the client leaves before the answer is complete or the answer is cut. After a complete one do not count on it: it comes two minutes later, whether the client has left or not, or when the server closes, and only while something still uses the request. Listen to that of the response. What a handler returned and nobody needs any more, such as an `Observable` after the 503 of a time limit, is stopped then.
- **`socket.destroy()` after an answer** leaves the connection open for the next request.
- **With `fastRoutes` the answer goes out a little sooner**, so a header set from a promise that nobody waits for is more often late.
- **A handler that returns a function or a symbol** answers with an empty body; Node sends its text.
- **A `toJSON()` that changes its neighbours** in the same object comes too late: they have been read by then.
