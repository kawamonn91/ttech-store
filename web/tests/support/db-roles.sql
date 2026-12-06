-- 手元・CI の DB だけで使うパスワード(ローカル専用の固定値)。ロールそのものは db/bootstrap.sql が作る。
-- ttech_web はそれ自体には権限がなく(noinherit)、トランザクションの中で anon・authenticated・service_role に切り替えて使う
alter role ttech_web login password 'local-only' noinherit;
-- Better Auth が DB につなぐロール
alter role ttech_auth login password 'local-only';
