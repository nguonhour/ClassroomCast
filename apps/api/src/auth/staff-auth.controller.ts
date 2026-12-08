import { Controller } from '@nestjs/common';
import { StaffCredentialsService } from './staff-credentials.service';

@Controller('auth')
export class StaffAuthController {
  constructor(private readonly credentials: StaffCredentialsService) {}
}
