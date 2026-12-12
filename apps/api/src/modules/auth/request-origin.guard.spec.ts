import { ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host';
import { RequestOriginGuard } from './request-origin.guard';

class ExampleController {
  handle(this: void) {}
}

describe('RequestOriginGuard', () => {
  const guard = new RequestOriginGuard(
    new ConfigService({
      NODE_ENV: 'development',
      PORT: 4000,
      WEB_ORIGIN: 'http://localhost:5173',
    }),
  );

  function check(
    method: string,
    headers: Record<string, string | undefined>,
  ): boolean {
    const context = new ExecutionContextHost(
      [{ method, headers }],
      ExampleController,
      ExampleController.prototype.handle,
    );
    return guard.canActivate(context);
  }

  it('allows the configured web origin', () => {
    expect(
      check('POST', {
        origin: 'http://localhost:5173',
        'sec-fetch-site': 'same-site',
      }),
    ).toBe(true);
  });

  it('rejects a foreign origin and cross-site fetch metadata', () => {
    expect(() => check('POST', { origin: 'https://other.invalid' })).toThrow(
      ForbiddenException,
    );
    expect(() =>
      check('POST', {
        origin: 'http://localhost:5173',
        'sec-fetch-site': 'cross-site',
      }),
    ).toThrow(ForbiddenException);
  });

  it('allows requests without origin metadata and ignores origins on safe methods', () => {
    expect(check('POST', {})).toBe(true);
    expect(check('GET', { origin: 'https://other.invalid' })).toBe(true);
  });

  it('allows the local Swagger UI origin only in development', () => {
    expect(check('POST', { origin: 'http://localhost:4000' })).toBe(true);

    const productionGuard = new RequestOriginGuard(
      new ConfigService({
        NODE_ENV: 'production',
        PORT: 4000,
        WEB_ORIGIN: 'http://localhost:5173',
      }),
    );
    const context = new ExecutionContextHost(
      [{ method: 'POST', headers: { origin: 'http://localhost:4000' } }],
      ExampleController,
      ExampleController.prototype.handle,
    );
    expect(() => productionGuard.canActivate(context)).toThrow(
      ForbiddenException,
    );
  });
});
