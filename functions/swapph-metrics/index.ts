import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'

// No fallback on purpose: with the secret missing the door stays shut.
const ADMIN_PASSWORD = Deno.env.get('SWAPPH_ADMIN_PASSWORD')
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

async function query(path: string) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    headers: {
      'apikey': SERVICE_ROLE_KEY,
      'Authorization': `Bearer ${SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
    }
  })
  return res.json()
}

async function count(table: string, filter?: string) {
  const url = filter
    ? `${SUPABASE_URL}/rest/v1/${table}?${filter}&select=id`
    : `${SUPABASE_URL}/rest/v1/${table}?select=id`
  const res = await fetch(url, {
    headers: {
      'apikey': SERVICE_ROLE_KEY,
      'Authorization': `Bearer ${SERVICE_ROLE_KEY}`,
      'Prefer': 'count=exact',
      'Range-Unit': 'items',
      'Range': '0-0',
    }
  })
  const range = res.headers.get('content-range') || '0/0'
  const total = parseInt(range.split('/')[1] || '0')
  return isNaN(total) ? 0 : total
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }
  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 })
  }

  try {
    const { password } = await req.json()
    if (!ADMIN_PASSWORD || password !== ADMIN_PASSWORD) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }

    const [users, allListings, activeListings, wants, photos, recent, userCities, listingCities] = await Promise.all([
      count('users'),
      count('listings'),
      query('listings?is_active=eq.true&select=id,type,created_at'),
      count('wants'),
      count('listing_photos'),
      query('listings?is_active=eq.true&select=id,title,type,created_at,is_hidden,listing_photos(url,order_index)&order=created_at.desc&limit=10'),
      query('users?select=current_city'),
      query('listings?is_active=eq.true&is_hidden=eq.false&select=city'),
    ])

    const active = Array.isArray(activeListings) ? activeListings : []
    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()

    // City breakdown
    const uMap: Record<string, number> = {}
    if (Array.isArray(userCities)) {
      userCities.forEach((u: any) => {
        const c = u.current_city || 'phangan'
        uMap[c] = (uMap[c] || 0) + 1
      })
    }
    const lMap: Record<string, number> = {}
    if (Array.isArray(listingCities)) {
      listingCities.forEach((l: any) => {
        const c = l.city || 'phangan'
        lMap[c] = (lMap[c] || 0) + 1
      })
    }
    const allCities = Array.from(new Set([...Object.keys(uMap), ...Object.keys(lMap)]))
    const cityBreakdown = allCities
      .map(slug => ({ slug, users: uMap[slug] || 0, listings: lMap[slug] || 0 }))
      .sort((a, b) => b.users - a.users)

    return new Response(JSON.stringify({
      users,
      listings: {
        active: active.length,
        total: allListings,
        swap: active.filter((l: any) => l.type === 'swap').length,
        sale: active.filter((l: any) => l.type === 'sale').length,
        free: active.filter((l: any) => l.type === 'free').length,
        newThisWeek: active.filter((l: any) => l.created_at > weekAgo).length,
      },
      wants,
      photos,
      cityBreakdown,
      recent: Array.isArray(recent) ? recent : [],
    }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    })
  } catch (e) {
    return new Response(JSON.stringify({ error: e.message }), {
      status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    })
  }
})
