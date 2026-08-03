// One-off broadcast to owners of active listings.
// Guarded: only a caller holding the service_role key may run it.
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'

const BOT_TOKEN = Deno.env.get('SWAPPH_BOT_TOKEN')!
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const APP_URL = 'https://starseedsoultype.github.io/swapph'

const TEXT_RU = `Привет! Ты выкладывала вещи в SwapPH, и они всё ещё в ленте.

Загляни, пожалуйста, актуально ли это. Если вещь уже нашла нового хозяина, её легко убрать: открой профиль, нажми на своё объявление и удали.

Так в ленте останется только то, что действительно свободно, и людям будет проще найти нужное.

Александра`

const TEXT_EN = `Hi! You posted some things on SwapPH and they are still in the feed.

Could you check whether they are still available? If something already found a new owner, you can remove it: open your profile, tap the listing and delete it.

That way the feed keeps only what is really free, and it gets easier for everyone to find things.

Alexandra`

function roleOf(auth: string | null): string {
  try {
    const jwt = (auth || '').replace('Bearer ', '')
    const payload = JSON.parse(atob(jwt.split('.')[1]))
    return payload.role || ''
  } catch {
    return ''
  }
}

serve(async (req) => {
  if (roleOf(req.headers.get('Authorization')) !== 'service_role') {
    return new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 })
  }

  const { dryRun } = await req.json().catch(() => ({ dryRun: false }))

  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/listings?is_active=eq.true&is_hidden=eq.false` +
      `&select=user_id,language,users(telegram_id,name)`,
    { headers: { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}` } },
  )
  const rows = await res.json()

  // One entry per owner; language decided by their own listings.
  const owners = new Map<number, { name: string; en: number; ru: number }>()
  for (const r of rows) {
    const id = r.users?.telegram_id
    if (!id) continue
    const o = owners.get(id) || { name: r.users?.name || '', en: 0, ru: 0 }
    if (r.language === 'en') o.en++
    else o.ru++
    owners.set(id, o)
  }

  if (dryRun) {
    return new Response(
      JSON.stringify({ owners: owners.size, listings: rows.length }),
      { headers: { 'Content-Type': 'application/json' } },
    )
  }

  const sent: string[] = []
  const blocked: string[] = []

  for (const [chatId, o] of owners) {
    const text = o.en > o.ru ? TEXT_EN : TEXT_RU
    const label = o.en > o.ru ? '👗 Open SwapPH' : '👗 Открыть SwapPH'
    const r = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        reply_markup: { inline_keyboard: [[{ text: label, web_app: { url: APP_URL } }]] },
      }),
    })
    const out = await r.json()
    if (out.ok) sent.push(o.name)
    else blocked.push(`${o.name}: ${out.description}`)
  }

  return new Response(
    JSON.stringify({ owners: owners.size, sent: sent.length, sent_to: sent, failed: blocked }),
    { headers: { 'Content-Type': 'application/json' } },
  )
})
