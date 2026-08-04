// Lets an owner delete one of their own listings for good.
// The client cannot do this directly: there are no DELETE policies on the
// tables, so every deletion goes through service_role here.
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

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

// verify_jwt is on, so the token is already proven valid by the platform.
// We only need the subject to know who is asking.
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

    // The listing must belong to the caller.
    const res = await db(`listings?id=eq.${listingId}&select=id,user_id`)
    const rows = await res.json()
    if (!rows?.length) return json({ error: 'Not found' }, 404)
    if (rows[0].user_id !== userId) return json({ error: 'Forbidden' }, 403)

    // Collect the storage paths before the rows disappear.
    const photosRes = await db(`listing_photos?listing_id=eq.${listingId}&select=url,thumb_url`)
    const photos = await photosRes.json()
    const paths: string[] = []
    for (const p of photos || []) {
      for (const u of [p.url, p.thumb_url]) {
        if (!u) continue
        const marker = '/listing-photos/'
        const i = u.indexOf(marker)
        if (i !== -1) paths.push(decodeURIComponent(u.slice(i + marker.length)))
      }
    }

    // Order matters because of the foreign keys.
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

    return json({ ok: true, photos_removed: paths.length })
  } catch (e) {
    console.error(e)
    return json({ error: e.message }, 500)
  }
})
