import type { AttendanceStatus, RosterEntry } from '@classroomcast/shared';
import { ArrowLeft, Lock, Upload } from 'lucide-react';
import {
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { Link, useParams } from 'react-router';
import { useClassrooms } from '@/features/classroom/classroom-context';
import { en } from '@/shared/i18n/en';
import {
  Button,
  Card,
  CardContent,
  Input,
  Label,
  StatusChip,
} from '@/shared/ui';
import {
  addRosterEntryApi,
  editRosterEntryApi,
  getAttendanceApi,
  listRosterApi,
  removeRosterEntryApi,
} from '../attendance-api';
import {
  getAttendanceStatusDisplay,
  isValidStudentReference,
  MAX_ROSTER_NAME_LENGTH,
  normalizeStudentReference,
} from '../attendance-helpers';
import { RemoveRosterEntryDialog } from '../components/remove-roster-entry-dialog';

interface EditingRow {
  rosterEntryId: string;
  name: string;
  studentReference: string;
}

/**
 * UI20 · Expected roster editor (RosterEditor.dc.html) — T16.31.
 * Lets the owning teacher add, inline-edit, search, and remove expected
 * students for a class. Locks mutations automatically once attendance is
 * finalised (D32).
 */
export function RosterEditorPage() {
  const { id: classroomId } = useParams<{ id: string }>();
  const { getClassroomById } = useClassrooms();
  const classroom = classroomId ? getClassroomById(classroomId) : undefined;
  const copy = en.attendance.roster;

  const [entries, setEntries] = useState<RosterEntry[]>([]);
  const [statusByEntryId, setStatusByEntryId] = useState<
    Record<string, AttendanceStatus>
  >({});
  const [finalised, setFinalised] = useState(false);
  const [loadState, setLoadState] = useState<
    'loading' | 'ready' | 'forbidden' | 'not_found' | 'error'
  >('loading');

  const [newName, setNewName] = useState('');
  const [newRef, setNewRef] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);
  const [refError, setRefError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<EditingRow | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  const [removeTarget, setRemoveTarget] = useState<RosterEntry | null>(null);
  const [removing, setRemoving] = useState(false);

  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!classroomId) return;
    setLoadState('loading');
    const [rosterRes, attRes] = await Promise.all([
      listRosterApi(classroomId),
      getAttendanceApi(classroomId),
    ]);

    if (attRes.status === 'ok') {
      setFinalised(Boolean(attRes.attendance.finalisedAt));
      const nextMap: Record<string, AttendanceStatus> = {};
      for (const s of attRes.attendance.students) {
        nextMap[s.rosterEntryId] = s.status;
      }
      setStatusByEntryId(nextMap);
    }

    if (rosterRes.status === 'ok') {
      setEntries(rosterRes.entries);
      setLoadState('ready');
      return;
    }
    if (rosterRes.status === 'forbidden') setLoadState('forbidden');
    else if (rosterRes.status === 'not_found') setLoadState('not_found');
    else setLoadState('error');
  }, [classroomId]);

  useEffect(() => {
    if (!classroomId) return;
    let active = true;
    void Promise.all([
      listRosterApi(classroomId),
      getAttendanceApi(classroomId),
    ]).then(([rosterRes, attRes]) => {
      if (!active) return;
      if (attRes.status === 'ok') {
        setFinalised(Boolean(attRes.attendance.finalisedAt));
        const nextMap: Record<string, AttendanceStatus> = {};
        for (const s of attRes.attendance.students) {
          nextMap[s.rosterEntryId] = s.status;
        }
        setStatusByEntryId(nextMap);
      }
      if (rosterRes.status === 'ok') {
        setEntries(rosterRes.entries);
        setLoadState('ready');
      } else if (rosterRes.status === 'forbidden') {
        setLoadState('forbidden');
      } else if (rosterRes.status === 'not_found') {
        setLoadState('not_found');
      } else {
        setLoadState('error');
      }
    });
    return () => {
      active = false;
    };
  }, [classroomId]);

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries
      .map((entry, index) => ({ entry, number: index + 1 }))
      .filter(({ entry }) => {
        if (!q) return true;
        return (
          entry.name.toLowerCase().includes(q) ||
          (entry.studentReference?.toLowerCase().includes(q) ?? false)
        );
      });
  }, [entries, search]);

  async function handleAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!classroomId || finalised) return;
    setNotice(null);
    setActionError(null);

    const trimmedName = newName.trim();
    const normalizedRef = normalizeStudentReference(newRef);

    let hasError = false;
    if (!trimmedName) {
      setNameError(copy.errors.nameRequired);
      hasError = true;
    } else if (trimmedName.length > MAX_ROSTER_NAME_LENGTH) {
      setNameError(copy.errors.nameTooLong);
      hasError = true;
    } else {
      setNameError(null);
    }

    if (!isValidStudentReference(normalizedRef)) {
      setRefError(copy.errors.invalidReference);
      hasError = true;
    } else {
      setRefError(null);
    }

    if (hasError) return;

    setAdding(true);
    const res = await addRosterEntryApi(classroomId, {
      name: trimmedName,
      studentReference: normalizedRef || null,
    });
    setAdding(false);

    if (res.status === 'ok') {
      setEntries((prev) => [...prev, res.entry]);
      setStatusByEntryId((prev) => ({
        ...prev,
        [res.entry.rosterEntryId]: 'PENDING',
      }));
      setNewName('');
      setNewRef('');
      setNotice(`${res.entry.name} ${copy.addedNoticeSuffix}`);
      return;
    }

    if (res.code === 'DUPLICATE_REFERENCE') {
      setRefError(copy.errors.duplicateReference);
    } else if (res.code === 'NAME_NEEDS_REFERENCE') {
      setNameError(copy.errors.nameNeedsReference);
    } else if (res.code === 'ATTENDANCE_FINALISED') {
      setFinalised(true);
      setActionError(copy.errors.attendanceFinalised);
    } else {
      setActionError(res.message ?? copy.errors.saveFailed);
    }
  }

  async function handleSaveEdit() {
    if (!classroomId || !editing || finalised) return;
    setNotice(null);
    setActionError(null);

    const trimmedName = editing.name.trim();
    const normalizedRef = normalizeStudentReference(editing.studentReference);

    if (!trimmedName) {
      setActionError(copy.errors.nameRequired);
      return;
    }
    if (!isValidStudentReference(normalizedRef)) {
      setActionError(copy.errors.invalidReference);
      return;
    }

    setSavingEdit(true);
    const res = await editRosterEntryApi(classroomId, editing.rosterEntryId, {
      name: trimmedName,
      studentReference: normalizedRef || null,
    });
    setSavingEdit(false);

    if (res.status === 'ok') {
      setEntries((prev) =>
        prev.map((e) =>
          e.rosterEntryId === res.entry.rosterEntryId ? res.entry : e,
        ),
      );
      setEditing(null);
      setNotice(copy.savedNotice);
      return;
    }

    if (res.code === 'DUPLICATE_REFERENCE') {
      setActionError(copy.errors.duplicateReference);
    } else if (res.code === 'NAME_NEEDS_REFERENCE') {
      setActionError(copy.errors.nameNeedsReference);
    } else if (res.code === 'ATTENDANCE_FINALISED') {
      setFinalised(true);
      setEditing(null);
      setActionError(copy.errors.attendanceFinalised);
    } else {
      setActionError(res.message ?? copy.errors.saveFailed);
    }
  }

  async function handleConfirmRemove(entryId: string) {
    if (!classroomId || finalised) return;
    setNotice(null);
    setActionError(null);
    setRemoving(true);

    const targetName =
      entries.find((e) => e.rosterEntryId === entryId)?.name ?? '';
    const res = await removeRosterEntryApi(classroomId, entryId);
    setRemoving(false);

    if (res.status === 'ok') {
      setEntries((prev) => prev.filter((e) => e.rosterEntryId !== entryId));
      setRemoveTarget(null);
      setNotice(`${targetName} ${copy.removedNoticeSuffix}`);
      return;
    }

    setRemoveTarget(null);
    if (res.code === 'ATTENDANCE_FINALISED') {
      setFinalised(true);
      setActionError(copy.errors.attendanceFinalised);
    } else {
      setActionError(res.message ?? copy.errors.removeFailed);
    }
  }

  if (!classroomId) return null;

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <Link
            className="inline-flex items-center gap-1 text-sm font-medium text-indigo hover:text-indigo-strong"
            to={`/teacher/classes/${classroomId}/attendance`}
          >
            <ArrowLeft aria-hidden="true" className="h-4 w-4" />
            {copy.backToAttendance}
          </Link>
          <h1 className="text-[26px] leading-[34px] font-bold text-ink">
            {copy.title}
          </h1>
          <p className="text-sm text-ink-2">
            {classroom?.title ? `${classroom.title} · ` : ''}
            {entries.length} {copy.studentsCountSuffix}
          </p>
        </div>

        <Button asChild disabled={finalised} variant="secondary">
          <Link to={`/teacher/classes/${classroomId}/roster/import`}>
            <Upload aria-hidden="true" className="h-4 w-4" />
            {copy.importCsvButton}
          </Link>
        </Button>
      </header>

      <div className="rounded-[12px] bg-sand px-4 py-3 text-xs leading-relaxed text-ink-2">
        <strong className="text-ink">{copy.matchingInfoHeading}</strong>{' '}
        {copy.matchingInfoBody}
      </div>

      {finalised ? (
        <div
          className="flex items-start gap-2.5 rounded-[12px] border border-warning/30 bg-warning-soft px-4 py-3 text-sm text-ink"
          role="status"
        >
          <Lock aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{copy.finalisedLockedNote}</span>
        </div>
      ) : null}

      {/* Add student form */}
      <Card>
        <CardContent className="flex flex-col gap-3">
          <h2 className="text-[17px] leading-6 font-semibold text-ink">
            {copy.addSectionTitle}
          </h2>
          <form
            className="flex flex-wrap items-start gap-3"
            noValidate
            onSubmit={(e) => void handleAdd(e)}
          >
            <div className="min-w-[220px] flex-[2]">
              <Label htmlFor="roster-add-name">{copy.fullNameLabel}</Label>
              <Input
                aria-describedby={nameError ? 'roster-add-name-err' : undefined}
                aria-invalid={Boolean(nameError)}
                disabled={finalised || adding}
                id="roster-add-name"
                onChange={(e) => {
                  setNewName(e.target.value);
                  setNameError(null);
                }}
                placeholder={copy.fullNamePlaceholder}
                value={newName}
              />
              {nameError ? (
                <p
                  className="mt-1 text-xs font-semibold text-danger"
                  id="roster-add-name-err"
                  role="alert"
                >
                  {nameError}
                </p>
              ) : null}
            </div>

            <div className="min-w-[180px] flex-1">
              <Label htmlFor="roster-add-ref">
                {copy.referenceLabel}{' '}
                <span className="font-normal text-ink-3">
                  {copy.optionalTag}
                </span>
              </Label>
              <Input
                aria-describedby={refError ? 'roster-add-ref-err' : undefined}
                aria-invalid={Boolean(refError)}
                className="font-mono"
                disabled={finalised || adding}
                id="roster-add-ref"
                onChange={(e) => {
                  setNewRef(e.target.value);
                  setRefError(null);
                }}
                placeholder={copy.referencePlaceholder}
                value={newRef}
              />
              {refError ? (
                <p
                  className="mt-1 text-xs font-semibold text-danger"
                  id="roster-add-ref-err"
                  role="alert"
                >
                  {refError}
                </p>
              ) : null}
            </div>

            <div className="pt-0 sm:pt-[26px]">
              <Button
                disabled={finalised || adding}
                type="submit"
                variant="primary"
              >
                {adding ? copy.addingButton : copy.addButton}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {notice ? (
        <div
          className="rounded-[10px] border border-success/30 bg-success-soft px-4 py-3 text-sm font-semibold text-success"
          role="status"
        >
          {notice}
        </div>
      ) : null}

      {actionError ? (
        <div
          className="rounded-[10px] border border-danger/30 bg-danger-soft px-4 py-3 text-sm font-semibold text-danger"
          role="alert"
        >
          {actionError}
        </div>
      ) : null}

      {loadState === 'loading' ? (
        <Card>
          <CardContent className="text-sm text-ink-2">
            {copy.loading}
          </CardContent>
        </Card>
      ) : null}

      {loadState === 'forbidden' ? (
        <Card variant="alert">
          <CardContent
            className="text-sm font-semibold text-danger"
            role="alert"
          >
            {en.attendance.dashboard.errors.forbidden}
          </CardContent>
        </Card>
      ) : null}

      {loadState === 'error' || loadState === 'not_found' ? (
        <Card variant="alert">
          <CardContent className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-sm font-semibold text-danger" role="alert">
              {loadState === 'not_found'
                ? en.attendance.dashboard.errors.notFound
                : copy.errors.loadFailed}
            </span>
            <Button
              onClick={() => void loadData()}
              size="sm"
              type="button"
              variant="secondary"
            >
              {en.common.tryAgain}
            </Button>
          </CardContent>
        </Card>
      ) : null}

      {loadState === 'ready' ? (
        <Card className="overflow-hidden">
          <div className="border-b border-sand px-4 py-3">
            <Label className="text-xs" htmlFor="roster-search">
              {copy.searchLabel}
            </Label>
            <Input
              className="mt-1 max-w-sm"
              id="roster-search"
              onChange={(e) => setSearch(e.target.value)}
              placeholder={copy.searchPlaceholder}
              type="search"
              value={search}
            />
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-line bg-paper text-xs font-semibold text-ink-3">
                  <th className="px-4 py-2.5" scope="col">
                    #
                  </th>
                  <th className="px-4 py-2.5" scope="col">
                    {copy.columns.name}
                  </th>
                  <th className="px-4 py-2.5" scope="col">
                    {copy.columns.reference}
                  </th>
                  <th className="px-4 py-2.5" scope="col">
                    {copy.columns.today}
                  </th>
                  <th className="px-4 py-2.5 text-right" scope="col">
                    {copy.columns.actions}
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredEntries.map(({ entry, number }) => {
                  const isEditing =
                    editing?.rosterEntryId === entry.rosterEntryId;
                  const attStatus =
                    statusByEntryId[entry.rosterEntryId] ?? 'PENDING';
                  const attDisplay = getAttendanceStatusDisplay(attStatus);

                  return (
                    <tr
                      className="border-b border-sand last:border-b-0"
                      key={entry.rosterEntryId}
                    >
                      <td className="px-4 py-3 text-xs text-ink-3">{number}</td>
                      {isEditing && editing ? (
                        <>
                          <td className="px-4 py-2.5">
                            <Input
                              aria-label={copy.fullNameLabel}
                              disabled={savingEdit}
                              onChange={(e) =>
                                setEditing({
                                  ...editing,
                                  name: e.target.value,
                                })
                              }
                              value={editing.name}
                            />
                          </td>
                          <td className="px-4 py-2.5">
                            <Input
                              aria-label={copy.referenceLabel}
                              className="font-mono"
                              disabled={savingEdit}
                              onChange={(e) =>
                                setEditing({
                                  ...editing,
                                  studentReference: e.target.value,
                                })
                              }
                              placeholder={copy.referencePlaceholder}
                              value={editing.studentReference}
                            />
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="px-4 py-3 font-semibold text-ink">
                            {entry.name}
                          </td>
                          <td className="px-4 py-3 font-mono text-xs text-ink-2">
                            {entry.studentReference ?? '—'}
                          </td>
                        </>
                      )}
                      <td className="px-4 py-3">
                        <StatusChip
                          label={attDisplay.label}
                          tone={attDisplay.tone}
                        />
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {isEditing ? (
                          <div className="inline-flex gap-1.5">
                            <Button
                              disabled={savingEdit}
                              onClick={() => void handleSaveEdit()}
                              size="sm"
                              type="button"
                              variant="primary"
                            >
                              {savingEdit ? copy.savingButton : copy.saveButton}
                            </Button>
                            <Button
                              disabled={savingEdit}
                              onClick={() => setEditing(null)}
                              size="sm"
                              type="button"
                              variant="ghost"
                            >
                              {en.common.cancel}
                            </Button>
                          </div>
                        ) : (
                          <div className="inline-flex gap-1.5">
                            <Button
                              disabled={finalised}
                              onClick={() =>
                                setEditing({
                                  rosterEntryId: entry.rosterEntryId,
                                  name: entry.name,
                                  studentReference:
                                    entry.studentReference ?? '',
                                })
                              }
                              size="sm"
                              type="button"
                              variant="ghost"
                            >
                              {copy.editButton}
                            </Button>
                            <Button
                              className="text-danger hover:bg-danger-soft hover:text-danger"
                              disabled={finalised}
                              onClick={() => setRemoveTarget(entry)}
                              size="sm"
                              type="button"
                              variant="ghost"
                            >
                              {copy.removeButton}
                            </Button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {filteredEntries.length === 0 ? (
            <p className="p-6 text-center text-sm text-ink-3">
              {entries.length === 0 ? copy.emptyList : copy.noSearchMatches}
            </p>
          ) : null}
        </Card>
      ) : null}

      <RemoveRosterEntryDialog
        attendanceStatus={
          removeTarget ? statusByEntryId[removeTarget.rosterEntryId] : undefined
        }
        entry={removeTarget}
        onClose={() => setRemoveTarget(null)}
        onConfirm={handleConfirmRemove}
        submitting={removing}
      />
    </div>
  );
}
