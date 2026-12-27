# Review guide

What to look for in a change of this repository, and what to leave alone. Rules for writing code are in [CONVENTIONS.md](CONVENTIONS.md); a change that breaks one is a minor finding, unless it does harm. Review the harm, not the choice of style.

The packages replace official ones: `NodeAdapter` (`@nestjs/platform-node`), `WsAdapter` and `IoAdapter`. Applications and libraries written for those have to work here unchanged. Most mistakes that got through were a quiet difference from them, on a path that the change did not think of.

## How to go about it

1. Write down for yourself what the change promises: title, description, TSDoc, comments. Each promise is something to disprove. "Same as Node", "no spelling gets past" and "the text stays the same" are the first to try.
2. List every function, option, event and callback that is added or changed. Take each through the questions below **before** looking for anything unusual.
3. For each, find its counterpart in Node, Express, "ws" or engine.io and compare the whole contract, not the case in the tests.
4. Follow a value to where it is used last: a body, a buffer, a file, a header, a context. Most losses happen after the function that the diff shows has returned.
5. Read the callers and the code that supplies their inputs, unchanged code too. A changed helper may break a caller that is not in the diff. Check what was removed as well as what was added.
6. After the contract, make a separate pass for shared state, failures and the life of resources. Neither a first finding nor a green test is a reason to stop.
7. Try to refute each finding. Keep it only with an input, the way through the code, and a wrong result.
8. Ask who meets it, as below. Drop what nobody does: a review that lists what cannot happen costs more than it finds.

Depth before breadth: one finding in the ordinary use of a feature is worth more than five in uses nobody has.

## What is important

**Important:**

- a wrong, lost, cut or mixed-up answer, message or body;
- a request, callback or promise that never ends;
- a dead process, an unhandled rejection, a leak that grows with requests;
- data of one request or client in another;
- a way past middleware, a guard, an origin check or a limit;
- a difference from the reference that an application meets, and that neither the documentation in `apps/docs/` nor `.github/review/differences.md` lists;
- a page of the docs that leads a reader to broken or unsafe code.

Of these, **critical** is what lets somebody past a check, gives data of one client to another, loses data, or lets one client stop or block the whole process. The others are major.

### Who meets it

What can go wrong and what will go wrong are two things. For each finding, name the application or the client that meets it, and say how you know: the docs of Nest, Node or a package, the code of a package in wide use or of a public application, the way a browser, a proxy or an HTTP library behaves. Idioms of every day count too: `isProduction && check`, an option left `null`, a number from the environment as text. "An application could" is no answer.

| Who meets it             | How to tell                                                                                                                          | What it is                                                      |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| **Anybody who wants to** | A client can cause it from outside: it gets data of another, gets past a check, stops the process or keeps others from their answers | Critical or major, however rare: somebody will do it on purpose |
| **Usual**                | Code as the docs of Nest or of a package in wide use show it, with the clients, proxies and values of every day                      | Critical or major, by its harm                                  |
| **Unusual**              | Valid, and you can name a package or a documented pattern that does it, but few do                                                   | Minor; major only when data is lost without a word              |
| **Nobody you can name**  | It takes several rare things at once, code that nobody writes, or a moment that nobody hits                                          | Not reported                                                    |

- The table is for what an application or a client meets. Tests, texts, types, speed, workflows, scripts and releases are judged by their own sections below.
- **Count the conditions.** Write down all that has to come together: this option, that order of middleware, this kind of body, a client that leaves at that moment. When all are usual, so is the finding. One that is not makes it unusual, two or more make it nobody's, unless you can name somebody who has them together.
- **Against an attacker** only what the application has to set up counts, and one that you can name is enough. What the client has to do does not count, however odd: it does that on purpose. So does a request that anybody can leave hanging again and again.
- **Look before you guess.** Look for the pattern in the docs, in public code where you have a network, and in the installed packages. Many search tools skip `node_modules`, as git ignores it: give them the folder of the package, or its `dist`. An empty search alone proves nothing. When the conditions do not settle it either, put it under "Check by hand" and say where you have looked.
- **Can it happen at all?** Follow the input from where it really comes from. When an earlier check, the types, Nest or Bun keeps it away, there is no finding.
- Where the reference does worse than we do, there is no finding.
- **A test that shows it proves that it is possible, not that anybody meets it.**
- **A fix is not chased for ever.** From the second review of the same change on, report what a usual application or an attacker meets, and what the fix itself has broken for them. The rest of the rare cases is one line under "Check by hand".

**Minor at most, whoever meets it:**

- what needs an application to replace methods of the adapter, of Nest or of a prototype after the start, unless libraries in wide use do so;
- what needs a custom subclass, or an internal class used directly;
- wrong types that TypeScript refuses, when the result is a clear error;
- the wording of messages, logs and comments; a missing benchmark.

**Do not report:**

- what CI catches already: format, lint, compiler errors, coverage thresholds, unused code. Do report a change that makes those checks miss a defect;
- differences that `apps/docs/` or `.github/review/differences.md` lists as accepted, and features that are refused on purpose. Check that the documented boundary still holds. A difference that this change brings and documents itself needs a stated reason;
- the contents of `bun.lock` and `dist/`, and the vendored suite in `test/conformance/`. Do review their inputs, how they are made and how they are used, when that affects what is shipped or tested;
- how code could be written otherwise, without a mistake in it.

## Questions for every change

### The whole contract, not the common call

- Which forms may a caller use? Optional arguments left out, a callback in place of an earlier argument, `undefined` and `null`, one value or a list, a function where text is usual. Read each parameter: what happens when the next one takes its place?
- What does the reference do with the values that JSON, text or bytes cannot hold: `undefined`, a function, a symbol, BigInt, a cycle, a typed array that is not `Uint8Array`, a shared buffer?
- Does a getter, `toJSON()` or iterator of the application run as often as there, and at the same time?
- When does a callback or event come: within the call or after it, before or after the state has changed, once or twice, also for a listener that is added right after the call?
- Is it stricter than the reference anywhere? More arguments than needed, an option given as `undefined`, or an odd but valid value do not fail there.
- Which error wins, with which class, code and status, and does it come as a throw, a rejection, an event, or through the exception filters?
- Do libraries read a field or replace a method here (`send`, `write`, `end`, `url`, `socket`, `_readableState`)? Does the change still go through it, or past it?

### What the application has set stays

- Does the framework overwrite a value that middleware or a handler has set before: body, query, URL, method, status, headers? The reference often leaves it alone.
- Does something Bun does by itself undo a choice of the application, such as a header that turns a feature off?
- What is registered later, by a tool or after the start: does it take over requests that belonged to somebody?

### What happens afterwards

- **Ownership of bytes.** After its callback or promise, a caller may fill the same buffer again. Is every byte copied or sent by then, or only queued?
- **Life of a resource.** What the answer points to (a file, a descriptor, a stream) has to stay open until the last reader is done. Who reads it last: Bun, `inject()`, a foreign server?
- **Async context.** A callback that is stored and called later, from a timer, a queue or an event of a socket, may run in another `AsyncLocalStorage` context. Keep the one the reference keeps, also when several clients share a queue or a socket.
- **Something that is over already.** A stream that has ended, a client that has left, a body that was read or is empty: does whoever starts to wait now still hear of it?

### State, and calls back into us

- Write down the states and what each allows. Try the same operation twice, one after the end, and two ways of ending at once. Does each way to the end settle those who wait and release what it owns, exactly once?
- A call into the application may call us again before it returns: a listener removes itself, a callback closes the socket, a getter changes the request. Is our state ready before the call, and does the rest still hold after it?
- At each `await` or later callback: what may have changed while we waited? A late end must not revive a closed resource, release one that has a new owner, or write into another request.
- Try two requests, two clients and two applications in one process. Which fields, caches, options and listeners do they share? What is set for one must not change another, unless that is the contract.
- When the start, a registration or a reload fails halfway: what is installed already? Can it be undone, tried again or closed without stale routes, listeners or resources?

### Ends and failures

- Follow each way in which a client, stream, handler or callback stops early, fails or comes late. Every promise, callback and listener that waits has to learn of it.
- Does leaving one side early, such as the request body, still let the other side finish, such as the answer?
- An error that the application throws in a callback: whom does it hit? Compare how the reference delivers it and what it stops there. It must not turn into a success, nor hit clients that have nothing to do with it.
- Is success ever reported for what was cut, dropped or never read?
- Shutdown: requests that run, requests that wait on an open connection, connections without a request, downloads that are not over. What does each get?

### Checks and limits

- **One spelling on both sides.** A path, header or name is compared by a check and by what the check protects. Do both decode the same things in the same order? Try escaped letters, escaped reserved characters (`%40`, `%2F`), a double and a final slash, upper case, an empty segment.
- For each new way in (a route, a method, WebSocket, polling, `inject()`, another server): does it pass the same checks?
- A check without what it needs refuses. An empty list, an empty text or a failed lookup never lets through.
- Names from outside, such as headers, cookies, parameters and options, are looked up as own properties only: try `__proto__`, `constructor` and `toString`. A switch that guards something takes `true` alone, not any text such as `"false"`.
- Limits count what has arrived, not what a header says, and hold after unpacking. Requests without `Content-Length`, sent in chunks, are valid and still have a limit.
- Try zero, one, exactly the limit, one past it, `Infinity`, `NaN`, a negative number, a fraction, and a number given as text, as configuration often does. An option that does nothing has to fail at the start.

### Several things used together

- Try the changed feature with the middleware, parser, guard, interceptor, versioning, error handler or gateway that runs before and after it. Two that work alone may not work in that order.
- Middleware, a getter or a later registration may change a value after it was checked. Does the check still speak of the value that is used? Do cached routes, headers and parsed values go stale?
- For a cache or a lookup, list every input that changes the result. Does the key tell them apart? What clears it when routes, options or the application change?
- Where packages or protocols meet, compare both sides: who owns the connection, who reads the body, who sends the answer, who closes?

### Work that stays in the process

- A limit on running work is none on waiting work or on bytes that are kept. Count queued messages, pending promises, listeners, timers and buffers too, and the total of all clients, not only of one.
- Does a queue that never gets empty keep entries it has used? Can one slow client, or one handler that never ends, hold what belongs to others?
- Count what is let in, started, done, cancelled and dropped. A pause or a check before the work has to hold also when one input goes to several handlers.
- Follow back pressure both ways. What wakes a paused producer when the consumer closes, fails, or is ready before the listener is there? Can that wake-up get lost or come twice?
- A small view of a large buffer, a closure or a cache entry may keep a whole request alive. What can still be reached after success, an error, and a cancellation?

### Bun is not Node

- Which defaults of `Bun.serve` apply here that Node does not have: a timeout for idle connections that also ends slow handlers, a largest body, headers added or dropped, ranges answered without us, one set of WebSocket settings for the whole port?
- Settings merged for several users of one thing: does each keep what it had alone?
- State what Bun does only from its docs, its source or a run. If you are not sure, say so.
- A workaround links to the issue of Bun.

### The kind of mistake, not the place

- Where else does the same code stand: buffered and streamed, the fast and the general path, HTTP and sockets, `inject()` and a real server, the three packages?
- A fast path gives the same result as the general one for every input it takes, or hands over.
- A fact that stands in two places, such as a table, a list of names or a pair that writes and reads: does every one get the change? A new option, state or kind: does every place that tells them apart know it?
- New code is alive: somebody reads the option, the field or the result, and nothing overwrites it right after. What the change has made useless is gone.
- A refactoring: compare the old and the new code for defaults, order, conditions, and what happens on an error.
- **A fix is a change like any other.** Is the cause gone, or only the reported case? What did the old code do right that is lost now? Whom does the fix hit that was fine before?

### Linux and macOS

- They differ in how much a socket takes, when a slow client is noticed, and when the last byte has left. For limits, back pressure, streams and shutdown, a green run on macOS says nothing about Linux: name what has to be tried on Linux, with a slow but healthy client and with one that reads nothing.

### Hot paths

- What runs for each request or message: does the common case pay for a rare feature?
- Is there work that grows with the square of what a client sends, or that a client can repeat for nothing?
- What helps V8 may not help JavaScriptCore: ask for a benchmark instead of claiming a gain.

### Measuring a change

- Both sides do the same work with the same options, limits, inputs and results. A run that is faster because it drops work or takes another way is no gain.
- The benchmark reaches the changed code. Check the setup, the warm-up, whether inputs are used again and results are used at all, and whether work has moved out of the measured part. A `Request` used twice measures a cache of Bun.
- Check the common way and the slow one that is affected. A call that costs less may cost more in total when it runs more often.
- For the benchmark tools: units, how rounds are put together, noise, missing cases, and whether a regression can vanish without a word.
- Fewer lines, fewer allocations at first sight, or a profile alone are no proof. Say what was measured; the rest is a guess.

## Tests

- Would the test fail without the change, and for the right reason? Look for assertions that may never run: not awaited, in a callback or `catch`, in a loop over a list that can be empty.
- Read changes of existing tests first: a weaker, skipped or deleted assertion needs a reason.
- Does it compare with the reference, or only with what the code gives today?
- Which form, spelling or early end from the questions above has no test? Both states of a switch, the value at a limit and the one past it, and what must not happen, count as such.
- It waits for an event with a deadline, not for an assumed time, and fails when the event does not come. Where time itself is the contract, it controls or measures it.
- A test of a failure reaches the branch it means: the error comes from there, not from the setup or an earlier check. It looks at the state and the next operation too, not only at the error.
- A mock may lack the very rule that matters: timing, cancelling, ownership. Where the transport causes the defect, use a real server or the reference. A test of the fast path really takes it.
- Generated and differential tests: check what they compare with, the cases that really ran, the seed and what is left out. When the control fails, ours is not proven right. A changed baseline, filter or transform must not hide a regression.
- Concurrent tests make the order happen, with a barrier or a callback they control, and try both orders where they differ. They clean up also when an assertion fails.

## Parts that need more than the diff

Views, static files, `inject()` and HTTPS have been looked at less than the rest. When a change touches one, read the whole part.

## What is shipped, and what is checked

- For exports, dependencies, the build or a release: look at the packed package as its user gets it, not only at imports within the workspace. Are entries, declarations, runtime dependencies and supported versions right?
- For CI, the search for tests or the conformance tools: what really runs, what can be skipped, and does a failure reach the result of the job? A green job without the tests that matter is no pass.
- Nothing rides along by accident: a lock file, a snapshot, formatting, a fix that a merge has undone. Title and description say what the change does, as they become the commit.
- For a workflow: which rights does each token have, who can reach it, and which text from outside gets to a place where it is run or obeyed? What stays behind when a run is cancelled halfway?
- For logs, errors and traces: follow the data of the application to the output. No secrets, and nothing of another request, also after a failure.

## Types and comments

- A comment or TSDoc that says something the code does not do is a mistake, not a matter of style.
- The types take what the code takes, no more and no less.
- Whatever an `index.ts` exports has to be kept: is it meant to be public?
- A changed default, a narrower type, a renamed or removed export, or a new refusal can break applications. It is marked as breaking and says how to move on.

## Documentation

Covers every text that users read, wherever it lives: the documentation site in `apps/docs/`, the READMEs, CONTRIBUTING.md, and the TSDoc of what a package exports. A wrong sentence is a bug of the package: people build on it. What only reads badly is minor.

**From the code to the docs**, for every change of a package

1. List what a user could notice: exported names, options and their defaults, limits and units, status codes, headers, events, errors, the order of things, supported versions, commands.
2. Search all of the texts above, and the examples, for each old and new name and value, not only the page you expect. Search for what the thing does as well, as a page may not name it.
3. Report a text that is now wrong, with its place and the line of code that contradicts it. Report something missing only when a reader needs it to use the change, or is surprised without it. "No page was changed" is no finding.
4. Look at the sentences that say what does **not** work: "not supported", "throws", "only", "yet", a list of differences. They go wrong when a feature arrives, and nobody thinks of them.
5. After a rename or a removal, no text, link, example or error message still uses the old name, but for the one that tells how to move on.

**From the docs to the code**, for every change of a text

1. For each statement about behaviour, find the code that decides it, and read that code. TSDoc, a test name, another page or an earlier version of the text is no proof.
2. A number, default or list is compared one by one with its source, unit included. The same goes for the types of options in a table.
3. What cannot be found in the code is a finding, also when it sounds right.
4. Does the text speak of the released version or of this commit? A site that is published from `main` runs ahead of the package on npm: what is not released yet says from which version it works.

**True**

- Words such as "always", "never", "all", "compatible", "safe" and "drop-in" hold without exception, or the exception stands next to them.
- What is said of Nest, Express, Fastify, "ws", Socket.IO or Bun is right for the version we support.
- A claim about speed says what was compared, on what, and links to the method. No numbers from a personal machine in public.

**Examples**

- Each one works when copied as it stands: imports, decorators, types, `await`, a module that is complete. It uses only the public entry of a package.
- It is what we would advise: safe by default, no secret in the code, no check left out "for short" without a word about it.
- Output, headers and errors that are shown are the real ones.
- Better than a copy: the page takes the code from a file that is compiled or tested. Where it cannot, does anything notice when the example stops working?
- Lines left out for brevity are marked, and a reader can tell what belongs there.
- Installation, configuration and code on one page fit together, and fit the page before it.

**Complete**

- What a reader has to do because of the change is in the migration guide, and a difference from Node is in the list of differences.
- A limitation stands where the reader meets the feature, not only on a page of its own.
- For each step that can fail: what does the reader see, and what to do about it?
- What a reader needs to know before is said or linked.

**One home for each fact**

- The same fact on two pages will differ one day: keep one and link to it. Where a table repeats what the code says, can it be made from the code? A reference that is generated is never changed by hand. The pages do not contradict each other or the TSDoc.
- The name of a thing is the same everywhere: in the text, the code, the menu and the search.

**The site**, once there is one

- Links, anchors and images lead somewhere, also after a page is moved or renamed: the old address redirects.
- A new page is in the menu, has a title and a description, and stands where a reader would look for it.
- Tabs, notes, code blocks with their language, and components show what they should; the headings go down one level at a time.
- Versions: does the text say from which version something works, and does the change go to the right one?
- Pictures have a text for those who cannot see them; nothing is told by colour alone.
- Components and configuration of the site are code: scripts from elsewhere, what is sent to third parties, and texts put into HTML get the review of code.

**Language**

- Plain English: short sentences, one point each, the actor named. Say what to do before why.
- Report language only where it can be misread. No taste.

**Not to report**

- The pages in `apps/docs/` are short on purpose and leave to the documentation of Nest and Bun what those explain: do not ask for it there.

## How to report

- One finding for one cause, with the other places it shows up in.
- The input, the way through the code with `file:line`, and what comes out against what should. Say whether it was run or only read.
- Who meets it, by the table above, with the package, page or client that shows it, and what has to come together.
- A claim about Node, Nest, "ws", engine.io or Bun names its source, with the package and its version: a file, a page, or a run. A package with a similar name or an earlier review is no source. Tell what the reference does apart from what we intend.
- Say whether the change brings the mistake, makes it reachable, or has only met it. Old ones without a link to the change stay apart.
- Unsure, but it would be serious? It is no finding yet: put it under "Check by hand", with the assumption that is open and what would settle it.
- What could not be looked at, such as a test, the reference or a way through the code, goes there too. Never say that it passed or was covered.
- A mistake in released code that lets somebody attack an application is never described in public, neither in a pull request nor in an issue: SECURITY.md says where it goes.
- No findings is a valid result.
- At most five minor findings, the most useful ones.
- When earlier reviews of a pull request have asked twice for other words in the same passage, a third finding on it needs more than words: the passage has to lead a reader to broken or unsafe code, or say the opposite of what the code does.
