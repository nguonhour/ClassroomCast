import { ApiProperty } from '@nestjs/swagger';

export class StaffProfileDoc {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, nullable: true, example: 'teacher' })
  username!: string | null;

  @ApiProperty({ example: 'Dev Teacher' })
  fullName!: string;

  @ApiProperty({ type: [String], example: ['TCH'] })
  roles!: string[];
}

export class StaffLoginDoc extends StaffProfileDoc {
  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'Session expiration time in UTC.',
  })
  expiresAt!: string;
}

export function errorBody(code: string) {
  return {
    type: 'object',
    required: ['code'],
    properties: { code: { type: 'string', enum: [code] } },
  };
}
