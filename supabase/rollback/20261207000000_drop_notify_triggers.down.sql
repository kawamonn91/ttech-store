-- 20261207000000_drop_notify_triggers の戻し。20260925000000_admin.sql の通知の部分(表・関数・トリガー)を作り直す。
-- 注意: 通知先の設定(private.notify_settings の url と secret)の中身は戻らない。戻したあとは、
-- docs/admin.md の「初回セットアップ」の 4 の SQL を、持ち主に本番の値で流してもらう必要がある
-- (それまでは、トリガーは通知を送らないだけで、報告の登録は普通にできる)。

create table if not exists private.notify_settings (
  key text primary key,
  value text not null
);
alter table private.notify_settings enable row level security;
revoke all on private.notify_settings from public, anon, authenticated;

create or replace function private.notify_admin(p_kind text, p_id text)
returns void
language plpgsql
security definer
set search_path = public, private, extensions
as $$
declare
  v_url text;
  v_secret text;
begin
  select value into v_url from private.notify_settings where key = 'url';
  select value into v_secret from private.notify_settings where key = 'secret';
  if v_url is null or v_secret is null then
    return; -- 未設定(=通知しない)
  end if;
  perform net.http_post(
    url := v_url,
    body := jsonb_build_object('kind', p_kind, 'id', p_id),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-notify-secret', v_secret),
    timeout_milliseconds := 5000
  );
exception when others then
  raise warning 'notify_admin に失敗しました: %', sqlerrm;
end;
$$;

create or replace function private.trg_notify_diary_report() returns trigger
language plpgsql security definer set search_path = public, private as $$
begin
  perform private.notify_admin('diary_report', new.id::text);
  return null;
end;
$$;

create or replace function private.trg_notify_review_report() returns trigger
language plpgsql security definer set search_path = public, private as $$
begin
  perform private.notify_admin('review_report', new.id::text);
  return null;
end;
$$;

create or replace function private.trg_notify_developer() returns trigger
language plpgsql security definer set search_path = public, private as $$
begin
  if new.status = 'pending' then
    perform private.notify_admin('developer_application', new.user_id::text);
  end if;
  return null;
end;
$$;

create trigger diary_reports_notify after insert on public.diary_reports
  for each row execute function private.trg_notify_diary_report();
create trigger review_reports_notify after insert on public.review_reports
  for each row execute function private.trg_notify_review_report();
create trigger developers_notify after insert on public.developers
  for each row execute function private.trg_notify_developer();
