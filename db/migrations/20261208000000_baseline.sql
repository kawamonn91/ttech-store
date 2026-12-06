-- Supabase のマイグレーション(db/archive/supabase-migrations/)をすべて入れた状態のスキーマ(public・private・ops)。
-- フェーズ6 で web/scripts/db-baseline.mjs が作った。素の PostgreSQL では、先に db/bootstrap.sql を流しておく。
-- Supabase だけにあったロールへの権限と、既定の権限(ALTER DEFAULT PRIVILEGES)は入れていない。新しい表の権限は、マイグレーションで明示する。
--
-- PostgreSQL database dump
--

SET LOCAL statement_timeout = 0;
SET LOCAL lock_timeout = 0;
SET LOCAL idle_in_transaction_session_timeout = 0;
SET LOCAL client_encoding = 'UTF8';
SET LOCAL standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', true);
SET LOCAL check_function_bodies = false;
SET LOCAL xmloption = content;
SET LOCAL client_min_messages = warning;
SET LOCAL row_security = off;

--
-- Name: ops; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA ops;

--
-- Name: private; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA private;

--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--

--
-- Name: SCHEMA public; Type: COMMENT; Schema: -; Owner: -
--

--
-- Name: app_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.app_status AS ENUM (
    'draft',
    'pending',
    'published',
    'suspended'
);

--
-- Name: developer_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.developer_status AS ENUM (
    'pending',
    'approved',
    'suspended'
);

--
-- Name: diary_friend_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.diary_friend_status AS ENUM (
    'pending',
    'accepted',
    'declined'
);

--
-- Name: diary_visibility; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.diary_visibility AS ENUM (
    'private',
    'friends',
    'public'
);

--
-- Name: release_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.release_status AS ENUM (
    'uploaded',
    'scanned',
    'approved',
    'rejected',
    'published'
);

--
-- Name: review_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.review_status AS ENUM (
    'visible',
    'hidden'
);

--
-- Name: user_role; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.user_role AS ENUM (
    'user',
    'developer',
    'admin'
);

--
-- Name: admin_list_users(text, boolean, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_list_users(p_q text DEFAULT NULL::text, p_banned_only boolean DEFAULT false, p_limit integer DEFAULT 30, p_offset integer DEFAULT 0) RETURNS TABLE(id uuid, email text, display_name text, role public.user_role, provider text, created_at timestamp with time zone, last_sign_in_at timestamp with time zone, banned_at timestamp with time zone, ban_reason text, diary_count bigint, review_count bigint, reports_against bigint, total bigint)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select
    p.id,
    u.email,
    p.display_name,
    p.role,
    case when exists (select 1 from public.ba_account a where a."userId" = p.id and a."providerId" = 'google') then 'google' else 'email' end,
    p.created_at,
    (select max(s."createdAt") from public.ba_session s where s."userId" = p.id),
    p.banned_at,
    p.ban_reason,
    (select count(*) from public.diary_entries d where d.user_id = p.id),
    (select count(*) from public.reviews r where r.user_id = p.id),
    (select count(*) from public.diary_reports x where x.reported_user_id = p.id),
    count(*) over ()
  from public.profiles p
  join public.ba_user u on u.id = p.id
  where (not p_banned_only or p.banned_at is not null)
    and (
      coalesce(p_q, '') = ''
      or u.email ilike '%' || replace(replace(p_q, '%', ''), '_', '') || '%'
      or p.display_name ilike '%' || replace(replace(p_q, '%', ''), '_', '') || '%'
    )
  order by p.created_at desc
  limit least(greatest(p_limit, 1), 100)
  offset greatest(p_offset, 0);
$$;

--
-- Name: diary_are_friends(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.diary_are_friends(a uuid, b uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select auth.uid() is not null
    and auth.uid() in (a, b)
    and exists (
      select 1 from public.diary_friendships
      where status = 'accepted'
        and ((requester_id = a and addressee_id = b) or (requester_id = b and addressee_id = a))
    );
$$;

--
-- Name: diary_block_user(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.diary_block_user(p_target uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if auth.uid() is null then
    raise exception 'ログインしてください';
  end if;
  if p_target = auth.uid() then
    raise exception '自分自身はブロックできません';
  end if;
  if not exists (select 1 from public.profiles where id = p_target) then
    raise exception '相手が見つかりません';
  end if;

  insert into public.diary_blocks (blocker_id, blocked_id)
  values (auth.uid(), p_target)
  on conflict do nothing;

  delete from public.diary_friendships
  where (requester_id = auth.uid() and addressee_id = p_target)
     or (requester_id = p_target and addressee_id = auth.uid());
end;
$$;

--
-- Name: diary_blocked_between(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.diary_blocked_between(a uuid, b uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select auth.uid() in (a, b)
    and exists (
      select 1 from public.diary_blocks
      where (blocker_id = a and blocked_id = b) or (blocker_id = b and blocked_id = a)
    );
$$;

--
-- Name: diary_delete_my_account(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.diary_delete_my_account() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_role public.user_role;
begin
  if auth.uid() is null then
    raise exception 'ログインしてください';
  end if;

  select role into v_role from public.profiles where id = auth.uid();
  if v_role is distinct from 'user' then
    raise exception '管理者・開発者のアカウントは、アプリからは削除できません';
  end if;

  delete from public.ba_user where id = auth.uid();
end;
$$;

--
-- Name: diary_entries_set_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.diary_entries_set_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  new.updated_at = now();
  return new;
end;
$$;

--
-- Name: diary_find_by_friend_code(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.diary_find_by_friend_code(p_code text) RETURNS TABLE(id uuid, display_name text, friend_code text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select p.id, p.display_name, p.friend_code
  from public.profiles p
  where auth.uid() is not null
    and not public.is_banned()
    and p.banned_at is null
    and p.friend_code = upper(btrim(p_code))
    and char_length(btrim(p_code)) > 0
  limit 1;
$$;

--
-- Name: diary_report_entry(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.diary_report_entry(p_entry_id uuid, p_reason text, p_detail text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_me uuid := auth.uid();
  v_owner uuid;
  v_body text;
begin
  if v_me is null then
    raise exception 'ログインしてください';
  end if;
  if public.is_banned() then
    raise exception 'このアカウントは利用停止中のため報告できません';
  end if;

  select e.user_id, e.body into v_owner, v_body
  from public.diary_entries e
  where e.id = p_entry_id
    and not public.is_user_banned(e.user_id)
    and (
      e.user_id = v_me
      or (
        not public.diary_blocked_between(v_me, e.user_id)
        and (
          v_me = any (e.mentioned_user_ids)
          or e.visibility = 'public'
          or (e.visibility = 'friends' and public.diary_are_friends(v_me, e.user_id))
        )
      )
    );

  if v_owner is null then
    raise exception '報告する投稿が見つかりません';
  end if;
  if v_owner = v_me then
    raise exception '自分の投稿は報告できません';
  end if;

  insert into public.diary_reports (reporter_id, entry_id, reported_user_id, reason, detail, entry_body)
  values (v_me, p_entry_id, v_owner, p_reason, nullif(trim(p_detail), ''), v_body)
  on conflict (reporter_id, entry_id) do nothing;
end;
$$;

--
-- Name: enforce_release_signing(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.enforce_release_signing() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  locked text;
begin
  if new.status in ('approved', 'published') then
    if new.sha256 is null or new.signing_cert_sha256 is null or new.version_code is null then
      raise exception 'APK検査が完了していないリリースは承認できません';
    end if;
    select signing_cert_sha256 into locked from public.apps where id = new.app_id for update;
    if locked is null then
      update public.apps set signing_cert_sha256 = new.signing_cert_sha256 where id = new.app_id;
    elsif locked <> new.signing_cert_sha256 then
      raise exception '署名鍵が既存のアプリと一致しません (expected %, got %)', locked, new.signing_cert_sha256;
    end if;
    if new.status = 'published' and new.published_at is null then
      new.published_at = now();
    end if;
  end if;
  return new;
end;
$$;

--
-- Name: generate_friend_code(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.generate_friend_code() RETURNS text
    LANGUAGE sql
    AS $$
  select upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8));
$$;

--
-- Name: handle_new_ba_user(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.handle_new_ba_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(nullif(new.name, ''), split_part(new.email, '@', 1), ''))
  on conflict (id) do nothing;
  return new;
end;
$$;

--
-- Name: handle_new_user(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.handle_new_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', split_part(new.email, '@', 1), '')
  );
  return new;
end;
$$;

--
-- Name: is_admin(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_admin() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.role = 'admin'
      and p.banned_at is null
  )
  and (
    not exists (
      select 1
      from public.mfa_totp f
      where f.user_id = auth.uid()
        and f.verified_at is not null
    )
    or coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
  );
$$;

--
-- Name: is_approved_developer(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_approved_developer() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (select 1 from public.developers where user_id = auth.uid() and status = 'approved');
$$;

--
-- Name: is_banned(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_banned() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select public.is_user_banned(auth.uid());
$$;

--
-- Name: is_user_banned(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_user_banned(p_user uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (select 1 from public.profiles where id = p_user and banned_at is not null);
$$;

--
-- Name: record_download(uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_download(p_release_id uuid, p_user_id uuid, p_device_hash text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_app_id uuid;
begin
  if exists (
    select 1 from public.downloads
    where release_id = p_release_id and device_hash = p_device_hash and created_at > now() - interval '24 hours'
  ) then
    return false;
  end if;
  insert into public.downloads (release_id, user_id, device_hash) values (p_release_id, p_user_id, p_device_hash);
  select app_id into v_app_id from public.app_releases where id = p_release_id;
  update public.apps set download_count = download_count + 1 where id = v_app_id;
  return true;
end;
$$;

--
-- Name: refresh_app_rating(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.refresh_app_rating() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_app uuid := coalesce(new.app_id, old.app_id);
begin
  update public.apps a
  set rating_avg = coalesce((select round(avg(rating)::numeric, 2) from public.reviews where app_id = v_app and status = 'visible'), 0),
      rating_count = (select count(*) from public.reviews where app_id = v_app and status = 'visible')
  where a.id = v_app;
  return null;
end;
$$;

--
-- Name: touch_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.touch_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  new.updated_at = now();
  return new;
end;
$$;

SET LOCAL default_tablespace = '';

SET LOCAL default_table_access_method = heap;

--
-- Name: applied_migrations; Type: TABLE; Schema: ops; Owner: -
--

CREATE TABLE ops.applied_migrations (
    name text NOT NULL,
    applied_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: admin_audit_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.admin_audit_log (
    id bigint NOT NULL,
    admin_id uuid,
    action text NOT NULL,
    target_type text NOT NULL,
    target_id text,
    detail jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: admin_audit_log_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.admin_audit_log ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.admin_audit_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

--
-- Name: app_releases; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.app_releases (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    app_id uuid NOT NULL,
    version_name text,
    version_code integer,
    apk_key text NOT NULL,
    apk_size bigint,
    sha256 text,
    signing_cert_sha256 text,
    min_sdk integer,
    target_sdk integer,
    permissions text[] DEFAULT '{}'::text[] NOT NULL,
    release_notes text DEFAULT ''::text NOT NULL,
    status public.release_status DEFAULT 'uploaded'::public.release_status NOT NULL,
    scan_result jsonb,
    reviewed_by uuid,
    published_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    policy_verdict text,
    policy_version integer,
    policy_findings jsonb DEFAULT '[]'::jsonb NOT NULL,
    auto_approved boolean DEFAULT false NOT NULL,
    review_note text,
    CONSTRAINT app_releases_policy_verdict_check CHECK ((policy_verdict = ANY (ARRAY['auto_approve'::text, 'needs_review'::text, 'reject'::text]))),
    CONSTRAINT app_releases_sha256_check CHECK ((sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT app_releases_signing_cert_sha256_check CHECK ((signing_cert_sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT app_releases_version_code_check CHECK ((version_code > 0))
);

--
-- Name: apps; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.apps (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug text NOT NULL,
    package_name text NOT NULL,
    developer_id uuid NOT NULL,
    name text NOT NULL,
    short_desc text DEFAULT ''::text NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    category_id smallint,
    icon_path text,
    screenshots text[] DEFAULT '{}'::text[] NOT NULL,
    status public.app_status DEFAULT 'draft'::public.app_status NOT NULL,
    featured boolean DEFAULT false NOT NULL,
    price_yen integer DEFAULT 0 NOT NULL,
    signing_cert_sha256 text,
    download_count bigint DEFAULT 0 NOT NULL,
    rating_avg numeric(3,2) DEFAULT 0 NOT NULL,
    rating_count integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    admin_only boolean DEFAULT false NOT NULL,
    CONSTRAINT apps_package_name_check CHECK ((package_name ~ '^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$'::text)),
    CONSTRAINT apps_price_yen_check CHECK ((price_yen >= 0)),
    CONSTRAINT apps_slug_check CHECK ((slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'::text))
);

--
-- Name: ba_account; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ba_account (
    id uuid NOT NULL,
    "accountId" text NOT NULL,
    "providerId" text NOT NULL,
    "userId" uuid NOT NULL,
    "accessToken" text,
    "refreshToken" text,
    "idToken" text,
    "accessTokenExpiresAt" timestamp with time zone,
    "refreshTokenExpiresAt" timestamp with time zone,
    scope text,
    password text,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: ba_session; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ba_session (
    id uuid NOT NULL,
    "expiresAt" timestamp with time zone NOT NULL,
    token text NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
    "ipAddress" text,
    "userAgent" text,
    "userId" uuid NOT NULL,
    aal text DEFAULT 'aal1'::text NOT NULL,
    CONSTRAINT ba_session_aal_check CHECK ((aal = ANY (ARRAY['aal1'::text, 'aal2'::text])))
);

--
-- Name: ba_user; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ba_user (
    id uuid NOT NULL,
    name text NOT NULL,
    email text NOT NULL,
    "emailVerified" boolean DEFAULT false NOT NULL,
    image text,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: ba_verification; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ba_verification (
    id uuid NOT NULL,
    identifier text NOT NULL,
    value text NOT NULL,
    "expiresAt" timestamp with time zone NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: categories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.categories (
    id smallint NOT NULL,
    slug text NOT NULL,
    name text NOT NULL,
    sort_order smallint DEFAULT 0 NOT NULL
);

--
-- Name: categories_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.categories ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.categories_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

--
-- Name: developers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.developers (
    user_id uuid NOT NULL,
    name text NOT NULL,
    contact_email text NOT NULL,
    website text,
    status public.developer_status DEFAULT 'pending'::public.developer_status NOT NULL,
    verified_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    terms_accepted_at timestamp with time zone,
    review_mode text DEFAULT 'auto'::text NOT NULL,
    CONSTRAINT developers_review_mode_check CHECK ((review_mode = ANY (ARRAY['auto'::text, 'manual'::text])))
);

--
-- Name: diary_blocks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.diary_blocks (
    blocker_id uuid NOT NULL,
    blocked_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT diary_blocks_not_self CHECK ((blocker_id <> blocked_id))
);

--
-- Name: diary_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.diary_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    entry_date date DEFAULT (timezone('utc'::text, now()))::date NOT NULL,
    body text NOT NULL,
    photo_path text,
    visibility public.diary_visibility DEFAULT 'friends'::public.diary_visibility NOT NULL,
    mentioned_user_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT diary_entries_body_check CHECK (((char_length(body) >= 1) AND (char_length(body) <= 280)))
);

--
-- Name: diary_friendships; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.diary_friendships (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    requester_id uuid NOT NULL,
    addressee_id uuid NOT NULL,
    status public.diary_friend_status DEFAULT 'pending'::public.diary_friend_status NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    responded_at timestamp with time zone,
    CONSTRAINT diary_friendships_not_self CHECK ((requester_id <> addressee_id))
);

--
-- Name: profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.profiles (
    id uuid NOT NULL,
    display_name text DEFAULT ''::text NOT NULL,
    role public.user_role DEFAULT 'user'::public.user_role NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    friend_code text DEFAULT public.generate_friend_code() NOT NULL,
    banned_at timestamp with time zone,
    ban_reason text,
    CONSTRAINT profiles_ban_reason_check CHECK (((ban_reason IS NULL) OR (char_length(ban_reason) <= 500)))
);

--
-- Name: diary_public_profiles; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.diary_public_profiles AS
 SELECT id,
    display_name,
    friend_code
   FROM public.profiles
  WHERE ((banned_at IS NULL) AND (NOT public.is_banned()));

--
-- Name: diary_reports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.diary_reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    reporter_id uuid NOT NULL,
    entry_id uuid NOT NULL,
    reported_user_id uuid,
    reason text NOT NULL,
    detail text,
    entry_body text,
    status text DEFAULT 'open'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT diary_reports_detail_check CHECK (((detail IS NULL) OR (char_length(detail) <= 500))),
    CONSTRAINT diary_reports_reason_check CHECK ((reason = ANY (ARRAY['spam'::text, 'harassment'::text, 'inappropriate'::text, 'privacy'::text, 'other'::text]))),
    CONSTRAINT diary_reports_status_check CHECK ((status = ANY (ARRAY['open'::text, 'reviewed'::text, 'actioned'::text, 'dismissed'::text])))
);

--
-- Name: downloads; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.downloads (
    id bigint NOT NULL,
    release_id uuid NOT NULL,
    user_id uuid,
    device_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: downloads_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.downloads ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.downloads_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

--
-- Name: latest_releases; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.latest_releases AS
 SELECT DISTINCT ON (r.app_id) r.id,
    r.app_id,
    r.version_name,
    r.version_code,
    r.apk_key,
    r.apk_size,
    r.sha256,
    r.signing_cert_sha256,
    r.min_sdk,
    r.target_sdk,
    r.permissions,
    r.release_notes,
    r.status,
    r.scan_result,
    r.reviewed_by,
    r.published_at,
    r.created_at
   FROM (public.app_releases r
     JOIN public.apps a ON ((a.id = r.app_id)))
  WHERE ((r.status = 'published'::public.release_status) AND (a.status = 'published'::public.app_status) AND (NOT a.admin_only))
  ORDER BY r.app_id, r.version_code DESC;

--
-- Name: mfa_totp; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mfa_totp (
    user_id uuid NOT NULL,
    secret_ciphertext text NOT NULL,
    verified_at timestamp with time zone,
    last_used_step bigint,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: review_reports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.review_reports (
    id bigint NOT NULL,
    review_id uuid NOT NULL,
    reporter_id uuid NOT NULL,
    reason text NOT NULL,
    resolved boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT review_reports_reason_check CHECK ((char_length(reason) <= 500))
);

--
-- Name: review_reports_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.review_reports ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.review_reports_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

--
-- Name: reviews; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.reviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    app_id uuid NOT NULL,
    user_id uuid NOT NULL,
    rating smallint NOT NULL,
    body text DEFAULT ''::text NOT NULL,
    version_code integer,
    status public.review_status DEFAULT 'visible'::public.review_status NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT reviews_body_check CHECK ((char_length(body) <= 2000)),
    CONSTRAINT reviews_rating_check CHECK (((rating >= 1) AND (rating <= 5)))
);

--
-- Name: applied_migrations applied_migrations_pkey; Type: CONSTRAINT; Schema: ops; Owner: -
--

ALTER TABLE ONLY ops.applied_migrations
    ADD CONSTRAINT applied_migrations_pkey PRIMARY KEY (name);

--
-- Name: admin_audit_log admin_audit_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_audit_log
    ADD CONSTRAINT admin_audit_log_pkey PRIMARY KEY (id);

--
-- Name: app_releases app_releases_app_id_version_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.app_releases
    ADD CONSTRAINT app_releases_app_id_version_code_key UNIQUE (app_id, version_code);

--
-- Name: app_releases app_releases_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.app_releases
    ADD CONSTRAINT app_releases_pkey PRIMARY KEY (id);

--
-- Name: apps apps_package_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.apps
    ADD CONSTRAINT apps_package_name_key UNIQUE (package_name);

--
-- Name: apps apps_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.apps
    ADD CONSTRAINT apps_pkey PRIMARY KEY (id);

--
-- Name: apps apps_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.apps
    ADD CONSTRAINT apps_slug_key UNIQUE (slug);

--
-- Name: apps apps_text_length; Type: CHECK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE public.apps
    ADD CONSTRAINT apps_text_length CHECK ((((char_length(name) >= 1) AND (char_length(name) <= 60)) AND (char_length(short_desc) <= 200) AND (char_length(description) <= 4000) AND (COALESCE(array_length(screenshots, 1), 0) <= 8))) NOT VALID;

--
-- Name: ba_account ba_account_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ba_account
    ADD CONSTRAINT ba_account_pkey PRIMARY KEY (id);

--
-- Name: ba_session ba_session_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ba_session
    ADD CONSTRAINT ba_session_pkey PRIMARY KEY (id);

--
-- Name: ba_user ba_user_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ba_user
    ADD CONSTRAINT ba_user_pkey PRIMARY KEY (id);

--
-- Name: ba_verification ba_verification_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ba_verification
    ADD CONSTRAINT ba_verification_pkey PRIMARY KEY (id);

--
-- Name: categories categories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.categories
    ADD CONSTRAINT categories_pkey PRIMARY KEY (id);

--
-- Name: categories categories_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.categories
    ADD CONSTRAINT categories_slug_key UNIQUE (slug);

--
-- Name: developers developers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.developers
    ADD CONSTRAINT developers_pkey PRIMARY KEY (user_id);

--
-- Name: diary_blocks diary_blocks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diary_blocks
    ADD CONSTRAINT diary_blocks_pkey PRIMARY KEY (blocker_id, blocked_id);

--
-- Name: diary_entries diary_entries_photo_path_owner; Type: CHECK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE public.diary_entries
    ADD CONSTRAINT diary_entries_photo_path_owner CHECK (((photo_path IS NULL) OR (photo_path ~~ (('diary/'::text || (user_id)::text) || '/%'::text)))) NOT VALID;

--
-- Name: diary_entries diary_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diary_entries
    ADD CONSTRAINT diary_entries_pkey PRIMARY KEY (id);

--
-- Name: diary_friendships diary_friendships_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diary_friendships
    ADD CONSTRAINT diary_friendships_pkey PRIMARY KEY (id);

--
-- Name: diary_reports diary_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diary_reports
    ADD CONSTRAINT diary_reports_pkey PRIMARY KEY (id);

--
-- Name: diary_reports diary_reports_reporter_id_entry_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diary_reports
    ADD CONSTRAINT diary_reports_reporter_id_entry_id_key UNIQUE (reporter_id, entry_id);

--
-- Name: downloads downloads_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.downloads
    ADD CONSTRAINT downloads_pkey PRIMARY KEY (id);

--
-- Name: mfa_totp mfa_totp_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mfa_totp
    ADD CONSTRAINT mfa_totp_pkey PRIMARY KEY (user_id);

--
-- Name: profiles profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_pkey PRIMARY KEY (id);

--
-- Name: review_reports review_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.review_reports
    ADD CONSTRAINT review_reports_pkey PRIMARY KEY (id);

--
-- Name: review_reports review_reports_review_id_reporter_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.review_reports
    ADD CONSTRAINT review_reports_review_id_reporter_id_key UNIQUE (review_id, reporter_id);

--
-- Name: reviews reviews_app_id_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_app_id_user_id_key UNIQUE (app_id, user_id);

--
-- Name: reviews reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_pkey PRIMARY KEY (id);

--
-- Name: admin_audit_log_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX admin_audit_log_created_idx ON public.admin_audit_log USING btree (created_at DESC);

--
-- Name: app_releases_app_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX app_releases_app_idx ON public.app_releases USING btree (app_id, version_code DESC);

--
-- Name: apps_category_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX apps_category_idx ON public.apps USING btree (category_id);

--
-- Name: apps_search_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX apps_search_idx ON public.apps USING gin (to_tsvector('simple'::regconfig, ((name || ' '::text) || short_desc)));

--
-- Name: apps_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX apps_status_idx ON public.apps USING btree (status);

--
-- Name: ba_account_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ba_account_user_id_idx ON public.ba_account USING btree ("userId");

--
-- Name: ba_session_token_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ba_session_token_key ON public.ba_session USING btree (token);

--
-- Name: ba_session_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ba_session_user_id_idx ON public.ba_session USING btree ("userId");

--
-- Name: ba_user_email_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ba_user_email_key ON public.ba_user USING btree (email);

--
-- Name: ba_verification_identifier_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ba_verification_identifier_idx ON public.ba_verification USING btree (identifier);

--
-- Name: developers_name_lower_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX developers_name_lower_key ON public.developers USING btree (lower(name));

--
-- Name: diary_entries_user_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX diary_entries_user_date_idx ON public.diary_entries USING btree (user_id, entry_date DESC);

--
-- Name: diary_friendships_pair_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX diary_friendships_pair_key ON public.diary_friendships USING btree (LEAST(requester_id, addressee_id), GREATEST(requester_id, addressee_id));

--
-- Name: diary_reports_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX diary_reports_status_idx ON public.diary_reports USING btree (status, created_at DESC);

--
-- Name: downloads_dedupe_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX downloads_dedupe_idx ON public.downloads USING btree (release_id, device_hash, created_at DESC);

--
-- Name: profiles_friend_code_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX profiles_friend_code_key ON public.profiles USING btree (friend_code);

--
-- Name: app_releases app_releases_signing; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER app_releases_signing BEFORE INSERT OR UPDATE OF status, sha256, signing_cert_sha256, version_code ON public.app_releases FOR EACH ROW EXECUTE FUNCTION public.enforce_release_signing();

--
-- Name: apps apps_touch; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER apps_touch BEFORE UPDATE ON public.apps FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

--
-- Name: diary_entries diary_entries_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER diary_entries_updated_at BEFORE UPDATE ON public.diary_entries FOR EACH ROW EXECUTE FUNCTION public.diary_entries_set_updated_at();

--
-- Name: ba_user on_ba_user_created; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER on_ba_user_created AFTER INSERT ON public.ba_user FOR EACH ROW EXECUTE FUNCTION public.handle_new_ba_user();

--
-- Name: reviews reviews_rating; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER reviews_rating AFTER INSERT OR DELETE OR UPDATE ON public.reviews FOR EACH ROW EXECUTE FUNCTION public.refresh_app_rating();

--
-- Name: reviews reviews_touch; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER reviews_touch BEFORE UPDATE ON public.reviews FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

--
-- Name: admin_audit_log admin_audit_log_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_audit_log
    ADD CONSTRAINT admin_audit_log_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

--
-- Name: app_releases app_releases_app_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.app_releases
    ADD CONSTRAINT app_releases_app_id_fkey FOREIGN KEY (app_id) REFERENCES public.apps(id) ON DELETE CASCADE;

--
-- Name: app_releases app_releases_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.app_releases
    ADD CONSTRAINT app_releases_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.profiles(id);

--
-- Name: apps apps_category_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.apps
    ADD CONSTRAINT apps_category_id_fkey FOREIGN KEY (category_id) REFERENCES public.categories(id);

--
-- Name: apps apps_developer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.apps
    ADD CONSTRAINT apps_developer_id_fkey FOREIGN KEY (developer_id) REFERENCES public.developers(user_id);

--
-- Name: ba_account ba_account_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ba_account
    ADD CONSTRAINT "ba_account_userId_fkey" FOREIGN KEY ("userId") REFERENCES public.ba_user(id) ON DELETE CASCADE;

--
-- Name: ba_session ba_session_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ba_session
    ADD CONSTRAINT "ba_session_userId_fkey" FOREIGN KEY ("userId") REFERENCES public.ba_user(id) ON DELETE CASCADE;

--
-- Name: developers developers_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.developers
    ADD CONSTRAINT developers_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: diary_blocks diary_blocks_blocked_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diary_blocks
    ADD CONSTRAINT diary_blocks_blocked_id_fkey FOREIGN KEY (blocked_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: diary_blocks diary_blocks_blocker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diary_blocks
    ADD CONSTRAINT diary_blocks_blocker_id_fkey FOREIGN KEY (blocker_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: diary_entries diary_entries_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diary_entries
    ADD CONSTRAINT diary_entries_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: diary_friendships diary_friendships_addressee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diary_friendships
    ADD CONSTRAINT diary_friendships_addressee_id_fkey FOREIGN KEY (addressee_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: diary_friendships diary_friendships_requester_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diary_friendships
    ADD CONSTRAINT diary_friendships_requester_id_fkey FOREIGN KEY (requester_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: diary_reports diary_reports_reported_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diary_reports
    ADD CONSTRAINT diary_reports_reported_user_id_fkey FOREIGN KEY (reported_user_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

--
-- Name: diary_reports diary_reports_reporter_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diary_reports
    ADD CONSTRAINT diary_reports_reporter_id_fkey FOREIGN KEY (reporter_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: downloads downloads_release_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.downloads
    ADD CONSTRAINT downloads_release_id_fkey FOREIGN KEY (release_id) REFERENCES public.app_releases(id) ON DELETE CASCADE;

--
-- Name: downloads downloads_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.downloads
    ADD CONSTRAINT downloads_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

--
-- Name: mfa_totp mfa_totp_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mfa_totp
    ADD CONSTRAINT mfa_totp_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.ba_user(id) ON DELETE CASCADE;

--
-- Name: profiles profiles_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_id_fkey FOREIGN KEY (id) REFERENCES public.ba_user(id) ON DELETE CASCADE;

--
-- Name: review_reports review_reports_reporter_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.review_reports
    ADD CONSTRAINT review_reports_reporter_id_fkey FOREIGN KEY (reporter_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: review_reports review_reports_review_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.review_reports
    ADD CONSTRAINT review_reports_review_id_fkey FOREIGN KEY (review_id) REFERENCES public.reviews(id) ON DELETE CASCADE;

--
-- Name: reviews reviews_app_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_app_id_fkey FOREIGN KEY (app_id) REFERENCES public.apps(id) ON DELETE CASCADE;

--
-- Name: reviews reviews_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: admin_audit_log; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.admin_audit_log ENABLE ROW LEVEL SECURITY;

--
-- Name: app_releases; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.app_releases ENABLE ROW LEVEL SECURITY;

--
-- Name: apps; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.apps ENABLE ROW LEVEL SECURITY;

--
-- Name: apps apps_admin_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY apps_admin_all ON public.apps USING (public.is_admin()) WITH CHECK (public.is_admin());

--
-- Name: apps apps_select_owner; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY apps_select_owner ON public.apps FOR SELECT USING ((developer_id = auth.uid()));

--
-- Name: apps apps_select_public; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY apps_select_public ON public.apps FOR SELECT USING (((status = 'published'::public.app_status) AND (NOT admin_only)));

--
-- Name: ba_account; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ba_account ENABLE ROW LEVEL SECURITY;

--
-- Name: ba_account ba_account_auth; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ba_account_auth ON public.ba_account TO ttech_auth USING (true) WITH CHECK (true);

--
-- Name: ba_session; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ba_session ENABLE ROW LEVEL SECURITY;

--
-- Name: ba_session ba_session_auth; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ba_session_auth ON public.ba_session TO ttech_auth USING (true) WITH CHECK (true);

--
-- Name: ba_user; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ba_user ENABLE ROW LEVEL SECURITY;

--
-- Name: ba_user ba_user_auth; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ba_user_auth ON public.ba_user TO ttech_auth USING (true) WITH CHECK (true);

--
-- Name: ba_verification; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ba_verification ENABLE ROW LEVEL SECURITY;

--
-- Name: ba_verification ba_verification_auth; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ba_verification_auth ON public.ba_verification TO ttech_auth USING (true) WITH CHECK (true);

--
-- Name: categories; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;

--
-- Name: categories categories_admin_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY categories_admin_all ON public.categories USING (public.is_admin()) WITH CHECK (public.is_admin());

--
-- Name: categories categories_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY categories_select ON public.categories FOR SELECT USING (true);

--
-- Name: developers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.developers ENABLE ROW LEVEL SECURITY;

--
-- Name: developers developers_admin_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY developers_admin_all ON public.developers USING (public.is_admin()) WITH CHECK (public.is_admin());

--
-- Name: developers developers_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY developers_select ON public.developers FOR SELECT USING (((user_id = auth.uid()) OR public.is_admin()));

--
-- Name: developers developers_select_public; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY developers_select_public ON public.developers FOR SELECT USING ((status = 'approved'::public.developer_status));

--
-- Name: diary_blocks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.diary_blocks ENABLE ROW LEVEL SECURITY;

--
-- Name: diary_blocks diary_blocks_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY diary_blocks_delete ON public.diary_blocks FOR DELETE USING ((blocker_id = auth.uid()));

--
-- Name: diary_blocks diary_blocks_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY diary_blocks_insert ON public.diary_blocks FOR INSERT WITH CHECK ((blocker_id = auth.uid()));

--
-- Name: diary_blocks diary_blocks_not_banned; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY diary_blocks_not_banned ON public.diary_blocks AS RESTRICTIVE TO authenticated USING ((NOT public.is_banned())) WITH CHECK ((NOT public.is_banned()));

--
-- Name: diary_blocks diary_blocks_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY diary_blocks_select ON public.diary_blocks FOR SELECT USING ((blocker_id = auth.uid()));

--
-- Name: diary_entries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.diary_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: diary_entries diary_entries_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY diary_entries_delete ON public.diary_entries FOR DELETE USING ((user_id = auth.uid()));

--
-- Name: diary_entries diary_entries_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY diary_entries_insert ON public.diary_entries FOR INSERT WITH CHECK ((user_id = auth.uid()));

--
-- Name: diary_entries diary_entries_not_banned; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY diary_entries_not_banned ON public.diary_entries AS RESTRICTIVE TO authenticated USING (((NOT public.is_banned()) AND ((user_id = auth.uid()) OR (NOT public.is_user_banned(user_id))))) WITH CHECK ((NOT public.is_banned()));

--
-- Name: diary_entries diary_entries_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY diary_entries_select ON public.diary_entries FOR SELECT TO authenticated USING (((user_id = auth.uid()) OR ((NOT public.diary_blocked_between(auth.uid(), user_id)) AND ((auth.uid() = ANY (mentioned_user_ids)) OR (visibility = 'public'::public.diary_visibility) OR ((visibility = 'friends'::public.diary_visibility) AND public.diary_are_friends(auth.uid(), user_id))))));

--
-- Name: diary_entries diary_entries_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY diary_entries_update ON public.diary_entries FOR UPDATE USING ((user_id = auth.uid())) WITH CHECK ((user_id = auth.uid()));

--
-- Name: diary_friendships; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.diary_friendships ENABLE ROW LEVEL SECURITY;

--
-- Name: diary_friendships diary_friendships_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY diary_friendships_delete ON public.diary_friendships FOR DELETE USING (((requester_id = auth.uid()) OR (addressee_id = auth.uid())));

--
-- Name: diary_friendships diary_friendships_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY diary_friendships_insert ON public.diary_friendships FOR INSERT TO authenticated WITH CHECK (((requester_id = auth.uid()) AND (status = 'pending'::public.diary_friend_status) AND (responded_at IS NULL) AND (NOT public.is_banned()) AND (NOT public.diary_blocked_between(requester_id, addressee_id))));

--
-- Name: diary_friendships diary_friendships_not_banned; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY diary_friendships_not_banned ON public.diary_friendships AS RESTRICTIVE TO authenticated USING ((NOT public.is_banned())) WITH CHECK ((NOT public.is_banned()));

--
-- Name: diary_friendships diary_friendships_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY diary_friendships_select ON public.diary_friendships FOR SELECT USING (((requester_id = auth.uid()) OR (addressee_id = auth.uid())));

--
-- Name: diary_friendships diary_friendships_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY diary_friendships_update ON public.diary_friendships FOR UPDATE TO authenticated USING ((addressee_id = auth.uid())) WITH CHECK ((addressee_id = auth.uid()));

--
-- Name: diary_reports; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.diary_reports ENABLE ROW LEVEL SECURITY;

--
-- Name: diary_reports diary_reports_not_banned; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY diary_reports_not_banned ON public.diary_reports AS RESTRICTIVE TO authenticated USING ((NOT public.is_banned())) WITH CHECK ((NOT public.is_banned()));

--
-- Name: diary_reports diary_reports_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY diary_reports_select ON public.diary_reports FOR SELECT USING ((reporter_id = auth.uid()));

--
-- Name: downloads; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.downloads ENABLE ROW LEVEL SECURITY;

--
-- Name: mfa_totp; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.mfa_totp ENABLE ROW LEVEL SECURITY;

--
-- Name: mfa_totp mfa_totp_auth; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY mfa_totp_auth ON public.mfa_totp TO ttech_auth USING (true) WITH CHECK (true);

--
-- Name: profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: profiles profiles_admin_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY profiles_admin_all ON public.profiles USING (public.is_admin()) WITH CHECK (public.is_admin());

--
-- Name: profiles profiles_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY profiles_select ON public.profiles FOR SELECT USING (((id = auth.uid()) OR public.is_admin()));

--
-- Name: profiles profiles_select_auth; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY profiles_select_auth ON public.profiles FOR SELECT TO ttech_auth USING (true);

--
-- Name: profiles profiles_update_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY profiles_update_self ON public.profiles FOR UPDATE TO authenticated USING (((id = auth.uid()) AND (NOT public.is_banned()))) WITH CHECK (((id = auth.uid()) AND (NOT public.is_banned())));

--
-- Name: app_releases releases_admin_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY releases_admin_all ON public.app_releases USING (public.is_admin()) WITH CHECK (public.is_admin());

--
-- Name: app_releases releases_select_owner; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY releases_select_owner ON public.app_releases FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.apps a
  WHERE ((a.id = app_releases.app_id) AND (a.developer_id = auth.uid())))));

--
-- Name: app_releases releases_select_public; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY releases_select_public ON public.app_releases FOR SELECT USING (((status = 'published'::public.release_status) AND (EXISTS ( SELECT 1
   FROM public.apps a
  WHERE ((a.id = app_releases.app_id) AND (a.status = 'published'::public.app_status) AND (NOT a.admin_only))))));

--
-- Name: review_reports; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.review_reports ENABLE ROW LEVEL SECURITY;

--
-- Name: review_reports review_reports_admin_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY review_reports_admin_all ON public.review_reports USING (public.is_admin()) WITH CHECK (public.is_admin());

--
-- Name: review_reports review_reports_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY review_reports_insert ON public.review_reports FOR INSERT WITH CHECK ((reporter_id = auth.uid()));

--
-- Name: review_reports review_reports_not_banned; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY review_reports_not_banned ON public.review_reports AS RESTRICTIVE TO authenticated USING ((NOT public.is_banned())) WITH CHECK ((NOT public.is_banned()));

--
-- Name: reviews; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;

--
-- Name: reviews reviews_admin_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY reviews_admin_all ON public.reviews USING (public.is_admin()) WITH CHECK (public.is_admin());

--
-- Name: reviews reviews_delete_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY reviews_delete_self ON public.reviews FOR DELETE USING ((user_id = auth.uid()));

--
-- Name: reviews reviews_insert_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY reviews_insert_self ON public.reviews FOR INSERT WITH CHECK (((user_id = auth.uid()) AND (status = 'visible'::public.review_status)));

--
-- Name: reviews reviews_not_banned; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY reviews_not_banned ON public.reviews AS RESTRICTIVE TO authenticated USING ((NOT public.is_banned())) WITH CHECK ((NOT public.is_banned()));

--
-- Name: reviews reviews_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY reviews_select ON public.reviews FOR SELECT USING (((status = 'visible'::public.review_status) OR (user_id = auth.uid()) OR public.is_admin()));

--
-- Name: reviews reviews_update_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY reviews_update_self ON public.reviews FOR UPDATE TO authenticated USING (((user_id = auth.uid()) AND (status = 'visible'::public.review_status) AND (NOT public.is_banned()))) WITH CHECK (((user_id = auth.uid()) AND (status = 'visible'::public.review_status) AND (NOT public.is_banned())));

--
-- Name: SCHEMA public; Type: ACL; Schema: -; Owner: -
--

GRANT USAGE ON SCHEMA public TO anon;
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT USAGE ON SCHEMA public TO service_role;
GRANT USAGE ON SCHEMA public TO ttech_auth;

--
-- Name: FUNCTION admin_list_users(p_q text, p_banned_only boolean, p_limit integer, p_offset integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_list_users(p_q text, p_banned_only boolean, p_limit integer, p_offset integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_list_users(p_q text, p_banned_only boolean, p_limit integer, p_offset integer) TO service_role;

--
-- Name: FUNCTION diary_are_friends(a uuid, b uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.diary_are_friends(a uuid, b uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.diary_are_friends(a uuid, b uuid) TO authenticated;
GRANT ALL ON FUNCTION public.diary_are_friends(a uuid, b uuid) TO service_role;

--
-- Name: FUNCTION diary_block_user(p_target uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.diary_block_user(p_target uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.diary_block_user(p_target uuid) TO authenticated;
GRANT ALL ON FUNCTION public.diary_block_user(p_target uuid) TO service_role;

--
-- Name: FUNCTION diary_blocked_between(a uuid, b uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.diary_blocked_between(a uuid, b uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.diary_blocked_between(a uuid, b uuid) TO authenticated;
GRANT ALL ON FUNCTION public.diary_blocked_between(a uuid, b uuid) TO service_role;

--
-- Name: FUNCTION diary_delete_my_account(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.diary_delete_my_account() FROM PUBLIC;
GRANT ALL ON FUNCTION public.diary_delete_my_account() TO authenticated;
GRANT ALL ON FUNCTION public.diary_delete_my_account() TO service_role;

--
-- Name: FUNCTION diary_entries_set_updated_at(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.diary_entries_set_updated_at() TO anon;
GRANT ALL ON FUNCTION public.diary_entries_set_updated_at() TO authenticated;
GRANT ALL ON FUNCTION public.diary_entries_set_updated_at() TO service_role;

--
-- Name: FUNCTION diary_find_by_friend_code(p_code text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.diary_find_by_friend_code(p_code text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.diary_find_by_friend_code(p_code text) TO authenticated;
GRANT ALL ON FUNCTION public.diary_find_by_friend_code(p_code text) TO service_role;

--
-- Name: FUNCTION diary_report_entry(p_entry_id uuid, p_reason text, p_detail text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.diary_report_entry(p_entry_id uuid, p_reason text, p_detail text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.diary_report_entry(p_entry_id uuid, p_reason text, p_detail text) TO authenticated;
GRANT ALL ON FUNCTION public.diary_report_entry(p_entry_id uuid, p_reason text, p_detail text) TO service_role;

--
-- Name: FUNCTION enforce_release_signing(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.enforce_release_signing() TO anon;
GRANT ALL ON FUNCTION public.enforce_release_signing() TO authenticated;
GRANT ALL ON FUNCTION public.enforce_release_signing() TO service_role;

--
-- Name: FUNCTION generate_friend_code(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.generate_friend_code() TO anon;
GRANT ALL ON FUNCTION public.generate_friend_code() TO authenticated;
GRANT ALL ON FUNCTION public.generate_friend_code() TO service_role;

--
-- Name: FUNCTION handle_new_ba_user(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.handle_new_ba_user() FROM PUBLIC;
GRANT ALL ON FUNCTION public.handle_new_ba_user() TO service_role;

--
-- Name: FUNCTION handle_new_user(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.handle_new_user() TO anon;
GRANT ALL ON FUNCTION public.handle_new_user() TO authenticated;
GRANT ALL ON FUNCTION public.handle_new_user() TO service_role;

--
-- Name: FUNCTION is_admin(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.is_admin() TO anon;
GRANT ALL ON FUNCTION public.is_admin() TO authenticated;
GRANT ALL ON FUNCTION public.is_admin() TO service_role;

--
-- Name: FUNCTION is_approved_developer(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.is_approved_developer() TO anon;
GRANT ALL ON FUNCTION public.is_approved_developer() TO authenticated;
GRANT ALL ON FUNCTION public.is_approved_developer() TO service_role;

--
-- Name: FUNCTION is_banned(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.is_banned() TO authenticated;
GRANT ALL ON FUNCTION public.is_banned() TO service_role;

--
-- Name: FUNCTION is_user_banned(p_user uuid); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.is_user_banned(p_user uuid) TO authenticated;
GRANT ALL ON FUNCTION public.is_user_banned(p_user uuid) TO service_role;

--
-- Name: FUNCTION record_download(p_release_id uuid, p_user_id uuid, p_device_hash text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_download(p_release_id uuid, p_user_id uuid, p_device_hash text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_download(p_release_id uuid, p_user_id uuid, p_device_hash text) TO service_role;

--
-- Name: FUNCTION refresh_app_rating(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.refresh_app_rating() TO anon;
GRANT ALL ON FUNCTION public.refresh_app_rating() TO authenticated;
GRANT ALL ON FUNCTION public.refresh_app_rating() TO service_role;

--
-- Name: FUNCTION touch_updated_at(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.touch_updated_at() TO anon;
GRANT ALL ON FUNCTION public.touch_updated_at() TO authenticated;
GRANT ALL ON FUNCTION public.touch_updated_at() TO service_role;

--
-- Name: TABLE admin_audit_log; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.admin_audit_log TO service_role;

--
-- Name: SEQUENCE admin_audit_log_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.admin_audit_log_id_seq TO anon;
GRANT ALL ON SEQUENCE public.admin_audit_log_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.admin_audit_log_id_seq TO service_role;

--
-- Name: TABLE app_releases; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.app_releases TO anon;
GRANT ALL ON TABLE public.app_releases TO authenticated;
GRANT ALL ON TABLE public.app_releases TO service_role;

--
-- Name: TABLE apps; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.apps TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN ON TABLE public.apps TO authenticated;
GRANT ALL ON TABLE public.apps TO service_role;

--
-- Name: TABLE ba_account; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.ba_account TO service_role;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.ba_account TO ttech_auth;

--
-- Name: TABLE ba_session; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.ba_session TO service_role;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.ba_session TO ttech_auth;

--
-- Name: TABLE ba_user; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.ba_user TO service_role;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.ba_user TO ttech_auth;

--
-- Name: TABLE ba_verification; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.ba_verification TO service_role;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.ba_verification TO ttech_auth;

--
-- Name: TABLE categories; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.categories TO anon;
GRANT ALL ON TABLE public.categories TO authenticated;
GRANT ALL ON TABLE public.categories TO service_role;

--
-- Name: SEQUENCE categories_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.categories_id_seq TO anon;
GRANT ALL ON SEQUENCE public.categories_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.categories_id_seq TO service_role;

--
-- Name: TABLE developers; Type: ACL; Schema: public; Owner: -
--

GRANT INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN,UPDATE ON TABLE public.developers TO anon;
GRANT INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN,UPDATE ON TABLE public.developers TO authenticated;
GRANT ALL ON TABLE public.developers TO service_role;

--
-- Name: COLUMN developers.user_id; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(user_id) ON TABLE public.developers TO anon;
GRANT SELECT(user_id) ON TABLE public.developers TO authenticated;

--
-- Name: COLUMN developers.name; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(name) ON TABLE public.developers TO anon;
GRANT SELECT(name) ON TABLE public.developers TO authenticated;

--
-- Name: COLUMN developers.website; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(website) ON TABLE public.developers TO anon;
GRANT SELECT(website) ON TABLE public.developers TO authenticated;

--
-- Name: COLUMN developers.status; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(status) ON TABLE public.developers TO anon;
GRANT SELECT(status) ON TABLE public.developers TO authenticated;

--
-- Name: COLUMN developers.verified_at; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(verified_at) ON TABLE public.developers TO anon;
GRANT SELECT(verified_at) ON TABLE public.developers TO authenticated;

--
-- Name: COLUMN developers.created_at; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(created_at) ON TABLE public.developers TO anon;
GRANT SELECT(created_at) ON TABLE public.developers TO authenticated;

--
-- Name: TABLE diary_blocks; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.diary_blocks TO anon;
GRANT ALL ON TABLE public.diary_blocks TO authenticated;
GRANT ALL ON TABLE public.diary_blocks TO service_role;

--
-- Name: TABLE diary_entries; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.diary_entries TO anon;
GRANT ALL ON TABLE public.diary_entries TO authenticated;
GRANT ALL ON TABLE public.diary_entries TO service_role;

--
-- Name: TABLE diary_friendships; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.diary_friendships TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN ON TABLE public.diary_friendships TO authenticated;
GRANT ALL ON TABLE public.diary_friendships TO service_role;

--
-- Name: COLUMN diary_friendships.status; Type: ACL; Schema: public; Owner: -
--

GRANT UPDATE(status) ON TABLE public.diary_friendships TO authenticated;

--
-- Name: COLUMN diary_friendships.responded_at; Type: ACL; Schema: public; Owner: -
--

GRANT UPDATE(responded_at) ON TABLE public.diary_friendships TO authenticated;

--
-- Name: TABLE profiles; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.profiles TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN ON TABLE public.profiles TO authenticated;
GRANT ALL ON TABLE public.profiles TO service_role;

--
-- Name: COLUMN profiles.id; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(id) ON TABLE public.profiles TO ttech_auth;

--
-- Name: COLUMN profiles.display_name; Type: ACL; Schema: public; Owner: -
--

GRANT UPDATE(display_name) ON TABLE public.profiles TO authenticated;

--
-- Name: COLUMN profiles.role; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(role) ON TABLE public.profiles TO ttech_auth;

--
-- Name: COLUMN profiles.banned_at; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(banned_at) ON TABLE public.profiles TO ttech_auth;

--
-- Name: TABLE diary_public_profiles; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.diary_public_profiles TO anon;
GRANT ALL ON TABLE public.diary_public_profiles TO authenticated;
GRANT ALL ON TABLE public.diary_public_profiles TO service_role;

--
-- Name: TABLE diary_reports; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.diary_reports TO anon;
GRANT SELECT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN,UPDATE ON TABLE public.diary_reports TO authenticated;
GRANT ALL ON TABLE public.diary_reports TO service_role;

--
-- Name: TABLE downloads; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.downloads TO anon;
GRANT ALL ON TABLE public.downloads TO authenticated;
GRANT ALL ON TABLE public.downloads TO service_role;

--
-- Name: SEQUENCE downloads_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.downloads_id_seq TO anon;
GRANT ALL ON SEQUENCE public.downloads_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.downloads_id_seq TO service_role;

--
-- Name: TABLE latest_releases; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.latest_releases TO anon;
GRANT ALL ON TABLE public.latest_releases TO authenticated;
GRANT ALL ON TABLE public.latest_releases TO service_role;

--
-- Name: TABLE mfa_totp; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.mfa_totp TO service_role;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.mfa_totp TO ttech_auth;

--
-- Name: TABLE review_reports; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.review_reports TO anon;
GRANT ALL ON TABLE public.review_reports TO authenticated;
GRANT ALL ON TABLE public.review_reports TO service_role;

--
-- Name: SEQUENCE review_reports_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.review_reports_id_seq TO anon;
GRANT ALL ON SEQUENCE public.review_reports_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.review_reports_id_seq TO service_role;

--
-- Name: TABLE reviews; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.reviews TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN ON TABLE public.reviews TO authenticated;
GRANT ALL ON TABLE public.reviews TO service_role;

--
-- Name: COLUMN reviews.rating; Type: ACL; Schema: public; Owner: -
--

GRANT UPDATE(rating) ON TABLE public.reviews TO authenticated;

--
-- Name: COLUMN reviews.body; Type: ACL; Schema: public; Owner: -
--

GRANT UPDATE(body) ON TABLE public.reviews TO authenticated;

--
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: public; Owner: -
--

--
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: public; Owner: -
--

--
-- Name: DEFAULT PRIVILEGES FOR FUNCTIONS; Type: DEFAULT ACL; Schema: public; Owner: -
--

--
-- Name: DEFAULT PRIVILEGES FOR FUNCTIONS; Type: DEFAULT ACL; Schema: public; Owner: -
--

--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: public; Owner: -
--

--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: public; Owner: -
--

--
-- PostgreSQL database dump complete
--

