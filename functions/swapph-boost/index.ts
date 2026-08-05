// Creates a Telegram Stars invoice for lifting a listing to the top of the feed.
// The payment itself is confirmed in the bot webhook (pre_checkout_query and
// successful_payment) — never trust the client callback for granting the boost.
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const BOT_TOKEN = Deno.env.get('SWAPPH_BOT_TOKEN')!
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

export const BOOST_STARS = 30
export const BOOST_DAYS = 7

function callerId(auth: string | null): string {
  try {
    const jwt = (auth || '').replace('Bearer ', '')
    return JSON.parse(atob(jwt.split('.')[1])).sub || ''
  } catch {
    return ''
  }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })

  try {
    const userId = callerId(req.headers.get('Authorization'))
    if (!userId) return json({ error: 'Unauthorized' }, 401)

    const { listingId } = await req.json()
    if (!listingId) return json({ error: 'listingId required' }, 400)

    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/listings?id=eq.${listingId}` +
        `&select=id,title,user_id,is_active,is_hidden`,
      { headers: { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}` } },
    )
    const rows = await res.json()
    if (!rows?.length) return json({ error: 'Not found' }, 404)

    const listing = rows[0]
    if (listing.user_id !== userId) return json({ error: 'Forbidden' }, 403)
    // Paying to lift something nobody can see would be a scam on our side.
    if (!listing.is_active || listing.is_hidden) {
      return json({ error: 'Listing is not visible in the feed' }, 400)
    }

    const tgRes = await fetch(
      `https://api.telegram.org/bot${BOT_TOKEN}/createInvoiceLink`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Поднять объявление',
          description: `«${listing.title}» будет наверху ленты ${BOOST_DAYS} дней`,
          payload: `boost:${listing.id}:${BOOST_DAYS}`,
          provider_token: '', // empty means Telegram Stars
          currency: 'XTR',
          prices: [{ label: 'Boost', amount: BOOST_STARS }],
        }),
      },
    )
    const out = await tgRes.json()
    if (!out.ok) return json({ error: out.description || 'Telegram refused' }, 502)

    return json({ link: out.result, stars: BOOST_STARS, days: BOOST_DAYS })
  } catch (e) {
    console.error(e)
    return json({ error: e.message }, 500)
  }
})
