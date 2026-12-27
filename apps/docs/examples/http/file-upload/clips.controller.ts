import {
  Controller,
  ParseFilePipe,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-node';

import { StoredTypeValidator } from './stored-type.validator.ts';

interface Clip {
  readonly filename: string;
  readonly size: number;
}

const { UPLOADS = 'uploads' } = process.env;

// #region pipe
const videosOnly = new ParseFilePipe({
  validators: [
    new StoredTypeValidator({
      fileType: 'video/mp4',
      errorMessage: 'Send an MP4 video',
    }),
  ],
});
// #endregion

@Controller('clips')
export class ClipsController {
  @Post()
  @UseInterceptors(
    FileInterceptor('video', { dest: UPLOADS, limits: { fileSize: 1024 ** 3 } }),
  )
  add(@UploadedFile(videosOnly) { filename, size }: Clip) {
    return { id: filename, size };
  }
}
