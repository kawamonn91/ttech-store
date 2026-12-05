# Better Auth のメモ(フェーズ4 の 4-1 で確かめたこと)

## 版
- `better-auth` 1.7.29(2026-11-28 公開)。`@better-auth/core` などの中身も同じ版の組。
- 一緒に入れたもの: `bcryptjs` 3.0.3(型を同梱しているので `@types/bcryptjs` は入れない)、`qrcode` 1.5.4、`otplib` 13.6.0(devDependencies から dependencies に移した)。

## 手順書との違い
- **`@better-auth/cli` は入れない。** 安定版の最新が 1.4.22 で、中に古い `better-auth` 1.4.22 を抱えている(本体 1.7 と組が合わない)。4-2 の SQL は、本体の `better-auth/db` の `getSchema`・`getAuthTables`(この版にある)で表と列を確かめて手で書く。
- **`web/.npmrc` に `legacy-peer-deps=true` を置いた。** better-auth は、使っていない枠組み(`@sveltejs/kit`・`@tanstack/react-start` など)を「任意の peer」に挙げている。npm 11 はそれらの peer(vite 8)まで解こうとして、vitest 3 が使う vite 7 と衝突し、`npm install` が止まる(1.4.22 でも同じ)。vitest を 5 に上げれば解けるが、テストの土台が大きく変わるのでこのフェーズではしない。CI の `npm ci` も同じ `.npmrc` を読むので、手元と食い違わない。

## 確かめた名前(すべてこの版にある)
| 使うもの | 名前 |
|---|---|
| 本体 | `betterAuth` from `"better-auth"` |
| Next.js | `toNextJsHandler`・`nextCookies` from `"better-auth/next-js"` |
| Bearer | `bearer` from `"better-auth/plugins"` |
| ブラウザ | `createAuthClient` from `"better-auth/react"` |
| パスワード | `hashPassword`・`verifyPassword` from `"better-auth/crypto"` |
| 表の定義 | `getSchema`・`getAuthTables` from `"better-auth/db"`(`getMigrations` はこの入口には無い。手順書でも使わない) |
| 設定 | `modelName`・`fields`・`session.additionalFields`・`session.expiresIn`・`session.updateAge`・`emailAndPassword.password.hash`/`verify`・`emailAndPassword.requireEmailVerification`・`emailVerification.sendVerificationEmail`・`socialProviders.google`・`account.accountLinking`・`advanced.database.generateId`(`"uuid"` も指定できる)・`databaseHooks` |
| サーバーの呼び出し | `auth.api.signInEmail`・`signUpEmail`・`signInSocial`・`getSession`・`signOut`。`returnHeaders` もある |

## Google の IDトークンの nonce
`@better-auth/core/dist/social-providers/google.mjs` の `verifyGoogleIdToken`:
```js
if (nonce && jwtClaims.nonce !== nonce) return null;
```
- 渡した `nonce` を、トークンの `nonce` と**そのまま**比べる(ハッシュしない)。
- 今のアプリは、Google に「元の nonce の SHA-256(16進)」を渡し、Supabase には「元の nonce」を送っている(Supabase がハッシュして比べる)。トークンに入っているのはハッシュの方。
- **4-7 の互換 API は、受け取った元の nonce を SHA-256(16進)にしてから `idToken: { token, nonce }` に渡す。**
- **`nonce` を渡さないと確認そのものを飛ばす**(`nonce &&`)。互換 API は、nonce の無い要求を 400 で断る(使い回された IDトークンでのログインを防ぐため)。テストもそれを確かめる。
