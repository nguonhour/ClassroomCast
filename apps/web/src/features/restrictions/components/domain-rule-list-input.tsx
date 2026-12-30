import type { PolicyRuleValidationIssue } from '@classroomcast/shared';
import { X } from 'lucide-react';
import { useState, type KeyboardEvent } from 'react';
import { en } from '@/shared/i18n/en';
import { cn } from '@/shared/lib/utils';
import { Button, Card, CardContent, Input, Label } from '@/shared/ui';
import {
  indexValidationIssuesByRule,
  validateRuleAddition,
  type RuleField,
} from '../policy-rule-validation';

export interface DomainRuleListInputProps {
  idPrefix: string;
  field: RuleField;
  heading: string;
  headingHint?: string;
  inputLabel: string;
  placeholder: string;
  emptyText: string;
  tone: 'danger' | 'success';
  domains: readonly string[];
  otherDomains: readonly string[];
  serverIssues?: readonly PolicyRuleValidationIssue[];
  readOnly?: boolean;
  onAdd: (normalizedDomain: string) => void;
  onRemove: (domain: string) => void;
}

/**
 * Reusable blocked-domain (T16.67) and allowed-exception (T16.68) rule editor
 * with inline syntax, protected-local-path, and conflict feedback (T16.69).
 */
export function DomainRuleListInput({
  idPrefix,
  field,
  heading,
  headingHint,
  inputLabel,
  placeholder,
  emptyText,
  tone,
  domains,
  otherDomains,
  serverIssues = [],
  readOnly = false,
  onAdd,
  onRemove,
}: DomainRuleListInputProps) {
  const [draft, setDraft] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);

  const { byDomain, general } = indexValidationIssuesByRule(
    serverIssues,
    field,
  );

  const inputId = `${idPrefix}-input`;
  const errorId = `${idPrefix}-error`;
  const headingId = `${idPrefix}-heading`;

  function handleAdd() {
    if (readOnly) return;
    const outcome = validateRuleAddition({
      field,
      rawValue: draft,
      blockedDomains: field === 'blockedDomains' ? domains : otherDomains,
      allowedDomains: field === 'allowedDomains' ? domains : otherDomains,
    });
    if (!outcome.ok) {
      setInputError(outcome.message);
      return;
    }
    setInputError(null);
    setDraft('');
    onAdd(outcome.domain);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') {
      event.preventDefault();
      handleAdd();
    }
  }

  const chipClasses =
    tone === 'danger'
      ? 'bg-danger-soft text-danger border-danger-line'
      : 'bg-success-soft text-success border-success-line';

  return (
    <Card aria-labelledby={headingId}>
      <CardContent className="flex flex-col gap-3.5">
        <h2
          className="text-[17px] leading-6 font-semibold text-ink"
          id={headingId}
        >
          {heading}{' '}
          {headingHint && (
            <span className="text-[13px] font-normal text-ink-3">
              {headingHint}
            </span>
          )}
        </h2>

        {domains.length === 0 ? (
          <p className="text-sm text-ink-3">{emptyText}</p>
        ) : (
          <ul aria-label={heading} className="flex flex-wrap gap-2" role="list">
            {domains.map((domain) => {
              const ruleError = byDomain[domain];
              return (
                <li className="flex flex-col gap-1" key={domain}>
                  <span
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-pill border py-1 pr-1.5 pl-3 font-mono text-[13px] font-medium',
                      chipClasses,
                      ruleError && 'ring-2 ring-danger',
                    )}
                  >
                    <span>{domain}</span>
                    {!readOnly && (
                      <button
                        aria-label={`${en.restrictions.editor.removeSiteAriaPrefix} ${domain}`}
                        className="inline-flex size-7 items-center justify-center rounded-pill text-current hover:bg-surface/60"
                        onClick={() => onRemove(domain)}
                        type="button"
                      >
                        <X
                          aria-hidden="true"
                          className="size-3.5"
                          strokeWidth={2.2}
                        />
                      </button>
                    )}
                  </span>
                  {ruleError && (
                    <p
                      className="max-w-xs text-xs font-semibold text-danger"
                      role="alert"
                    >
                      {ruleError}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {general.length > 0 && (
          <div className="flex flex-col gap-1" role="alert">
            {general.map((msg) => (
              <p className="text-[13px] font-semibold text-danger" key={msg}>
                {msg}
              </p>
            ))}
          </div>
        )}

        {!readOnly && (
          <div className="flex flex-wrap items-start gap-2.5 pt-1">
            <div className="min-w-[220px] flex-1">
              <Label className="mb-1.5" htmlFor={inputId}>
                {inputLabel}
              </Label>
              <Input
                aria-describedby={inputError ? errorId : undefined}
                aria-invalid={Boolean(inputError)}
                className="font-mono"
                id={inputId}
                onChange={(event) => {
                  setDraft(event.target.value);
                  if (inputError) setInputError(null);
                }}
                onKeyDown={handleKeyDown}
                placeholder={placeholder}
                value={draft}
              />
              {inputError && (
                <p
                  className="mt-1.5 text-[13px] font-semibold text-danger"
                  id={errorId}
                  role="alert"
                >
                  {inputError}
                </p>
              )}
            </div>
            <Button
              className="mt-[26px]"
              onClick={handleAdd}
              type="button"
              variant="secondary"
            >
              {en.restrictions.editor.addSiteButton}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
