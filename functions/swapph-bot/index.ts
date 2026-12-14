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

  if (data.startsWith('as:')) {
    await spamButton(cb, { db, tg })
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

import { guard, spamButton, CHAT } from './guard.mjs'

function isMarket(m: any) {
  return m.chat?.username?.toLowerCase() === CHAT && ['group', 'supergroup'].includes(m.chat.type)
}

// A failure in the spam guard must not stop the rest of the bot.
async function checkSpam(m: any) {
  try {
    return await guard(m, { db, tg, adminId: ADMIN_ID })
  } catch (e) {
    console.error('spam guard', e)
    return false
  }
}
function seeksItem(value: string) {
  const t = value.toLowerCase().replace(/ё/g,'е').replace(/\s+/g,' ').trim()
  if (!t || /(?:^|[^\p{L}])(?:продам|продаю|продаем|сдам|предлагаю|уже наш[её]л[аи]?|больше не ищу)(?=$|[^\p{L}])/u.test(t)) return false
  if (/(?:ищу|ищем|нуж(?:ен|на|ны|но)|куплю|где (?:найти|купить))\s+(?:(?:хорош\p{L}*|опытн\p{L}*|срочно|недорог\p{L}*)\s+)*(?:работ|жиль|дом(?:ик)?(?:\s|$)|квартир|комнат|врач|водител|попутчик|мастер(?:а|\s)|психолог|нян|такси|билет|совет|контакт|человек|специалист|покупател|друз|компани|информаци|помощ|арендатор|подработ|учител|преподавател|тренер)/u.test(t)) return false
  return /(?:^|[^\p{L}])(?:никто|кто(?:[ -]?(?:нибудь|то))?|вы|может)\s+(?:(?:тут|случайно|здесь|из вас|сейчас|может|не)\s+)*(?:продает|продаете|продают)(?=$|[^\p{L}])|(?:^|[^\p{L}])(?:куплю|ищу|ищем|разыскиваю|где (?:можно )?купить)\s+(?:[^\s]+\s*)?\p{L}|(?:^|[^\p{L}])(?:у кого|есть ли у кого)(?:[ -](?:нибудь|то))?.{0,45}на продажу/u.test(t)
}
async function digest(s:string) {
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))
 return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('')
}
async function marketReply(m:any) {
 if(m.from?.is_bot || m.sender_chat || !seeksItem(m.text || m.caption || '')) return
 const key={chat_id:m.chat.id,message_id:m.message_id}
 const claim=await db('swapph_search_replies',{method:'POST',body:JSON.stringify(key)})
 if(claim.status===409)return
 if(!claim.ok)throw new Error('reservation failed')
 const form=new FormData()
 form.set('photo',APP_URL+'/assets/market-card.jpg')
 form.set('chat_id',String(m.chat.id))
 form.set('reply_parameters',JSON.stringify({message_id:m.message_id,allow_sending_without_reply:false}))
 if(m.is_topic_message)form.set('message_thread_id',String(m.message_thread_id))
 form.set('caption','Возможно, нужная вещь уже есть у кого-то рядом.')
 form.set('reply_markup',JSON.stringify({inline_keyboard:[[{text:'Поискать в умной ленте',url:'https://t.me/alexakpg_BOT/swapph'}]]}))
 const r=await fetch('https://api.telegram.org/bot'+BOT_TOKEN+'/sendPhoto',{method:'POST',body:form})
 if(!r.ok){console.error('market photo',r.status);if(r.status===429){await db('swapph_search_replies?chat_id=eq.'+m.chat.id+'&message_id=eq.'+m.message_id,{method:'DELETE'});throw new Error('rate limit')}}
}

serve(async (req) => {
  if(req.method==='POST' && req.headers.get('x-telegram-bot-api-secret-token')!==await digest('swapph-market-webhook-v1:'+BOT_TOKEN)) return new Response(null,{status:403})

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

    // A spammer can edit an innocent message into an ad, so edits are checked too.
    const edited = update.edited_message
    if (edited) {
      if (isMarket(edited)) await checkSpam(edited)
      return new Response('ok', { status: 200 })
    }

    const message = update.message
    if (!message) return new Response('ok', { status: 200 })

    if (message.successful_payment) {
      await handleSuccessfulPayment(message)
      return new Response('ok', { status: 200 })
    }

    if(isMarket(message)){
      if(await checkSpam(message)) return new Response('ok')
      try{await marketReply(message)}catch{return new Response(null,{status:503})}
      return new Response('ok')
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
