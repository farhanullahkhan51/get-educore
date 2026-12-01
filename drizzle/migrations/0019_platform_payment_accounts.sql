CREATE TABLE public.platform_payment_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel text NOT NULL CHECK (channel IN ('bank','easypaisa','jazzcash','other')),
  provider_name text NOT NULL,
  account_title text NOT NULL,
  account_number text NOT NULL,
  iban text,
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.platform_payment_accounts TO authenticated;
GRANT ALL ON public.platform_payment_accounts TO service_role;
ALTER TABLE public.platform_payment_accounts ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Signed-in users view active platform accounts" ON public.platform_payment_accounts
  FOR SELECT TO authenticated USING (is_active OR public.is_platform_owner(auth.uid()));
CREATE POLICY "Platform owner manages platform accounts" ON public.platform_payment_accounts
  FOR ALL TO authenticated USING (public.is_platform_owner(auth.uid())) WITH CHECK (public.is_platform_owner(auth.uid()));
CREATE TRIGGER platform_payment_accounts_updated BEFORE UPDATE ON public.platform_payment_accounts
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE POLICY "School admins upload own payment proofs" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'payment-proofs' AND (storage.foldername(name))[1] = public.get_user_tenant(auth.uid())::text AND public.is_super_admin(auth.uid()));
CREATE POLICY "School admins and owner read payment proofs" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'payment-proofs' AND ((storage.foldername(name))[1] = public.get_user_tenant(auth.uid())::text OR public.is_platform_owner(auth.uid())));