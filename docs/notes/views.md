# Views

`@Render()` works with a template engine of your choice: `app.setViewEngine('ejs')` for an installed one, or `app.setViewEngine({ engine: { ejs }, root: 'views' })`. Folders can also be set with `app.setBaseViewsDir()`, and values for every view with `app.setLocal()`. Each call of `setViewEngine()` sets all options anew but the folders: on Node one with a name keeps the others too, and one with an object keeps `production`.

An engine needs `__express()`, `renderFile()` or `compile()`, as ejs, hbs, handlebars, pug and eta have. `options` go to the engine, such as the `helpers` and `partials` of Handlebars. For eta the adapter opens an instance on the first folder of the views; give one of your own to set it up yourself. A function works too, which is the way to use nunjucks, as the package itself is refused at startup:

```ts
const environment = nunjucks.configure('views', { autoescape: true });

app.setViewEngine({
  engine: { nunjucks: (file, data, callback) => environment.render(file, data, callback) },
  viewExt: 'njk',
});
```

An engine that is called with a callback has to call it, give the text, or throw: with none of these the request stays open, as on Node.

What a view gets, the later winning: `defaultContext`, `app.setLocal()`, `response.locals`, what the handler returns.

## Data from a request

Do not return a whole query or body from a `@Render()` handler. The adapter keeps `settings` and `cache` to itself, and gives ejs its options apart from the data. Other engines get both in one object, as from Express, so a name in the data, such as `layout`, may be an option to them.

ejs adds the path and lines of the view to the message of an error, so do not send `exception.message` from a filter of your own.

A function that calls back, or a `compile()` template, has to give a text or bytes. A number, a boolean, a list or a plain object is sent as a text, such as `[object Object]`, where `NodeAdapter` answers 500.

A view name never leads out of the folders of the views, except through a link you put there.
