// Sends a freshly posted listing to the admin for approval.
// New listings are hidden by default (see listings.is_hidden), so nothing
// reaches the feed until the admin taps Approve in Telegram.
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const BOT_TOKEN = Deno.env.get('SWAPPH_BOT_TOKEN')!
const ADMIN_ID = Deno.env.get('SWAPPH_ADMIN_TELEGRAM_ID')!
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

const TYPE_LABEL: Record<string, string> = {
  swap: 'Обмен', sale: 'Продажа', free: 'Даром',
}

function esc(s: string) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const { listingId } = await req.json()
    if (!listingId) throw new Error('listingId required')

    const url = `${SUPABASE_URL}/rest/v1/listings?id=eq.${listingId}` +
      `&select=id,title,description,category,type,price,size,condition,location,city,` +
      `listing_photos(url,order_index),users(name,telegram_handle)`

    const res = await fetch(url, {
      headers: { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}` },
    })
    const rows = await res.json()
    if (!rows?.length) throw new Error('Listing not found')

    const l = rows[0]
    const author = l.users?.telegram_handle
      ? `@${l.users.telegram_handle}`
      : (l.users?.name || '—')

    const lines = [
      `<b>${esc(l.title)}</b>`,
      `${TYPE_LABEL[l.type] || l.type}${l.price ? ` · ${l.price} ฿` : ''}`,
      `${esc(l.category)}${l.size ? ` · ${esc(l.size)}` : ''}${l.condition ? ` · ${esc(l.condition)}` : ''}`,
      `📍 ${esc(l.city)}${l.location ? `, ${esc(l.location)}` : ''}`,
      `👤 ${esc(author)}`,
    ]
    if (l.description) lines.push('', esc(l.description))
    const caption = lines.join('\n')

    const photos = (l.listing_photos || []).sort(
      (a: any, b: any) => a.order_index - b.order_index,
    )

    const keyboard = {
      inline_keyboard: [[
        { text: '✅ Опубликовать', callback_data: `ok:${l.id}` },
        { text: '🗑 Отклонить', callback_data: `no:${l.id}` },
      ]],
    }

    const method = photos.length ? 'sendPhoto' : 'sendMessage'
    const body: Record<string, unknown> = {
      chat_id: ADMIN_ID,
      parse_mode: 'HTML',
      reply_markup: keyboard,
    }
    if (photos.length) {
      body.photo = photos[0].url
      body.caption = caption
    } else {
      body.text = caption
    }

    await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })

    return new Response(JSON.stringify({ ok: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  } catch (e) {
    console.error(e)
    return new Response(JSON.stringify({ error: e.message }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})
