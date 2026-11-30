DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'assessment_scores','assessments','attendance_records','audit_logs','bank_accounts','bank_transactions',
    'board_exam_entries','board_registrations','board_results','cambridge_registrations','cambridge_results',
    'cambridge_subject_entries','campuses','certificates','classes','course_assignments','courses','expenses',
    'fee_challans','fee_ledger','fee_structures','grading_scales','homework_entries','inquiries','programs',
    'promotion_history','promotion_policies','promotion_runs','report_cards','scholarships','section_seats',
    'sections','staff','staff_attendance','staff_leaves','staff_payroll','students','timetable_entries',
    'timetable_periods','track_switches','ai_threads'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN tenant_id SET DEFAULT public.get_user_tenant(auth.uid())', t);
  END LOOP;
END $$;