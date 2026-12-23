// Copied from nestjs/nest v12.7.3, integration/hello-world/src/host-array/dto/test.dto.ts. MIT License, see LICENSE.
import { IsString, IsNotEmpty, IsNumber } from 'class-validator';

export class TestDto {
  @IsString()
  @IsNotEmpty()
  string: string;

  @IsNumber()
  number: number;
}
