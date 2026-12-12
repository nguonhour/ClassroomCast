import { ApiProperty } from '@nestjs/swagger';

export class StaffAuthMetadataDoc {
  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'Access JWT expiration time in UTC.',
  })
  accessExpiresAt!: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'Absolute staff session expiration time in UTC.',
  })
  sessionExpiresAt!: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'API server time when this response was generated, in UTC.',
  })
  serverTime!: string;
}

export class StaffProfileDoc extends StaffAuthMetadataDoc {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, nullable: true, example: 'teacher' })
  username!: string | null;

  @ApiProperty({ example: 'Dev Teacher' })
  fullName!: string;

  @ApiProperty({ type: [String], example: ['TCH'] })
  roles!: string[];
}

export class StaffLoginDoc extends StaffProfileDoc {}

export class StaffRefreshDoc extends StaffAuthMetadataDoc {}

export class StaffSessionDoc {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastUsedAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  expiresAt!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  revokedAt!: string | null;

  @ApiProperty({ enum: ['active', 'expired', 'revoked'] })
  status!: 'active' | 'expired' | 'revoked';

  @ApiProperty()
  isCurrent!: boolean;
}

export function errorBody(code: string) {
  return {
    type: 'object',
    required: ['code'],
    properties: { code: { type: 'string', enum: [code] } },
  };
}
