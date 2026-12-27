---
title: File upload
searchTitle: File upload in NestJS on Bun with Multer
description: Where to import the upload interceptors from on Bun, how to accept files above 128 MB, and how to stream them.
---

The interceptors from Nest's [File upload](https://docs.nestjs.com/http/file-upload) chapter work on `BunAdapter` unchanged. Import them from `@nestjs/platform-node`:

```sh
bun add @nestjs/platform-node
bun add -d @types/multer
```

Existing imports from `@nestjs/platform-express` can stay. Either package only gives you the interceptors, and your application still runs on `BunAdapter`.

To use the `Express.Multer.File` type, add `multer` to `tsconfig.json`: `"types": ["bun", "multer"]`.

Always set `limits.fileSize` on the interceptor. Otherwise each file can be up to 128 MB, and it's kept in memory.

## Files above 128 MB

Bun rejects larger bodies with an empty `413`, which never reaches your exception filters. A body parser with a higher `limit` raises this maximum. Add one that never reads anything:

```ts file="http/file-upload/main.ts" region="size"

```

JSON and forms stay at 100 KB, and each interceptor keeps its `fileSize`. But the new maximum applies to the whole application, which means that a handler that reads a body as a stream has to count the bytes itself, as shown [below](#streaming-an-upload). Your proxy has its own limit too, such as [`client_max_body_size`](/http/proxies/#nginx) in nginx.

## Storing files on disk

With `dest`, the interceptor writes the file to disk chunk by chunk instead of keeping it in memory. `filename` is a random name. Never build a path from `originalname`, because the client chooses it.

`FileTypeValidator` then has no bytes to check and rejects every file. Extend it and read the first bytes yourself:

```ts file="http/file-upload/stored-type.validator.ts" {11,13}

```

Use it in `ParseFilePipe` in place of `FileTypeValidator`.

In a container, the `bun` user can't write to `/app`. Create the upload folder in the image, as described in [Deployment](/production/deployment/#writable-folders).

## Streaming an upload

To send a large file on to other storage, or to do without a form, let the client send the file itself as the body, with a content type that no parser handles:

```ts file="http/file-upload/send-recording.ts" region="send" title="In the browser"

```

In the application, read the request as a stream, which takes little memory, and count the bytes:

```ts file="http/file-upload/limit-size.ts" {9-10}

```

`pipeline()` writes the chunks as fast as the disk takes them. It also fails when the client disconnects, so remove whatever has been written by then. `UPLOADS` is the path of an existing folder:

```ts file="http/file-upload/recordings.controller.ts" region="save" title="recordings.controller.ts" {3,9,11-12}

```

For S3 or compatible storage, write `await s3.write(id, new Response(limitSize(request)))` instead, using [Bun's `s3`](https://bun.com/docs/runtime/s3). Bun cancels a failed upload, but a part of it may stay behind. Set up a lifecycle rule that removes unfinished uploads.

:::danger[Warning]
Keep the first line of `save()`. When a client sends a JSON file or a form with its own content type, a body parser reads it and the stream is empty. Without the check, you'd store an empty file and answer `201`.
:::

## Slow guards

While your guards run, the upload waits on the client's side, and Bun closes the connection after 60 seconds without progress. Raise [`bodyTimeout`](/production/limits-and-timeouts/) if a guard takes longer than that. The interceptors and the examples above read an upload as a stream. In that case the timeout applies to each chunk, not to the whole file, and large files on slow connections need no change. Only a body that a parser reads, such as JSON, has to arrive completely within `bodyTimeout`.
