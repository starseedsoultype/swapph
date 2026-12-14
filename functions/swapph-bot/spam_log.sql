-- Находки антиспама барахолки. Пишет и читает только бот (service_role).
create table public.spam_log (
  id bigint generated always as identity primary key,
  chat_id bigint not null,
  message_id bigint not null,
  author_id bigint not null,
  is_channel boolean not null default false,
  name text not null,
  body text not null,
  reason text not null,
  thread_id bigint,
  deleted boolean not null default false,
  allowed boolean not null default false,
  created_at timestamptz not null default now(),
  unique (chat_id, message_id)
);

-- RLS включён без политик: из приложения таблица недоступна.
alter table public.spam_log enable row level security;
revoke all on public.spam_log from anon, authenticated;
grant select, insert, update, delete on public.spam_log to service_role;
