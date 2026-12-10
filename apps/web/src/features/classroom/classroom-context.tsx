import type {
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
  useState,
  type ReactNode,
} from 'react';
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
  type CreateClassroomResult,
  type MutateClassroomResult,
  type ParticipantDecisionResult,
} from './classroom-api';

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
  cancelClassroom: (
    id: string,
  ) => Promise<'ok' | 'unauthorized' | 'not_implemented' | 'error'>;
  rotateJoinCode: (id: string) => Promise<boolean>;
  startClassroom: (id: string) => Promise<MutateClassroomResult>;
  endClassroom: (id: string) => Promise<MutateClassroomResult>;
  setSharingState: (id: string, sharingState: ClassroomSharingState) => void;
  decideParticipant: (
    classroomId: string,
    participantId: string,
    action: ParticipantAction,
  ) => Promise<ParticipantDecisionResult>;
}

const ClassroomContext = createContext<ClassroomContextValue | null>(null);

export function ClassroomProvider({ children }: { children: ReactNode }) {
  const [classrooms, setClassrooms] = useState<ClassroomRecord[]>([]);
  const [scopes, setScopes] = useState<EnforcementScopeOption[]>([]);
  const [profiles, setProfiles] = useState<PolicyProfileOption[]>([]);
  const [loadStatus, setLoadStatus] = useState<ClassroomLoadStatus>('loading');
  const [optionsAvailable, setOptionsAvailable] = useState(false);

  const refreshClassrooms = useCallback(async () => {
    setLoadStatus('loading');
    const [listResult, optionsResult] = await Promise.all([
      listClassroomsApi(),
      listClassroomOptionsApi(),
    ]);

    if (listResult.status === 'ok') {
      setClassrooms(listResult.classrooms);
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
        setClassrooms(listResult.classrooms);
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
      const result = await getClassroomApi(id);
      if (result.status === 'ok') {
        setClassrooms((prev) => {
          const exists = prev.some((c) => c.id === id);
          return exists
            ? prev.map((c) => (c.id === id ? result.classroom : c))
            : [result.classroom, ...prev];
        });
        return result.classroom;
      }
      return null;
    },
    [],
  );

  const createClassroom = useCallback(
    async (input: CreateClassroomRequest): Promise<CreateClassroomResult> => {
      const result = await createClassroomApi(input);
      if (result.status === 'ok') {
        setClassrooms((prev) => [result.classroom, ...prev]);
        setLoadStatus('ready');
      }
      return result;
    },
    [],
  );

  const updateClassroom = useCallback(
    async (
      id: string,
      patch: UpdateClassroomRequest,
    ): Promise<MutateClassroomResult> => {
      const result = await updateClassroomApi(id, patch);
      if (result.status === 'ok') {
        setClassrooms((prev) =>
          prev.map((c) => (c.id === id ? result.classroom : c)),
        );
      }
      return result;
    },
    [],
  );

  const cancelClassroom = useCallback(async (id: string) => {
    const result = await cancelClassroomApi(id);
    if (result === 'ok') {
      setClassrooms((prev) => prev.filter((c) => c.id !== id));
    }
    return result;
  }, []);

  const rotateJoinCode = useCallback(async (id: string): Promise<boolean> => {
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
      return true;
    }
    return false;
  }, []);

  const startClassroom = useCallback(
    async (id: string): Promise<MutateClassroomResult> => {
      const result = await startClassroomApi(id);
      if (result.status === 'ok') {
        setClassrooms((prev) =>
          prev.map((c) => (c.id === id ? result.classroom : c)),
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
          prev.map((c) => (c.id === id ? result.classroom : c)),
        );
      }
      return result;
    },
    [],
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
                return {
                  ...p,
                  admissionState: 'REJECTED',
                  connectionState: 'DISCONNECTED',
                  rejectedAt: result.response.rejectedAt,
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
