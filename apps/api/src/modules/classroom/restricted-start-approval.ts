/**
 * D04 S0 and S6: whether a teacher's Start may apply network restrictions.
 *
 * TODO(D04 S0, S6): false until the decision log records supervisor and NET
 * confirmation of S0 and S6, and NET's acknowledgement that AdGuard filtering
 * affects every device using it, not only the class. It is a code constant,
 * not an environment setting, so enabling it is a reviewed code change. Tests
 * override the provider.
 */
export const RESTRICTED_START_APPROVED = Symbol('RESTRICTED_START_APPROVED');

export const restrictedStartApproval = {
  provide: RESTRICTED_START_APPROVED,
  useValue: false,
};
