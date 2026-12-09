create table if not exists api_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  name text not null default 'mcp',
  prefix text not null,
  token_hash text not null unique,
  last_used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists api_tokens_user_idx on api_tokens (user_id);
