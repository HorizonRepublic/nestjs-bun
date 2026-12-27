import {
  Controller,
  ParseFilePipe,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-node';

interface Photo {
  readonly originalname: string;
  readonly size: number;
}

@Controller('photos')
export class PhotosController {
  @Post()
  @UseInterceptors(
    FileInterceptor('photo', { limits: { fileSize: 1024 * 1024 } }),
  )
  add(@UploadedFile(new ParseFilePipe()) { originalname, size }: Photo) {
    return { name: originalname, size };
  }
}
