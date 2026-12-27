# Documentation site

[Astro](https://astro.build) with [Starlight](https://starlight.astro.build), built by Bun. The look, the frame of the page and the files for tools are ours, in `src/`.

```sh
bun run dev       # the site while you write; the search works only in a build
bun run build     # dist/
bun run check     # what a build cannot tell: run it after one
bun run preview   # serves dist/
```

## Where things are

| Path                | Contents                                                              |
| ------------------- | --------------------------------------------------------------------- |
| `src/content/docs/` | The pages                                                             |
| `src/site/menu.ts`  | The menu, which is also the order of "next" and of `llms.txt`         |
| `examples/`         | The code of the pages: real files, type-checked and run by `bun test` |

## Writing a page

The reader knows NestJS and is new to Bun. Write only what differs. Do not teach NestJS, HTTP, CORS, nginx or Redis: link once to [docs.nestjs.com](https://docs.nestjs.com) or [bun.com/docs](https://bun.com/docs) for the rest.

### The page

- The title is a noun, the one Nest uses where it has one. The address is the title.
- The first sentence says what the thing is or which need it meets, and can be understood on its own. The next one says what happens by default. No "this page describes".
- `description` in the front matter is one sentence for search results and `llms.txt`, 70 to 160 characters. `searchTitle` is the title in search results: it names NestJS and Bun and what the reader looks for, in at most 52 characters.
- The reader can act after the first screen: the usual case and its code come first, then limits and rare cases. What few readers meet goes to a last section, "Details".
- As short as the facts allow, 1000 words at most. Reference pages and the table of packages may be longer. No summary at the end. Never cut a condition, a consequence or the code of a step.
- A fact stands on one page. Other pages link to it, and do not repeat it. Only a danger or a precondition is repeated, in one clause where the reader needs it, with a link.
- The first block is safe to copy. If the text below changes one of its values, the block is wrong.
- The words that people search for, such as "circular dependency" or "cluster", stand once on the page that answers them.
- No tutorials for a first request, no `curl` with its output unless the output is the point, no tables of what stays the same.

### The section

A section starts with the rule, or with the code. Leave out what the reader does not need of the rest: the reason, the command and its output, a callout.

- Code is 3 to 20 lines with one new idea, after a sentence that ends in a colon.
- A list of exceptions is a table, not a row of paragraphs.
- No sentence that only announces the next one.
- Each section can be read alone: it names the class or the package.

### Sentences

Write the way an experienced engineer explains it to a colleague, then cut what they already know.

- Speak to "you", in the present tense. "If you need X, do Y" beats "For X, Y is needed".
- "Bun's server", not "the server of Bun". Use "of" where a person would say it.
- Tie cause and effect together with "so", "because", "unless" or "until". Mix short sentences with longer ones, 30 words at most: a row of equal ones reads like a list.
- Contractions, except in table cells: don't, isn't, it's, you'll.
- The usual words: fails to start, throws, is logged, is ignored, defaults to, times out, drops the connection.
- Software does not want, know or say anything.
- No slogans. A heading or a claim has a verb or a fact, and would be wrong on the site of another project. Not "One application, every adapter", but "How it compares with Express and Fastify". No balanced halves, no three words in a row for rhythm.
- Marketing is one number that a benchmark proves, next to a link to those we lose.
- No "simply", "just", "easily", "note that", nothing about "blazing" speed.
- Plain ASCII, one name for one thing: application, handler, gateway, client, connection, proxy.
- Read it aloud. If you would not say it, write it again.

### Tables, lists, callouts

- Options are a table: option, default, what it does. Differences are a table: before, on Bun, what to write.
- Every option and every exported error stands in the reference with its members, except for the options of cookies and files, which stand on the page about their subject. `examples/reference/public-names.spec.ts` checks it.
- [Package compatibility](src/content/docs/package-compatibility.mdx) has one table for each group: the package, whether it works (`<Fit state="fits" />` or `<Fit state="no" />`), and a note of at most 15 words. The note is empty when there is nothing to do. Rows with "No" come first, then rows with a note.
- A list has at most seven items of one kind.
- Three callouts, each with one meaning, at most one in a section and never two in a row. A page has at most two warnings, unless each hides a silent failure. A loud failure is plain text, and what Nest documents about security is a clause or nothing:

| Callout              | Meaning                                                                                           |
| -------------------- | ------------------------------------------------------------------------------------------------- |
| `:::tip[Hint]`       | helps, and may be skipped                                                                         |
| `:::note[Notice]`    | here Bun or the adapter differs from Express or Node.js                                           |
| `:::danger[Warning]` | on Bun or with these packages, opens a hole, loses data or fails without a word; says the way out |

### Code

- Every TypeScript block comes from a file in `examples/`, so it is type-checked. A spec next to it proves what the page says, also for facts without a block of code:

  ````md
  ```ts file="http/proxies/main.ts" {7}
  ```

  ```ts file="http/proxies/main.ts" region="create" title="main.ts"
  ```
  ````

  A region stands between `// #region create` and `// #endregion`. `{7}` marks lines that are new to the reader.

- The examples are about cats, as in Nest.
- Commands are `sh` blocks without `$`. What they print is a `text`, `json` or `http` block without a title, copied from a run.
