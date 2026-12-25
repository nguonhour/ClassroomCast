import type {
  PolicyOperationRecord,
  PolicyStatusFlags,
  PolicyUiStatus,
} from '@classroomcast/shared';

export interface PolicyStatusProjection {
  uiStatus: PolicyUiStatus;
  statusFlags: PolicyStatusFlags;
}

/**
 * Derives explicit UI status and separate boolean flags for desired, applying,
 * verified, degraded, failed, restoring, restored, and unresolved states
 * (T16.86, BR09, BR14).
 */
export function derivePolicyStatus(params: {
  leaseState: string | null;
  operation: Pick<PolicyOperationRecord, 'resultState' | 'action'> | null;
  hasDesiredProfile: boolean;
}): PolicyStatusProjection {
  const { leaseState, operation, hasDesiredProfile } = params;
  const opFailed =
    operation?.resultState === 'FAILED' ||
    operation?.resultState === 'UNRESOLVED';

  if (!leaseState) {
    const uiStatus: PolicyUiStatus = hasDesiredProfile
      ? 'DESIRED'
      : 'NOT_APPLIED';
    return {
      uiStatus,
      statusFlags: {
        desired: hasDesiredProfile,
        applying: false,
        verified: false,
        degraded: false,
        failed: false,
        restoring: false,
        restored: false,
        unresolved: false,
      },
    };
  }

  let uiStatus: PolicyUiStatus;
  switch (leaseState) {
    case 'APPLYING':
      uiStatus = operation?.resultState === 'FAILED' ? 'FAILED' : 'APPLYING';
      break;
    case 'VERIFIED':
      uiStatus = 'VERIFIED';
      break;
    case 'DEGRADED':
      uiStatus = 'DEGRADED';
      break;
    case 'RESTORING':
      uiStatus = 'RESTORING';
      break;
    case 'RESTORED':
      uiStatus = 'RESTORED';
      break;
    case 'UNRESOLVED':
      uiStatus = 'UNRESOLVED';
      break;
    default:
      uiStatus = opFailed ? 'FAILED' : 'UNRESOLVED';
      break;
  }

  return {
    uiStatus,
    statusFlags: {
      desired: hasDesiredProfile || leaseState !== 'RESTORED',
      applying: leaseState === 'APPLYING' && !opFailed,
      verified: leaseState === 'VERIFIED',
      degraded: leaseState === 'DEGRADED',
      failed:
        operation?.resultState === 'FAILED' ||
        leaseState === 'UNRESOLVED' ||
        uiStatus === 'FAILED',
      restoring: leaseState === 'RESTORING',
      restored: leaseState === 'RESTORED',
      unresolved:
        leaseState === 'UNRESOLVED' || operation?.resultState === 'UNRESOLVED',
    },
  };
}
