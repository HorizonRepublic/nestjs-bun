import {
  Controller,
  FileTypeValidator,
  ParseFilePipe,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-node';

interface Portrait {
  readonly size: number;
}

const imagesOnly = new ParseFilePipe({
  validators: [new FileTypeValidator({ fileType: /^image\/(png|jpeg)$/ })],
});

@Controller('portraits')
export class PortraitsController {
  @Post()
  @UseInterceptors(
    FileInterceptor('photo', { limits: { fileSize: 1024 * 1024 } }),
  )
  add(@UploadedFile(imagesOnly) { size }: Portrait) {
    return { size };
  }
}
