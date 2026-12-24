// Serves the site and forwards POST /api/search to Tavily
async function search(request, env) {
  let query;
  try {
    ({ query } = await request.json());
  } catch {
    return Response.json({}, { status: 400 });
  }
  if (typeof query !== "string" || !query.trim()) return Response.json({}, { status: 400 });

  // Works without a key. Optional: add a TAVILY_API_KEY secret in Cloudflare for a higher limit.
  const auth = env.TAVILY_API_KEY
    ? { Authorization: `Bearer ${env.TAVILY_API_KEY}` }
    : { "X-Tavily-Access-Mode": "keyless" };

  const response = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...auth },
    body: JSON.stringify({
      query: query.slice(0, 400),
      max_results: 10,
      include_raw_content: true,
      include_domains: ["genius.com", "azlyrics.com"]
    })
  });
  if (!response.ok) console.log("Tavily error", response.status, await response.clone().text());
  return new Response(response.body, {
    status: response.status,
    headers: { "Content-Type": "application/json" }
  });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/search" && request.method === "POST") return search(request, env);
    return env.ASSETS.fetch(request);
  }
};
