/* ---------- Shared data ---------- */
const GENRES = ["Pop","Rock","Hip-Hop","Rap","R&B","Jazz","Blues","Classical","Electronic",
  "Metal","Indie","Folk","Reggae","Country","Lo-fi"];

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
async function webSearch(query, line){
  // Browsers block the direct request, so a Cloudflare Pages Function forwards it
  if(location.protocol === "file:") throw new Error("Lyrics search only works on the published site.");
  const r = await fetch("/api/search", {
    method:"POST",
    headers:{"Content-Type":"application/json"},
    body:JSON.stringify({query, line})
  });
  if(r.status === 429) throw new Error("The free search limit was reached. Please try again later.");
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

// How much of the typed line really appears on the page (0 to 1)
const words = x => x.toLowerCase().replace(/['’]/g, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
function lineScore(line, page){
  const q = words(line), text = ` ${words(page || "").join(" ")} `;
  if(!q.length) return 0;
  if(text.includes(` ${q.join(" ")} `)) return 1;
  const size = Math.min(3, q.length);
  const parts = q.slice(0, q.length - size + 1).map((_, i) => q.slice(i, i + size).join(" "));
  return .9 * parts.filter(x => text.includes(` ${x} `)).length / parts.length;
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
  btn.disabled = true;
  say("Searching the web...");
  try{
    const results = await webSearch(`"${lyrics}" ${genre} song lyrics`, lyrics);
    // Pages that contain the line come first
    const ranked = results
      .map(r => ({song:parseTitle(r.title), score:lineScore(lyrics, r.raw_content || r.content)}))
      .filter(x => x.song)
      .sort((a, b) => b.score - a.score);
    const confirmed = ranked.filter(x => x.score >= .5);
    const seen = new Set();
    const songs = (confirmed.length ? confirmed : ranked).map(x => x.song).filter(x => {
      const id = `${x.artist}|${x.song}`.toLowerCase();
      return !seen.has(id) && seen.add(id);
    }).slice(0, confirmed.length ? 5 : 3);
    if(!songs.length) return say("No matching song found. Try a different or longer line.", true);
    renderTracks(list, await Promise.all(songs.map(toTrack)));
    say(confirmed.length ? "Songs containing your line:"
                         : "No page contained your line. These are only guesses:");
  }catch(e){
    say(`Something went wrong: ${e.message}`, true);
  }finally{
    btn.disabled = false;
  }
});

/* ---------- 2) Weather mix ---------- */
// Artists that suit each weather, per genre. Order of values:
// hot | sunny | night | cloudy | foggy | rainy | snowy | stormy
const WEATHER_ARTISTS = {
  "Pop":        ["Dua Lipa,Harry Styles","Taylor Swift,Bruno Mars","The Weeknd,Lorde","Billie Eilish,Coldplay","Lana Del Rey,Billie Eilish","Adele,Lewis Capaldi","Sia,Ellie Goulding","Imagine Dragons,Sia"],
  "Rock":       ["Red Hot Chili Peppers,The Beach Boys","Queen,The Beatles","The War on Drugs,Pink Floyd","Radiohead,The Smashing Pumpkins","Pink Floyd,Radiohead","The Cure,Jeff Buckley","Coldplay,Snow Patrol","AC/DC,Foo Fighters"],
  "Hip-Hop":    ["OutKast,Anderson .Paak","De La Soul,A Tribe Called Quest","Kid Cudi,Travis Scott","Mac Miller,The Roots","Kid Cudi,Mac Miller","Nujabes,Mac Miller","A Tribe Called Quest,Common","Kanye West,DMX"],
  "Rap":        ["Tyler, The Creator,Doja Cat","Kendrick Lamar,J. Cole","Drake,Travis Scott","J. Cole,Nas","Earl Sweatshirt,JID","J. Cole,NF","Nas,Kendrick Lamar","Eminem,DMX"],
  "R&B":        ["Rihanna,Kaytranada","Alicia Keys,Stevie Wonder","SZA,Frank Ocean","Daniel Caesar,H.E.R.","Frank Ocean,James Blake","Sade,Daniel Caesar","John Legend,Alicia Keys","The Weeknd,Usher"],
  "Jazz":       ["Antônio Carlos Jobim,Stan Getz","Ella Fitzgerald,Louis Armstrong","Chet Baker,Miles Davis","Bill Evans,Norah Jones","Miles Davis,Bill Evans","Chet Baker,Norah Jones","Vince Guaraldi Trio,Diana Krall","Art Blakey & The Jazz Messengers,Charles Mingus"],
  "Blues":      ["Buddy Guy,ZZ Top","B.B. King,Taj Mahal","John Lee Hooker,Gary Clark Jr.","Eric Clapton,B.B. King","Howlin' Wolf,John Lee Hooker","Etta James,Gary Moore","B.B. King,Eric Clapton","Stevie Ray Vaughan,Muddy Waters"],
  "Classical":  ["London Symphony Orchestra,Berliner Philharmoniker","Yo-Yo Ma,Academy of St. Martin in the Fields","Lang Lang,Ludovico Einaudi","Max Richter,Ludovico Einaudi","Max Richter,Jóhann Jóhannsson","Ludovico Einaudi,Martha Argerich","Ólafur Arnalds,Yo-Yo Ma","Berliner Philharmoniker,London Symphony Orchestra"],
  "Electronic": ["Kygo,Disclosure","Daft Punk,ODESZA","Kavinsky,Moderat","Bonobo,Four Tet","Boards of Canada,Massive Attack","Tycho,Bonobo","Ólafur Arnalds,Tycho","The Prodigy,The Chemical Brothers"],
  "Metal":      ["Van Halen,System of a Down","Iron Maiden,Judas Priest","Deftones,Ghost","Tool,Deftones","Alcest,Agalloch","Katatonia,Opeth","Nightwish,Insomnium","Metallica,Slayer"],
  "Indie":      ["Mac DeMarco,Still Woozy","Vampire Weekend,Phoenix","The xx,Arctic Monkeys","Tame Impala,The National","Beach House,Cigarettes After Sex","The Paper Kites,Daughter","Bon Iver,Fleet Foxes","Arcade Fire,The Strokes"],
  "Folk":       ["Jack Johnson,The Lumineers","The Lumineers,Mumford & Sons","Nick Drake,Iron & Wine","Simon & Garfunkel,Bob Dylan","Nick Drake,Iron & Wine","José González,Damien Rice","Bon Iver,Fleet Foxes","Mumford & Sons,Bob Dylan"],
  "Reggae":     ["Bob Marley,Sean Paul","Bob Marley,Toots & The Maytals","Gregory Isaacs,Burning Spear","UB40,Gregory Isaacs","Lee \"Scratch\" Perry,Burning Spear","Gregory Isaacs,UB40","Bob Marley,Jimmy Cliff","Peter Tosh,Steel Pulse"],
  "Country":    ["Kenny Chesney,Zac Brown Band","Dolly Parton,Luke Combs","Chris Stapleton,Kacey Musgraves","Willie Nelson,Tyler Childers","Johnny Cash,Colter Wall","Chris Stapleton,Patsy Cline","Dolly Parton,Alan Jackson","Johnny Cash,Sturgill Simpson"],
  "Lo-fi":      ["potsu,Jinsang","Tomppabeats,Jinsang","Idealism,Kupla","Kupla,potsu","Idealism,Kupla","Idealism,Jinsang","Kupla,Tomppabeats","Jinsang,potsu"]
};

// Names containing ", " must not be split, so split on commas that have no space after them
const artistsFor = (genre, column) => WEATHER_ARTISTS[genre][column].split(/,(?! )/);

// Open-Meteo weather codes -> weather description + column in the table above
function moodFromWeather(code, temp, isDay){
  const mood = (column, text) => ({column, text});
  if(code === 0 || code === 1){
    if(!isDay) return mood(2, "Clear night");
    if(temp >= 28) return mood(0, "Sunny and hot");
    return temp < 8 ? mood(3, "Clear and cold") : mood(1, "Sunny");
  }
  if(code === 2 || code === 3) return mood(3, "Cloudy");
  if(code === 45 || code === 48) return mood(4, "Foggy");
  if([51,53,55,56,57,61,63,65,66,67,80,81,82].includes(code)) return mood(5, "Rainy");
  if([71,73,75,77,85,86].includes(code)) return mood(6, "Snowy");
  if([95,96,99].includes(code)) return mood(7, "Stormy");
  return mood(3, "Changeable");
}

const weatherGenre = document.getElementById("weatherGenre");
fillGenres("weatherGenre", "Any");
let lastWeather = null;
let weatherRequest = 0;   // ignores answers that arrive after a newer request

// One of the artist's popular songs
async function popularSong(artist, genre){
  const list = withPreview(await itunes(artist, 25, "&attribute=artistTerm"))
    .filter(t => plain(t.artistName) === plain(artist));
  return shuffle(list.slice(0, 10)).map(t => ({...t, primaryGenreName:genre}));
}

async function showWeatherSongs(){
  const list = document.getElementById("weatherTracks");
  const id = ++weatherRequest;
  const chosen = weatherGenre.value;
  const {column} = lastWeather;
  list.innerHTML = '<p class="msg">Picking songs...</p>';

  // Chosen genre: two songs per artist. Any: one song from six different genres.
  const picks = chosen
    ? artistsFor(chosen, column).map(artist => ({artist, genre:chosen, count:3}))
    : shuffle(Object.keys(WEATHER_ARTISTS)).slice(0, 6)
        .map(genre => ({artist:pick(artistsFor(genre, column)), genre, count:1}));

  const answers = await Promise.allSettled(picks.map(async p =>
    (await popularSong(p.artist, p.genre)).slice(0, p.count)));
  if(id !== weatherRequest) return;

  const songs = answers.flatMap(a => a.status === "fulfilled" ? a.value : []);
  renderTracks(list, shuffle(songs));
}

weatherGenre.addEventListener("change", () => { if(lastWeather) showWeatherSongs(); });

async function weatherForCoords(lat, lon, placeName){
  const out = document.getElementById("weatherOut");
  const list = document.getElementById("weatherTracks");
  out.innerHTML = '<p class="msg">Getting the weather...</p>';
  list.innerHTML = "";
  lastWeather = null;
  weatherRequest++;
  try{
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code,is_day`);
    const d = await r.json();
    const temp = Math.round(d.current.temperature_2m);
    lastWeather = moodFromWeather(d.current.weather_code, temp, d.current.is_day === 1);

    out.innerHTML = "";
    const box = document.createElement("div");
    box.className = "weather";
    box.textContent = `${placeName}: ${lastWeather.text}, ${temp}°C`;
    out.appendChild(box);

    await showWeatherSongs();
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
  "Lo-fi":["Idealism","Jinsang","Kupla","Tomppabeats","potsu"]
};

// Compare names ignoring case, accents and punctuation
const plain = x => x.toLowerCase()
  .normalize("NFD").replace(/[^\p{L}\p{N}]/gu, "");

async function songForGenre(genre){
  const extra = "&attribute=artistTerm";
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
