import type {
  RosterImportMode,
  RosterImportResponse,
} from '@classroomcast/shared';
import { ArrowLeft, CheckCircle2, FileSpreadsheet } from 'lucide-react';
import { type ChangeEvent, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useClassrooms } from '@/features/classroom/classroom-context';
import { en } from '@/shared/i18n/en';
import { Button, Card, CardContent, Label, StatusChip } from '@/shared/ui';
import { importRosterCsvApi, listRosterApi } from '../attendance-api';
import {
  formatRosterImportRowError,
  MAX_CSV_BYTES,
} from '../attendance-helpers';

const SAMPLE_CSV_CONTENT = [
  'name,student_ref',
  'Bopha Heng,WPA-001',
  'Chanthy Mao,WPA-002',
  'Sreymao Kheang,WPA-051',
  'Nita Chhun,WPA-052',
  ',WPA-053',
  'Rangsey Nov,53',
].join('\n');

/**
 * UI21 · CSV roster import (RosterImport.dc.html) — T16.32.
 * Uses server-authoritative `dryRun=true` previews (`POST /api/sessions/:id/roster/import`)
 * before saving so teachers see exact row counts (new, already listed, invalid,
 * and removed in REPLACE mode) and per-row error reasons.
 */
export function RosterImportPage() {
  const { id: classroomId } = useParams<{ id: string }>();
  const { getClassroomById } = useClassrooms();
  const classroom = classroomId ? getClassroomById(classroomId) : undefined;
  const copy = en.attendance.import;

  const [currentCount, setCurrentCount] = useState<number | null>(null);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [mode, setMode] = useState<RosterImportMode>('ADD');
  const [preview, setPreview] = useState<RosterImportResponse | null>(null);
  const [completed, setCompleted] = useState<RosterImportResponse | null>(null);

  const [checking, setChecking] = useState(false);
  const [importing, setImporting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!classroomId) return;
    let active = true;
    void listRosterApi(classroomId).then((res) => {
      if (active && res.status === 'ok') {
        setCurrentCount(res.entries.length);
      }
    });
    return () => {
      active = false;
    };
  }, [classroomId]);

  async function runDryRun(file: File, nextMode: RosterImportMode) {
    if (!classroomId) return;
    setErrorMessage(null);
    setChecking(true);

    const res = await importRosterCsvApi(classroomId, {
      file,
      mode: nextMode,
      dryRun: true,
    });
    setChecking(false);

    if (res.status === 'ok') {
      setSelectedFile(file);
      setMode(nextMode);
      setPreview(res.result);
      setStep(2);
      return;
    }

    if (res.status === 'too_large') {
      setErrorMessage(copy.errors.tooLarge);
    } else if (res.code === 'INVALID_CSV') {
      setErrorMessage(copy.errors.invalidCsv);
    } else if (res.code === 'NO_VALID_ROWS') {
      setErrorMessage(copy.errors.noValidRows);
    } else if (res.code === 'ATTENDANCE_FINALISED') {
      setErrorMessage(en.attendance.roster.errors.attendanceFinalised);
    } else {
      setErrorMessage(res.message ?? copy.errors.previewFailed);
    }
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setErrorMessage(null);

    if (!/\.csv$/i.test(file.name)) {
      setErrorMessage(`${file.name} ${copy.errors.notCsvSuffix}`);
      return;
    }
    if (file.size > MAX_CSV_BYTES) {
      setErrorMessage(copy.errors.tooLarge);
      return;
    }

    void runDryRun(file, mode);
  }

  function handleUseSample() {
    const sampleFile = new File([SAMPLE_CSV_CONTENT], 'sample-roster.csv', {
      type: 'text/csv',
    });
    void runDryRun(sampleFile, 'ADD');
  }

  function handleModeChange(nextMode: RosterImportMode) {
    if (!selectedFile || nextMode === mode) return;
    void runDryRun(selectedFile, nextMode);
  }

  async function handleConfirmImport() {
    if (!classroomId || !selectedFile || !preview) return;
    setErrorMessage(null);
    setImporting(true);

    const res = await importRosterCsvApi(classroomId, {
      file: selectedFile,
      mode,
      dryRun: false,
    });
    setImporting(false);

    if (res.status === 'ok') {
      setCompleted(res.result);
      setStep(3);
      return;
    }

    if (res.code === 'ATTENDANCE_FINALISED') {
      setErrorMessage(en.attendance.roster.errors.attendanceFinalised);
    } else if (res.code === 'NO_VALID_ROWS') {
      setErrorMessage(copy.errors.noValidRows);
    } else {
      setErrorMessage(res.message ?? copy.errors.importFailed);
    }
  }

  if (!classroomId) return null;

  const validCount = preview ? preview.added + preview.alreadyListed : 0;
  const importDisabled =
    importing ||
    checking ||
    !preview ||
    (mode === 'ADD' ? preview.added === 0 : validCount === 0);

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      <header className="flex flex-col gap-1.5">
        <Link
          className="inline-flex items-center gap-1 text-sm font-medium text-indigo hover:text-indigo-strong"
          to={`/teacher/classes/${classroomId}/roster`}
        >
          <ArrowLeft aria-hidden="true" className="h-4 w-4" />
          {copy.backToRoster}
        </Link>
        <h1 className="text-[26px] leading-[34px] font-bold text-ink">
          {copy.title}
        </h1>
        <p className="text-sm text-ink-2">
          {classroom?.title ? `${classroom.title} · ` : ''}
          {currentCount !== null
            ? `${currentCount} ${copy.onListNowSuffix}`
            : copy.subtitleFallback}
        </p>
      </header>

      <ol aria-label={copy.stepsAriaLabel} className="flex flex-wrap gap-2">
        {(
          [
            [1, copy.step1],
            [2, copy.step2],
            [3, copy.step3],
          ] as const
        ).map(([stepNum, label]) => (
          <li key={stepNum}>
            <StatusChip
              aria-current={step === stepNum ? 'step' : undefined}
              label={label}
              tone={
                step === stepNum
                  ? 'info'
                  : step > stepNum
                    ? 'success'
                    : 'neutral'
              }
            />
          </li>
        ))}
      </ol>

      {errorMessage ? (
        <div
          className="rounded-[10px] border border-danger/30 bg-danger-soft px-4 py-3 text-sm font-semibold text-danger"
          role="alert"
        >
          {errorMessage}
        </div>
      ) : null}

      {/* Step 1: Choose CSV file */}
      {step === 1 ? (
        <Card>
          <CardContent className="flex flex-col gap-4">
            <h2 className="text-[17px] leading-6 font-semibold text-ink">
              {copy.step1Heading}
            </h2>
            <p className="text-sm leading-relaxed text-ink-2">
              {copy.step1BodyPrefix}{' '}
              <span className="font-mono text-ink">name</span>{' '}
              {copy.step1BodyMiddle}{' '}
              <span className="font-mono text-ink">student_ref</span>{' '}
              {copy.step1BodySuffix}
            </p>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="roster-csv-file">{copy.fileLabel}</Label>
              <input
                accept=".csv,text/csv"
                className="block w-full max-w-md cursor-pointer rounded-[8px] border border-line bg-surface px-3 py-2.5 text-sm text-ink file:mr-3 file:rounded-[6px] file:border-0 file:bg-sand file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-ink hover:file:bg-line focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-saffron"
                disabled={checking}
                id="roster-csv-file"
                onChange={handleFileChange}
                type="file"
              />
            </div>

            {checking ? (
              <p className="text-sm text-info">{copy.checkingFile}</p>
            ) : null}

            <div className="flex flex-wrap items-center gap-3 border-t border-sand pt-3">
              <span className="text-xs text-ink-3">{copy.sampleHint}</span>
              <Button
                disabled={checking}
                onClick={handleUseSample}
                size="sm"
                type="button"
                variant="secondary"
              >
                <FileSpreadsheet aria-hidden="true" className="h-4 w-4" />
                {copy.useSampleButton}
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {/* Step 2: Check rows & choose ADD / REPLACE */}
      {step === 2 && preview && selectedFile ? (
        <Card>
          <CardContent className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[17px] leading-6 font-semibold text-ink">
                {copy.step2HeadingPrefix}{' '}
                <span className="font-mono text-sm font-medium text-ink-2">
                  {selectedFile.name}
                </span>
              </h2>
              <Button
                disabled={checking || importing}
                onClick={() => {
                  setStep(1);
                  setPreview(null);
                  setSelectedFile(null);
                  setErrorMessage(null);
                }}
                size="sm"
                type="button"
                variant="ghost"
              >
                {copy.chooseAnotherButton}
              </Button>
            </div>

            <div className="flex flex-wrap gap-2">
              <StatusChip
                label={`${preview.added} ${copy.chipNewSuffix}`}
                tone="success"
              />
              <StatusChip
                label={`${preview.alreadyListed} ${copy.chipSameSuffix}`}
                tone="neutral"
              />
              <StatusChip
                label={`${preview.invalid} ${copy.chipInvalidSuffix}`}
                tone={preview.invalid > 0 ? 'danger' : 'neutral'}
              />
            </div>

            <div className="overflow-x-auto rounded-[10px] border border-sand">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-line bg-paper text-xs font-semibold text-ink-3">
                    <th className="px-3.5 py-2.5" scope="col">
                      {copy.columns.row}
                    </th>
                    <th className="px-3.5 py-2.5" scope="col">
                      {copy.columns.name}
                    </th>
                    <th className="px-3.5 py-2.5" scope="col">
                      {copy.columns.reference}
                    </th>
                    <th className="px-3.5 py-2.5" scope="col">
                      {copy.columns.result}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map((row) => {
                    const chip =
                      row.result === 'NEW'
                        ? { tone: 'success' as const, label: copy.rowNew }
                        : row.result === 'ALREADY_LISTED'
                          ? {
                              tone: 'neutral' as const,
                              label: copy.rowAlreadyListed,
                            }
                          : {
                              tone: 'danger' as const,
                              label: row.error
                                ? formatRosterImportRowError(row.error)
                                : copy.rowErrors.invalidName,
                            };
                    return (
                      <tr
                        className="border-b border-sand last:border-b-0"
                        key={`${row.line}-${row.name}-${row.studentReference ?? ''}`}
                      >
                        <td className="px-3.5 py-2.5 font-mono text-xs text-ink-3">
                          {row.line}
                        </td>
                        <td className="px-3.5 py-2.5 text-ink">
                          {row.name || copy.emptyCell}
                        </td>
                        <td className="px-3.5 py-2.5 font-mono text-xs text-ink-2">
                          {row.studentReference ?? '—'}
                        </td>
                        <td className="px-3.5 py-2.5">
                          <StatusChip label={chip.label} tone={chip.tone} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <fieldset className="flex flex-col gap-2 border-0 p-0">
              <legend className="mb-1 text-sm font-semibold text-ink">
                {copy.modeLegend}
              </legend>
              <label className="flex cursor-pointer items-center gap-2.5 text-sm text-ink">
                <input
                  checked={mode === 'ADD'}
                  className="h-4 w-4 accent-indigo"
                  disabled={checking || importing}
                  name="roster-import-mode"
                  onChange={() => handleModeChange('ADD')}
                  type="radio"
                />
                <span>
                  {copy.modeAddLabel}
                  {currentCount !== null
                    ? ` (${currentCount} ${copy.modeAddStaySuffix})`
                    : ''}
                </span>
              </label>
              <label className="flex cursor-pointer items-center gap-2.5 text-sm text-ink">
                <input
                  checked={mode === 'REPLACE'}
                  className="h-4 w-4 accent-indigo"
                  disabled={checking || importing}
                  name="roster-import-mode"
                  onChange={() => handleModeChange('REPLACE')}
                  type="radio"
                />
                <span>{copy.modeReplaceLabel}</span>
              </label>
            </fieldset>

            {mode === 'REPLACE' ? (
              <div
                className="rounded-[10px] border border-warning/30 bg-warning-soft px-4 py-3 text-xs leading-relaxed text-ink"
                role="alert"
              >
                <strong>
                  {preview.removed} {copy.replaceWarningPrefix}
                </strong>{' '}
                {copy.replaceWarningBody}
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Button
                disabled={importDisabled}
                onClick={() => void handleConfirmImport()}
                type="button"
                variant="hero"
              >
                {importing
                  ? copy.importingButton
                  : mode === 'ADD'
                    ? `${copy.importAddPrefix} ${preview.added} ${copy.importAddSuffix}`
                    : `${copy.importReplacePrefix} (${validCount})`}
              </Button>
              <Button asChild variant="ghost">
                <Link to={`/teacher/classes/${classroomId}/roster`}>
                  {en.common.cancel}
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {/* Step 3: Completed summary */}
      {step === 3 && completed ? (
        <Card>
          <CardContent
            className="flex flex-col gap-3 rounded-[12px] bg-success-soft p-6"
            role="status"
          >
            <div className="flex items-center gap-2 text-success">
              <CheckCircle2 aria-hidden="true" className="h-5 w-5" />
              <h2 className="text-lg font-bold text-ink">{copy.doneTitle}</h2>
            </div>
            <p className="text-sm leading-relaxed text-ink">
              {mode === 'REPLACE'
                ? `${copy.doneReplacedPrefix} ${completed.removed} ${copy.doneRemovedWord}, ${completed.added} ${copy.doneAddedWord}.`
                : `${completed.added} ${copy.doneAddedWord}.`}{' '}
              {completed.invalid} {copy.doneSkippedSuffix}
            </p>
            <div className="flex flex-wrap gap-2.5 pt-1">
              <Button asChild variant="primary">
                <Link to={`/teacher/classes/${classroomId}/roster`}>
                  {copy.seeListButton}
                </Link>
              </Button>
              <Button asChild variant="secondary">
                <Link to={`/teacher/classes/${classroomId}/attendance`}>
                  {copy.goToAttendanceButton}
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
