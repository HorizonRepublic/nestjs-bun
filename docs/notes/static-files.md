# Static files

`app.useStaticAssets('public')` serves the files of a folder, `app.useStaticAssets('public', { prefix: '/assets' })` below a path, and `app.useStaticAssets('icon.svg', { prefix: '/favicon.ico' })` a single file. The options are those of `serve-static`; one that is not known stops the start.

- A request without a file goes on to the routes, unless `fallthrough` is `false`.
- Files and folders whose name starts with a dot are not served, unless `dotfiles` is `'allow'`. The folder or file you name yourself always is.
- Every GET and HEAD below the prefix looks at the disk first, and once more for each of the `extensions` when there is no file. Give the folder a prefix of its own when the application also has an API.
- A folder that does not exist gets a warning at the start, and a 404 for its files until it is there.
- `bun build --compile --asset=public` puts the folder into the executable: `app.useStaticAssets(join(import.meta.dir, 'public'))` serves it from there. For the same path without a build, the folder has to lie next to the file with that line. `Last-Modified` and `ETag` then go by the time of the executable, or with `--aot` by that of the file. With `--aot` a packed folder keeps its place on disk: for `src/main.ts` with `public` beside `src`, write `join(import.meta.dir, '../public')`. Behind middleware that replaces methods of the response, such as `compression`, an embedded file is read into memory as a whole.
- In front of many visitors, let a CDN or a proxy serve the files.

## Guards

Middleware that runs before the files can protect a part of them: `app.use('/assets/private', check)` before `app.useStaticAssets()`. A path that hides a separator (`/assets/private%2Fa.txt`), has an empty segment or `..` gets no file, so that no spelling passes such a check. Guards of Nest (`@UseGuards()`) do not run for files.

Protect a folder rather than single files: `/docs/` also shows `/docs/index.html`, and with `extensions` `/about` also shows `/about.html`. Links in the folder are followed, also those that lead out of it.

On a disk that ignores case, as on macOS and Windows, `/assets/PRIVATE/a.txt` passes a check of `/assets/private` and gives the same file. Keep private files in a folder of their own, outside of the public one, and serve it below its own prefix behind the check.
