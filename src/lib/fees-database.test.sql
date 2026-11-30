-- Run with the managed database connection. All fixtures and role changes roll back.
BEGIN;
DO $$
DECLARE uid uuid; tid uuid; cp uuid; g1 uuid:=gen_random_uuid();g2 uuid:=gen_random_uuid();g3 uuid:=gen_random_uuid();s1 uuid:=gen_random_uuid();s2 uuid:=gen_random_uuid();s3 uuid:=gen_random_uuid();st1 uuid;st2 uuid;st3 uuid;st4 uuid;f1 uuid:=gen_random_uuid();f2 uuid:=gen_random_uuid();f3 uuid:=gen_random_uuid();c1 uuid;rid uuid;got int;blocked boolean;expected text;inq uuid:=gen_random_uuid();code text;
BEGIN
 SELECT p.id,p.tenant_id,c.id INTO uid,tid,cp FROM profiles p JOIN campuses c ON c.tenant_id=p.tenant_id WHERE EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=p.id AND r.role='super_admin') AND tenant_is_writable(p.tenant_id) LIMIT 1;
 IF uid IS NULL THEN RAISE EXCEPTION 'Tests need an active school administrator'; END IF;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',uid,'role','authenticated')::text,true);
 INSERT INTO classes(id,tenant_id,campus_id,name,academic_system) VALUES(g1,tid,cp,'TEST grade A','board'),(g2,tid,cp,'TEST grade B','board'),(g3,tid,cp,'TEST grade C','board');
 INSERT INTO sections(id,tenant_id,campus_id,class_id,name,capacity) VALUES(s1,tid,cp,g1,'TEST source',10),(s2,tid,cp,g2,'TEST destination',1),(s3,tid,cp,g3,'TEST other',10);
 SELECT lpad(n::text,5,'0') INTO expected FROM generate_series(1,99999)n WHERE NOT EXISTS(SELECT 1 FROM students WHERE student_code=lpad(n::text,5,'0')) ORDER BY n LIMIT 1;
 INSERT INTO students(tenant_id,campus_id,class_id,section_id,student_code,first_name,last_name,monthly_fee,is_new_admission) VALUES(tid,cp,g1,s1,'','TEST','New',4800,true) RETURNING id,student_code INTO st1,code;
 ASSERT code=expected,'Student IDs must use the first available zero-padded five-digit number';
 ASSERT length(code)=5,'Student IDs must stay five digits';
 INSERT INTO students(tenant_id,campus_id,class_id,section_id,student_code,first_name,last_name,monthly_fee,is_new_admission) VALUES(tid,cp,g1,s1,'','TEST','Existing',3600,false) RETURNING id INTO st2;
 INSERT INTO fee_structures(id,tenant_id,campus_id,class_id,name,category,amount,frequency) VALUES(f1,tid,cp,g1,'TEST tuition','tuition',5000,'monthly'),(f2,tid,cp,g1,'TEST admission','admission',1000,'one_time'),(f3,tid,cp,g1,'TEST annual','other',2000,'annual');
 got:=generate_itemized_challans(cp,ARRAY[g1],ARRAY[f1], '2098-01','2098-01-10',false);
 ASSERT got=2,'Both students must receive a challan';
 SELECT id INTO c1 FROM fee_challans WHERE student_id=st1;
 ASSERT (SELECT gross_amount FROM fee_challans WHERE id=c1)=7800,'New admission includes 4800 tuition, 1000 admission and 2000 annual';
 ASSERT (SELECT jsonb_array_length(line_items) FROM fee_challans WHERE id=c1)=3,'New admission needs the complete applicable fee structure';
 ASSERT (SELECT is_new_admission FROM fee_challans WHERE id=c1),'New admission challan must retain its flag';
 ASSERT (SELECT gross_amount FROM fee_challans WHERE student_id=st2)=3600,'Existing student must receive monthly tuition without admission fee';
 ASSERT generate_itemized_challans(cp,ARRAY[g1],ARRAY[f1,f2,f3],'2098-01','2098-01-10',false)=1,'Only the existing student annual fee should remain unbilled';
 ASSERT generate_itemized_challans(cp,ARRAY[g1],ARRAY[f1,f2,f3],'2098-01','2098-01-10',false)=0,'Repeated generation must not duplicate charges';
 -- Switch this administrator to an officer inside the uncommitted transaction only.
 UPDATE profiles SET campus_id=cp WHERE id=uid;
 DELETE FROM user_roles WHERE user_id=uid;
 INSERT INTO user_roles(user_id,tenant_id,campus_id,role) VALUES(uid,tid,cp,'finance_officer');
 PERFORM edit_fee_challan(c1,jsonb_build_object('gross_amount',7800,'discount_amount',100));
 ASSERT (SELECT officer_edited_at IS NOT NULL FROM fee_challans WHERE id=c1),'First confirmed officer edit must lock';
 blocked:=false;BEGIN PERFORM edit_fee_challan(c1,jsonb_build_object('discount_amount',200));EXCEPTION WHEN OTHERS THEN blocked:=SQLERRM LIKE '%locked%';END;
 ASSERT blocked,'A second officer edit must be denied';
 UPDATE fee_challans SET paid_amount=100 WHERE id=c1;
 ASSERT (SELECT paid_amount FROM fee_challans WHERE id=c1)=100,'Payment recording must remain available after fee edit lock';
 DELETE FROM user_roles WHERE user_id=uid;
 INSERT INTO user_roles(user_id,tenant_id,campus_id,role) VALUES(uid,tid,cp,'super_admin');
 PERFORM edit_fee_challan(c1,jsonb_build_object('discount_amount',200));
 PERFORM edit_fee_challan(c1,jsonb_build_object('discount_amount',300));
 ASSERT (SELECT discount_amount FROM fee_challans WHERE id=c1)=300,'Super Admin must retain repeated editing';
 -- Promotion: academics, fee clearance, missing results, and seat constraints.
 INSERT INTO students(tenant_id,campus_id,class_id,section_id,student_code,first_name,last_name) VALUES(tid,cp,g1,s1,'','TEST','No result') RETURNING id INTO st3;
 INSERT INTO students(tenant_id,campus_id,class_id,section_id,student_code,first_name,last_name) VALUES(tid,cp,g1,s1,'','TEST','Low score') RETURNING id INTO st4;
 INSERT INTO report_cards(tenant_id,campus_id,student_id,section_id,academic_year,term,overall_percent,status) VALUES(tid,cp,st1,s1,'TEST-SESSION','Final',80,'published'),(tid,cp,st2,s1,'TEST-SESSION','Final',90,'published'),(tid,cp,st4,s1,'TEST-SESSION','Final',30,'published');
 UPDATE fee_challans SET paid_amount=gross_amount-discount_amount+fine_amount WHERE student_id=st2;
 rid:=schedule_promotion(cp,CURRENT_DATE,'TEST-SESSION','Final',jsonb_build_array(jsonb_build_object('from_class',g1,'to_section',s2)),50,true);
 ASSERT run_promotion(rid)=1,'Only the academically eligible fee-cleared student should be promoted';
 ASSERT (SELECT class_id FROM students WHERE id=st2)=g2,'Promoted student must move to next grade';
 ASSERT (SELECT reason FROM promotion_history WHERE run_id=rid AND student_id=st1)='Fee clearance hold','Unpaid fees must prevent automatic promotion';
 ASSERT (SELECT reason FROM promotion_history WHERE run_id=rid AND student_id=st3)='Missing published result','Missing result must prevent automatic promotion';
 ASSERT (SELECT reason FROM promotion_history WHERE run_id=rid AND student_id=st4)='Academic hold','Below institute passing criteria must prevent promotion';
 ASSERT run_promotion(rid)=0,'Completed session must not run twice';
 blocked:=false;BEGIN PERFORM move_student_grade(st1,s2,'Test full section');EXCEPTION WHEN check_violation THEN blocked:=true;END;
 ASSERT blocked,'Manual movement must not overfill section';
 PERFORM move_student_grade(st2,s1,'Manual demotion test');
 ASSERT (SELECT class_id FROM students WHERE id=st2)=g1,'Manual demotion must update the student grade';
 -- Inquiry conversion must be atomic and grade-linked.
 INSERT INTO inquiries(id,tenant_id,campus_id,student_name,guardian_name,guardian_phone,status) VALUES(inq,tid,cp,'TEST Inquiry','TEST Guardian','03000000000','new');
 PERFORM convert_inquiry_student(inq,cp,g3,s3,'','board');
 ASSERT (SELECT status FROM inquiries WHERE id=inq)='converted','Conversion must update inquiry status';
 ASSERT (SELECT class_id FROM students WHERE id=(SELECT converted_student_id FROM inquiries WHERE id=inq))=g3,'Converted student must use selected grade';
 blocked:=false;BEGIN PERFORM convert_inquiry_student(inq,cp,g3,s3,'','board');EXCEPTION WHEN OTHERS THEN blocked:=true;END;
 ASSERT blocked,'Duplicate inquiry conversion must be denied';
 RAISE NOTICE 'All fee, enrollment, identity, edit-lock and promotion database assertions passed.';
END $$;
ROLLBACK;