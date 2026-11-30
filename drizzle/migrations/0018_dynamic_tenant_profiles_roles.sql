CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _tenant uuid;
BEGIN
  BEGIN
    _tenant := NULLIF(NEW.raw_user_meta_data->>'tenant_id','')::uuid;
  EXCEPTION WHEN others THEN _tenant := NULL;
  END;
  IF _tenant IS NULL OR NOT EXISTS (SELECT 1 FROM public.tenants WHERE id = _tenant) THEN
    _tenant := 'dfaaa059-974f-4ba9-b4fc-5ce57171d44b'::uuid;
  END IF;
  INSERT INTO public.profiles (id, full_name, email, tenant_id)
  VALUES (NEW.id, COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.email), NEW.email, _tenant);
  IF NOT EXISTS (SELECT 1 FROM public.user_roles WHERE role = 'super_admin') THEN
    INSERT INTO public.user_roles (user_id, role, tenant_id) VALUES (NEW.id, 'super_admin', _tenant);
  END IF;
  RETURN NEW;
END;
$function$;
ALTER TABLE public.profiles ALTER COLUMN tenant_id SET DEFAULT public.get_user_tenant(auth.uid());
ALTER TABLE public.user_roles ALTER COLUMN tenant_id SET DEFAULT public.get_user_tenant(auth.uid());