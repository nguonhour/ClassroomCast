import type { PolicyProfileRecord } from '@classroomcast/shared';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useClassrooms } from '@/features/classroom/classroom-context';
import {
  getClassStatusDisplay,
  getSharingStatusDisplay,
} from '@/features/classroom/status-helpers';
import { en } from '@/shared/i18n/en';
import { Button, Card, CardContent, Label, StatusChip } from '@/shared/ui';
import { PolicyStatusPanel } from '../components/policy-status-panel';
import { listPolicyProfilesApi } from '../restrictions-api';

/**
 * UI10 · Teacher website restrictions dashboard (TeacherRestrictions.dc.html) —
 * T16.65 (teacher read-only profile list), T16.93, T16.94, T16.95.
 * Shows live verified enforcement/restoration status for the teacher's class
 * separately from class & sharing status, plus active profiles available to select.
 */
export function TeacherRestrictionsPage() {
  const { classrooms, loadStatus, endClassroom } = useClassrooms();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedClassId = searchParams.get('classId');

  const [profiles, setProfiles] = useState<PolicyProfileRecord[]>([]);
  const [profilesLoading, setProfilesLoading] = useState(true);

  const defaultClassroom = useMemo(() => {
    if (requestedClassId) {
      const matched = classrooms.find((c) => c.id === requestedClassId);
      if (matched) return matched;
    }
    return (
      classrooms.find((c) => c.classroomState === 'OPEN') ??
      classrooms.find((c) => c.classroomState === 'ENDING') ??
      classrooms.find((c) => c.classroomState === 'CREATED') ??
      classrooms[0] ??
      null
    );
  }, [classrooms, requestedClassId]);

  const selectedClassroom = defaultClassroom;
  const selectedScopeId = selectedClassroom?.scopeId;

  useEffect(() => {
    let active = true;
    void listPolicyProfilesApi(
      selectedScopeId ? { scopeId: selectedScopeId } : undefined,
    ).then((result) => {
      if (!active) return;
      if (result.status === 'ok') {
        setProfiles(result.profiles.filter((p) => !p.archived));
      } else {
        setProfiles([]);
      }
      setProfilesLoading(false);
    });
    return () => {
      active = false;
    };
  }, [selectedScopeId]);

  const classStatus = selectedClassroom
    ? getClassStatusDisplay(
        selectedClassroom.classroomState,
        selectedClassroom.mediaClosureUnresolved,
      )
    : null;
  const sharingStatus = selectedClassroom
    ? getSharingStatusDisplay(selectedClassroom.sharingState)
    : null;

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      <header className="flex flex-col gap-1.5">
        <p className="text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase">
          {selectedClassroom?.scopeName ??
            en.restrictions.teacherPage.eyebrowFallback}
        </p>
        <h1 className="text-[26px] leading-[34px] font-bold text-ink">
          {en.restrictions.teacherPage.title}
        </h1>
        <p className="max-w-3xl text-sm leading-relaxed text-ink-2">
          {en.restrictions.teacherPage.subtitle}
        </p>
      </header>

      {/* Class picker + separate Class / Sharing chips */}
      {loadStatus === 'loading' ? (
        <Card aria-busy="true">
          <CardContent className="flex flex-col gap-3">
            <div className="h-5 w-48 rounded bg-sand" />
            <div className="h-4 w-full rounded bg-sand" />
          </CardContent>
        </Card>
      ) : !selectedClassroom ? (
        <Card>
          <CardContent className="flex flex-col items-start gap-3">
            <h2 className="text-[17px] font-semibold text-ink">
              {en.restrictions.teacherPage.noClassesTitle}
            </h2>
            <p className="text-sm text-ink-2">
              {en.restrictions.teacherPage.noClassesBody}
            </p>
            <Button asChild variant="hero">
              <Link to="/teacher/classes/new">
                {en.restrictions.teacherPage.createClassButton}
              </Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="flex flex-col gap-4">
          {classrooms.length > 1 && (
            <div className="max-w-md">
              <Label className="mb-1.5" htmlFor="restrictions-class-select">
                {en.restrictions.teacherPage.classPickerLabel}
              </Label>
              <select
                className="min-h-[44px] w-full rounded-md border border-line bg-surface px-3 text-[15px] text-ink"
                id="restrictions-class-select"
                onChange={(event) =>
                  setSearchParams({ classId: event.target.value })
                }
                value={selectedClassroom.id}
              >
                {classrooms.map((cls) => (
                  <option key={cls.id} value={cls.id}>
                    {cls.title} · {cls.scopeName}
                  </option>
                ))}
              </select>
            </div>
          )}

          {classStatus && sharingStatus && (
            <div className="flex flex-wrap items-center gap-2">
              <StatusChip label={classStatus.label} tone={classStatus.tone} />
              <StatusChip
                label={sharingStatus.label}
                tone={sharingStatus.tone}
              />
            </div>
          )}

          <PolicyStatusPanel
            classroom={selectedClassroom}
            onRetryTeacherRestore={async () => {
              const res = await endClassroom(selectedClassroom.id);
              if (res.status === 'ok') return null;
              return (
                res.message ?? en.restrictions.statusPanel.actionFailedFallback
              );
            }}
          />
        </div>
      )}

      {/* Read-only active profiles list for teacher reference (T16.65) */}
      <section
        aria-labelledby="teacher-profiles-heading"
        className="flex flex-col gap-3"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2
            className="text-[17px] leading-6 font-semibold text-ink"
            id="teacher-profiles-heading"
          >
            {en.restrictions.teacherPage.profilesSectionTitle}
          </h2>
          <span className="text-xs text-ink-3">
            {en.restrictions.teacherPage.profilesReadOnlyNote}
          </span>
        </div>

        {profilesLoading ? (
          <Card aria-busy="true">
            <CardContent className="flex flex-col gap-2">
              <div className="h-4 w-44 rounded bg-sand" />
              <div className="h-4 w-3/4 rounded bg-sand" />
            </CardContent>
          </Card>
        ) : profiles.length === 0 ? (
          <Card>
            <CardContent>
              <p className="text-sm text-ink-2">
                {en.restrictions.teacherPage.profilesEmpty}
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
            {profiles.map((profile) => {
              const content = profile.latestVersion.content;
              const isSelected =
                selectedClassroom?.policyProfileId === profile.id;
              return (
                <Card key={profile.id}>
                  <CardContent className="flex flex-col gap-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <strong className="text-base font-bold text-ink">
                        {profile.name}{' '}
                        <span className="font-mono text-xs font-medium text-ink-3">
                          v{profile.versionNumber}
                        </span>
                      </strong>
                      {isSelected && (
                        <StatusChip
                          label={en.restrictions.teacherPage.inUseChip}
                          tone="info"
                        />
                      )}
                    </div>

                    {profile.description && (
                      <p className="text-[13px] text-ink-2">
                        {profile.description}
                      </p>
                    )}

                    <p className="text-[13px] text-ink-2">
                      {content.defaultMode === 'BLOCK_ALL'
                        ? en.restrictions.teacherPage.modeBlockSentence
                        : en.restrictions.teacherPage.modeAllowSentence}
                    </p>

                    {content.blockedDomains.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
                        <strong className="font-semibold text-ink">
                          {en.restrictions.teacherPage.blockedLabel}
                        </strong>
                        {content.blockedDomains.map((domain) => (
                          <span
                            className="rounded-pill bg-danger-soft px-2 py-0.5 font-mono text-xs font-medium text-danger"
                            key={domain}
                          >
                            {domain}
                          </span>
                        ))}
                      </div>
                    )}

                    {content.allowedDomains.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
                        <strong className="font-semibold text-ink">
                          {en.restrictions.teacherPage.allowedLabel}
                        </strong>
                        {content.allowedDomains.map((domain) => (
                          <span
                            className="rounded-pill bg-success-soft px-2 py-0.5 font-mono text-xs font-medium text-success"
                            key={domain}
                          >
                            {domain}
                          </span>
                        ))}
                      </div>
                    )}

                    {content.blockedDomains.length === 0 &&
                      content.allowedDomains.length === 0 && (
                        <p className="text-xs text-ink-3">
                          {en.restrictions.teacherPage.noSpecificDomains}
                        </p>
                      )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      <Card>
        <CardContent className="flex flex-col gap-1.5">
          <h2 className="text-[17px] leading-6 font-semibold text-ink">
            {en.restrictions.teacherPage.changeRequestTitle}
          </h2>
          <p className="text-sm leading-relaxed text-ink-2">
            {en.restrictions.teacherPage.changeRequestBody}
          </p>
        </CardContent>
      </Card>

      <Card className="px-4 py-3 text-[13px] leading-relaxed" variant="quiet">
        <strong className="font-semibold text-ink">
          {en.restrictions.teacherPage.limitsTitle}
        </strong>{' '}
        {en.restrictions.teacherPage.limitsBody}
      </Card>
    </div>
  );
}
