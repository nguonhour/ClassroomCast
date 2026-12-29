import { derivePolicyStatus } from './policy-status.mapper';

describe('derivePolicyStatus (T16.86)', () => {
  it('distinguishes NOT_APPLIED and DESIRED when no lease exists yet', () => {
    const notApplied = derivePolicyStatus({
      leaseState: null,
      operation: null,
      hasDesiredProfile: false,
    });
    expect(notApplied.uiStatus).toBe('NOT_APPLIED');
    expect(notApplied.statusFlags.desired).toBe(false);

    const desired = derivePolicyStatus({
      leaseState: null,
      operation: null,
      hasDesiredProfile: true,
    });
    expect(desired.uiStatus).toBe('DESIRED');
    expect(desired.statusFlags.desired).toBe(true);
    expect(desired.statusFlags.applying).toBe(false);
  });

  it('exposes separate applying, verified, degraded, failed, restoring, restored, and unresolved states', () => {
    expect(
      derivePolicyStatus({
        leaseState: 'APPLYING',
        operation: { action: 'APPLY', resultState: 'PENDING' },
        hasDesiredProfile: true,
      }),
    ).toMatchObject({
      uiStatus: 'APPLYING',
      statusFlags: { desired: true, applying: true, verified: false },
    });

    expect(
      derivePolicyStatus({
        leaseState: 'VERIFIED',
        operation: { action: 'APPLY', resultState: 'COMPLETED' },
        hasDesiredProfile: true,
      }),
    ).toMatchObject({
      uiStatus: 'VERIFIED',
      statusFlags: { verified: true, degraded: false, failed: false },
    });

    expect(
      derivePolicyStatus({
        leaseState: 'DEGRADED',
        operation: { action: 'APPLY', resultState: 'FAILED' },
        hasDesiredProfile: true,
      }),
    ).toMatchObject({
      uiStatus: 'DEGRADED',
      statusFlags: { degraded: true, failed: true, verified: false },
    });

    expect(
      derivePolicyStatus({
        leaseState: 'APPLYING',
        operation: { action: 'APPLY', resultState: 'FAILED' },
        hasDesiredProfile: true,
      }),
    ).toMatchObject({
      uiStatus: 'FAILED',
      statusFlags: { failed: true, applying: false },
    });

    expect(
      derivePolicyStatus({
        leaseState: 'RESTORING',
        operation: { action: 'RESTORE', resultState: 'PENDING' },
        hasDesiredProfile: true,
      }),
    ).toMatchObject({
      uiStatus: 'RESTORING',
      statusFlags: { restoring: true, restored: false },
    });

    expect(
      derivePolicyStatus({
        leaseState: 'RESTORED',
        operation: { action: 'RESTORE', resultState: 'COMPLETED' },
        hasDesiredProfile: false,
      }),
    ).toMatchObject({
      uiStatus: 'RESTORED',
      statusFlags: { restored: true, unresolved: false },
    });

    expect(
      derivePolicyStatus({
        leaseState: 'UNRESOLVED',
        operation: { action: 'RESTORE', resultState: 'UNRESOLVED' },
        hasDesiredProfile: true,
      }),
    ).toMatchObject({
      uiStatus: 'UNRESOLVED',
      statusFlags: { unresolved: true, failed: true, restored: false },
    });
  });

  it('does not report a recovery-restored lease as unresolved because of its stale apply operation', () => {
    // Recovery finalization creates no PolicyOperation (D27): the lease is
    // RESTORED while its last operation still records UNRESOLVED.
    expect(
      derivePolicyStatus({
        leaseState: 'RESTORED',
        operation: { action: 'APPLY', resultState: 'UNRESOLVED' },
        hasDesiredProfile: true,
        targetOwnership: null,
      }),
    ).toMatchObject({
      uiStatus: 'RESTORED',
      statusFlags: { restored: true, unresolved: false, failed: false },
    });
  });

  it('always shows an unresolved target ownership as unresolved', () => {
    expect(
      derivePolicyStatus({
        leaseState: 'RESTORED',
        operation: { action: 'RESTORE', resultState: 'COMPLETED' },
        hasDesiredProfile: true,
        targetOwnership: 'UNRESOLVED',
      }).statusFlags,
    ).toMatchObject({ restored: true, unresolved: true });
    expect(
      derivePolicyStatus({
        leaseState: null,
        operation: null,
        hasDesiredProfile: false,
        targetOwnership: 'UNRESOLVED',
      }).statusFlags.unresolved,
    ).toBe(true);
  });

  it('keeps ordinary operation states unchanged, including an active owner', () => {
    for (const targetOwnership of [undefined, null, 'ACTIVE'])
      expect(
        derivePolicyStatus({
          leaseState: 'APPLYING',
          operation: { action: 'APPLY', resultState: 'UNRESOLVED' },
          hasDesiredProfile: true,
          targetOwnership,
        }).statusFlags,
      ).toMatchObject({ applying: false, unresolved: true });
    expect(
      derivePolicyStatus({
        leaseState: 'VERIFIED',
        operation: { action: 'APPLY', resultState: 'COMPLETED' },
        hasDesiredProfile: true,
        targetOwnership: 'ACTIVE',
      }).statusFlags,
    ).toMatchObject({ verified: true, unresolved: false, failed: false });
    expect(
      derivePolicyStatus({
        leaseState: null,
        operation: null,
        hasDesiredProfile: true,
        targetOwnership: null,
      }).statusFlags.unresolved,
    ).toBe(false);
  });
});
