import {
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { rejectionCode } from './recovery-audit';

describe('recovery rejection codes', () => {
  it('keeps only a stable code and HTTP status', () => {
    expect(
      rejectionCode(
        new ConflictException({
          code: 'RECOVERY_INSPECTION_STALE',
          message: 'details that must not be stored',
        }),
      ),
    ).toEqual({ code: 'RECOVERY_INSPECTION_STALE', httpStatus: 409 });
    expect(
      rejectionCode(new ForbiddenException({ code: 'ACCESS_DENIED' })),
    ).toEqual({ code: 'ACCESS_DENIED', httpStatus: 403 });
  });

  it('never copies free text, malformed codes or unexpected errors', () => {
    expect(
      rejectionCode(new ServiceUnavailableException('AdGuard at 10.0.0.1')),
    ).toEqual({ code: 'UNSPECIFIED', httpStatus: 503 });
    expect(
      rejectionCode(new ConflictException({ code: 'has spaces; DROP' })),
    ).toEqual({ code: 'UNSPECIFIED', httpStatus: 409 });
    expect(rejectionCode(new Error('password=secret'))).toEqual({
      code: 'UNEXPECTED_ERROR',
      httpStatus: 500,
    });
  });
});
