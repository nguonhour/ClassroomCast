ALTER TABLE audit_events ADD COLUMN correction_details jsonb,
  ADD CONSTRAINT audit_event_correction_details_ck CHECK (
    correction_details IS NULL OR (
      action IN ('CORRECT_ATTENDANCE', 'UNDO_ATTENDANCE_CORRECTION')
      AND jsonb_typeof(correction_details) = 'object'
      AND correction_details ?& ARRAY['rosterEntryId', 'oldStatus', 'newStatus', 'reason']
      AND correction_details - ARRAY['rosterEntryId', 'oldStatus', 'newStatus', 'reason'] = '{}'::jsonb
      AND (correction_details->>'rosterEntryId')::uuid IS NOT NULL
      AND correction_details->'oldStatus' IN ('"PENDING"', '"PRESENT"', '"LATE"', '"ABSENT"')
      AND correction_details->'newStatus' IN ('"PENDING"', '"PRESENT"', '"LATE"', '"ABSENT"')
      AND jsonb_typeof(correction_details->'reason') = 'string'
      AND length(trim(correction_details->>'reason')) BETWEEN 1 AND 500
    )
  );
