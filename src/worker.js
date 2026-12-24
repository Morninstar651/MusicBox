// Serves the site and forwards POST /api/search to Tavily
// Genius searches inside lyrics. Unofficial endpoint, so any failure falls back to Tavily.
async function searchGenius(line) {
  try {
    const response = await fetch(
      `https://genius.com/api/search/lyric?per_page=5&q=${encodeURIComponent(line)}`,
      { headers: { "Accept": "application/json", "User-Agent": "Mozilla/5.0 (compatible; MusicBox/1.0)" } });
    if (!response.ok) {
      console.log("Genius error", response.status);
      return [];
    }
    const data = await response.json();
    return (data.response?.sections || [])
      .flatMap(section => section.hits || [])
      .filter(hit => hit.result?.title && hit.result?.primary_artist?.name)
      .map(hit => ({
        title: `${hit.result.primary_artist.name} - ${hit.result.title} Lyrics`,
        // Only used to check the match, never shown on the page
        raw_content: (hit.highlights || []).map(h => h.value).join("\n")
      }));
  } catch (error) {
    console.log("Genius error", String(error));
    return [];
  }
}

async function search(request, env) {
  let query, line;
  try {
    ({ query, line } = await request.json());
  } catch {
    return Response.json({}, { status: 400 });
  }
  if (typeof query !== "string" || !query.trim()) return Response.json({}, { status: 400 });

  if (typeof line === "string" && line.trim()) {
    const results = await searchGenius(line.slice(0, 200));
    if (results.length) return Response.json({ results });
  }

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
      include_domains: ["genius.com", "azlyrics.com", "lyricstranslate.com"]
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
