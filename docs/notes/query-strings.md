# Query strings

By default `@nestjs-bun/platform` parses query strings flat, as Nest's `NodeAdapter` does.

| Query              | `req.query` by default     | With `qs`                    |
| ------------------ | -------------------------- | ---------------------------- |
| `?tag=a&tag=b`     | `{ tag: ['a', 'b'] }`      | `{ tag: ['a', 'b'] }`        |
| `?user[name]=John` | `{ 'user[name]': 'John' }` | `{ user: { name: 'John' } }` |

**Coming from Express?** Nested keys worked there if the app chose the `extended` query parser. Here the brackets stay part of the key, without an error, so a DTO with nested objects does not see them.

To get nested objects and arrays, install a parser such as `qs` and pass it to the adapter:

```ts
import * as qs from 'qs';

const adapter = new BunAdapter({ querystringParser: (query) => qs.parse(query) });
```

- The function gets the query without the `?`, and its result becomes `req.query`.
- A `SyntaxError`, `RangeError` or `URIError` it throws is a 400, as with `strictDepth` of `qs`; filters find it as the `cause`. An error with a status of its own keeps it, and any other is a 500.
- The limits on depth, array size and number of parameters are then those of the parser you pass; check its defaults.
- It replaces the built-in parser for every request, so flat queries go through it too, and `qs` is slower on them.
