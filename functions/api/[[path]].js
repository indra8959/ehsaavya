const API_ORIGIN = 'https://api.ehsaavya.com';

export async function onRequest({ request }) {
  const incoming = new URL(request.url);
  const upstream = new URL(API_ORIGIN);
  upstream.pathname = incoming.pathname;
  upstream.search = incoming.search;

  try {
    const result = await fetch(new Request(upstream, request), { redirect: 'manual' });
    const response = new Response(result.body, result);
    response.headers.set('Cache-Control', 'no-store');
    return response;
  } catch {
    return Response.json({ detail: 'The Ehsaavya API is temporarily unavailable.' }, {
      status: 502,
      headers: { 'Cache-Control': 'no-store' },
    });
  }
}
