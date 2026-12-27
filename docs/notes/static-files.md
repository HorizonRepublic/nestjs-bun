# Static files

`app.useStaticAssets('public')` serves the files of a folder, `app.useStaticAssets('public', { prefix: '/assets' })` below a path, and `app.useStaticAssets('icon.svg', { prefix: '/favicon.ico' })` a single file. The options are those of `serve-static`; one that is not known stops the start.

- A request without a file goes on to the routes, unless `fallthrough` is `false`.
- Files and folders whose name starts with a dot are not served, unless `dotfiles` is `'allow'`. The folder or file you name yourself always is.
- Every GET and HEAD below the prefix looks at the disk first, and once more for each of the `extensions` when there is no file. Give the folder a prefix of its own when the application also has an API.
- A folder that does not exist gets a warning at the start, and a 404 for its files until it is there.
- In front of many visitors, let a CDN or a proxy serve the files.

## Guards

Middleware that runs before the files can protect a part of them: `app.use('/assets/private', check)` before `app.useStaticAssets()`. A path that hides a separator (`/assets/private%2Fa.txt`), has an empty segment or `..` gets no file, so that no spelling passes such a check. Guards of Nest (`@UseGuards()`) do not run for files.

Protect a folder rather than single files: `/docs/` also shows `/docs/index.html`, and with `extensions` `/about` also shows `/about.html`. Links in the folder are followed, also those that lead out of it.

On a disk that ignores case, as on macOS and Windows, `/assets/PRIVATE/a.txt` is another path for the middleware and the same file for the disk. Keep private files out of a served folder.
