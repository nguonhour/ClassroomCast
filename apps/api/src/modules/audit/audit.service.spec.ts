import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Prisma } from '@prisma/client';
import { recordAudit } from './audit.service';

describe('audit service (T16.105)', () => {
  const create = jest.fn();
  const tx = { auditEvent: { create } } as unknown as Prisma.TransactionClient;

  it('fills in the actor kind, outcome and time', async () => {
    await recordAudit(tx, { actorUserId: 'user-1', action: 'EDIT_STAFF' });
    expect(create).toHaveBeenLastCalledWith({
      data: {
        actorKind: 'USER',
        actorUserId: 'user-1',
        action: 'EDIT_STAFF',
        outcome: 'CONFIRMED',
        occurredAt: expect.any(Date) as Date,
      },
    });
  });

  it('keeps what the caller supplies', async () => {
    const record = {
      actorKind: 'SERVICE',
      actorReference: 'policy-enforcement-service',
      action: 'RESTORE_POLICY',
      outcome: 'UNRESOLVED',
      occurredAt: new Date('2026-12-27T00:00:00.000Z'),
      scopeId: 'scope-1',
    } as const;
    await recordAudit(tx, record);
    expect(create).toHaveBeenLastCalledWith({ data: record });
  });

  it('is the only code that writes audit events', () => {
    const source = join(__dirname, '../..');
    const writers = readdirSync(source, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts'))
      .filter((file) =>
        /auditEvent\s*\.\s*(create|createMany|upsert)\b/.test(
          readFileSync(join(source, file), 'utf8'),
        ),
      )
      .map((file) => relative('.', file));
    expect(writers).toEqual(['modules/audit/audit.service.ts']);
  });
});
