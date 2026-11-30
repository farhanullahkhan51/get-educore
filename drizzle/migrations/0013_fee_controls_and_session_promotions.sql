ALTER TABLE public.students ADD COLUMN is_new_admission boolean NOT NULL DEFAULT false;
ALTER TABLE public.students ALTER COLUMN is_new_admission SET DEFAULT true;
ALTER TABLE public.fee_challans ADD COLUMN officer_edited_at timestamptz, ADD COLUMN is_new_admission boolean NOT NULL DEFAULT false;
CREATE OR REPLACE FUNCTION public.assign_student_code() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE _t uuid; _next int;
BEGIN
 _t := (SELECT tenant_id FROM campuses WHERE id=NEW.campus_id);
 NEW.student_code := trim(coalesce(NEW.student_code,''));
 IF TG_OP='INSERT' AND NEW.student_code='' THEN
  PERFORM pg_advisory_xact_lock(hashtext('student_codes'));
  SELECT n INTO _next FROM generate_series(1,99999) n WHERE NOT EXISTS (SELECT 1 FROM students WHERE student_code=lpad(n::text,5,'0')) ORDER BY n LIMIT 1;
  IF _next IS NULL THEN RAISE EXCEPTION 'No five-digit student IDs remain'; END IF;
  NEW.student_code := lpad(_next::text,5,'0');
 END IF;
 IF NEW.student_code !~ '^\d{5}$' AND (TG_OP='INSERT' OR NEW.student_code IS DISTINCT FROM OLD.student_code) THEN RAISE EXCEPTION 'Student ID must be exactly five digits'; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION public.can_manage_fees(_user_id uuid,_campus_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT is_super_admin(_user_id) OR (get_user_campus(_user_id)=_campus_id AND (has_role(_user_id,'campus_admin') OR has_role(_user_id,'finance_officer') OR has_role(_user_id,'admissions_officer')));
$$;
CREATE OR REPLACE FUNCTION public.guard_fee_terms() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE st students; changed boolean;
BEGIN
 SELECT * INTO st FROM students WHERE id=NEW.student_id;
 IF st.id IS NULL THEN RAISE EXCEPTION 'Student not found'; END IF;
 IF TG_OP='INSERT' THEN
  NEW.tenant_id:=st.tenant_id; NEW.campus_id:=st.campus_id; NEW.is_new_admission:=st.is_new_admission; NEW.officer_edited_at:=NULL; NEW.created_by:=auth.uid();
 ELSE
  IF NEW.student_id IS DISTINCT FROM OLD.student_id OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.campus_id IS DISTINCT FROM OLD.campus_id OR NEW.is_new_admission IS DISTINCT FROM OLD.is_new_admission THEN RAISE EXCEPTION 'Voucher identity cannot be changed'; END IF;
  changed := ROW(NEW.gross_amount,NEW.discount_amount,NEW.fine_amount,NEW.line_items,NEW.fee_structure_id,NEW.category,NEW.period_label,NEW.issue_date,NEW.due_date,NEW.notes) IS DISTINCT FROM ROW(OLD.gross_amount,OLD.discount_amount,OLD.fine_amount,OLD.line_items,OLD.fee_structure_id,OLD.category,OLD.period_label,OLD.issue_date,OLD.due_date,OLD.notes);
  NEW.officer_edited_at:=OLD.officer_edited_at;
  IF changed AND auth.uid() IS NOT NULL AND NOT is_super_admin(auth.uid()) THEN
   IF OLD.officer_edited_at IS NOT NULL THEN RAISE EXCEPTION 'Fee terms are locked. Contact your Super Admin.'; END IF;
   NEW.officer_edited_at:=now();
  END IF;
 END IF;
 IF NEW.gross_amount<0 OR NEW.discount_amount<0 OR NEW.fine_amount<0 OR NEW.discount_amount>NEW.gross_amount THEN RAISE EXCEPTION 'Invalid fee amounts or scholarship'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER a_guard_fee_terms BEFORE INSERT OR UPDATE ON public.fee_challans FOR EACH ROW EXECUTE FUNCTION public.guard_fee_terms();
CREATE OR REPLACE FUNCTION public.generate_itemized_challans(_campus uuid,_classes uuid[],_structures uuid[],_period text,_due date,_carry boolean DEFAULT true) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE st students; fs fee_structures; items jsonb; amt numeric; total numeric; disc numeric; sch scholarships; cid uuid; count_created int:=0; billing_period text;
BEGIN
 IF auth.uid() IS NULL OR get_user_tenant(auth.uid()) IS DISTINCT FROM (SELECT tenant_id FROM campuses WHERE id=_campus) OR NOT can_manage_fees(auth.uid(),_campus) THEN RAISE EXCEPTION 'Not authorized'; END IF;
 IF _period !~ '^\d{4}-(0[1-9]|1[0-2])$' OR _due IS NULL OR coalesce(cardinality(_structures),0)=0 THEN RAISE EXCEPTION 'Select fee structures, billing month and due date'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(_structures) x WHERE NOT EXISTS(SELECT 1 FROM fee_structures f WHERE f.id=x AND f.campus_id=_campus AND f.active)) OR EXISTS(SELECT 1 FROM unnest(_classes) x WHERE NOT EXISTS(SELECT 1 FROM classes c WHERE c.id=x AND c.campus_id=_campus)) THEN RAISE EXCEPTION 'Invalid grade or structure'; END IF;
 PERFORM pg_advisory_xact_lock(hashtext('fees:'||_campus::text));
 FOR st IN SELECT * FROM students WHERE campus_id=_campus AND status='active' AND (coalesce(cardinality(_classes),0)=0 OR class_id=ANY(_classes)) ORDER BY student_code FOR UPDATE LOOP
  items:='[]'::jsonb; total:=0;
  FOR fs IN SELECT * FROM fee_structures WHERE id=ANY(_structures) AND (class_id IS NULL OR class_id=st.class_id) AND (program_id IS NULL OR program_id=st.program_id) ORDER BY name LOOP
   IF fs.frequency='one_time' AND NOT st.is_new_admission THEN CONTINUE; END IF;
   billing_period:=CASE WHEN fs.frequency='one_time' THEN 'admission' WHEN fs.frequency='annual' THEN coalesce(fs.academic_year,substring(_period,1,4)) ELSE _period END;
   IF EXISTS(SELECT 1 FROM fee_challans c WHERE c.student_id=st.id AND ((c.fee_structure_id=fs.id AND (fs.frequency='one_time' OR (fs.frequency='annual' AND left(c.period_label,4)=left(_period,4)) OR c.period_label=_period)) OR EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(c.line_items,'[]'::jsonb)) l WHERE l->>'structure_id'=fs.id::text AND l->>'billing_period'=billing_period))) THEN CONTINUE; END IF;
   amt:=CASE WHEN fs.category='tuition' AND fs.frequency='monthly' THEN coalesce(st.monthly_fee,fs.amount) ELSE fs.amount END;
   items:=items||jsonb_build_array(jsonb_build_object('label',fs.name,'amount',amt,'structure_id',fs.id,'frequency',fs.frequency,'billing_period',billing_period)); total:=total+amt;
  END LOOP;
  IF jsonb_array_length(items)=0 THEN CONTINUE; END IF;
  SELECT * INTO sch FROM scholarships WHERE student_id=st.id AND status='active' AND (starts_on IS NULL OR starts_on<=CURRENT_DATE) AND (ends_on IS NULL OR ends_on>=CURRENT_DATE) ORDER BY created_at LIMIT 1;
  disc:=CASE WHEN sch.id IS NULL THEN 0 WHEN sch.scholarship_type='percentage' THEN round(total*sch.value/100,2) ELSE sch.value END;
  INSERT INTO fee_challans(tenant_id,campus_id,student_id,challan_no,category,period_label,issue_date,due_date,gross_amount,discount_amount,line_items,scholarship_id) VALUES(st.tenant_id,_campus,st.id,'F-'||replace(gen_random_uuid()::text,'-',''),'other',_period,CURRENT_DATE,_due,total,least(total,greatest(0,disc)),items,sch.id) RETURNING id INTO cid;
  IF _carry THEN PERFORM carry_forward_balances(ARRAY[cid]); END IF;
  UPDATE students SET is_new_admission=false WHERE id=st.id;
  count_created:=count_created+1;
 END LOOP;
 RETURN count_created;
END $$;
REVOKE ALL ON FUNCTION public.generate_itemized_challans(uuid,uuid[],uuid[],text,date,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.generate_itemized_challans(uuid,uuid[],uuid[],text,date,boolean) TO authenticated;
CREATE TABLE public.promotion_policies(tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id), min_percent numeric NOT NULL CHECK(min_percent BETWEEN 0 AND 100), require_fee_clearance boolean NOT NULL DEFAULT true);
GRANT SELECT,INSERT,UPDATE ON public.promotion_policies TO authenticated;
GRANT ALL ON public.promotion_policies TO service_role;
ALTER TABLE public.promotion_policies ENABLE ROW LEVEL SECURITY;
CREATE POLICY promotion_policy_admin ON public.promotion_policies FOR ALL TO authenticated USING(tenant_id=get_user_tenant(auth.uid()) AND is_super_admin(auth.uid())) WITH CHECK(tenant_id=get_user_tenant(auth.uid()) AND is_super_admin(auth.uid()));
CREATE TABLE public.promotion_runs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid NOT NULL REFERENCES public.tenants(id),campus_id uuid NOT NULL REFERENCES public.campuses(id),session_date date NOT NULL,academic_year text NOT NULL,term text NOT NULL,mappings jsonb NOT NULL,min_percent numeric NOT NULL,require_fee_clearance boolean NOT NULL,status text NOT NULL DEFAULT 'scheduled' CHECK(status IN('scheduled','completed','cancelled')),created_by uuid,created_at timestamptz NOT NULL DEFAULT now());
GRANT SELECT ON public.promotion_runs TO authenticated;
GRANT ALL ON public.promotion_runs TO service_role;
ALTER TABLE public.promotion_runs ENABLE ROW LEVEL SECURITY;
CREATE POLICY promotion_runs_read ON public.promotion_runs FOR SELECT TO authenticated USING(tenant_id=get_user_tenant(auth.uid()) AND is_super_admin(auth.uid()));
CREATE TABLE public.promotion_history(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid NOT NULL REFERENCES public.tenants(id),student_id uuid NOT NULL REFERENCES public.students(id),run_id uuid REFERENCES public.promotion_runs(id),from_section uuid,to_section uuid,outcome text NOT NULL,reason text,created_by uuid,created_at timestamptz NOT NULL DEFAULT now());
GRANT SELECT ON public.promotion_history TO authenticated;
GRANT ALL ON public.promotion_history TO service_role;
ALTER TABLE public.promotion_history ENABLE ROW LEVEL SECURITY;
CREATE POLICY promotion_history_read ON public.promotion_history FOR SELECT TO authenticated USING(tenant_id=get_user_tenant(auth.uid()) AND is_super_admin(auth.uid()));
CREATE OR REPLACE FUNCTION public.schedule_promotion(_campus uuid,_date date,_year text,_term text,_mappings jsonb,_percent numeric,_fee boolean) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE tid uuid; mid jsonb; rid uuid;
BEGIN
 tid:=get_user_tenant(auth.uid());
 IF auth.uid() IS NULL OR NOT is_super_admin(auth.uid()) OR tid IS DISTINCT FROM (SELECT tenant_id FROM campuses WHERE id=_campus) THEN RAISE EXCEPTION 'Not authorized'; END IF;
 IF _date<CURRENT_DATE OR _percent NOT BETWEEN 0 AND 100 OR length(trim(_year))=0 OR length(trim(_term))=0 OR jsonb_array_length(_mappings)=0 THEN RAISE EXCEPTION 'Complete the session criteria and grade mapping'; END IF;
 FOR mid IN SELECT * FROM jsonb_array_elements(_mappings) LOOP
  IF NOT EXISTS(SELECT 1 FROM classes c JOIN sections s ON s.id=(mid->>'to_section')::uuid JOIN classes target ON target.id=s.class_id WHERE c.id=(mid->>'from_class')::uuid AND c.campus_id=_campus AND s.campus_id=_campus AND c.tenant_id=tid AND target.tenant_id=tid AND c.academic_system=target.academic_system AND c.id<>target.id) THEN RAISE EXCEPTION 'Map each grade to a different grade in the same campus and academic system'; END IF;
 END LOOP;
 IF (SELECT count(*) FROM jsonb_array_elements(_mappings))<>(SELECT count(DISTINCT x->>'from_class') FROM jsonb_array_elements(_mappings) x) THEN RAISE EXCEPTION 'Each grade can only have one destination'; END IF;
 INSERT INTO promotion_policies VALUES(tid,_percent,_fee) ON CONFLICT(tenant_id) DO UPDATE SET min_percent=excluded.min_percent,require_fee_clearance=excluded.require_fee_clearance;
 INSERT INTO promotion_runs(tenant_id,campus_id,session_date,academic_year,term,mappings,min_percent,require_fee_clearance,created_by) VALUES(tid,_campus,_date,_year,_term,_mappings,_percent,_fee,auth.uid()) RETURNING id INTO rid;
 RETURN rid;
END $$;
CREATE OR REPLACE FUNCTION public.execute_promotion_internal(_run uuid) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r promotion_runs; st students; m jsonb; dest sections; k classes; score numeric; balance numeric; reason text; promoted int:=0;
BEGIN
 SELECT * INTO r FROM promotion_runs WHERE id=_run FOR UPDATE;
 IF r.id IS NULL OR r.status<>'scheduled' OR r.session_date>(now() AT TIME ZONE 'Asia/Karachi')::date OR NOT tenant_is_writable(r.tenant_id) THEN RETURN 0; END IF;
 FOR st IN SELECT * FROM students WHERE campus_id=r.campus_id AND tenant_id=r.tenant_id AND status='active' AND class_id IN(SELECT (x->>'from_class')::uuid FROM jsonb_array_elements(r.mappings) x) ORDER BY student_code FOR UPDATE LOOP
  SELECT x INTO m FROM jsonb_array_elements(r.mappings) x WHERE x->>'from_class'=st.class_id::text;
  SELECT * INTO dest FROM sections WHERE id=(m->>'to_section')::uuid;
  SELECT * INTO k FROM classes WHERE id=dest.class_id;
  SELECT overall_percent INTO score FROM report_cards WHERE student_id=st.id AND academic_year=r.academic_year AND term=r.term AND status IN('published','locked') ORDER BY published_at DESC NULLS LAST LIMIT 1;
  SELECT coalesce(sum(greatest(0,gross_amount-discount_amount+fine_amount-paid_amount)),0) INTO balance FROM fee_challans WHERE student_id=st.id AND merged_into IS NULL AND status<>'waived';
  reason:=CASE WHEN score IS NULL THEN 'Missing published result' WHEN score<r.min_percent THEN 'Academic hold' WHEN r.require_fee_clearance AND balance>0 THEN 'Fee clearance hold' ELSE NULL END;
  IF reason IS NULL THEN
   BEGIN
    UPDATE students SET class_id=k.id,section_id=dest.id,grade=k.name,program_id=k.program_id,is_new_admission=false WHERE id=st.id;
    promoted:=promoted+1;
   EXCEPTION WHEN check_violation THEN reason:='Destination section full'; END;
  END IF;
  INSERT INTO promotion_history(tenant_id,student_id,run_id,from_section,to_section,outcome,reason,created_by) VALUES(r.tenant_id,st.id,r.id,st.section_id,CASE WHEN reason IS NULL THEN dest.id ELSE st.section_id END,CASE WHEN reason IS NULL THEN 'promoted' ELSE 'held' END,reason,r.created_by);
 END LOOP;
 UPDATE promotion_runs SET status='completed' WHERE id=r.id;
 RETURN promoted;
END $$;
REVOKE ALL ON FUNCTION public.execute_promotion_internal(uuid) FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.run_promotion(_run uuid) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF auth.uid() IS NULL OR NOT is_super_admin(auth.uid()) OR NOT EXISTS(SELECT 1 FROM promotion_runs WHERE id=_run AND tenant_id=get_user_tenant(auth.uid())) THEN RAISE EXCEPTION 'Not authorized'; END IF;
 RETURN execute_promotion_internal(_run);
END $$;
CREATE OR REPLACE FUNCTION public.cancel_promotion(_run uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ BEGIN
 IF auth.uid() IS NULL OR NOT is_super_admin(auth.uid()) THEN RAISE EXCEPTION 'Not authorized'; END IF;
 UPDATE promotion_runs SET status='cancelled' WHERE id=_run AND tenant_id=get_user_tenant(auth.uid()) AND status='scheduled';
END $$;
CREATE OR REPLACE FUNCTION public.move_student_grade(_student uuid,_section uuid,_reason text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE st students; dest sections; k classes;
BEGIN
 SELECT * INTO st FROM students WHERE id=_student FOR UPDATE;
 IF auth.uid() IS NULL OR NOT is_super_admin(auth.uid()) OR st.tenant_id IS DISTINCT FROM get_user_tenant(auth.uid()) THEN RAISE EXCEPTION 'Not authorized'; END IF;
 SELECT * INTO dest FROM sections WHERE id=_section AND tenant_id=st.tenant_id AND campus_id=st.campus_id;
 SELECT * INTO k FROM classes WHERE id=dest.class_id;
 IF dest.id IS NULL OR k.academic_system NOT IN(st.academic_system,'both') OR length(trim(_reason))=0 THEN RAISE EXCEPTION 'Choose a compatible section and enter a reason'; END IF;
 UPDATE students SET class_id=k.id,section_id=dest.id,grade=k.name,program_id=k.program_id WHERE id=st.id;
 INSERT INTO promotion_history(tenant_id,student_id,from_section,to_section,outcome,reason,created_by) VALUES(st.tenant_id,st.id,st.section_id,dest.id,'manual',_reason,auth.uid());
END $$;
REVOKE ALL ON FUNCTION public.schedule_promotion(uuid,date,text,text,jsonb,numeric,boolean), public.run_promotion(uuid),public.cancel_promotion(uuid),public.move_student_grade(uuid,uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.schedule_promotion(uuid,date,text,text,jsonb,numeric,boolean), public.run_promotion(uuid),public.cancel_promotion(uuid),public.move_student_grade(uuid,uuid,text) TO authenticated;
CREATE EXTENSION IF NOT EXISTS pg_cron;
SELECT cron.schedule('educore-session-promotions','0 19 * * *',$cron$SELECT public.execute_promotion_internal(id) FROM public.promotion_runs WHERE status='scheduled' AND session_date<=(now() AT TIME ZONE 'Asia/Karachi')::date;$cron$);