import type { LabRequest } from '../types/scenario.ts';

/** A form with one file, written by hand so that its bytes are the same in every run. */
export abstract class UploadForm {
  public static readonly fileName = 'upload.bin';

  private static readonly boundary = 'bench-boundary-7d1f0c';

  public static buildRequest(path: string, content: Uint8Array): LabRequest {
    const { boundary, fileName } = UploadForm;

    const head = [
      `--${boundary}`,
      `Content-Disposition: form-data; name="file"; filename="${fileName}"`,
      'Content-Type: application/octet-stream',
      '',
      '',
    ].join('\r\n');

    return {
      method: 'POST',
      path,
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      body: Buffer.concat([Buffer.from(head), content, Buffer.from(`\r\n--${boundary}--\r\n`)]),
    };
  }
}
