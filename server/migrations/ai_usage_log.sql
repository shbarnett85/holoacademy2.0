-- AI Usage & Unit Economics log table (idempotent)
-- Tracks real token usage, Google Search grounding calls, image/TTS calls, latency, and estimated USD cost.

create table if not exists public.ai_usage_log (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  provider text not null,
  model text not null,
  feature text not null,
  teacher_id uuid references public.users(id) on delete set null,
  school_id uuid references public.schools(id) on delete set null,
  quest_id uuid references public.quests(id) on delete set null,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cached_tokens integer not null default 0,
  grounded_queries integer not null default 0,
  cost_usd numeric(12, 6) not null default 0,
  latency_ms integer
);

create index if not exists idx_ai_usage_log_created_at on public.ai_usage_log (created_at desc);
create index if not exists idx_ai_usage_log_school on public.ai_usage_log (school_id, created_at desc);
create index if not exists idx_ai_usage_log_teacher on public.ai_usage_log (teacher_id, created_at desc);
create index if not exists idx_ai_usage_log_feature on public.ai_usage_log (feature, created_at desc);

alter table public.ai_usage_log enable row level security;
