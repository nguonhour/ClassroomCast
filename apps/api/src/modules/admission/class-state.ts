import type { ClassState } from '@classroomcast/shared';

/** TODO(D27): the classroom state vocabulary is a candidate set. */
export function classStateOf(classroomState: string): ClassState {
  switch (classroomState) {
    case 'CREATED':
      return 'NOT_STARTED';
    case 'OPEN':
      return 'OPEN';
    default:
      return 'ENDED';
  }
}
