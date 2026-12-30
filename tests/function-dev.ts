// Runs the real server function with a pretend Shopify store
const real = globalThis.fetch, m = (a: string) => ({ shopMoney: { amount: a, currencyCode: 'SGD' } })
globalThis.fetch = (async (u: any, i: any) => { const url = String(u?.url ?? u)
  if (!url.includes('myshopify.com')) return real(u, i)
  if (url.includes('oauth')) return Response.json(String(i.body).includes('good') ? { access_token: 't', expires_in: 86399 } : { error: 'invalid_client' }, { status: String(i.body).includes('good') ? 200 : 400 })
  const b = JSON.parse(i.body); if (b.query.startsWith('{shop')) return Response.json({ data: { shop: { name: 'Pretend Store', currencyCode: 'SGD' }, currentAppInstallation: { accessScopes: [{ handle: 'read_orders' }] } } })
  const [, a, z] = b.variables.q.match(/>='(.*?)' .*<'(.*?)'/), at = Date.now() - 3 * 864e5, hit = Date.parse(a) <= at && at < Date.parse(z), line = (id: string, sku: string, q: number, g: string) => ({ id, sku, name: 'Pretend ' + sku, title: 'Pretend ' + sku, quantity: q, originalTotalSet: m(g), discountAllocations: [], taxLines: [] })
  return Response.json({ data: { orders: { pageInfo: { hasNextPage: false }, nodes: hit ? [{ id: 'g1', name: '#5001', createdAt: new Date(at).toISOString(), taxesIncluded: false, displayFinancialStatus: 'PAID', displayFulfillmentStatus: 'FULFILLED', lineItems: { pageInfo: { hasNextPage: false }, nodes: [line('l1', 'SH-1', 2, '40'), line('l2', 'SH-2', 1, '10')] }, refunds: [] }, { id: 'g0', name: '#4000', createdAt: '2020-01-01T00:00:00Z', displayFinancialStatus: 'PAID', lineItems: { pageInfo: { hasNextPage: false }, nodes: [line('l9', 'OLD', 1, '99')] }, refunds: [] }] : [] } } }) }) as typeof fetch
await import('../supabase/functions/tracker-api/index.ts')
