import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'

const BOT_TOKEN = Deno.env.get('SWAPPH_BOT_TOKEN')!
const ADMIN_ID = Deno.env.get('SWAPPH_ADMIN_TELEGRAM_ID') || ''
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const APP_URL = 'https://starseedsoultype.github.io/swapph'

const tg = (method: string, body: unknown) =>
  fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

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

async function sendMessage(chatId: number, text: string, buttonText: string) {
  await tg('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: [[{ text: buttonText, web_app: { url: APP_URL } }]],
    },
  })
}

// Approve: the listing becomes visible in the feed.
async function approve(listingId: string) {
  await db(`listings?id=eq.${listingId}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ is_hidden: false }),
  })
}

// Reject: the listing is removed for good, together with its photos.
// Order matters because of the foreign keys.
async function reject(listingId: string) {
  const res = await db(`listing_photos?listing_id=eq.${listingId}&select=url,thumb_url`)
  const photos = await res.json()

  const paths: string[] = []
  for (const p of photos || []) {
    for (const u of [p.url, p.thumb_url]) {
      if (!u) continue
      const marker = '/listing-photos/'
      const i = u.indexOf(marker)
      if (i !== -1) paths.push(decodeURIComponent(u.slice(i + marker.length)))
    }
  }

  await db(`wants?listing_id=eq.${listingId}`, { method: 'DELETE' })
  await db(`listing_photos?listing_id=eq.${listingId}`, { method: 'DELETE' })
  await db(`listings?id=eq.${listingId}`, { method: 'DELETE' })

  if (paths.length) {
    await fetch(`${SUPABASE_URL}/storage/v1/object/listing-photos`, {
      method: 'DELETE',
      headers: {
        apikey: SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ prefixes: paths }),
    })
  }
}

async function handleCallback(cb: any) {
  const data: string = cb.data || ''
  const fromId = String(cb.from?.id || '')

  // Only the admin may moderate.
  if (!ADMIN_ID || fromId !== ADMIN_ID) {
    await tg('answerCallbackQuery', { callback_query_id: cb.id, text: 'Недоступно' })
    return
  }

  const [action, listingId] = data.split(':')
  if (!listingId || (action !== 'ok' && action !== 'no')) {
    await tg('answerCallbackQuery', { callback_query_id: cb.id })
    return
  }

  // Grab the author before the row disappears.
  const res = await db(`listings?id=eq.${listingId}&select=title,users(telegram_id)`)
  const rows = await res.json()
  const listing = rows?.[0]
  const authorId = listing?.users?.telegram_id

  let note: string
  if (action === 'ok') {
    await approve(listingId)
    note = '✅ Опубликовано'
    if (authorId) {
      await sendMessage(
        authorId,
        'Твоё объявление опубликовано и его уже видно в ленте.',
        '👗 Открыть SwapPH',
      )
    }
  } else {
    await reject(listingId)
    note = '🗑 Отклонено и удалено'
    if (authorId) {
      await sendMessage(
        authorId,
        'Твоё объявление не прошло проверку и было удалено. ' +
          'Если это ошибка, просто напиши мне.',
        '👗 Открыть SwapPH',
      )
    }
  }

  await tg('answerCallbackQuery', { callback_query_id: cb.id, text: note })

  // Replace the buttons with the outcome so the card cannot be acted on twice.
  await tg('editMessageReplyMarkup', {
    chat_id: cb.message.chat.id,
    message_id: cb.message.message_id,
    reply_markup: { inline_keyboard: [[{ text: note, callback_data: 'done' }]] },
  })
}

// Telegram Stars: the boost is granted here, on the server, never from the
// client callback. Telegram expects an answer to pre_checkout within 10s.
async function handleSuccessfulPayment(message: any) {
  const sp = message.successful_payment
  const [kind, listingId, days] = String(sp.invoice_payload || '').split(':')
  if (kind !== 'boost' || !listingId) return

  const until = new Date(Date.now() + Number(days || 7) * 86400_000).toISOString()

  await db(`listings?id=eq.${listingId}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ promoted_until: until }),
  })

  await db('payments', {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      telegram_id: message.from?.id,
      listing_id: listingId,
      kind: 'boost',
      stars: sp.total_amount,
      charge_id: sp.telegram_payment_charge_id,
    }),
  })

  await sendMessage(
    message.chat.id,
    `Объявление поднято наверх ленты на ${days} дней. Спасибо 🌴`,
    '👗 Открыть SwapPH',
  )
}

serve(async (req) => {
  if (req.method !== 'POST') return new Response('ok', { status: 200 })

  try {
    const update = await req.json()

    if (update.pre_checkout_query) {
      await tg('answerPreCheckoutQuery', {
        pre_checkout_query_id: update.pre_checkout_query.id,
        ok: true,
      })
      return new Response('ok', { status: 200 })
    }

    if (update.callback_query) {
      await handleCallback(update.callback_query)
      return new Response('ok', { status: 200 })
    }

    const message = update.message
    if (!message) return new Response('ok', { status: 200 })

    if (message.successful_payment) {
      await handleSuccessfulPayment(message)
      return new Response('ok', { status: 200 })
    }

    const chatId = message.chat.id
    const isRu = (message.from?.language_code || 'ru') === 'ru'

    if (isRu) {
      await sendMessage(
        chatId,
        'Открой SwapPH, чтобы обменять, продать или отдать вещи в своём городе.',
        '👗 Открыть SwapPH',
      )
    } else {
      await sendMessage(
        chatId,
        'Open SwapPH to swap, sell, or give away pre-loved items in your city.',
        '👗 Open SwapPH',
      )
    }

    return new Response('ok', { status: 200 })
  } catch (e) {
    console.error(e)
    return new Response('ok', { status: 200 })
  }
})
