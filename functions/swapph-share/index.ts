// Prepares one item as a ready-to-send Telegram message.
//
// The Mini App asks for a listing, this hands Telegram a finished photo card
// and gets back a short id. The app then calls WebApp.shareMessage(id) and
// Telegram shows its own chat picker. What lands in the chat is a real photo
// with a caption and a button, so there is no link preview to fight with.
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const BOT_TOKEN = Deno.env.get('SWAPPH_BOT_TOKEN')!
const ADMIN_ID = Deno.env.get('SWAPPH_ADMIN_TELEGRAM_ID')!
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const APP_LINK = 'https://t.me/alexakpg_BOT/swapph'

const LABELS = {
  ru: {
    swap: 'Обмен', sale: 'Продажа', free: 'Даром',
    open: '👗 Открыть в SwapPH',
  },
  en: {
    swap: 'Swap', sale: 'For sale', free: 'Free',
    open: '👗 Open in SwapPH',
  },
}

const CITY_NAMES: Record<string, string> = {
  phangan: 'Koh Phangan', samui: 'Koh Samui', bali: 'Bali',
  chiangmai: 'Chiang Mai', danang: 'Da Nang', tbilisi: 'Tbilisi',
}

const tg = async (method: string, body: unknown) => {
  const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return res.json()
}

const db = (path: string, init: RequestInit = {}) =>
  fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  })

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

function esc(s: unknown) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// The platform already verified the signature, so the payload can be trusted.
function callerId(authHeader: string | null): string | null {
  try {
    const payload = JSON.parse(atob((authHeader || '').replace('Bearer ', '').split('.')[1]))
    return payload.sub || null
  } catch {
    return null
  }
}

// Telegram accepts only JPEG behind photo_url. Half the library is WebP after
// the re-encode, so those go through the servers once and come back as a
// file_id, which has no format rule and is cached on the photo row.
async function photoFileId(photo: { id: string; url: string }) {
  const sent = await tg('sendPhoto', { chat_id: ADMIN_ID, photo: photo.url })
  const sizes = sent?.result?.photo
  if (!sent.ok || !sizes?.length) throw new Error(sent.description || 'sendPhoto failed')

  const fileId = sizes[sizes.length - 1].file_id

  // The id outlives the message, so the copy in the admin chat can go.
  await tg('deleteMessage', {
    chat_id: ADMIN_ID,
    message_id: sent.result.message_id,
  })

  await db(`listing_photos?id=eq.${photo.id}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ tg_file_id: fileId }),
  })

  return fileId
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

    const { listingId, lang } = await req.json()
    // Both ids go straight into a query string, so nothing but a uuid passes.
    if (!UUID.test(String(listingId || ''))) return json({ error: 'bad listingId' }, 400)
    if (!UUID.test(userId)) return json({ error: 'Unauthorized' }, 401)

    const L = LABELS[lang === 'en' ? 'en' : 'ru']

    const [userRows, listingRows] = await Promise.all([
      db(`users?id=eq.${userId}&select=telegram_id`).then(r => r.json()),
      db(
        `listings?id=eq.${listingId}&select=id,title,type,price,city,user_id,` +
        `is_active,is_hidden,listing_photos(id,url,thumb_url,order_index,tg_file_id)`,
      ).then(r => r.json()),
    ])

    const telegramId = userRows?.[0]?.telegram_id
    if (!telegramId) return json({ error: 'Unknown user' }, 401)

    const l = listingRows?.[0]
    if (!l) return json({ error: 'Listing not found' }, 404)

    // Nothing hidden or closed gets handed to a chat, unless it is your own.
    if (l.user_id !== userId && (l.is_active === false || l.is_hidden === true)) {
      return json({ error: 'Listing not shareable' }, 404)
    }

    const price = l.type === 'sale' && l.price ? ` · ${l.price} ฿` : ''
    const city = CITY_NAMES[l.city] || l.city || ''
    const caption =
      `<b>${esc(l.title)}</b>\n` +
      `${L[l.type as keyof typeof L] || esc(l.type)}${price}` +
      (city ? `\n📍 ${esc(city)}` : '')

    const keyboard = {
      inline_keyboard: [[{ text: L.open, url: `${APP_LINK}?startapp=i_${l.id}` }]],
    }

    const photos = (l.listing_photos || []).sort(
      (a: any, b: any) => a.order_index - b.order_index,
    )
    const photo = photos[0]

    let result: Record<string, unknown>

    if (!photo) {
      result = {
        type: 'article',
        id: l.id,
        title: l.title,
        input_message_content: { message_text: caption, parse_mode: 'HTML' },
        reply_markup: keyboard,
      }
    } else if (/\.jpe?g($|\?)/i.test(photo.url)) {
      result = {
        type: 'photo',
        id: l.id,
        photo_url: photo.url,
        thumbnail_url: photo.url,
        caption,
        parse_mode: 'HTML',
        reply_markup: keyboard,
      }
    } else {
      // A cached photo is also type "photo", it just carries a file_id.
      result = {
        type: 'photo',
        id: l.id,
        photo_file_id: photo.tg_file_id || (await photoFileId(photo)),
        caption,
        parse_mode: 'HTML',
        reply_markup: keyboard,
      }
    }

    const prepared = await tg('savePreparedInlineMessage', {
      user_id: telegramId,
      result,
      allow_user_chats: true,
      allow_group_chats: true,
      allow_channel_chats: true,
    })

    if (!prepared.ok) {
      console.error('savePreparedInlineMessage', prepared)
      return json({ error: prepared.description || 'Telegram refused' }, 502)
    }

    return json({ id: prepared.result.id, expires_at: prepared.result.expiration_date })
  } catch (e) {
    console.error(e)
    return json({ error: e.message }, 500)
  }
})
