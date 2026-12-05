-- Web が DB にログインするロール(ローカル専用。パスワードはローカル専用の固定値)。
-- それ自体には権限がなく(noinherit)、トランザクションの中で anon・authenticated・service_role に切り替えて使う
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'ttech_web') then
    create role ttech_web login password 'local-only' noinherit;
  end if;
end $$;
grant anon, authenticated, service_role to ttech_web;

-- Better Auth が DB につなぐロール(マイグレーションで nologin のまま作られる。ローカルだけログインできるようにする)
alter role ttech_auth login password 'local-only';
