# Views

`@Render()` works with a template engine of your choice: `app.setViewEngine('ejs')` for an installed one, or `app.setViewEngine({ engine: { ejs }, root: 'views' })`. Folders can also be set with `app.setBaseViewsDir()`, and values for every view with `app.setLocal()`.

An engine needs `__express()`, `renderFile()` or `compile()`, as ejs, hbs, handlebars, pug and eta have. nunjucks is not supported yet and is refused at startup.

What a view gets, the later winning: `defaultContext`, `app.setLocal()`, `response.locals`, what the handler returns.

## Data from a request

Do not return a whole query or body from a `@Render()` handler. The adapter keeps `settings` and `cache` to itself, and gives ejs its options apart from the data. Other engines get both in one object, as from Express, so a name in the data, such as `layout`, may be an option to them.

ejs adds the path and lines of the view to the message of an error, so do not send `exception.message` from a filter of your own.

A view name never leads out of the folders of the views, except through a link you put there.
