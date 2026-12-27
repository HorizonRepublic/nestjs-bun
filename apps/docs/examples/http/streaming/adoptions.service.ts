import { Injectable } from '@nestjs/common';

import { Subject } from 'rxjs';

@Injectable()
export class AdoptionsService {
  readonly adopted = new Subject<{ name: string }>();
}
