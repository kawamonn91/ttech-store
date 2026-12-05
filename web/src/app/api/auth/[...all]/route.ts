import { toNextJsHandler } from "better-auth/next-js";
import { auth } from "@/lib/auth";

// Better Auth のルート(ログイン・登録・Google のコールバック・セッションなど)。中身は Better Auth に任せる。
// 環境変数を読むのは初めて呼ばれたときにする(ビルドのときに読まないため)
const handler = () => toNextJsHandler(auth());

export const GET = (request: Request) => handler().GET(request);
export const POST = (request: Request) => handler().POST(request);
