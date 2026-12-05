-- フェーズ4(A): Better Auth の表と、自前の TOTP の表。
-- 表と列は better-auth 1.7.29 の getAuthTables(docs/supabase-removal/better-auth-notes.md)に合わせ、ID は uuid にする
-- (ba_user.id には、今の auth.users.id と同じ値を入れるため)。
-- 注意: Supabase は public の表に anon・authenticated の権限を自動で与える。パスワードのハッシュが入るので、
-- 下で必ず外し、RLS を有効にしてポリシーは ttech_auth のぶんだけ作る(PostgREST から一切読めないようにする)。

create table public.ba_user (
  id uuid primary key,
  name text not null,
  email text not null,
  "emailVerified" boolean not null default false,
  image text,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
create unique index ba_user_email_key on public.ba_user (email);

create table public.ba_session (
  id uuid primary key,
  "expiresAt" timestamptz not null,
  token text not null,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now(),
  "ipAddress" text,
  "userAgent" text,
  "userId" uuid not null references public.ba_user (id) on delete cascade,
  aal text not null default 'aal1' check (aal in ('aal1', 'aal2'))
);
create unique index ba_session_token_key on public.ba_session (token);
create index ba_session_user_id_idx on public.ba_session ("userId");

create table public.ba_account (
  id uuid primary key,
  "accountId" text not null,
  "providerId" text not null,
  "userId" uuid not null references public.ba_user (id) on delete cascade,
  "accessToken" text,
  "refreshToken" text,
  "idToken" text,
  "accessTokenExpiresAt" timestamptz,
  "refreshTokenExpiresAt" timestamptz,
  scope text,
  password text,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
create index ba_account_user_id_idx on public.ba_account ("userId");

create table public.ba_verification (
  id uuid primary key,
  identifier text not null,
  value text not null,
  "expiresAt" timestamptz not null,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
create index ba_verification_identifier_idx on public.ba_verification (identifier);

-- TOTP(2段階認証)。Better Auth の twoFactor プラグインは使わず、セッションの aal を自前で上げる
create table public.mfa_totp (
  user_id uuid primary key references public.ba_user (id) on delete cascade,
  secret_ciphertext text not null,   -- AES-256-GCM で暗号化した秘密鍵(src/lib/mfa.ts)
  verified_at timestamptz,            -- 確認済みなら日時。null は登録の途中
  last_used_step bigint,              -- 最後に使ったコードの時間枠(同じコードの使い回しを防ぐ)
  created_at timestamptz not null default now()
);

-- Better Auth が DB につなぐロール(ログインのパスワードは運用で設定する)
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'ttech_auth') then create role ttech_auth nologin; end if;
end $$;
grant usage on schema public to ttech_auth;
grant select, insert, update, delete on public.ba_user, public.ba_session, public.ba_account, public.ba_verification, public.mfa_totp to ttech_auth;
grant select (id, banned_at, role) on public.profiles to ttech_auth;

-- 未ログイン・ログイン中のロールからは見えないようにする
revoke all on public.ba_user, public.ba_session, public.ba_account, public.ba_verification, public.mfa_totp from anon, authenticated;
alter table public.ba_user enable row level security;
alter table public.ba_session enable row level security;
alter table public.ba_account enable row level security;
alter table public.ba_verification enable row level security;
alter table public.mfa_totp enable row level security;

create policy ba_user_auth on public.ba_user to ttech_auth using (true) with check (true);
create policy ba_session_auth on public.ba_session to ttech_auth using (true) with check (true);
create policy ba_account_auth on public.ba_account to ttech_auth using (true) with check (true);
create policy ba_verification_auth on public.ba_verification to ttech_auth using (true) with check (true);
create policy mfa_totp_auth on public.mfa_totp to ttech_auth using (true) with check (true);
create policy profiles_select_auth on public.profiles for select to ttech_auth using (true);
