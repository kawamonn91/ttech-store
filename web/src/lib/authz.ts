import { sql, type RawBuilder, type SqlBool } from "kysely";

/**
 * 「誰が何を読み書きできるか」の判定のうち、SQL の条件にするもの(フェーズ7)。
 * DB の RLS のポリシーと同じ決まりを、Web のコードの側に書く。対応は docs/supabase-removal/authz-map.md。
 */

/**
 * 日記の投稿(diary_entries)を、この人(viewerId)が見られるか。diary_entries_select と diary_entries_not_banned と同じ:
 * 自分の投稿か、ブロックの関係が無く・書いた人が BAN 中でなく・(メンションされている/公開/友達限定で友達)。
 * from に diary_entries を(別名なしで)含む問い合わせの where に使う。
 */
export function diaryEntryVisibleTo(viewerId: string): RawBuilder<SqlBool> {
  const me = sql`${viewerId}::uuid`;
  return sql<SqlBool>`(
    diary_entries.user_id = ${me}
    or (
      not exists (
        select 1 from public.diary_blocks b
        where (b.blocker_id = ${me} and b.blocked_id = diary_entries.user_id)
           or (b.blocker_id = diary_entries.user_id and b.blocked_id = ${me})
      )
      and not exists (select 1 from public.profiles p where p.id = diary_entries.user_id and p.banned_at is not null)
      and (
        ${me} = any (diary_entries.mentioned_user_ids)
        or diary_entries.visibility = 'public'
        or (
          diary_entries.visibility = 'friends'
          and exists (
            select 1 from public.diary_friendships f
            where f.status = 'accepted'
              and ((f.requester_id = ${me} and f.addressee_id = diary_entries.user_id)
                or (f.requester_id = diary_entries.user_id and f.addressee_id = ${me}))
          )
        )
      )
    )
  )`;
}

/** a と b の間に、どちらかからのブロックがあるか(diary_blocked_between と同じ) */
export function diaryBlockedBetween(a: string, b: string): RawBuilder<SqlBool> {
  return sql<SqlBool>`exists (
    select 1 from public.diary_blocks
    where (blocker_id = ${a}::uuid and blocked_id = ${b}::uuid) or (blocker_id = ${b}::uuid and blocked_id = ${a}::uuid)
  )`;
}
