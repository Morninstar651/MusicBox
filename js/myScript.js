/* ---------- Shared data ---------- */
const GENRES = ["Pop","Rock","Hip-Hop","Rap","R&B","Jazz","Blues","Classical","Electronic",
  "Metal","Indie","Folk","Reggae","Country","Lo-fi","Turkish Pop","Turkish Rock","Arabesque","Turkish Folk"];

// Fill the genre dropdowns
function fillGenres(selectId, emptyLabel){
  const sel = document.getElementById(selectId);
  sel.innerHTML = "";
  const first = new Option(emptyLabel, "");
  sel.add(first);
  GENRES.forEach(g => sel.add(new Option(g, g)));
}
fillGenres("lyricsGenre", "Any");
fillGenres("rouletteGenre", "All (completely random)");

const pick = arr => arr[Math.floor(Math.random() * arr.length)];
const shuffle = arr => [...arr].sort(() => Math.random() - 0.5);
const wait = ms => new Promise(r => setTimeout(r, ms));

/* ---------- Tabs ---------- */
document.querySelectorAll("nav button").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("nav button, section").forEach(e => e.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById(btn.dataset.tab).classList.add("active");
    window.scrollTo({top:0, behavior:"smooth"});
  });
});

/* ---------- iTunes Search API (JSONP, avoids CORS issues) ---------- */
function itunes(term, limit = 30, extra = ""){
  return new Promise((resolve, reject) => {
    const cb = "cb" + Date.now() + Math.floor(Math.random() * 1e4);
    const s = document.createElement("script");
    const timer = setTimeout(() => { cleanup(); reject(new Error("Request timed out")); }, 10000);
    function cleanup(){ clearTimeout(timer); delete window[cb]; s.remove(); }
    window[cb] = data => { cleanup(); resolve(data.results || []); };
    s.onerror = () => { cleanup(); reject(new Error("Connection error")); };
    s.src = `https://itunes.apple.com/search?term=${encodeURIComponent(term)}` +
            `&media=music&entity=song&limit=${limit}${extra}&callback=${cb}`;
    document.body.appendChild(s);
  });
}

/* ---------- Track cards ---------- */
function renderTracks(container, tracks){
  container.innerHTML = "";
  if(!tracks.length){
    container.innerHTML = '<p class="msg">No results found, please try again.</p>';
    return;
  }
  tracks.forEach(t => {
    const card = document.createElement("div");
    card.className = "track";

    const img = document.createElement("img");
    img.src = (t.artworkUrl100 || "").replace("100x100", "200x200");
    img.alt = "";
    if(!t.artworkUrl100) img.hidden = true;

    const info = document.createElement("div");
    info.className = "info";

    const name = document.createElement("div");
    name.className = "name";
    name.textContent = t.trackName;

    const artist = document.createElement("div");
    artist.className = "artist";
    artist.textContent = [t.artistName, t.primaryGenreName].filter(Boolean).join(" · ");

    const links = document.createElement("div");
    const yt = document.createElement("a");
    yt.href = "https://www.youtube.com/results?search_query=" +
              encodeURIComponent(`${t.artistName} ${t.trackName}`);
    yt.target = "_blank"; yt.rel = "noopener";
    yt.textContent = "▶ Open on YouTube";
    links.appendChild(yt);
    if(t.trackViewUrl){
      const ap = document.createElement("a");
      ap.href = t.trackViewUrl; ap.target = "_blank"; ap.rel = "noopener";
      ap.textContent = "Apple Music";
      links.appendChild(ap);
    }

    const audio = document.createElement("audio");
    audio.controls = true;
    audio.preload = "none";
    audio.src = t.previewUrl;
    // Play only one preview at a time
    audio.addEventListener("play", () => {
      document.querySelectorAll("audio").forEach(a => { if(a !== audio) a.pause(); });
    });

    info.append(name, artist, links);
    card.append(img, info);
    if(t.previewUrl) card.append(audio);
    container.appendChild(card);
  });
}

const withPreview = list => list.filter(t => t.previewUrl);

/* ---------- 1) Lyrics search (web search via Tavily) ---------- */
const keyBox = document.getElementById("keyBox");
const keyInput = document.getElementById("keyInput");
const storage = {
  get(){ try{ return localStorage.getItem("tavilyKey") || ""; }catch(e){ return ""; } },
  set(v){ try{ v ? localStorage.setItem("tavilyKey", v) : localStorage.removeItem("tavilyKey"); }catch(e){} }
};
let apiKey = storage.get();
keyBox.hidden = !!apiKey;

async function webSearch(query){
  const r = await fetch("https://api.tavily.com/search", {
    method:"POST",
    headers:{"Content-Type":"application/json", "Authorization":`Bearer ${apiKey}`},
    body:JSON.stringify({query, max_results:10, include_domains:["genius.com","azlyrics.com"]})
  });
  if(r.status === 401){
    apiKey = ""; storage.set(""); keyBox.hidden = false;
    throw new Error("The API key was rejected. Please enter it again.");
  }
  if(!r.ok) throw new Error(`Search failed (${r.status})`);
  return (await r.json()).results || [];
}

// "Artist - Song Lyrics | Genius Lyrics" -> {artist, song}
function parseTitle(title){
  const clean = title.split("|")[0].replace(/\s+lyrics\b.*$/i, "").trim();
  const parts = clean.split(/\s+[-–—]\s+/);
  if(parts.length < 2 || /^genius\b/i.test(parts[0])) return null;
  return {artist:parts[0].trim(), song:parts.slice(1).join(" - ").trim()};
}

// Add artwork and a preview from iTunes when it has the same artist
async function toTrack({artist, song}){
  const simple = x => x.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  try{
    const list = await itunes(`${artist} ${song}`, 5);
    const hit = list.find(t => simple(t.artistName).includes(simple(artist)) &&
                               simple(t.trackName).includes(simple(song)));
    if(hit) return hit;
  }catch(e){}
  return {artistName:artist, trackName:song};
}

document.getElementById("lyricsBtn").addEventListener("click", async () => {
  const btn = document.getElementById("lyricsBtn");
  const lyrics = document.getElementById("lyricsInput").value.trim();
  const genre  = document.getElementById("lyricsGenre").value;
  const status = document.getElementById("lyricsStatus");
  const list   = document.getElementById("lyricsTracks");
  const say = (text, isError) => {
    status.textContent = text;
    status.className = isError ? "msg error" : "msg";
  };
  list.innerHTML = "";

  if(!lyrics) return say("Please type a few words of the lyrics first.", true);
  if(!apiKey){
    apiKey = keyInput.value.trim();
    if(!apiKey){ keyBox.hidden = false; return say("Please enter your Tavily API key.", true); }
    storage.set(apiKey); keyBox.hidden = true; keyInput.value = "";
  }

  btn.disabled = true;
  say("Searching the web...");
  try{
    const results = await webSearch(`"${lyrics}" ${genre} song lyrics`);
    const seen = new Set();
    const songs = results.map(r => parseTitle(r.title)).filter(x => {
      if(!x) return false;
      const id = `${x.artist}|${x.song}`.toLowerCase();
      return !seen.has(id) && seen.add(id);
    }).slice(0, 5);
    if(!songs.length) return say("No matching song found. Try a different or longer line.", true);
    renderTracks(list, await Promise.all(songs.map(toTrack)));
    say("Best matches from the web:");
  }catch(e){
    say(`Something went wrong: ${e.message}`, true);
  }finally{
    btn.disabled = false;
  }
});

/* ---------- 2) Weather mix ---------- */
// Open-Meteo weather codes -> mood + search terms
function moodFromWeather(code, temp){
  if(code === 0 || code === 1)
    return temp >= 30
      ? {text:"Sunny and very hot", emoji:"🔥", terms:["tropical house","reggae","latin pop","summer hits"]}
      : {text:"Sunny", emoji:"☀️", terms:["feel good pop","summer hits","upbeat pop","dance pop"]};
  if(code === 2 || code === 3)
    return {text:"Cloudy", emoji:"☁️", terms:["indie pop","chill pop","alternative","dream pop"]};
  if(code === 45 || code === 48)
    return {text:"Foggy", emoji:"🌫️", terms:["ambient","lo-fi beats","downtempo","trip hop"]};
  if([51,53,55,56,57,61,63,65,66,67,80,81,82].includes(code))
    return {text:"Rainy", emoji:"🌧️", terms:["smooth jazz","acoustic","lo-fi chill","rainy day"]};
  if([71,73,75,77,85,86].includes(code))
    return {text:"Snowy", emoji:"❄️", terms:["piano","classical","winter","cozy acoustic"]};
  if([95,96,99].includes(code))
    return {text:"Stormy", emoji:"⛈️", terms:["rock","hard rock","metal","epic soundtrack"]};
  return {text:"Changeable", emoji:"🌤️", terms:["pop","indie","chill"]};
}

async function weatherForCoords(lat, lon, placeName){
  const out = document.getElementById("weatherOut");
  const list = document.getElementById("weatherTracks");
  out.innerHTML = '<p class="msg">Getting the weather...</p>';
  list.innerHTML = "";
  try{
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code`);
    const d = await r.json();
    const temp = Math.round(d.current.temperature_2m);
    const mood = moodFromWeather(d.current.weather_code, temp);
    const term = pick(mood.terms);

    out.innerHTML = "";
    const box = document.createElement("div");
    box.className = "weather";
    box.textContent = `${mood.emoji} ${placeName}: ${mood.text}, ${temp}°C — here are some "${term}" songs.`;
    out.appendChild(box);

    const results = withPreview(await itunes(term, 40));
    renderTracks(list, shuffle(results).slice(0, 6));
  }catch(e){
    out.innerHTML = `<p class="msg error">Something went wrong: ${e.message}</p>`;
  }
}

document.getElementById("cityBtn").addEventListener("click", async () => {
  const city = document.getElementById("cityInput").value.trim();
  const out = document.getElementById("weatherOut");
  if(!city){ out.innerHTML = '<p class="msg error">Please enter a city.</p>'; return; }
  out.innerHTML = '<p class="msg">Looking up the city...</p>';
  try{
    const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=en`);
    const d = await r.json();
    if(!d.results || !d.results.length){
      out.innerHTML = '<p class="msg error">City not found.</p>'; return;
    }
    const p = d.results[0];
    weatherForCoords(p.latitude, p.longitude, p.name);
  }catch(e){
    out.innerHTML = `<p class="msg error">Something went wrong: ${e.message}</p>`;
  }
});

document.getElementById("geoBtn").addEventListener("click", () => {
  const out = document.getElementById("weatherOut");
  if(!navigator.geolocation){ out.innerHTML = '<p class="msg error">Your browser does not support location.</p>'; return; }
  out.innerHTML = '<p class="msg">Getting your location...</p>';
  navigator.geolocation.getCurrentPosition(
    pos => weatherForCoords(pos.coords.latitude, pos.coords.longitude, "Your location"),
    () => { out.innerHTML = '<p class="msg error">Location permission denied. Try typing a city.</p>'; }
  );
});

/* ---------- 3) Music roulette ---------- */
// Searching iTunes for a genre name matches titles, not genres, so pick by artist instead
const GENRE_ARTISTS = {
  "Pop":["Dua Lipa","Taylor Swift","The Weeknd","Ariana Grande","Harry Styles","Michael Jackson"],
  "Rock":["Queen","AC/DC","Foo Fighters","The Rolling Stones","Led Zeppelin","Nirvana"],
  "Hip-Hop":["OutKast","A Tribe Called Quest","Kanye West","Lauryn Hill","De La Soul"],
  "Rap":["Eminem","Kendrick Lamar","Nas","2Pac","J. Cole"],
  "R&B":["SZA","Frank Ocean","Alicia Keys","Usher","The Weeknd"],
  "Jazz":["Miles Davis","John Coltrane","Bill Evans","Chet Baker","Ella Fitzgerald"],
  "Blues":["B.B. King","Muddy Waters","John Lee Hooker","Howlin' Wolf","Buddy Guy"],
  "Classical":["Ludovico Einaudi","Yo-Yo Ma","Lang Lang","Berliner Philharmoniker","Martha Argerich"],
  "Electronic":["Daft Punk","Deadmau5","The Chemical Brothers","Kraftwerk","Disclosure"],
  "Metal":["Metallica","Iron Maiden","Megadeth","Black Sabbath","Slipknot"],
  "Indie":["Arctic Monkeys","Tame Impala","The Strokes","Mac DeMarco","Beach House"],
  "Folk":["Bob Dylan","Simon & Garfunkel","Nick Drake","Fleet Foxes","Joan Baez"],
  "Reggae":["Bob Marley","Peter Tosh","Toots & The Maytals","Burning Spear"],
  "Country":["Johnny Cash","Dolly Parton","Willie Nelson","Luke Combs","George Strait"],
  "Lo-fi":["Idealism","Jinsang","Kupla","Tomppabeats","potsu"],
  "Turkish Pop":["Tarkan","Sezen Aksu","Kenan Doğulu","Sertab Erener","Mustafa Sandal"],
  "Turkish Rock":["Duman","maNga","mor ve ötesi","Teoman","Şebnem Ferah","Barış Manço"],
  "Arabesque":["Müslüm Gürses","Orhan Gencebay","Ferdi Tayfur","İbrahim Tatlıses"],
  "Turkish Folk":["Neşet Ertaş","Aşık Veysel","Arif Sağ","Musa Eroğlu","Belkıs Akkale"]
};

// Compare names ignoring case, accents and punctuation
const plain = x => x.toLocaleLowerCase("tr").replace(/ı/g, "i")
  .normalize("NFD").replace(/[^\p{L}\p{N}]/gu, "");

async function songForGenre(genre){
  const extra = "&attribute=artistTerm" + (/^(Turkish|Arabesque)/.test(genre) ? "&country=TR" : "");
  // If one artist returns nothing, try another
  for(const artist of shuffle(GENRE_ARTISTS[genre]).slice(0, 3)){
    const list = withPreview(await itunes(artist, 50, extra))
      .filter(t => plain(t.artistName) === plain(artist));
    if(list.length) return {...pick(list), primaryGenreName:genre};
  }
  return null;
}

const wheel = document.getElementById("wheel");
const hub = document.getElementById("hub");
const genreSelect = document.getElementById("rouletteGenre");
let rotation = 0;

// With a genre selected the slices show "?", otherwise one genre each
function drawWheel(){
  const chosen = genreSelect.value;
  const labels = chosen ? Array(12).fill("?") : GENRES;
  const n = labels.length, step = 360 / n;
  const colors = ["#c40812", "#141414", "#3a3a3e"];
  const point = deg => {
    const rad = (deg - 90) * Math.PI / 180;
    return `${200 + 196 * Math.cos(rad)} ${200 + 196 * Math.sin(rad)}`;
  };
  const slices = labels.map((label, i) => {
    // Keep the last slice from matching the first one
    const color = colors[(i === n - 1 && i % 3 === 0) ? 1 : i % 3];
    const mid = (i + .5) * step;
    const text = chosen
      ? `<text x="200" y="58" text-anchor="middle" font-size="28" transform="rotate(${mid} 200 200)">?</text>`
      : `<text x="382" y="204" text-anchor="end" font-size="11.5" transform="rotate(${mid - 90} 200 200)">${label.replace("&", "&amp;")}</text>`;
    return `<path d="M200 200 L${point(i * step)} A196 196 0 0 1 ${point((i + 1) * step)} Z" fill="${color}" stroke="#0a0a0a"/>${text}`;
  }).join("");
  wheel.innerHTML = `<svg viewBox="0 0 400 400" fill="#fff" font-weight="700">${slices}
    <circle cx="200" cy="200" r="196" fill="none" stroke="#55555a" stroke-width="6"/></svg>`;
  hub.textContent = chosen || "♪";
}

genreSelect.addEventListener("change", () => {
  drawWheel();
  document.getElementById("ticker").textContent = "";
  document.getElementById("rouletteTracks").innerHTML = "";
});
drawWheel();

// Spin fast, then slow down onto the given slice
async function spinTo(index, count){
  const step = 360 / count;
  const offset = (Math.random() - .5) * step * .7;          // random point inside the slice
  const stopAt = (360 - (index + .5) * step + offset + 360) % 360;
  const from = rotation;
  rotation = from - (from % 360) + 360 * 6 + stopAt;
  const anim = wheel.animate(
    [{transform:`rotate(${from}deg)`}, {transform:`rotate(${rotation}deg)`}],
    {duration:5500, easing:"cubic-bezier(.12,.7,.1,1)", fill:"forwards"});
  await anim.finished;
}

document.getElementById("spinBtn").addEventListener("click", async () => {
  const btn = document.getElementById("spinBtn");
  const ticker = document.getElementById("ticker");
  const list = document.getElementById("rouletteTracks");
  const chosen = genreSelect.value;
  const index = Math.floor(Math.random() * (chosen ? 12 : GENRES.length));
  const genre = chosen || GENRES[index];

  btn.disabled = genreSelect.disabled = true;
  list.innerHTML = "";
  ticker.textContent = "Spinning...";
  if(!chosen) hub.textContent = "♪";

  try{
    // Search for the song while the wheel spins
    const [song] = await Promise.all([songForGenre(genre), spinTo(index, chosen ? 12 : GENRES.length)]);
    await wait(400);
    hub.textContent = genre;
    ticker.textContent = `Selected genre: ${genre}`;
    renderTracks(list, song ? [song] : []);
    const card = list.querySelector(".track");
    if(card){
      card.classList.add("reveal");
      card.scrollIntoView({behavior:"smooth", block:"nearest"});
    }
  }catch(e){
    ticker.textContent = "";
    list.innerHTML = `<p class="msg error">Something went wrong: ${e.message}</p>`;
  }
  btn.disabled = genreSelect.disabled = false;
});
