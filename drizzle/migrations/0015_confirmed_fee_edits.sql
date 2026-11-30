CREATE OR REPLACE FUNCTION public.guard_fee_terms() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE st students; changed boolean;
BEGIN
 SELECT * INTO st FROM students WHERE id=NEW.student_id;
 IF st.id IS NULL THEN RAISE EXCEPTION 'Student not found'; END IF;
 IF TG_OP='INSERT' THEN NEW.tenant_id:=st.tenant_id; NEW.campus_id:=st.campus_id; NEW.is_new_admission:=st.is_new_admission; NEW.officer_edited_at:=NULL; NEW.created_by:=auth.uid();
 ELSE
  IF NEW.student_id IS DISTINCT FROM OLD.student_id OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.campus_id IS DISTINCT FROM OLD.campus_id OR NEW.is_new_admission IS DISTINCT FROM OLD.is_new_admission THEN RAISE EXCEPTION 'Voucher identity cannot be changed'; END IF;
  changed := ROW(NEW.gross_amount,NEW.discount_amount,NEW.fine_amount,NEW.line_items,NEW.fee_structure_id,NEW.category,NEW.period_label,NEW.issue_date,NEW.due_date,NEW.notes,NEW.status='waived') IS DISTINCT FROM ROW(OLD.gross_amount,OLD.discount_amount,OLD.fine_amount,OLD.line_items,OLD.fee_structure_id,OLD.category,OLD.period_label,OLD.issue_date,OLD.due_date,OLD.notes,OLD.status='waived');
  NEW.officer_edited_at:=OLD.officer_edited_at;
  IF (changed OR coalesce(current_setting('educore.confirm_fee_edit',true),'')='on') AND auth.uid() IS NOT NULL AND NOT is_super_admin(auth.uid()) AND coalesce(current_setting('educore.carry_forward',true),'')<>'on' THEN
   IF OLD.officer_edited_at IS NOT NULL THEN RAISE EXCEPTION 'Fee terms are locked. Contact your Super Admin.'; END IF;
   NEW.officer_edited_at:=now();
  END IF;
 END IF;
 IF NEW.gross_amount<0 OR NEW.discount_amount<0 OR NEW.fine_amount<0 OR NEW.discount_amount>NEW.gross_amount THEN RAISE EXCEPTION 'Invalid fee amounts or scholarship'; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION public.edit_fee_challan(_id uuid,_changes jsonb) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE c fee_challans; previous text; li jsonb;
BEGIN
 SELECT * INTO c FROM fee_challans WHERE id=_id FOR UPDATE;
 IF auth.uid() IS NULL OR c.id IS NULL OR c.tenant_id IS DISTINCT FROM get_user_tenant(auth.uid()) OR NOT can_manage_fees(auth.uid(),c.campus_id) THEN RAISE EXCEPTION 'Not authorized'; END IF;
 IF NOT is_super_admin(auth.uid()) AND c.officer_edited_at IS NOT NULL THEN RAISE EXCEPTION 'Fee terms are locked. Contact your Super Admin.'; END IF;
 li:=coalesce(_changes->'line_items',c.line_items);
 IF jsonb_typeof(li)<>'array' OR EXISTS(SELECT 1 FROM jsonb_array_elements(li) l WHERE jsonb_typeof(l)<>'object' OR NOT(l ? 'label') OR coalesce((l->>'amount')::numeric,-1)<0) THEN RAISE EXCEPTION 'Invalid fee breakdown'; END IF;
 IF jsonb_array_length(li)>0 AND (SELECT sum((l->>'amount')::numeric) FROM jsonb_array_elements(li) l)<>(_changes->>'gross_amount')::numeric THEN RAISE EXCEPTION 'Fee breakdown must equal gross amount'; END IF;
 previous:=coalesce(current_setting('educore.confirm_fee_edit',true),'');PERFORM set_config('educore.confirm_fee_edit','on',true);
 UPDATE fee_challans SET period_label=coalesce(_changes->>'period_label',c.period_label),due_date=coalesce((_changes->>'due_date')::date,c.due_date),gross_amount=coalesce((_changes->>'gross_amount')::numeric,c.gross_amount),discount_amount=coalesce((_changes->>'discount_amount')::numeric,c.discount_amount),fine_amount=coalesce((_changes->>'fine_amount')::numeric,c.fine_amount),notes=CASE WHEN _changes ? 'notes' THEN _changes->>'notes' ELSE c.notes END,line_items=li WHERE id=c.id;
 PERFORM set_config('educore.confirm_fee_edit',previous,true);
 INSERT INTO audit_logs(tenant_id,campus_id,user_id,action,entity_type,entity_id,details) VALUES(c.tenant_id,c.campus_id,auth.uid(),'update','fee_challan',c.id,_changes);
END $$;
REVOKE ALL ON FUNCTION public.edit_fee_challan(uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.edit_fee_challan(uuid,jsonb) TO authenticated;
CREATE UNIQUE INDEX promotion_session_once ON public.promotion_runs(campus_id,academic_year,term) WHERE status<>'cancelled';