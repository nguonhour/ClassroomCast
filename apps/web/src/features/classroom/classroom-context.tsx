import type {
  AdmissionNotice,
  BroadcastStateNotice,
  ClassroomRecord,
  ClassroomSharingState,
  CreateClassroomRequest,
  EnforcementScopeOption,
  ParticipantAction,
  PolicyProfileOption,
  UpdateClassroomRequest,
} from '@classroomcast/shared';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useAuth } from '@/features/auth/auth-context';
import {
  cancelClassroomApi,
  createClassroomApi,
  decideParticipantApi,
  endClassroomApi,
  getClassroomApi,
  listClassroomOptionsApi,
  listClassroomsApi,
  rotateJoinCodeApi,
  startClassroomApi,
  updateClassroomApi,
  type CancelClassroomResult,
  type CreateClassroomResult,
  type MutateClassroomResult,
  type ParticipantDecisionResult,
  type RotateJoinCodeResult,
} from './classroom-api';
import {
  performParticipantActionApi,
  type PerformParticipantActionResult,
} from './participant-api';

export type ClassroomLoadStatus =
  'loading' | 'ready' | 'not_implemented' | 'error';

export interface ClassroomContextValue {
  classrooms: ClassroomRecord[];
  scopes: EnforcementScopeOption[];
  profiles: PolicyProfileOption[];
  loadStatus: ClassroomLoadStatus;
  optionsAvailable: boolean;
  refreshClassrooms: () => Promise<void>;
  loadClassroomById: (id: string) => Promise<ClassroomRecord | null>;
  getClassroomById: (id: string) => ClassroomRecord | undefined;
  createClassroom: (
    input: CreateClassroomRequest,
  ) => Promise<CreateClassroomResult>;
  updateClassroom: (
    id: string,
    patch: UpdateClassroomRequest,
  ) => Promise<MutateClassroomResult>;
  cancelClassroom: (id: string) => Promise<CancelClassroomResult>;
  rotateJoinCode: (id: string) => Promise<RotateJoinCodeResult>;
  startClassroom: (id: string) => Promise<MutateClassroomResult>;
  endClassroom: (id: string) => Promise<MutateClassroomResult>;
  setSharingState: (id: string, sharingState: ClassroomSharingState) => void;
  decideParticipant: (
    classroomId: string,
    participantId: string,
    action: ParticipantAction,
  ) => Promise<ParticipantDecisionResult>;
  performParticipantAction: (
    classroomId: string,
    participantId: string,
    action: ParticipantAction,
    operationId?: string,
  ) => Promise<PerformParticipantActionResult>;
}

/**
 * The server stores only `joinCodeHash`, so GET and PATCH return `joinCode: ''`.
 * Preserve the plaintext join code already held in memory for this browser tab
 * as long as `joinCodeExpiresAt` still matches and the class has not ended.
 */
function preserveJoinCode(
  incoming: ClassroomRecord,
  existing?: ClassroomRecord,
): ClassroomRecord {
  if (
    !incoming.joinCode &&
    incoming.classroomState !== 'ENDING' &&
    incoming.classroomState !== 'ENDED' &&
    existing?.joinCode &&
    incoming.joinCodeExpiresAt === existing.joinCodeExpiresAt
  ) {
    return { ...incoming, joinCode: existing.joinCode };
  }
  return incoming;
}

const ClassroomContext = createContext<ClassroomContextValue | null>(null);

export function ClassroomProvider({ children }: { children: ReactNode }) {
  const { subscribeRealtime } = useAuth();
  const [classrooms, setClassrooms] = useState<ClassroomRecord[]>([]);
  const [scopes, setScopes] = useState<EnforcementScopeOption[]>([]);
  const [profiles, setProfiles] = useState<PolicyProfileOption[]>([]);
  const [loadStatus, setLoadStatus] = useState<ClassroomLoadStatus>('loading');
  const [optionsAvailable, setOptionsAvailable] = useState(false);

  const classroomsRef = useRef<ClassroomRecord[]>([]);
  const requestSeqRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    classroomsRef.current = classrooms;
  }, [classrooms]);

  const refreshOptions = useCallback(async () => {
    const optionsResult = await listClassroomOptionsApi();
    if (optionsResult.status === 'ok') {
      setScopes(optionsResult.scopes);
      setProfiles(optionsResult.profiles);
      setOptionsAvailable(true);
    } else {
      setScopes([]);
      setProfiles([]);
      setOptionsAvailable(false);
    }
  }, []);

  const refreshClassrooms = useCallback(async () => {
    setLoadStatus('loading');
    const [listResult, optionsResult] = await Promise.all([
      listClassroomsApi(),
      listClassroomOptionsApi(),
    ]);

    if (listResult.status === 'ok') {
      setClassrooms((prev) =>
        listResult.classrooms.map((incoming) =>
          preserveJoinCode(
            incoming,
            prev.find((p) => p.id === incoming.id),
          ),
        ),
      );
      setLoadStatus('ready');
    } else if (listResult.status === 'not_implemented') {
      setClassrooms([]);
      setLoadStatus('not_implemented');
    } else {
      setClassrooms([]);
      setLoadStatus('error');
    }

    if (optionsResult.status === 'ok') {
      setScopes(optionsResult.scopes);
      setProfiles(optionsResult.profiles);
      setOptionsAvailable(true);
    } else {
      setScopes([]);
      setProfiles([]);
      setOptionsAvailable(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      const [listResult, optionsResult] = await Promise.all([
        listClassroomsApi(),
        listClassroomOptionsApi(),
      ]);
      if (cancelled) return;

      if (listResult.status === 'ok') {
        setClassrooms((prev) =>
          listResult.classrooms.map((incoming) =>
            preserveJoinCode(
              incoming,
              prev.find((p) => p.id === incoming.id),
            ),
          ),
        );
        setLoadStatus('ready');
      } else if (listResult.status === 'not_implemented') {
        setClassrooms([]);
        setLoadStatus('not_implemented');
      } else {
        setClassrooms([]);
        setLoadStatus('error');
      }

      if (optionsResult.status === 'ok') {
        setScopes(optionsResult.scopes);
        setProfiles(optionsResult.profiles);
        setOptionsAvailable(true);
      } else {
        setScopes([]);
        setProfiles([]);
        setOptionsAvailable(false);
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const getClassroomById = useCallback(
    (id: string) => classrooms.find((c) => c.id === id),
    [classrooms],
  );

  const loadClassroomById = useCallback(
    async (id: string): Promise<ClassroomRecord | null> => {
      const seq = (requestSeqRef.current.get(id) ?? 0) + 1;
      requestSeqRef.current.set(id, seq);

      const result = await getClassroomApi(id);
      if (requestSeqRef.current.get(id) !== seq) {
        return null;
      }

      if (result.status === 'ok') {
        setClassrooms((prev) => {
          const existing = prev.find((c) => c.id === id);
          const merged = preserveJoinCode(result.classroom, existing);
          return existing
            ? prev.map((c) => (c.id === id ? merged : c))
            : [merged, ...prev];
        });
        return result.classroom;
      }
      return null;
    },
    [],
  );

  // T13.72 & T16.52: Refetch authoritative classroom state on Socket.IO
  // admission notices, broadcast state transitions, and reconnect (`session:ready`)
  // so teacher controls and badges update immediately while keeping polling as fallback.
  useEffect(() => {
    const handleAdmissionNotice = ({ classroomSessionId }: AdmissionNotice) => {
      if (classroomsRef.current.some((c) => c.id === classroomSessionId)) {
        void loadClassroomById(classroomSessionId);
      }
    };

    const handleBroadcastNotice = ({
      classroomSessionId,
      state,
    }: BroadcastStateNotice) => {
      const nextSharing: ClassroomSharingState =
        state === 'FAILED' ? 'PROBLEM' : state;
      setClassrooms((prev) =>
        prev.map((c) =>
          c.id === classroomSessionId ? { ...c, sharingState: nextSharing } : c,
        ),
      );
      if (classroomsRef.current.some((c) => c.id === classroomSessionId)) {
        void loadClassroomById(classroomSessionId);
      }
    };

    return subscribeRealtime({
      'session:ready': () => {
        for (const classroom of classroomsRef.current) {
          if (
            classroom.classroomState === 'CREATED' ||
            classroom.classroomState === 'OPEN'
          ) {
            void loadClassroomById(classroom.id);
          }
        }
      },
      'admission:requested': handleAdmissionNotice,
      'admission:approved': handleAdmissionNotice,
      'admission:rejected': handleAdmissionNotice,
      'broadcast:state': handleBroadcastNotice,
    });
  }, [subscribeRealtime, loadClassroomById]);

  const createClassroom = useCallback(
    async (input: CreateClassroomRequest): Promise<CreateClassroomResult> => {
      const result = await createClassroomApi(input);
      if (result.status === 'ok') {
        setClassrooms((prev) => [result.classroom, ...prev]);
        setLoadStatus('ready');
        // Refresh free scopes so an already-occupied kit is removed from the list.
        void refreshOptions();
      }
      return result;
    },
    [refreshOptions],
  );

  const updateClassroom = useCallback(
    async (
      id: string,
      patch: UpdateClassroomRequest,
    ): Promise<MutateClassroomResult> => {
      const result = await updateClassroomApi(id, patch);
      if (result.status === 'ok') {
        setClassrooms((prev) =>
          prev.map((c) =>
            c.id === id ? preserveJoinCode(result.classroom, c) : c,
          ),
        );
      }
      return result;
    },
    [],
  );

  const cancelClassroom = useCallback(
    async (id: string): Promise<CancelClassroomResult> => {
      const result = await cancelClassroomApi(id);
      if (result.status === 'ok') {
        const endedAt = new Date().toISOString();
        setClassrooms((prev) =>
          prev.map((c) =>
            c.id === id
              ? {
                  ...c,
                  classroomState: 'ENDED',
                  sharingState: 'NOT_SHARING',
                  joinCode: '',
                  endedAt,
                }
              : c,
          ),
        );
        // Cancelling frees the kit in PostgreSQL; refresh scopes immediately.
        void refreshOptions();
      }
      return result;
    },
    [refreshOptions],
  );

  const rotateJoinCode = useCallback(
    async (id: string): Promise<RotateJoinCodeResult> => {
      const result = await rotateJoinCodeApi(id);
      if (result.status === 'ok') {
        setClassrooms((prev) =>
          prev.map((c) =>
            c.id === id
              ? {
                  ...c,
                  joinCode: result.code,
                  joinCodeExpiresAt: result.expiresAt,
                }
              : c,
          ),
        );
      }
      return result;
    },
    [],
  );

  const startClassroom = useCallback(
    async (id: string): Promise<MutateClassroomResult> => {
      const result = await startClassroomApi(id);
      if (result.status === 'ok') {
        setClassrooms((prev) =>
          prev.map((c) =>
            c.id === id ? preserveJoinCode(result.classroom, c) : c,
          ),
        );
      }
      return result;
    },
    [],
  );

  const endClassroom = useCallback(
    async (id: string): Promise<MutateClassroomResult> => {
      const result = await endClassroomApi(id);
      if (result.status === 'ok') {
        setClassrooms((prev) =>
          prev.map((c) =>
            c.id === id ? preserveJoinCode(result.classroom, c) : c,
          ),
        );
        // Only verified ENDED closure releases the portable kit in PostgreSQL.
        if (result.classroom.classroomState === 'ENDED') {
          void refreshOptions();
        }
      }
      return result;
    },
    [refreshOptions],
  );

  const setSharingState = useCallback(
    (id: string, sharingState: ClassroomSharingState) => {
      setClassrooms((prev) =>
        prev.map((c) => (c.id === id ? { ...c, sharingState } : c)),
      );
    },
    [],
  );

  const decideParticipant = useCallback(
    async (
      classroomId: string,
      participantId: string,
      action: ParticipantAction,
    ): Promise<ParticipantDecisionResult> => {
      const result = await decideParticipantApi({
        classroomId,
        participantId,
        action,
      });

      if (result.status === 'ok') {
        requestSeqRef.current.set(
          classroomId,
          (requestSeqRef.current.get(classroomId) ?? 0) + 1,
        );
        setClassrooms((prev) =>
          prev.map((c) => {
            if (c.id !== classroomId) return c;
            return {
              ...c,
              participants: c.participants.map((p) => {
                if (p.id !== participantId) return p;
                if (result.response.admissionState === 'ADMITTED') {
                  return {
                    ...p,
                    admissionState: 'ADMITTED',
                    connectionState: 'CONNECTED',
                    admittedAt: result.response.admittedAt,
                  };
                }
                if (result.response.admissionState === 'REJECTED') {
                  return {
                    ...p,
                    admissionState: 'REJECTED',
                    connectionState: 'DISCONNECTED',
                    rejectedAt: result.response.rejectedAt,
                  };
                }
                return p;
              }),
            };
          }),
        );
      }
      return result;
    },
    [],
  );

  const performParticipantAction = useCallback(
    async (
      classroomId: string,
      participantId: string,
      action: ParticipantAction,
      operationId?: string,
    ): Promise<PerformParticipantActionResult> => {
      const result = await performParticipantActionApi({
        classroomId,
        participantId,
        action,
        operationId,
      });

      if (result.status === 'ok') {
        requestSeqRef.current.set(
          classroomId,
          (requestSeqRef.current.get(classroomId) ?? 0) + 1,
        );
        setClassrooms((prev) =>
          prev.map((c) => {
            if (c.id !== classroomId) return c;
            return {
              ...c,
              participants: c.participants.map((p) => {
                if (p.id !== participantId) return p;
                if (result.response.admissionState === 'ADMITTED') {
                  return {
                    ...p,
                    admissionState: 'ADMITTED',
                    connectionState: 'CONNECTED',
                    admittedAt: result.response.admittedAt,
                  };
                }
                if (result.response.admissionState === 'REJECTED') {
                  return {
                    ...p,
                    admissionState: 'REJECTED',
                    connectionState: 'DISCONNECTED',
                    rejectedAt: result.response.rejectedAt,
                  };
                }
                return {
                  ...p,
                  admissionState: result.response.admissionState,
                  connectionState:
                    result.response.mediaAccess === 'UNRESOLVED'
                      ? p.connectionState
                      : 'DISCONNECTED',
                };
              }),
            };
          }),
        );
      }
      return result;
    },
    [],
  );

  const value = useMemo<ClassroomContextValue>(
    () => ({
      classrooms,
      scopes,
      profiles,
      loadStatus,
      optionsAvailable,
      refreshClassrooms,
      loadClassroomById,
      getClassroomById,
      createClassroom,
      updateClassroom,
      cancelClassroom,
      rotateJoinCode,
      startClassroom,
      endClassroom,
      setSharingState,
      decideParticipant,
      performParticipantAction,
    }),
    [
      classrooms,
      scopes,
      profiles,
      loadStatus,
      optionsAvailable,
      refreshClassrooms,
      loadClassroomById,
      getClassroomById,
      createClassroom,
      updateClassroom,
      cancelClassroom,
      rotateJoinCode,
      startClassroom,
      endClassroom,
      setSharingState,
      decideParticipant,
      performParticipantAction,
    ],
  );

  return (
    <ClassroomContext.Provider value={value}>
      {children}
    </ClassroomContext.Provider>
  );
}

export function useClassrooms(): ClassroomContextValue {
  const ctx = useContext(ClassroomContext);
  if (!ctx) {
    throw new Error('useClassrooms must be used inside <ClassroomProvider>.');
  }
  return ctx;
}
