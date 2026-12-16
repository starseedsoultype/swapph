import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'

const BOT_TOKEN = Deno.env.get('SWAPPH_BOT_TOKEN')!
const APP_URL = 'https://t.me/alexakpg_BOT/swapph'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

// The title comes from a person, so it never goes into the message as markup.
function esc(s: string) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 })
  }

  try {
    const { ownerTelegramId, listingTitle, wanterName, wanterHandle } = await req.json()

    if (!ownerTelegramId || !listingTitle) {
      return new Response(JSON.stringify({ error: 'Missing fields' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }

    const name = esc(wanterName || 'Кто-то')
    // Telegram's own rule for a username. Anything else is not a handle and
    // is dropped, so no one can forge a link through this field.
    const handle = /^[A-Za-z0-9_]{5,32}$/.test(String(wanterHandle || ''))
      ? String(wanterHandle)
      : null

    const lines = [`👀 <b>${name}</b> хочет «${esc(listingTitle)}»`, '']
    if (handle) lines.push(`Написать: <a href="https://t.me/${handle}">@${handle}</a>`)
    lines.push(`<a href="${APP_URL}">Открыть SwapPH</a>`)
    const text = lines.join('\n')

    const tgRes = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: ownerTelegramId,
        text,
        parse_mode: 'HTML'
      })
    })

    const tgData = await tgRes.json()

    if (!tgData.ok) {
      console.error('Telegram error:', JSON.stringify(tgData))
      return new Response(JSON.stringify({ error: 'Telegram error', detail: tgData }), {
        status: 502,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }

    return new Response(JSON.stringify({ ok: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    })
  } catch (e) {
    return new Response(JSON.stringify({ error: e.message }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    })
  }
})
