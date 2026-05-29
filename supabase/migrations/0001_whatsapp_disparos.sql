-- ─────────────────────────────────────────────────────────────────────────────
-- Disparos WhatsApp em massa: modelos de mensagem + campanhas
-- Rode este script no SQL Editor do Supabase (projeto que o app usa).
-- ─────────────────────────────────────────────────────────────────────────────

-- Modelos de mensagem (templates salvos pelo usuário)
create table if not exists public.whatsapp_templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  nome text not null,
  conteudo text not null,
  created_at timestamptz not null default now()
);

alter table public.whatsapp_templates enable row level security;

create policy "templates_select_own" on public.whatsapp_templates
  for select using (auth.uid() = user_id);
create policy "templates_insert_own" on public.whatsapp_templates
  for insert with check (auth.uid() = user_id);
create policy "templates_update_own" on public.whatsapp_templates
  for update using (auth.uid() = user_id);
create policy "templates_delete_own" on public.whatsapp_templates
  for delete using (auth.uid() = user_id);

-- Campanhas de disparo (histórico/gestão). recipients guarda o snapshot da fila.
create table if not exists public.whatsapp_campaigns (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  nome text not null,
  mensagem text not null,
  intervalo_seg int not null default 20,
  status text not null default 'rascunho', -- rascunho | enviando | pausado | concluido | cancelado
  total int not null default 0,
  enviados int not null default 0,
  falhas int not null default 0,
  recipients jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);

alter table public.whatsapp_campaigns enable row level security;

create policy "campaigns_select_own" on public.whatsapp_campaigns
  for select using (auth.uid() = user_id);
create policy "campaigns_insert_own" on public.whatsapp_campaigns
  for insert with check (auth.uid() = user_id);
create policy "campaigns_update_own" on public.whatsapp_campaigns
  for update using (auth.uid() = user_id);
create policy "campaigns_delete_own" on public.whatsapp_campaigns
  for delete using (auth.uid() = user_id);

create index if not exists whatsapp_campaigns_user_created_idx
  on public.whatsapp_campaigns (user_id, created_at desc);
