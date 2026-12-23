CREATE TABLE public.assistant_messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL DEFAULT auth.uid(),
  tenant_id uuid NOT NULL DEFAULT public.get_user_tenant(auth.uid()) REFERENCES public.tenants(id) ON DELETE CASCADE,
  conversation_id uuid,
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  content text NOT NULL CHECK (char_length(content) BETWEEN 1 AND 60000),
  cards jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assistant_messages_user_idx ON public.assistant_messages (user_id, id DESC);
CREATE INDEX assistant_messages_conversation_idx ON public.assistant_messages (user_id, conversation_id, id DESC);
CREATE INDEX assistant_messages_tenant_id_idx ON public.assistant_messages (tenant_id);
GRANT SELECT, INSERT, DELETE ON public.assistant_messages TO authenticated;
GRANT ALL ON public.assistant_messages TO service_role;
ALTER TABLE public.assistant_messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own assistant messages read" ON public.assistant_messages FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) AND tenant_id = (SELECT public.get_user_tenant((SELECT auth.uid()))));
CREATE POLICY "own assistant messages insert" ON public.assistant_messages FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()) AND tenant_id = (SELECT public.get_user_tenant((SELECT auth.uid()))));
CREATE POLICY "own assistant messages delete" ON public.assistant_messages FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()) AND tenant_id = (SELECT public.get_user_tenant((SELECT auth.uid()))));