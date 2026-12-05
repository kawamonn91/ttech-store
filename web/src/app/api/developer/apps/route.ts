import { DEVELOPER_LIMITS } from "@/lib/app-rules";
import { asService, isUniqueViolation } from "@/lib/db";
import { categoryExists, CreateAppBody, firstIssue, nameProblem, packageProblem, requireDeveloper, slugProblem, suggestSlug } from "@/lib/developer";
import { internalError, jsonError, jsonOk, parseJsonBody } from "@/lib/http";

/**
 * 新しいアプリを登録する(まだ非公開の下書き)。APKをアップロードして自動審査を通ると、公開される。
 * パッケージ名は、OS・他社・運営のものが予約されていて使えない。1人あたりの本数にも上限がある。
 */
export async function POST(request: Request) {
  const auth = await requireDeveloper();
  if ("response" in auth) return auth.response;
  const { user } = auth;

  const body = await parseJsonBody(request, CreateAppBody);
  if (!body.success) return jsonError(firstIssue(body.error), 400);
  const input = body.data;

  const problem = nameProblem(input.name) ?? packageProblem(input.packageName) ?? (input.slug ? slugProblem(input.slug) : null);
  if (problem) return jsonError(problem, 400);

  try {
    const problemResponse = await asService(async (trx) => {
      const { count } = await trx
        .selectFrom("apps")
        .select((eb) => eb.fn.countAll<number>().as("count"))
        .where("developer_id", "=", user.id)
        .executeTakeFirstOrThrow();
      if (Number(count) >= DEVELOPER_LIMITS.maxApps) {
        return jsonError(`登録できるアプリは1人${DEVELOPER_LIMITS.maxApps}本までです。使わないアプリは運営にご連絡ください`, 403, { code: "app_limit" });
      }
      if (input.categoryId && !(await categoryExists(trx, input.categoryId))) return jsonError("カテゴリが見つかりません", 400);
      return null;
    });
    if (problemResponse) return problemResponse;

    const slugGiven = !!input.slug;
    let slug = input.slug ?? suggestSlug(input.packageName);
    if (slugProblem(slug)) slug = `${slug}-app`;

    // URL用の名前が自動で決めたものなら、すでに使われていても、ランダムな接尾辞を付けて1回だけやり直す
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const created = await asService((trx) =>
          trx
            .insertInto("apps")
            .values({
              slug,
              package_name: input.packageName,
              developer_id: user.id,
              name: input.name,
              short_desc: input.shortDesc,
              description: input.description,
              category_id: input.categoryId ?? null,
              status: "draft",
            })
            .returning(["id", "slug"])
            .executeTakeFirstOrThrow(),
        );
        return jsonOk({ id: created.id, slug });
      } catch (error) {
        const e = error as { code?: string; message: string; constraint?: string };
        if (!isUniqueViolation(e)) throw error;
        if (/package_name/.test(`${e.constraint ?? ""} ${e.message}`)) return jsonError("このパッケージ名は、すでに登録されています", 409);
        if (slugGiven || attempt === 1) return jsonError("このURL用の名前は、すでに使われています。別の名前にしてください", 409);
      }
      slug = `${slug.slice(0, 50)}-${Math.random().toString(36).slice(2, 6)}`;
    }
    return jsonError("アプリを登録できませんでした", 500);
  } catch (e) {
    return internalError(e);
  }
}
