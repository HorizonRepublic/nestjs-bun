// Copied from nestjs/nest v12.7.6, integration/route-conflict/src/multi-user/user-images.controller.ts. MIT License, see LICENSE.
import { Controller, Get, Param } from '@nestjs/common';

@Controller({ path: 'users' })
export class UserImagesController {
  @Get('images')
  images() {
    return { handler: 'images' };
  }

  @Get('images/:imageId')
  imageById(@Param('imageId') imageId: string) {
    return { handler: 'imageById', imageId };
  }
}
