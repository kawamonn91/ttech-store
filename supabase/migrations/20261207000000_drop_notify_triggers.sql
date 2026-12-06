-- フェーズ5: 運営への通知を Web の処理に移したので、pg_net で Web を呼んでいた DB のトリガーを外す。
-- 通知は、書き込んだ Web の処理(日記の通報・開発者の登録)が直接送る(src/lib/notify.ts の notifyAdmin)。
-- pg_net の拡張は消さない(Supabase 自身が使っている可能性があるため。フェーズ6 の新しい DB には最初から入れない)。

drop trigger if exists diary_reports_notify on public.diary_reports;
drop trigger if exists review_reports_notify on public.review_reports;
drop trigger if exists developers_notify on public.developers;

drop function if exists private.trg_notify_diary_report();
drop function if exists private.trg_notify_review_report();
drop function if exists private.trg_notify_developer();
drop function if exists private.notify_admin(text, text);

-- 本番にだけ入っていた通知先の URL と共有シークレット。もう使わない
drop table if exists private.notify_settings;
