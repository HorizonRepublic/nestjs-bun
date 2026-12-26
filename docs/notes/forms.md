# Forms

By default `@nestjs-bun/platform` parses `application/x-www-form-urlencoded` bodies flat, as `FastifyAdapter` does. `NodeAdapter` and `ExpressAdapter` nest them.

| Body              | `req.body` by default      | With `qs`                    |
| ----------------- | -------------------------- | ---------------------------- |
| `tag=a&tag=b`     | `{ tag: ['a', 'b'] }`      | `{ tag: ['a', 'b'] }`        |
| `user[name]=John` | `{ 'user[name]': 'John' }` | `{ user: { name: 'John' } }` |

For nested forms, install a parser such as `qs` and set it:

```ts
import * as qs from 'qs';

app.useBodyParser('urlencoded', { parser: (text) => qs.parse(text) });
```

- This replaces `{ extended: true }` of the other adapters, which throws here. Express goes deeper than `qs` by itself: `qs.parse(text, { depth: 32, arrayLimit: 100 })` comes near it.
- The function gets the body as text, and its result becomes `req.body`.
- `limit` and `parameterLimit` (1000 fields) are checked before it runs. The limits on depth and array size, and the handling of `__proto__` keys, are then those of the parser you pass; check its defaults.
- A `RangeError`, `SyntaxError` or `URIError` that the function throws is a 400, such as that of `strictDepth`, but not the rejection of an async one. Any other error goes to the exception filters as it is.
- The built-in parser answers a form with a `__proto__` key with a 400.

## Charsets

Forms are read as `utf-8` or `iso-8859-1`. `charsetSentinel` lets the `utf8` field that Rails sends choose between the two, and `interpretNumericEntities` turns what a browser sends for a character outside of `iso-8859-1` (`&#9786;`) back into it. Unlike `qs`, it reads an emoji sent that way, and leaves a number that is no character as it was sent.
