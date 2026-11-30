ALTER TABLE public.students ALTER COLUMN is_new_admission SET DEFAULT false;
ALTER TABLE public.students ADD COLUMN fee_edited_at timestamptz;
CREATE OR REPLACE FUNCTION public.student_fee_and_scope() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE tid uuid; sec sections; k classes;
BEGIN
 SELECT tenant_id INTO tid FROM campuses WHERE id=NEW.campus_id;
 IF tid IS NULL THEN RAISE EXCEPTION 'Choose a valid campus'; END IF;
 NEW.tenant_id:=tid;
 IF NEW.class_id IS NOT NULL THEN
  SELECT * INTO k FROM classes WHERE id=NEW.class_id AND campus_id=NEW.campus_id AND tenant_id=tid;
  IF k.id IS NULL THEN RAISE EXCEPTION 'Grade does not belong to this campus'; END IF;
  NEW.grade:=k.name;
 END IF;
 IF NEW.section_id IS NOT NULL THEN
  SELECT * INTO sec FROM sections WHERE id=NEW.section_id AND class_id=NEW.class_id AND campus_id=NEW.campus_id AND tenant_id=tid;
  IF sec.id IS NULL THEN RAISE EXCEPTION 'Section does not belong to the selected grade'; END IF;
 END IF;
 IF NEW.monthly_fee<0 THEN RAISE EXCEPTION 'Monthly fee cannot be negative'; END IF;
 IF TG_OP='INSERT' THEN NEW.fee_edited_at:=NULL;
 ELSE
  NEW.fee_edited_at:=OLD.fee_edited_at;
  IF NEW.monthly_fee IS DISTINCT FROM OLD.monthly_fee AND auth.uid() IS NOT NULL AND NOT is_super_admin(auth.uid()) THEN
   IF OLD.fee_edited_at IS NOT NULL THEN RAISE EXCEPTION 'Student fee is locked. Contact your Super Admin.'; END IF;
   NEW.fee_edited_at:=now();
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER a0_student_fee_and_scope BEFORE INSERT OR UPDATE ON public.students FOR EACH ROW EXECUTE FUNCTION public.student_fee_and_scope();
CREATE OR REPLACE FUNCTION public.guard_fee_terms() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE st students; changed boolean;
BEGIN
 SELECT * INTO st FROM students WHERE id=NEW.student_id;
 IF st.id IS NULL THEN RAISE EXCEPTION 'Student not found'; END IF;
 IF TG_OP='INSERT' THEN
  NEW.tenant_id:=st.tenant_id; NEW.campus_id:=st.campus_id; NEW.is_new_admission:=st.is_new_admission; NEW.officer_edited_at:=NULL; NEW.created_by:=auth.uid();
 ELSE
  IF NEW.student_id IS DISTINCT FROM OLD.student_id OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.campus_id IS DISTINCT FROM OLD.campus_id OR NEW.is_new_admission IS DISTINCT FROM OLD.is_new_admission THEN RAISE EXCEPTION 'Voucher identity cannot be changed'; END IF;
  changed := ROW(NEW.gross_amount,NEW.discount_amount,NEW.fine_amount,NEW.line_items,NEW.fee_structure_id,NEW.category,NEW.period_label,NEW.issue_date,NEW.due_date,NEW.notes,NEW.status='waived') IS DISTINCT FROM ROW(OLD.gross_amount,OLD.discount_amount,OLD.fine_amount,OLD.line_items,OLD.fee_structure_id,OLD.category,OLD.period_label,OLD.issue_date,OLD.due_date,OLD.notes,OLD.status='waived');
  NEW.officer_edited_at:=OLD.officer_edited_at;
  IF changed AND auth.uid() IS NOT NULL AND NOT is_super_admin(auth.uid()) AND coalesce(current_setting('educore.carry_forward',true),'')<>'on' THEN
   IF OLD.officer_edited_at IS NOT NULL THEN RAISE EXCEPTION 'Fee terms are locked. Contact your Super Admin.'; END IF;
   NEW.officer_edited_at:=now();
  END IF;
 END IF;
 IF NEW.gross_amount<0 OR NEW.discount_amount<0 OR NEW.fine_amount<0 OR NEW.discount_amount>NEW.gross_amount THEN RAISE EXCEPTION 'Invalid fee amounts or scholarship'; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION public.roll_challans_into(_target uuid,_ids uuid[]) RETURNS numeric LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE _t fee_challans; _c fee_challans; _total numeric:=0; _lines jsonb:='[]'; _bal numeric; previous text;
BEGIN
 SELECT * INTO _t FROM fee_challans WHERE id=_target FOR UPDATE;
 IF auth.uid() IS NULL OR _t.id IS NULL OR _t.tenant_id IS DISTINCT FROM get_user_tenant(auth.uid()) OR NOT can_manage_fees(auth.uid(),_t.campus_id) THEN RAISE EXCEPTION 'Not authorized'; END IF;
 previous:=coalesce(current_setting('educore.carry_forward',true),''); PERFORM set_config('educore.carry_forward','on',true);
 FOR _c IN SELECT * FROM fee_challans WHERE id=ANY(_ids) AND id<>_target AND student_id=_t.student_id AND merged_into IS NULL AND status IN('unpaid','partial','overdue') ORDER BY due_date FOR UPDATE LOOP
  _bal:=greatest(_c.gross_amount-_c.discount_amount+_c.fine_amount-_c.paid_amount,0);
  IF _bal<=0 THEN CONTINUE; END IF;
  _total:=_total+_bal;
  _lines:=_lines||jsonb_build_array(jsonb_build_object('label','Arrears '||coalesce(_c.period_label,_c.challan_no),'amount',_bal,'ref',_c.challan_no));
  UPDATE fee_challans SET merged_into=_target,status='waived',gross_amount=greatest(_c.gross_amount-_bal,0),discount_amount=0,fine_amount=0,notes=trim(coalesce(notes,'')||' Balance moved to '||_t.challan_no) WHERE id=_c.id;
 END LOOP;
 IF _total>0 THEN UPDATE fee_challans SET gross_amount=gross_amount+_total,line_items=coalesce(line_items,'[]')||_lines WHERE id=_target; END IF;
 PERFORM set_config('educore.carry_forward',previous,true);
 RETURN _total;
END $$;
CREATE OR REPLACE FUNCTION public.generate_itemized_challans(_campus uuid,_classes uuid[],_structures uuid[],_period text,_due date,_carry boolean DEFAULT true) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE st students; fs fee_structures; items jsonb; amt numeric; total numeric; disc numeric; sch scholarships; cid uuid; count_created int:=0; billing_period text;
BEGIN
 IF auth.uid() IS NULL OR get_user_tenant(auth.uid()) IS DISTINCT FROM (SELECT tenant_id FROM campuses WHERE id=_campus) OR NOT can_manage_fees(auth.uid(),_campus) THEN RAISE EXCEPTION 'Not authorized'; END IF;
 IF _period !~ '^\d{4}-(0[1-9]|1[0-2])$' OR _due IS NULL OR coalesce(cardinality(_structures),0)=0 THEN RAISE EXCEPTION 'Select fee structures, billing month and due date'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(_structures) x WHERE NOT EXISTS(SELECT 1 FROM fee_structures f WHERE f.id=x AND f.campus_id=_campus AND f.active)) OR EXISTS(SELECT 1 FROM unnest(_classes) x WHERE NOT EXISTS(SELECT 1 FROM classes c WHERE c.id=x AND c.campus_id=_campus)) THEN RAISE EXCEPTION 'Invalid grade or structure'; END IF;
 PERFORM pg_advisory_xact_lock(hashtext('fees:'||_campus::text));
 FOR st IN SELECT * FROM students WHERE campus_id=_campus AND status='active' AND (coalesce(cardinality(_classes),0)=0 OR class_id=ANY(_classes)) ORDER BY student_code FOR UPDATE LOOP
  items:='[]'::jsonb; total:=0;
  FOR fs IN SELECT * FROM fee_structures WHERE campus_id=_campus AND tenant_id=st.tenant_id AND active AND (id=ANY(_structures) OR (st.is_new_admission AND frequency IN('one_time','annual','monthly'))) AND (class_id IS NULL OR class_id=st.class_id) AND (program_id IS NULL OR program_id=st.program_id) ORDER BY name LOOP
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
CREATE OR REPLACE FUNCTION public.convert_inquiry_student(_inquiry uuid,_campus uuid,_class uuid,_section uuid,_code text,_system public.academic_system) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE i inquiries; k classes; s sections; st students;
BEGIN
 SELECT * INTO i FROM inquiries WHERE id=_inquiry FOR UPDATE;
 IF auth.uid() IS NULL OR i.tenant_id IS DISTINCT FROM get_user_tenant(auth.uid()) OR NOT(is_super_admin(auth.uid()) OR ((has_role(auth.uid(),'campus_admin') OR has_role(auth.uid(),'admissions_officer')) AND _campus=get_user_campus(auth.uid()))) THEN RAISE EXCEPTION 'Not authorized'; END IF;
 IF i.id IS NULL OR i.converted_student_id IS NOT NULL THEN RAISE EXCEPTION 'Inquiry is already converted or unavailable'; END IF;
 SELECT * INTO k FROM classes WHERE id=_class AND campus_id=_campus AND tenant_id=i.tenant_id AND academic_system IN(_system,'both');
 SELECT * INTO s FROM sections WHERE id=_section AND class_id=k.id;
 IF k.id IS NULL OR s.id IS NULL THEN RAISE EXCEPTION 'Choose a grade and its available section'; END IF;
 INSERT INTO students(tenant_id,campus_id,student_code,first_name,last_name,date_of_birth,gender,guardian_name,guardian_phone,address,program_id,class_id,section_id,grade,academic_system,status,is_new_admission,monthly_fee)
 VALUES(i.tenant_id,_campus,coalesce(_code,''),split_part(trim(i.student_name),' ',1),coalesce(nullif(trim(substring(trim(i.student_name) from position(' ' in trim(i.student_name))+1)),''),split_part(trim(i.student_name),' ',1)),i.student_dob,i.student_gender,i.guardian_name,i.guardian_phone,i.address,k.program_id,k.id,s.id,k.name,_system,'active',true,nullif(i.fee_plan->>'tuition','')::numeric) RETURNING * INTO st;
 UPDATE inquiries SET status='converted',converted_student_id=st.id,converted_at=now() WHERE id=i.id;
 RETURN jsonb_build_object('id',st.id,'student_code',st.student_code);
END $$;
REVOKE ALL ON FUNCTION public.convert_inquiry_student(uuid,uuid,uuid,uuid,text,public.academic_system) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.convert_inquiry_student(uuid,uuid,uuid,uuid,text,public.academic_system) TO authenticated;