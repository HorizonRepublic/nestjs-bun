import {
  Controller,
  ParseFilePipe,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-node';

interface Video {
  readonly filename: string;
  readonly size: number;
}

const { UPLOADS = 'uploads' } = process.env;

@Controller('videos')
export class VideosController {
  @Post()
  @UseInterceptors(
    FileInterceptor('video', { dest: UPLOADS, limits: { fileSize: 1024 ** 3 } }),
  )
  add(@UploadedFile(new ParseFilePipe()) { filename, size }: Video) {
    return { id: filename, size };
  }
}
