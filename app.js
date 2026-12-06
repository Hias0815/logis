(() => {
  "use strict";

  // ===== Logistikspiel V0.64 =====
  // A: Sonderaufträge mit einer Abholung und 2-3 Lieferorten. B: Regionen direkt auf der Karte.
  // C: Stadt-Popup. D: Sattelzug mit 34 Paletten.
  // TODO spätere Version: Tourenplanung mit mehreren aufeinanderfolgenden Fahrtzielen.
  // Neu in V0.62: langsamere Spielzeit (Fahrten dauern bei ▶ etwa 5× so lange), Be-/Entladen in Echtzeit unverändert,
  // ▶▶ = 5-fache Geschwindigkeit.
  // Neu in V0.61: Spielstand als Datei exportieren und importieren (inkl. Übernahme älterer Versionen).
  // Neu in V0.6: mehrere Lager (bauen, ausbauen, auflösen), Miete je nach Ausbaustufe,
  // Ein-/Auslagern an jedem eigenen Lager, Lagerinvestitionen in der Finanzübersicht.
  // Neu in V0.5: laufende Kosten (Fixkosten je Fahrzeug, Lagermiete, täglich um 00:00),
  // Buchungsjournal, Tagesauswertung und neue Finanzübersicht.
  // Neu in V0.41: Fahrzeuge umbenennen (Fuhrpark), Startpunkt der Fahrzeuge in Ingolstadt.
  // Neu in V0.4: Fahrzeuge kaufen und verkaufen, automatische Pause wenn alle Fahrzeuge bereit sind,
  // Lager in Ingolstadt.
  // Normale Aufträge gehen von A nach B; der Spieler kombiniert sie selbst. Sonderaufträge (A + B → C) sind die Ausnahme.

  const GAME_VERSION = "V0.65";
  const SAVE_KEY = "logis-save-v064";
  // Ältere Speicherstände (nur zum Übernehmen)
  const LEGACY_KEYS = ["logis-save-v063", "logis-save-v06", "logis-save-v05", "logis-save-v04", "alpenlogistik-save-v032", "alpenlogistik-save-v031", "alpenlogistik-save-v3", "alpenlogistik-save-v2", "alpenlogistik-save-v1"];
  const BACKUP_KEY = "logis-save-backup";
  const PRE_IMPORT_KEY = "logis-save-before-import"; // Sicherung des Spielstands vor dem letzten Import
  const EXPORT_FORMAT = "logis-save";               // Kennung der Exportdatei
  const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
  const SAVE_VERSION = 10; // interne Spielstandversion V0.64
  // Wichtig für spätere Versionen: Bei jeder Formatänderung SAVE_VERSION erhöhen und eine
  // migrateVxtoVy-Funktion in upgradeSave() ergänzen. Alte Migrationen nie entfernen –
  // nur so lassen sich exportierte Spielstände aus älteren Versionen weiter importieren.
  const SAVE_VERSION_LABELS = { 1: "V0.1", 2: "V0.2", 3: "V0.3", 4: "V0.31", 5: "V0.32", 6: "V0.4", 7: "V0.5", 8: "V0.6", 9: "V0.63", 10: "V0.64" };
  const START_WAREHOUSE_CAPACITY = 20;
  const WAREHOUSE_CITY = "Ingolstadt";  // zentraler Standort; hier werden auch neue Fahrzeuge ausgeliefert
  const ORDER_PREFIX = "T";             // Auftragsnummern: T-1001 …
  const START_CITY = WAREHOUSE_CITY;    // Startpunkt der Fahrzeuge bei neuem Spiel
  const MAX_NAME_LENGTH = 24;

  // ===== Laufende Kosten (V0.5) =====
  // Fixkosten je Fahrzeug (Versicherung, Steuer, Fahrer) und Lagermiete werden täglich um 00:00 abgebucht.
  // Kraftstoff/Maut wird weiterhin pro Fahrt berechnet (costPerKm).
  // ===== Lager (V0.6) =====
  // Jede Ausbaustufe bringt 20 Stellplätze. Stufe 1 = 20 Paletten, Stufe 5 = 100 Paletten.
  const WAREHOUSE_STEP_CAPACITY = 20;
  const WAREHOUSE_MAX_LEVEL = 5;
  const WAREHOUSE_BASE_RENT = 150;       // Miete pro Tag in Stufe 1
  const WAREHOUSE_RENT_PER_LEVEL = 75;   // zusätzliche Miete pro weiterer Stufe
  const WAREHOUSE_BUILD_PRICE = 10000;   // neues Lager (Stufe 1)
  const WAREHOUSE_UPGRADE_PRICE = 4000;  // × aktuelle Stufe (4.000, 8.000, 12.000, 16.000)
  const WAREHOUSE_REFUND = 0.5;          // Rückerstattung beim Auflösen: 50 % der Investition
  const LEDGER_MAX = 60;       // so viele Buchungen werden gespeichert
  const DAY_STATS_KEEP = 14;   // so viele Tage Tagesauswertung werden gespeichert
  const CATEGORIES = {
    revenue: { label: "Vergütung", sign: 1 },
    fuel: { label: "Fahrtkosten", sign: -1 },
    fixed: { label: "Fixkosten Fahrzeuge", sign: -1 },
    rent: { label: "Lagermiete", sign: -1 },
    buy: { label: "Fahrzeugkauf", sign: -1 },
    sell: { label: "Fahrzeugverkauf", sign: 1 },
    whBuy: { label: "Lagerinvestition", sign: -1 },
    whSell: { label: "Lagerauflösung", sign: 1 },
    region: { label: "Region freischalten", sign: -1 }
  };

  // Zeit (V0.62): Bei ▶ entspricht 1 Spielstunde 5 Sekunden Echtzeit (vorher 1 Sekunde).
  // Alles, was in Spielzeit gerechnet wird (Fahrten, Tageskosten, Aufträge), läuft dadurch 5× langsamer ab.
  const GAME_MINUTES_PER_REAL_MS = 12 / 1000;
  // Geschwindigkeitsstufen: gespeichert wird 0/1/2, der Faktor kommt aus dieser Tabelle.
  const SPEED_FACTORS = { 0: 0, 1: 1, 2: 5 };
  const SPEED_LABELS = { 0: "Pausiert", 1: "Läuft 1×", 2: "Läuft 5×" };
  const START_MINUTES = 6 * 60;
  // Be-/Entladen: 2 Spielminuten pro Palette. Wegen der langsameren Uhr dauert das in Echtzeit
  // genauso lange wie bisher (vorher 10 Spielminuten bei 5× schnellerer Uhr).
  const HANDLING_MINUTES_PER_PALLET = 2;
  const TICK_MS = 100;
  const MAX_TICK_DELTA_MS = 1000;
  const AUTOSAVE_MS = 5000;

  // Auftragsgenerator
  const START_OFFERS = 6;
  const MAX_OFFERS = 10;             // mehr Auswahl, damit sich Aufträge kombinieren lassen
  const SPECIAL_ORDER_CHANCE = 0.12; // Anteil Sonderaufträge (mehrere Abholorte)
  const NEW_ORDER_MIN_GAP = 90;
  const NEW_ORDER_MAX_GAP = 240;
  const OFFER_MIN_LIFETIME = 24 * 60;
  const OFFER_MAX_LIFETIME = 48 * 60;
  const MAX_PICKUP_SPREAD_KM = 180;  // Abholorte eines Sonderauftrags liegen höchstens so weit auseinander
  const MAX_ORDER_PALLETS = 18;
  const REWARD_PER_PALLET_KM = 1.15;
  const SPECIAL_STOP_BONUS = 90;     // Zuschlag je Abholort bei Sonderaufträgen
  const REWARD_BASE = 60;

  // ===== Städte =====
  // Ungefähre Geo-Koordinaten. Karte und Entfernungen werden daraus berechnet.
  // label: Position des Stadtnamens (r = rechts, l = links, t = oben, b = unten, tr = oben rechts)
  const CITY_GEO = [
    { name: "Aschaffenburg", lat: 49.97, lon: 9.15, label: "tr" },
    { name: "Würzburg", lat: 49.79, lon: 9.95, label: "b" },
    { name: "Schweinfurt", lat: 50.05, lon: 10.23, label: "r" },
    { name: "Coburg", lat: 50.26, lon: 10.96, label: "t" },
    { name: "Bamberg", lat: 49.89, lon: 10.89, label: "l" },
    { name: "Hof", lat: 50.31, lon: 11.92, label: "r" },
    { name: "Bayreuth", lat: 49.94, lon: 11.58, label: "r" },
    { name: "Nürnberg", lat: 49.45, lon: 11.08, label: "r" },
    { name: "Ansbach", lat: 49.30, lon: 10.57, label: "l" },
    { name: "Weiden", lat: 49.67, lon: 12.16, label: "r" },
    { name: "Regensburg", lat: 49.01, lon: 12.10, label: "r" },
    { name: "Ingolstadt", lat: 48.76, lon: 11.43, label: "l" },
    { name: "Passau", lat: 48.57, lon: 13.43, label: "t" },
    { name: "Landshut", lat: 48.54, lon: 12.15, label: "r" },
    { name: "Augsburg", lat: 48.37, lon: 10.90, label: "l" },
    { name: "München", lat: 48.14, lon: 11.58, label: "r" },
    { name: "Rosenheim", lat: 47.86, lon: 12.12, label: "b" },
    { name: "Kempten", lat: 47.73, lon: 10.31, label: "b" }
  ];
  // Freischaltbare Regionen: nur Geld erforderlich. Bayern bleibt kostenlos.
  const REGIONS = [
    { id: "BY", label: "Bayern", price: 0, cities: [] },
    { id: "BW", label: "Baden-Württemberg", price: 15000, cities: [
      ["Stuttgart",48.78,9.18,"r"],["Ulm",48.40,9.99,"b"],["Heilbronn",49.14,9.22,"t"],["Karlsruhe",49.01,8.40,"l"],["Freiburg",47.99,7.85,"l"]] },
    { id: "HE", label: "Hessen & Thüringen", price: 25000, cities: [
      ["Frankfurt",50.11,8.68,"l"],["Fulda",50.55,9.68,"l"],["Erfurt",50.98,11.03,"t"],["Kassel",51.31,9.49,"l"],["Jena",50.93,11.59,"r"]] },
    { id: "SN", label: "Sachsen", price: 40000, cities: [
      ["Leipzig",51.34,12.37,"t"],["Dresden",51.05,13.74,"r"],["Chemnitz",50.83,12.92,"b"],["Plauen",50.50,12.14,"l"]] },
    { id: "AT", label: "Österreich", price: 50000, cities: [
      ["Salzburg",47.80,13.05,"r"],["Linz",48.31,14.29,"t"],["Innsbruck",47.27,11.40,"b"],["Wien",48.21,16.37,"r"],["Graz",47.07,15.44,"b"]] },
    { id: "CZ", label: "Tschechien", price: 60000, cities: [
      ["Pilsen",49.75,13.38,"l"],["Prag",50.08,14.42,"t"],["Budweis",48.98,14.47,"r"],["Brünn",49.20,16.61,"r"]] }
  ];
  REGIONS[0].cities = CITY_GEO.map(c => [c.name,c.lat,c.lon,c.label]);
  const ALL_CITY_GEO = REGIONS.flatMap(r => r.cities.map(([name,lat,lon,label]) => ({name,lat,lon,label,region:r.id})));
  const CITY_REGION = Object.fromEntries(ALL_CITY_GEO.map(c => [c.name,c.region]));
  const ROAD_FACTOR = 1.22; // Luftlinie → Straßen-km
  const KM_PER_LAT = 111;
  const KM_PER_LON = 73;
  const MAP_SCALE = 1.1;    // SVG-Einheiten pro km
  const MAP_ORIGIN = { lon: 8.85, lat: 50.62 };

  const cities = ALL_CITY_GEO.map((c) => c.name);
  const cityGeo = Object.fromEntries(ALL_CITY_GEO.map((c) => [c.name, c]));
  const project = (lat, lon) => ({
    x: Math.round(((lon - MAP_ORIGIN.lon) * KM_PER_LON * MAP_SCALE + 10) * 10) / 10,
    y: Math.round(((MAP_ORIGIN.lat - lat) * KM_PER_LAT * MAP_SCALE + 8) * 10) / 10
  });
  const cityCoordinates = Object.fromEntries(ALL_CITY_GEO.map((c) => [c.name, project(c.lat, c.lon)]));
  const distances = {};
  cities.forEach((a) => {
    distances[a] = {};
    cities.forEach((b) => {
      if (a === b) return;
      const ga = cityGeo[a];
      const gb = cityGeo[b];
      const dx = (ga.lon - gb.lon) * KM_PER_LON;
      const dy = (ga.lat - gb.lat) * KM_PER_LAT;
      distances[a][b] = Math.max(10, Math.round(Math.hypot(dx, dy) * ROAD_FACTOR / 5) * 5);
    });
  });
  // Grobe Umrisslinie Bayerns (lat, lon)
  const BAVARIA_OUTLINE = [
    [50.10, 9.00], [50.25, 9.60], [50.55, 10.10], [50.40, 10.90], [50.52, 11.50], [50.32, 12.10], [49.95, 12.50],
    [49.70, 12.40], [49.35, 12.90], [49.00, 13.40], [48.75, 13.85], [48.55, 13.50], [48.30, 13.00], [47.95, 12.80],
    [47.70, 13.05], [47.62, 12.70], [47.70, 12.20], [47.55, 11.60], [47.40, 11.00], [47.50, 10.45], [47.55, 9.95],
    [48.00, 9.95], [48.50, 10.05], [48.95, 10.25], [49.35, 9.95], [49.60, 9.50], [49.60, 9.05]
  ];

  const vehicleTypes = {
    van: { label: "Kleiner Transporter", name: "Transporter", short: "T", capacity: 4, costPerKm: 1.2, speedKmh: 75, price: 6000, dailyCost: 120 },
    truck: { label: "Großer Lkw", name: "Lkw", short: "LK", capacity: 20, costPerKm: 2.1, speedKmh: 60, price: 18000, dailyCost: 300 },
    semi: { label: "Sattelzug", name: "Sattelzug", short: "SZ", capacity: 34, costPerKm: 2.8, speedKmh: 85, price: 45000, dailyCost: 450 }
  };
  // Wiederverkaufswert: sofort 20 % Abschlag, danach 1 % pro Spieltag, mindestens 30 % des Kaufpreises
  const RESALE_START = 0.8;
  const RESALE_LOSS_PER_DAY = 0.01;
  const RESALE_MIN = 0.3;
  const PALLET_STATUSES = ["waiting", "vehicle", "warehouse", "delivered"];
  const VEHICLE_STATUSES = ["idle", "driving", "handling"];

  const $ = (id) => document.getElementById(id);
  const money = (amount) => new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(amount);
  const randInt = (min, max) => min + Math.floor(Math.random() * (max - min + 1));
  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  const shuffle = (list) => list.map((v) => [Math.random(), v]).sort((a, b) => a[0] - b[0]).map((p) => p[1]);
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  let loadNotice = "";
  let loadNoticeIsError = false;
  let state = loadState() || createNewGame();
  state.clock.speed = 0; // beim Öffnen immer pausiert
  let selectedVehicleId = state.vehicles.some((v) => v.id === state.selectedVehicleId) ? state.selectedVehicleId : state.vehicles[0].id;
  let selectedCity = cities.includes(state.selectedCity) ? state.selectedCity : activeVehicle().city;
  let activeView = "map";
  let sheetOpen = false;
  let dockActions = [];
  let renamingVehicleId = null; // Fahrzeug, dessen Name gerade bearbeitet wird
  let pendingImport = null;     // geprüfter Spielstand aus einer Datei, wartet auf Bestätigung
  const newOfferIds = new Set();
  let lastTickReal = performance.now();
  let lastAutosaveReal = performance.now();

  // ===== Aufträge erzeugen =====

  // Normaler Auftrag: ein Abholort → ein Ziel.
  // Sonderauftrag (selten): 2–3 Abholorte in der Nähe zueinander → ein Ziel.
  function generateOrder(target, options = {}) {
    const available = citiesFor(target);
    const special = options.special ?? Math.random() < SPECIAL_ORDER_CHANCE;
    const first = options.from || pick(available);
    const id = `${ORDER_PREFIX}-${target.nextOrderNumber++}`;
    const pallets = [];
    let stops, destination, destinations, reward;
    if (special) {
      // Sonderauftrag: einmal vollständig laden, an 2–3 Orten in beliebiger Reihenfolge abliefern.
      const count = Math.random() < 0.3 ? 3 : 2;
      const choices = shuffle(available.filter(c => c !== first && distances[first][c] >= 60));
      destinations = choices.slice(0,count);
      const quantities = destinations.map(() => randInt(2,7));
      while (quantities.reduce((a,b)=>a+b,0)>MAX_ORDER_PALLETS) {
        const i=quantities.findIndex(q=>q>2); if(i<0)break; quantities[i]--;
      }
      let n=0;
      destinations.forEach((city,i)=>{
        for(let k=0;k<quantities[i];k++) {
          n++;
          pallets.push({id:`${id}-P${String(n).padStart(2,"0")}`,from:first,to:city,status:"waiting",city:first,vehicleId:null});
        }
      });
      stops=[{city:first,count:pallets.length}];
      destination=destinations[0]; // Kompatibilitätsfeld; für Sonderaufträge zählt p.to
    } else {
      destination=pick(available.filter(c=>c!==first && distances[first][c]>=60));
      const quantity=Math.random()<0.4?randInt(1,4):randInt(5,12);
      for(let k=0;k<quantity;k++)pallets.push({id:`${id}-P${String(k+1).padStart(2,"0")}`,from:first,to:destination,status:"waiting",city:first,vehicleId:null});
      stops=[{city:first,count:quantity}];
      destinations=[destination];
    }
    const cargoKm=pallets.reduce((sum,p)=>sum+distances[first][p.to],0);
    const bonus=special?destinations.length*SPECIAL_STOP_BONUS:0;
    reward=Math.round((cargoKm*REWARD_PER_PALLET_KM+bonus+REWARD_BASE)*(0.9+Math.random()*0.35)/10)*10;
    const now = target.clock.minutes;
    return {
      id, destination, destinations, reward, special, specialMode: special ? "multiDrop" : null,
      stops,
      createdAt: now,
      expiresAt: now + randInt(OFFER_MIN_LIFETIME, OFFER_MAX_LIFETIME),
      pallets
    };
  }

  function scheduleNextOrder(target) {
    target.nextOrderAt = target.clock.minutes + randInt(NEW_ORDER_MIN_GAP, NEW_ORDER_MAX_GAP);
  }

  // ===== Spielstand =====

  function emptyTotals() {
    return { revenue: 0, fuel: 0, fixed: 0, rent: 0, buy: 0, sell: 0, whBuy: 0, whSell: 0, region: 0 };
  }

  function createNewGame() {
    const game = {
      version: SAVE_VERSION,
      balance: 2000,
      totals: emptyTotals(),
      ledger: [], dayStats: {}, lastChargedDay: 0,
      stats: { completed: 0, expired: 0 },
      clock: { minutes: START_MINUTES, speed: 0 },
      nextOrderNumber: 1001, nextOrderAt: 0, nextVehicleNumber: 2,
      selectedCity: START_CITY, selectedVehicleId: "van-01",
      vehicles: [
        newVehicle("van-01", "van", "Transporter 01", START_CITY, 0),
        newVehicle("truck-01", "truck", "Lkw 01", START_CITY, 0)
      ],
      warehouses: [newWarehouse(WAREHOUSE_CITY, 1, 0)],
      unlockedRegions: ["BY"],
      orders: []
    };
    // Zum Start: zwei normale Aufträge ab dem Startort (zum Kombinieren), Rest zufällig
    game.orders.push(generateOrder(game, { from: START_CITY, special: false }));
    game.orders.push(generateOrder(game, { from: START_CITY, special: false }));
    for (let i = 2; i < START_OFFERS; i++) game.orders.push(generateOrder(game));
    scheduleNextOrder(game);
    return game;
  }

  function newWarehouse(city, level, invested) {
    return { city, level, capacity: level * WAREHOUSE_STEP_CAPACITY, invested };
  }

  function newVehicle(id, type, name, city, boughtAt) {
    return { id, type, name, city, status: "idle", trip: null, busyUntil: null, handlingStart: null,
      purchasePrice: vehicleTypes[type].price, boughtAt };
  }

  function citiesFor(game) { return cities.filter(c => (game.unlockedRegions || ["BY"]).includes(CITY_REGION[c])); }
  function unlocked(city) { return state.unlockedRegions.includes(CITY_REGION[city]); }
  function unlockRegion(id) {
    const r = REGIONS.find(r => r.id === id);
    if (!r || r.id === "BY" || state.unlockedRegions.includes(id)) return fail("Region nicht verfügbar.");
    if (state.balance < r.price) return fail(`Für ${r.label} fehlen ${money(r.price-state.balance)}.`);
    if (!window.confirm(`${r.label} für ${money(r.price)} freischalten?`)) return false;
    book("region",r.price,`Region ${r.label} freigeschaltet`);
    state.unlockedRegions.push(id);
    // Neue Angebote aus der Region ergänzen, ohne bestehende Aufträge zu ändern.
    for (let i=0;i<2;i++) state.orders.push(generateOrder(state,{from:pick(r.cities)[0],special:false}));
    buildMap(); fitMap(); closeCityPopup();
    showMessage(`${r.label} freigeschaltet: ${r.cities.length} neue Städte und neue Aufträge.`);
    return true;
  }
  function validateState(data) {
    const errors = [];
    const isNum = Number.isFinite;
    if (!Array.isArray(data?.unlockedRegions) || !data.unlockedRegions.includes("BY") || data.unlockedRegions.some(id=>!REGIONS.some(r=>r.id===id)) || new Set(data.unlockedRegions).size!==data.unlockedRegions.length) errors.push("Regionen ungültig");
    if (!data || typeof data !== "object") return ["Kein Objekt"];
    if (!isNum(data.balance) || !data.totals || Object.keys(CATEGORIES).some((k) => !isNum(data.totals[k]))) errors.push("Finanzwerte ungültig");
    if (!Array.isArray(data.ledger) || !data.dayStats || typeof data.dayStats !== "object" || !isNum(data.lastChargedDay)) errors.push("Buchungsdaten ungültig");
    if (!data.clock || !isNum(data.clock.minutes) || data.clock.minutes < 0) errors.push("Spielzeit ungültig");
    if (!isNum(data.nextOrderNumber) || !isNum(data.nextOrderAt)) errors.push("Auftragsgenerator ungültig");
    if (!isNum(data.nextVehicleNumber)) errors.push("Fahrzeugdaten ungültig");
    if (!Array.isArray(data.warehouses) || data.warehouses.length === 0) return errors.concat("Keine Lager");
    const whCities = new Set();
    data.warehouses.forEach((w) => {
      if (!w || !cities.includes(w.city) || whCities.has(w.city)) errors.push(`Lager ${w?.city}`);
      else whCities.add(w.city);
      if (!isNum(w?.level) || w.level < 1 || w.level > WAREHOUSE_MAX_LEVEL || !isNum(w?.capacity) || !isNum(w?.invested)) errors.push(`Lagerdaten ${w?.city}`);
    });
    if (!whCities.has(WAREHOUSE_CITY)) errors.push("Hauptlager fehlt");
    if (!Array.isArray(data.vehicles) || data.vehicles.length === 0) return errors.concat("Keine Fahrzeuge");
    if (!Array.isArray(data.orders)) return errors.concat("Keine Aufträge");
    const vehicleIds = new Set();
    data.vehicles.forEach((v) => {
      if (!v || typeof v.id !== "string" || vehicleIds.has(v.id)) errors.push("Fahrzeug-ID ungültig");
      else vehicleIds.add(v.id);
      if (!vehicleTypes[v?.type]) errors.push(`Fahrzeugtyp ${v?.id}`);
      if (!cities.includes(v?.city)) errors.push(`Standort ${v?.id}`);
      if (!VEHICLE_STATUSES.includes(v?.status)) errors.push(`Status ${v?.id}`);
      if (v?.status === "driving") {
        const t = v.trip;
        if (!t || !cities.includes(t.from) || !cities.includes(t.to) || !isNum(t.departAt) || !isNum(t.arriveAt)) errors.push(`Fahrt ${v.id}`);
      }
      if (v?.status === "handling" && !isNum(v.busyUntil)) errors.push(`Ladevorgang ${v.id}`);
      if (typeof v?.name !== "string" || !v.name.trim()) errors.push(`Name ${v?.id}`);
      if (!isNum(v?.purchasePrice) || !isNum(v?.boughtAt)) errors.push(`Kaufdaten ${v?.id}`);
    });
    const stored = {};
    data.orders.forEach((order) => {
      if (!order || typeof order.id !== "string" || !Array.isArray(order.pallets) || order.pallets.length === 0) { errors.push("Auftrag ungültig"); return; }
      if (!Array.isArray(order.stops) || order.stops.length === 0 || order.stops.some((s) => !cities.includes(s?.city))) errors.push(`Abholorte ${order.id}`);
      if (!cities.includes(order.destination) || !isNum(order.reward)) errors.push(`Auftrag ${order.id}`);
      if (order.specialMode === "multiDrop" && (!Array.isArray(order.destinations) || order.destinations.length<2 || order.destinations.some(c=>!cities.includes(c)))) errors.push(`Lieferziele ${order.id}`);
      order.pallets.forEach((p) => {
        if (!PALLET_STATUSES.includes(p?.status)) errors.push(`Palette ${p?.id}`);
                  if (!cities.includes(p?.from) || !cities.includes(p?.to) || !cities.includes(p?.city)) errors.push(`Palettenort ${p?.id}`);
        if (p?.status === "vehicle" && !vehicleIds.has(p.vehicleId)) errors.push(`Palette ${p.id} ohne Fahrzeug`);
        if (p?.status === "warehouse") {
          if (!whCities.has(p.city)) errors.push(`Palette ${p.id} in unbekanntem Lager`);
          stored[p.city] = (stored[p.city] || 0) + 1;
        }
      });
    });
    data.warehouses.forEach((w) => { if ((stored[w.city] || 0) > w.capacity) errors.push(`Lager ${w.city} überfüllt`); });
    return errors;
  }

  function migrateV1toV2(data) {
    data.version = 2;
    data.clock = { minutes: START_MINUTES, speed: 0 };
    (data.vehicles || []).forEach((v) => { v.status = "idle"; v.trip = null; v.busyUntil = null; });
    return data;
  }

  function migrateV2toV3(data) {
    data.version = 3;
    const done = (data.orders || []).filter((o) => o.completed).length;
    data.orders = (data.orders || []).filter((o) => !o.completed);
    data.stats = { completed: done, expired: 0 };
    const numbers = data.orders.map((o) => Number(String(o.id).replace(/\D/g, ""))).filter(Number.isFinite);
    data.nextOrderNumber = Math.max(1006, ...numbers) + 1;
    const now = data.clock?.minutes ?? START_MINUTES;
    data.orders.forEach((o) => {
      o.createdAt = now;
      if (o.pallets.every((p) => p.status === "waiting")) o.expiresAt = now + 36 * 60;
    });
    data.nextOrderAt = now + 60;
    return data;
  }

  // V0.3 → V0.31: Aufträge mit einem Abholort bekommen eine Stoppliste,
  // nicht angenommene alte Angebote werden durch neue Sammelaufträge ersetzt.
  function migrateV3toV4(data) {
    data.version = 4;
    data.orders = (data.orders || []).map((o) => {
      o.stops = [{ city: o.origin, count: o.pallets.length }];
      o.pallets.forEach((p) => { p.from = o.origin; });
      delete o.origin;
      delete o.completed;
      return o;
    });
    const before = data.orders.length;
    data.orders = data.orders.filter((o) => !o.pallets.every((p) => p.status === "waiting"));
    const removed = before - data.orders.length;
    for (let i = 0; i < removed; i++) data.orders.push(generateOrder(data));
    return data;
  }

  // V0.31 → V0.32: Sonderauftrag-Kennzeichen, Lager mindestens 20 Paletten.
  // Noch nicht angenommene Angebote werden neu gemischt (überwiegend A → B).
  function migrateV4toV5(data) {
    data.version = 5;
    data.orders = (data.orders || []).filter((o) => !o.pallets.every((p) => p.status === "waiting"));
    data.orders.forEach((o) => { o.special = o.stops.length > 1; });
    const offersNeeded = Math.max(0, START_OFFERS - data.orders.filter((o) => o.pallets.every((p) => p.status === "waiting")).length);
    for (let i = 0; i < offersNeeded; i++) data.orders.push(generateOrder(data));
    if (data.warehouse) data.warehouse.capacity = Math.max(data.warehouse.capacity || 0, START_WAREHOUSE_CAPACITY);
    return data;
  }

  // V0.32 → V0.4: Lager nach Ingolstadt (eingelagerte Paletten ziehen mit um),
  // Kaufdaten für Fahrzeuge, neue Finanzfelder.
  function migrateV5toV6(data) {
    data.version = 6;
    const oldCity = data.warehouse?.city;
    if (data.warehouse) data.warehouse.city = WAREHOUSE_CITY;
    (data.orders || []).forEach((o) => o.pallets.forEach((p) => { if (p.status === "warehouse") p.city = WAREHOUSE_CITY; }));
    (data.vehicles || []).forEach((v) => {
      if (!Number.isFinite(v.purchasePrice)) v.purchasePrice = vehicleTypes[v.type]?.price ?? 0;
      if (!Number.isFinite(v.boughtAt)) v.boughtAt = 0;
      if (typeof v.name === "string") v.name = v.name.replace(/^Alpen-/, "");
    });
    data.vehicleSpend = 0;
    data.vehicleSales = 0;
    data.nextVehicleNumber = (data.vehicles || []).length + 1;
    data.movedWarehouseFrom = oldCity && oldCity !== WAREHOUSE_CITY ? oldCity : null;
    return data;
  }

  // V0.4/V0.41 → V0.5: Summen in "totals" zusammenführen, Buchungsjournal und Tagesauswertung anlegen.
  // Laufende Kosten werden ab dem aktuellen Spieltag berechnet (keine Nachberechnung).
  function migrateV6toV7(data) {
    data.version = 7;
    data.totals = { revenue: data.revenue || 0, fuel: data.costs || 0, fixed: 0, rent: 0, buy: data.vehicleSpend || 0, sell: data.vehicleSales || 0 };
    delete data.revenue; delete data.costs; delete data.vehicleSpend; delete data.vehicleSales;
    data.ledger = [];
    data.dayStats = {};
    data.lastChargedDay = Math.floor((data.clock?.minutes ?? 0) / 1440);
    return data;
  }

  // V0.5 → V0.6: ein Lager wird zur Lagerliste; Ausbaustufe aus der Kapazität ableiten.
  function migrateV7toV8(data) {
    data.version = 8;
    const old = data.warehouse || { city: WAREHOUSE_CITY, capacity: START_WAREHOUSE_CAPACITY };
    const level = Math.min(WAREHOUSE_MAX_LEVEL, Math.max(1, Math.ceil((old.capacity || 0) / WAREHOUSE_STEP_CAPACITY)));
    data.warehouses = [{ city: old.city, level, capacity: Math.max(old.capacity || 0, level * WAREHOUSE_STEP_CAPACITY), invested: 0 }];
    delete data.warehouse;
    if (data.totals) { data.totals.whBuy = data.totals.whBuy || 0; data.totals.whSell = data.totals.whSell || 0; }
    return data;
  }

  function migrateV8toV9(data) {
    data.version=9;
    data.unlockedRegions=["BY"];
    data.totals.region=0;
    return data;
  }
  function migrateV9toV10(data) {
    data.version=10;
    // Alte Sonderaufträge behalten ihre bisherige Mehrfach-Abholung, auch wenn bereits angefangen.
    (data.orders||[]).forEach(o=>{
      o.specialMode=o.special && o.stops?.length>1 ? "legacyPickup" : null;
      o.destinations=o.specialMode==="legacyPickup" ? [o.destination] : [o.destination];
      o.pallets.forEach(p=>{if(!p.to)p.to=o.destination;});
    });
    return data;
  }
  // Bringt einen Spielstand beliebiger älterer Version auf den aktuellen Stand und prüft ihn.
  // Wird beim Laden aus dem Browser-Speicher UND beim Import einer Datei verwendet.
  function upgradeSave(data) {
    const from = data?.version;
    if (!Number.isInteger(from)) throw new Error("Keine Versionsangabe im Spielstand");
    if (from > SAVE_VERSION) throw new Error(`Der Spielstand stammt aus einer neueren Spielversion (${SAVE_VERSION_LABELS[from] || `Format ${from}`}). Bitte das Spiel aktualisieren.`);
    if (data.version === 1) data = migrateV1toV2(data);
    if (data.version === 2) data = migrateV2toV3(data);
    if (data.version === 3) data = migrateV3toV4(data);
    if (data.version === 4) data = migrateV4toV5(data);
    if (data.version === 5) data = migrateV5toV6(data);
    if (data.version === 6) data = migrateV6toV7(data);
    if (data.version === 7) data = migrateV7toV8(data);
    if (data.version === 8) data = migrateV8toV9(data);
    if (data.version === 9) data = migrateV9toV10(data);
    if (data.version !== SAVE_VERSION) throw new Error(`Unbekannte Version ${data.version}`);
    if (!data.stats) data.stats = { completed: 0, expired: 0 };
    const errors = validateState(data);
    if (errors.length) throw new Error(`Spielstand fehlerhaft: ${errors.slice(0, 3).join("; ")}`);
    const movedFrom = data.movedWarehouseFrom || null;
    delete data.movedWarehouseFrom;
    data.clock.speed = 0;
    return { data, from, movedFrom };
  }

  function loadState() {
    let raw = null;
    let key = SAVE_KEY;
    try {
      raw = localStorage.getItem(SAVE_KEY);
      if (!raw) {
        key = LEGACY_KEYS.find((k) => localStorage.getItem(k));
        if (!key) return null;
        raw = localStorage.getItem(key);
      }
      const { data, from, movedFrom } = upgradeSave(JSON.parse(raw));
      if (from !== SAVE_VERSION) {
        const label = SAVE_VERSION_LABELS[from] || "älterer Version";
        const moved = movedFrom ? ` Das Lager ist von ${movedFrom} nach ${WAREHOUSE_CITY} umgezogen.` : "";
        loadNotice = `Spielstand aus ${label} übernommen.${moved} Neu: langsamere Spielzeit, ▶▶ läuft 5×.`;
      }
      return data;
    } catch (error) {
      console.error("Spielstand fehlerhaft:", error);
      try { if (raw) localStorage.setItem(BACKUP_KEY, raw); if (key === SAVE_KEY) localStorage.removeItem(key); } catch (_) { /* ignorieren */ }
      loadNotice = "Der gespeicherte Spielstand konnte nicht übernommen werden und wurde als Sicherung abgelegt. Neues Spiel gestartet.";
      loadNoticeIsError = true;
      return null;
    }
  }

  function persist() {
    state.selectedCity = selectedCity;
    state.selectedVehicleId = selectedVehicleId;
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(state));
    } catch (error) {
      console.error("Speichern fehlgeschlagen:", error);
      showMessage("Spielstand konnte nicht gespeichert werden.", true);
    }
  }

  // ===== Abfragen =====

  function activeVehicle() { return state.vehicles.find((v) => v.id === selectedVehicleId) || state.vehicles[0]; }
  function vehicleType(vehicle) { return vehicleTypes[vehicle.type]; }
  function getOrder(id) { return state.orders.find((o) => o.id === id); }
  function orderIdOfPallet(pallet) { return pallet.id.split("-P")[0]; }
  function isIdle(vehicle) { return vehicle.status === "idle"; }
  function isOffer(order) { return order.pallets.every((p) => p.status === "waiting"); }
  function offers() { return state.orders.filter(isOffer); }
  function isMultiDrop(o) { return o.specialMode === "multiDrop"; }
  function palletTarget(p,o) { return p.to || o.destination; }
  function orderTargets(o) { return isMultiDrop(o) ? o.destinations : [o.destination]; }
  function routeTitle(order) { return isMultiDrop(order) ? `${order.stops[0].city} → ${order.destinations.join(" + ")}` : `${order.stops.map(s=>s.city).join(" + ")} → ${order.destination}`; }

  function palletsOnVehicle(vehicleId) {
    return state.orders.flatMap((o) => o.pallets.filter((p) => p.status === "vehicle" && p.vehicleId === vehicleId));
  }
  function warehouseAt(city) { return state.warehouses.find((w) => w.city === city) || null; }
  // Paletten in einem bestimmten Lager (city) oder in allen Lagern (ohne Argument)
  function palletsInWarehouse(city) {
    return state.orders.flatMap((o) => o.pallets.filter((p) => p.status === "warehouse" && (!city || p.city === city)));
  }
  function waitingAt(order, city) { return order.pallets.filter((p) => p.status === "waiting" && p.city === city); }
  function openStops(order) { return order.stops.filter((s) => waitingAt(order, s.city).length > 0); }
  function freeCapacity(vehicle) { return vehicleType(vehicle).capacity - palletsOnVehicle(vehicle.id).length; }
  function warehouseFree(city) {
    const w = warehouseAt(city);
    return w ? w.capacity - palletsInWarehouse(city).length : 0;
  }
  function warehouseRent(w) { return WAREHOUSE_BASE_RENT + (w.level - 1) * WAREHOUSE_RENT_PER_LEVEL; }
  function upgradePrice(w) { return WAREHOUSE_UPGRADE_PRICE * w.level; }

  // Kürzeste Reihenfolge der Abholorte (bei max. 3 Stopps: alle Varianten probieren)
  function bestRouteKm(order) {
    const permutations = (list) => list.length <= 1 ? [list] : list.flatMap((x, i) => permutations([...list.slice(0, i), ...list.slice(i + 1)]).map((p) => [x, ...p]));
    if(isMultiDrop(order)) {
      const stops=order.destinations;
      return Math.min(...permutations(stops).map(perm=>distances[order.stops[0].city][perm[0]]+perm.slice(1).reduce((km,c,i)=>km+distances[perm[i]][c],0)));
    }
    const stops = order.stops.map((s) => s.city);
    return Math.min(...permutations(stops).map((perm) => {
      let km = 0;
      for (let i = 1; i < perm.length; i++) km += distances[perm[i - 1]][perm[i]];
      return km + distances[perm[perm.length - 1]][order.destination];
    }));
  }

  function groupByOrder(pallets) {
    const map = new Map();
    pallets.forEach((p) => {
      const order = getOrder(orderIdOfPallet(p));
      if (!order) return;
      if (!map.has(order.id)) map.set(order.id, { order, pallets: [] });
      map.get(order.id).pallets.push(p);
    });
    return Array.from(map.values());
  }

  function tripCost(vehicle, from, to) { return Math.round((distances[from]?.[to] || 0) * vehicleType(vehicle).costPerKm); }
  function travelMinutes(vehicle, from, to) { return Math.max(1, Math.round((distances[from]?.[to] || 0) / vehicleType(vehicle).speedKmh * 60)); }

  function formatClock(minutes) {
    const total = Math.floor(minutes);
    const day = Math.floor(total / 1440) + 1;
    const hh = String(Math.floor((total % 1440) / 60)).padStart(2, "0");
    const mm = String(total % 60).padStart(2, "0");
    return `Tag ${day} · ${hh}:${mm}`;
  }
  function formatDuration(minutes) {
    const m = Math.max(0, Math.round(minutes));
    const h = Math.floor(m / 60);
    const rest = m % 60;
    if (h === 0) return `${rest} min`;
    return rest === 0 ? `${h} h` : `${h} h ${rest} min`;
  }
  function formatExpiry(order) {
    const left = order.expiresAt - state.clock.minutes;
    return left >= 120 ? `noch ${Math.floor(left / 60)} h` : `noch ${formatDuration(left)}`;
  }

  function vehicleStatusText(vehicle) {
    if (vehicle.status === "driving") return `→ ${vehicle.trip.to}`;
    if (vehicle.status === "handling") return `Laden in ${vehicle.city}`;
    return `Bereit in ${vehicle.city}`;
  }

  function vehicleProgress(vehicle) {
    const now = state.clock.minutes;
    let start, end;
    if (vehicle.status === "driving") { start = vehicle.trip.departAt; end = vehicle.trip.arriveAt; }
    else if (vehicle.status === "handling") { start = vehicle.handlingStart ?? now; end = vehicle.busyUntil; }
    else return null;
    const ratio = Math.min(1, Math.max(0, (now - start) / Math.max(1, end - start)));
    return { ratio, remaining: end - now, until: end };
  }

  // ===== Meldungen =====

  function showMessage(text, isError = false) {
    const node = $("status-message");
    node.textContent = text;
    node.classList.toggle("is-error", isError);
  }
  function fail(text) { showMessage(text, true); return false; }
  function pausedHint() { return state.clock.speed === 0 ? " Spielzeit läuft erst nach ▶." : ""; }
  function mutate(action) { if (action()) { persist(); render(); } }

  function requireIdle(vehicle) {
    if (vehicle.status === "driving") return fail(`${vehicle.name} ist unterwegs nach ${vehicle.trip.to}.`);
    if (vehicle.status === "handling") return fail(`${vehicle.name} wird gerade be- oder entladen.`);
    return true;
  }

  function startHandling(vehicle, palletCount) {
    vehicle.status = "handling";
    vehicle.handlingStart = state.clock.minutes;
    vehicle.busyUntil = state.clock.minutes + palletCount * HANDLING_MINUTES_PER_PALLET;
  }

  // ===== Buchungen und laufende Kosten =====

  // Bucht einen Betrag (immer positiv übergeben, Vorzeichen kommt aus der Kategorie).
  // options.day / options.t: für Buchungen, die einem bestimmten Tag/Zeitpunkt zugeordnet werden (Tagesabschluss).
  function book(cat, amount, text, options = {}) {
    if (!amount) return;
    const signed = CATEGORIES[cat].sign * amount;
    const t = options.t ?? state.clock.minutes;
    const day = options.day ?? Math.floor(t / 1440);
    state.balance += signed;
    state.totals[cat] += amount;
    const stats = state.dayStats[day] || (state.dayStats[day] = {});
    stats[cat] = (stats[cat] || 0) + amount;
    state.ledger.unshift({ t, cat, amount: signed, text });
    if (state.ledger.length > LEDGER_MAX) state.ledger.length = LEDGER_MAX;
    Object.keys(state.dayStats).forEach((k) => { if (Number(k) < day - DAY_STATS_KEEP) delete state.dayStats[k]; });
  }

  function dailyFixedCosts() {
    const vehicles = state.vehicles.reduce((sum, v) => sum + vehicleType(v).dailyCost, 0);
    const rent = state.warehouses.reduce((sum, w) => sum + warehouseRent(w), 0);
    return { vehicles, rent, total: vehicles + rent };
  }

  function dayResult(day) {
    const s = state.dayStats[day] || {};
    const income = s.revenue || 0;
    const expense = (s.fuel || 0) + (s.fixed || 0) + (s.rent || 0);
    return { income, expense, net: income - expense };
  }

  // Tagesabschluss um 00:00: Fixkosten und Lagermiete für den abgelaufenen Tag abbuchen.
  // Berechnet wird der Fuhrpark, der um 00:00 vorhanden ist (volle Tagespauschale).
  function processDailyCosts() {
    const today = Math.floor(state.clock.minutes / 1440);
    const messages = [];
    while (state.lastChargedDay < today) {
      const d = state.lastChargedDay;
      const costs = dailyFixedCosts();
      const at = { day: d, t: (d + 1) * 1440 };
      book("fixed", costs.vehicles, `Fixkosten Tag ${d + 1} · ${plural(state.vehicles.length, "Fahrzeug", "Fahrzeuge")}`, at);
      book("rent", costs.rent, `Lagermiete Tag ${d + 1} · ${plural(state.warehouses.length, "Lager", "Lager")}`, at);
      const result = dayResult(d);
      messages.push(`Tagesabschluss Tag ${d + 1}: Ergebnis ${signedMoney(result.net)} (inkl. ${money(costs.total)} laufende Kosten).`);
      state.lastChargedDay++;
    }
    if (messages.length && state.balance < 0) messages.push("Achtung: Kontostand im Minus!");
    return messages;
  }

  function signedMoney(value) {
    if (value === 0) return money(0);
    return `${value > 0 ? "+" : "−"}${money(Math.abs(value))}`;
  }

  // ===== Spielzeit =====

  function setSpeed(speed) {
    state.clock.speed = speed;
    lastTickReal = performance.now();
    renderClock();
    persist();
  }

  function tick() {
    const nowReal = performance.now();
    const delta = Math.min(MAX_TICK_DELTA_MS, nowReal - lastTickReal);
    lastTickReal = nowReal;
    if (state.clock.speed === 0) return;
    state.clock.minutes += delta * GAME_MINUTES_PER_REAL_MS * (SPEED_FACTORS[state.clock.speed] ?? 1);

    const messages = processVehicleEvents();
    const marketChanged = processMarket();
    const dayMessages = processDailyCosts();
    // Automatische Pause: Ein Fahrzeug ist gerade fertig geworden und jetzt sind ALLE Fahrzeuge bereit.
    // (Der Tagesabschluss allein löst keine Pause aus.)
    if (messages.length && state.vehicles.every(isIdle)) {
      state.clock.speed = 0;
      messages.push("Alle Fahrzeuge sind bereit – Spiel pausiert.");
    }
    const allMessages = [...dayMessages, ...messages];
    if (allMessages.length) showMessage(allMessages.join(" "), dayMessages.length > 0 && state.balance < 0);
    if (allMessages.length || marketChanged) {
      persist();
      render();
    } else {
      renderLive();
      if (nowReal - lastAutosaveReal > AUTOSAVE_MS) { lastAutosaveReal = nowReal; persist(); }
    }
  }

  function processVehicleEvents() {
    const now = state.clock.minutes;
    const messages = [];
    state.vehicles.forEach((vehicle) => {
      if (vehicle.status === "driving" && now >= vehicle.trip.arriveAt) {
        const to = vehicle.trip.to;
        vehicle.city = to;
        vehicle.status = "idle";
        vehicle.trip = null;
        palletsOnVehicle(vehicle.id).forEach((p) => { p.city = to; });
        if (vehicle.id === selectedVehicleId) selectedCity = to;
        messages.push(`${vehicle.name} ist in ${to} angekommen.`);
      } else if (vehicle.status === "handling" && now >= vehicle.busyUntil) {
        vehicle.status = "idle";
        vehicle.busyUntil = null;
        vehicle.handlingStart = null;
        messages.push(`${vehicle.name} ist fertig be-/entladen.`);
      }
    });
    return messages;
  }

  function processMarket() {
    const now = state.clock.minutes;
    let changed = false;
    const before = state.orders.length;
    state.orders = state.orders.filter((o) => !(isOffer(o) && Number.isFinite(o.expiresAt) && o.expiresAt <= now));
    const expired = before - state.orders.length;
    if (expired) { state.stats.expired += expired; changed = true; }
    while (now >= state.nextOrderAt) {
      if (offers().length < MAX_OFFERS) {
        const order = generateOrder(state);
        state.orders.push(order);
        newOfferIds.add(order.id);
        changed = true;
      }
      state.nextOrderAt += randInt(NEW_ORDER_MIN_GAP, NEW_ORDER_MAX_GAP);
    }
    return changed;
  }

  // ===== Aktionen =====

  function startTrip(vehicle, destination) {
    if (!requireIdle(vehicle)) return false;
    if (!destination || !unlocked(destination) || destination === vehicle.city || !distances[vehicle.city]?.[destination]) return fail("Ungültiges Fahrziel.");
    const cost = tripCost(vehicle, vehicle.city, destination);
    if (state.balance < cost) return fail(`Zu wenig Geld: ${money(cost)} benötigt.`);
    const distance = distances[vehicle.city][destination];
    const now = state.clock.minutes;
    vehicle.trip = { from: vehicle.city, to: destination, departAt: now, arriveAt: now + travelMinutes(vehicle, vehicle.city, destination), distance };
    vehicle.status = "driving";
    book("fuel", cost, `${vehicle.name}: ${vehicle.city} → ${destination} (${distance} km)`);
    showMessage(`${vehicle.name} fährt nach ${destination} (${distance} km, ${money(cost)}, Ankunft ${formatClock(vehicle.trip.arriveAt).split("· ")[1]}).${pausedHint()}`);
    return true;
  }

  // Lädt die Paletten eines Auftrags, die am aktuellen Ort warten.
  function loadAtStop(vehicle, orderId) {
    if (!requireIdle(vehicle)) return false;
    const order = getOrder(orderId);
    if (!order) return fail("Dieser Auftrag ist nicht mehr verfügbar.");
    const waiting = waitingAt(order, vehicle.city);
    const amount = Math.min(waiting.length, freeCapacity(vehicle));
    if (amount <= 0) return fail("Nichts zu laden oder kein Platz frei.");
    waiting.slice(0, amount).forEach((p) => { p.status = "vehicle"; p.vehicleId = vehicle.id; });
    delete order.expiresAt; // angenommen → verfällt nicht mehr
    newOfferIds.delete(order.id);
    startHandling(vehicle, amount);
    const restStops = openStops(order).map((s) => s.city);
    const next = restStops.length ? ` Noch abzuholen: ${restStops.join(", ")}.` : ` Alles abgeholt – weiter nach ${orderTargets(order).join(", ")}.`;
    showMessage(`${plural(amount, "Palette", "Paletten")} aus ${order.id} werden geladen.${next}${pausedHint()}`);
    return true;
  }

  function deliverOrder(vehicle, orderId) {
    if (!requireIdle(vehicle)) return false;
    const order = getOrder(orderId);
    if (!order || !orderTargets(order).includes(vehicle.city)) return fail("Zustellung hier nicht möglich.");
    const cargo = order.pallets.filter((p) => p.status === "vehicle" && p.vehicleId === vehicle.id && palletTarget(p,order) === vehicle.city);
    if (!cargo.length) return fail("Keine passenden Paletten geladen.");
    cargo.forEach((p) => { p.status = "delivered"; p.vehicleId = null; p.city = vehicle.city; });
    startHandling(vehicle, cargo.length);
    if (order.pallets.every((p) => p.status === "delivered")) {
      book("revenue", order.reward, `${order.id} zugestellt (${routeTitle(order)})`);
      state.stats.completed++;
      state.orders = state.orders.filter((o) => o.id !== order.id);
      showMessage(`${order.id} vollständig zugestellt: +${money(order.reward)}.`);
    } else {
      const open = order.pallets.filter((p) => p.status !== "delivered").length;
      showMessage(`${plural(cargo.length, "Palette", "Paletten")} aus ${order.id} zugestellt, ${open} noch offen. Vergütung erst bei vollständiger Lieferung.`);
    }
    return true;
  }

  function storeInWarehouse(vehicle, orderId) {
    if (!requireIdle(vehicle)) return false;
    if (!warehouseAt(vehicle.city)) return fail(`In ${vehicle.city} gibt es kein eigenes Lager.`);
    const cargo = palletsOnVehicle(vehicle.id).filter((p) => orderIdOfPallet(p) === orderId && palletTarget(p,getOrder(orderId)) !== vehicle.city);
    const amount = Math.min(cargo.length, warehouseFree(vehicle.city));
    if (amount <= 0) return fail("Nichts einzulagern oder Lager voll.");
    cargo.slice(0, amount).forEach((p) => { p.status = "warehouse"; p.vehicleId = null; p.city = vehicle.city; });
    startHandling(vehicle, amount);
    showMessage(`${plural(amount, "Palette", "Paletten")} aus ${orderId} werden im Lager ${vehicle.city} eingelagert.${pausedHint()}`);
    return true;
  }

  function takeFromWarehouse(vehicle, orderId) {
    if (!requireIdle(vehicle)) return false;
    if (!warehouseAt(vehicle.city)) return fail(`In ${vehicle.city} gibt es kein eigenes Lager.`);
    const order = getOrder(orderId);
    const stored = order ? order.pallets.filter((p) => p.status === "warehouse" && p.city === vehicle.city) : [];
    const amount = Math.min(stored.length, freeCapacity(vehicle));
    if (amount <= 0) return fail("Nichts auszulagern oder kein Platz frei.");
    stored.slice(0, amount).forEach((p) => { p.status = "vehicle"; p.vehicleId = vehicle.id; p.city = vehicle.city; });
    startHandling(vehicle, amount);
    showMessage(`${plural(amount, "Palette", "Paletten")} aus ${orderId} werden ausgelagert.${pausedHint()}`);
    return true;
  }

  // ===== Lager bauen, ausbauen, auflösen =====

  function buildWarehouse(city) {
    if (!cities.includes(city) || !unlocked(city)) return fail("Bitte eine freigeschaltete Stadt wählen.");
    if (warehouseAt(city)) return fail(`In ${city} gibt es schon ein Lager.`);
    if (state.balance < WAREHOUSE_BUILD_PRICE) return fail(`Zu wenig Geld: ${money(WAREHOUSE_BUILD_PRICE)} benötigt.`);
    if (!window.confirm(`Lager in ${city} für ${money(WAREHOUSE_BUILD_PRICE)} bauen? Miete: ${money(WAREHOUSE_BASE_RENT)} pro Tag.`)) return false;
    state.warehouses.push(newWarehouse(city, 1, WAREHOUSE_BUILD_PRICE));
    book("whBuy", WAREHOUSE_BUILD_PRICE, `Lager ${city} gebaut`);
    showMessage(`Lager ${city} gebaut: ${WAREHOUSE_STEP_CAPACITY} Stellplätze, Miete ${money(WAREHOUSE_BASE_RENT)} pro Tag.`);
    return true;
  }

  function upgradeWarehouse(city) {
    const w = warehouseAt(city);
    if (!w) return fail("Lager nicht gefunden.");
    if (w.level >= WAREHOUSE_MAX_LEVEL) return fail(`Lager ${city} ist bereits voll ausgebaut.`);
    const price = upgradePrice(w);
    if (state.balance < price) return fail(`Zu wenig Geld: ${money(price)} benötigt.`);
    w.level++;
    w.capacity = w.level * WAREHOUSE_STEP_CAPACITY;
    w.invested += price;
    book("whBuy", price, `Lager ${city} auf Stufe ${w.level} ausgebaut`);
    showMessage(`Lager ${city} ausgebaut: jetzt ${w.capacity} Stellplätze, Miete ${money(warehouseRent(w))} pro Tag.`);
    return true;
  }

  function closeBlocker(w) {
    if (w.city === WAREHOUSE_CITY) return "Das Hauptlager kann nicht aufgelöst werden.";
    if (palletsInWarehouse(w.city).length) return "Erst alle Paletten auslagern.";
    return null;
  }

  function closeWarehouse(city) {
    const w = warehouseAt(city);
    if (!w) return fail("Lager nicht gefunden.");
    const blocker = closeBlocker(w);
    if (blocker) return fail(blocker);
    const refund = Math.round(w.invested * WAREHOUSE_REFUND / 10) * 10;
    if (!window.confirm(`Lager ${city} auflösen? Du erhältst ${money(refund)} zurück, die Miete entfällt ab dem nächsten Tagesabschluss.`)) return false;
    state.warehouses = state.warehouses.filter((x) => x.city !== city);
    book("whSell", refund, `Lager ${city} aufgelöst`);
    showMessage(`Lager ${city} aufgelöst: +${money(refund)}.`);
    return true;
  }

  // ===== Fahrzeuge kaufen und verkaufen =====

  function resaleValue(vehicle) {
    const days = Math.max(0, (state.clock.minutes - vehicle.boughtAt) / 1440);
    const factor = Math.max(RESALE_MIN, RESALE_START - days * RESALE_LOSS_PER_DAY);
    return Math.round(vehicle.purchasePrice * factor / 10) * 10;
  }

  // Grund, warum das Fahrzeug nicht verkauft werden kann – oder null.
  function sellBlocker(vehicle) {
    if (state.vehicles.length <= 1) return "Das letzte Fahrzeug kann nicht verkauft werden.";
    if (!isIdle(vehicle)) return "Nur bereite Fahrzeuge können verkauft werden.";
    if (palletsOnVehicle(vehicle.id).length) return "Erst die Ladung zustellen oder einlagern.";
    return null;
  }

  function buyVehicle(type) {
    const spec = vehicleTypes[type];
    if (!spec) return fail("Unbekannter Fahrzeugtyp.");
    if (state.balance < spec.price) return fail(`Zu wenig Geld: ${money(spec.price)} benötigt.`);
    let id = `${type}-${state.nextVehicleNumber++}`;
    while (state.vehicles.some((v) => v.id === id)) id = `${type}-${state.nextVehicleNumber++}`;
    let n = state.vehicles.filter((v) => v.type === type).length + 1;
    let name = `${spec.name} ${String(n).padStart(2, "0")}`;
    while (state.vehicles.some((v) => v.name === name)) name = `${spec.name} ${String(++n).padStart(2, "0")}`;
    state.vehicles.push(newVehicle(id, type, name, WAREHOUSE_CITY, state.clock.minutes));
    book("buy", spec.price, `${name} gekauft`);
    selectedVehicleId = id;
    selectedCity = WAREHOUSE_CITY;
    showMessage(`${name} gekauft für ${money(spec.price)}. Das Fahrzeug steht bereit in ${WAREHOUSE_CITY}.`);
    return true;
  }

  function sellVehicle(id) {
    const vehicle = state.vehicles.find((v) => v.id === id);
    if (!vehicle) return fail("Fahrzeug nicht gefunden.");
    const blocker = sellBlocker(vehicle);
    if (blocker) return fail(blocker);
    const value = resaleValue(vehicle);
    if (!window.confirm(`${vehicle.name} für ${money(value)} verkaufen?`)) return false;
    state.vehicles = state.vehicles.filter((v) => v.id !== id);
    book("sell", value, `${vehicle.name} verkauft`);
    if (selectedVehicleId === id) selectedVehicleId = state.vehicles[0].id;
    showMessage(`${vehicle.name} verkauft: +${money(value)}.`);
    return true;
  }

  // ===== Fahrzeuge umbenennen =====
  function cleanName(value) {
    return String(value).replace(/\s+/g, " ").trim().slice(0, MAX_NAME_LENGTH);
  }
  function renameVehicle(id, value) {
    const vehicle = state.vehicles.find((v) => v.id === id);
    if (!vehicle) return fail("Fahrzeug nicht gefunden.");
    const name = cleanName(value);
    if (!name) return fail("Bitte einen Namen eingeben.");
    if (name === vehicle.name) { renamingVehicleId = null; render(); return false; }
    if (state.vehicles.some((v) => v.id !== id && v.name.toLowerCase() === name.toLowerCase())) {
      return fail(`Den Namen „${name}“ gibt es schon.`);
    }
    const old = vehicle.name;
    vehicle.name = name;
    renamingVehicleId = null;
    showMessage(`${old} heißt jetzt ${name}.`);
    return true;
  }
  function startRename(id) {
    renamingVehicleId = id;
    renderFleet();
    const input = $("rename-input");
    if (input) { input.focus(); input.select(); }
  }
  function cancelRename() {
    renamingVehicleId = null;
    renderFleet();
  }
  function submitRename() {
    const input = $("rename-input");
    if (input && renamingVehicleId) mutate(() => renameVehicle(renamingVehicleId, input.value));
  }
    // Nur Aktionen, die das Fahrzeug JETZT ausführen kann. Mengen: immer so viel wie möglich.
  function availableActions(vehicle) {
    if (!isIdle(vehicle)) return [];
    const city = vehicle.city;
    const free = freeCapacity(vehicle);
    const cargoGroups = groupByOrder(palletsOnVehicle(vehicle.id));
    const actions = [];

    cargoGroups.filter(g=>orderTargets(g.order).includes(city)).forEach(({ order, pallets }) => {
      pallets=pallets.filter(p=>palletTarget(p,order)===city);
      if(!pallets.length)return;
      const completes = order.pallets.filter((p) => p.status !== "delivered").length === pallets.length;
      actions.push({ style: "button-accent", label: `Zustellen ${order.id}`, sub: `${plural(pallets.length, "Palette", "Paletten")}${completes ? ` · +${money(order.reward)}` : " · Teillieferung"}`, run: () => deliverOrder(vehicle, order.id) });
    });

    if (free > 0) {
      state.orders.forEach((order) => {
        const waiting = waitingAt(order, city).length;
        if (!waiting) return;
        const amount = Math.min(waiting, free);
        const stopNo = order.stops.findIndex((s) => s.city === city) + 1;
        const stopInfo = order.special ? ` · Stopp ${stopNo}/${order.stops.length}` : "";
        actions.push({ style: "button-primary", label: `${order.special ? "★ " : ""}Laden ${order.id}`, sub: `${amount}${amount < waiting ? ` von ${waiting}` : ""} Pal.${stopInfo} → ${orderTargets(order).join(", ")}`, run: () => loadAtStop(vehicle, order.id) });
      });
    }

    if (warehouseAt(city)) {
      const whFree = warehouseFree(city);
      if (whFree > 0) {
        cargoGroups.filter((g) => g.pallets.some(p=>palletTarget(p,g.order)!==city)).forEach(({ order, pallets }) => {
          const amount = Math.min(pallets.length, whFree);
          actions.push({ style: "button-secondary", label: `Einlagern ${order.id}`, sub: `${amount} Pal. ins Lager`, run: () => storeInWarehouse(vehicle, order.id) });
        });
      }
      if (free > 0) {
        groupByOrder(palletsInWarehouse(city)).forEach(({ order, pallets }) => {
          const amount = Math.min(pallets.length, free);
          actions.push({ style: "button-secondary", label: `Auslagern ${order.id}`, sub: `${amount} Pal. → ${orderTargets(order).join(", ")}`, run: () => takeFromWarehouse(vehicle, order.id) });
        });
      }
    }

    if (actions.length % 2 === 1) actions[actions.length - 1].wide = true;
    const loaded = palletsOnVehicle(vehicle.id).length;
    actions.push({ style: "button-secondary", wide: true, label: "Fahrt planen …", sub: loaded ? `Ladung ${loaded}/${vehicleType(vehicle).capacity} Paletten` : "Fahrzeug ist leer", run: () => { openSheet(); return false; } });
    return actions;
  }

  // Ziele mit Hinweisen; relevante Ziele zuerst
  function destinationOptions(vehicle) {
    const cargoGroups = groupByOrder(palletsOnVehicle(vehicle.id));
    return citiesFor(state).filter((c) => c !== vehicle.city).map((city) => {
      const tags = [];
      cargoGroups.filter(g=>orderTargets(g.order).includes(city))
        .forEach(g=>{const n=g.pallets.filter(p=>palletTarget(p,g.order)===city).length;if(n)tags.push({cls:"green",text:`Ziel ${g.order.id} · ${n} Pal.`});});
      state.orders.forEach((o) => {
        const waiting = waitingAt(o, city).length;
        if (!waiting) return;
        // Abholorte von Aufträgen, die das Fahrzeug schon begonnen hat, besonders hervorheben
        const mine = cargoGroups.some((g) => g.order.id === o.id);
        tags.push({ cls: mine ? "amber" : "blue", text: `${mine ? "Weiter " : "Abholung "}${o.id} · ${waiting} Pal.` });
      });
      const wh = warehouseAt(city);
      if (wh) {
        const storedHere = palletsInWarehouse(city).length;
        tags.push({ cls: storedHere ? "amber" : "", text: `Lager · ${storedHere}/${wh.capacity}` });
      }
      const cost = tripCost(vehicle, vehicle.city, city);
      const score = (tags.some((t) => t.cls === "green") ? 100 : 0) + (tags.some((t) => t.cls === "amber") ? 50 : 0) + tags.filter((t) => t.cls === "blue").length;
      return { city, cost, distance: distances[vehicle.city][city], minutes: travelMinutes(vehicle, vehicle.city, city), tags, score, affordable: state.balance >= cost };
    }).filter((o) => o.affordable)
      .sort((a, b) => (b.score - a.score) || (a.distance - b.distance));
  }

  // ===== Darstellung =====

  function render() {
    renderView();
    renderClock();
    renderHeader();
    renderMap();
    renderCityInfo();
    renderRegions();
    renderOrders();
    renderWarehouse();
    renderFleet();
    renderFinance();
    renderSaveTools();
    renderDock();
    if (sheetOpen) renderSheet();
  }

  function renderLive() {
    renderClock();
    renderVehicleMarkers();
    document.querySelectorAll("[data-progress-vehicle]").forEach((node) => {
      const vehicle = state.vehicles.find((v) => v.id === node.dataset.progressVehicle);
      const progress = vehicle && vehicleProgress(vehicle);
      if (!progress) return;
      const fill = node.querySelector(".bar > span");
      const rest = node.querySelector(".progress-rest");
      if (fill) fill.style.width = `${Math.round(progress.ratio * 100)}%`;
      if (rest) rest.textContent = `noch ${formatDuration(progress.remaining)}`;
    });
    document.querySelectorAll("[data-expires]").forEach((node) => {
      const order = getOrder(node.dataset.expires);
      if (order && Number.isFinite(order.expiresAt)) node.textContent = `Verfällt: ${formatExpiry(order)}`;
    });
  }

  function renderClock() {
    $("game-clock").textContent = formatClock(state.clock.minutes);
    const label = $("clock-state");
    label.textContent = SPEED_LABELS[state.clock.speed] ?? "";
    label.classList.toggle("is-running", state.clock.speed > 0);
    document.querySelectorAll(".clock-button").forEach((b) => {
      const on = Number(b.dataset.speed) === state.clock.speed;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-pressed", String(on));
    });
  }

  function renderView() {
    document.querySelectorAll(".view").forEach((v) => { v.hidden = v.dataset.view !== activeView; });
    document.querySelectorAll(".tab").forEach((t) => {
      const on = t.dataset.view === activeView;
      t.classList.toggle("is-active", on);
      if (on) t.setAttribute("aria-current", "page"); else t.removeAttribute("aria-current");
    });
    const badge = $("tab-badge-orders");
    const count = Array.from(newOfferIds).filter((id) => getOrder(id)).length;
    badge.hidden = count === 0 || activeView === "orders";
    badge.textContent = String(count);
  }

  function renderHeader() {
    const node = $("header-balance");
    node.textContent = money(state.balance);
    node.classList.toggle("is-negative", state.balance < 0);
  }

  function progressMarkup(vehicle) {
    const progress = vehicleProgress(vehicle);
    if (!progress) return "";
    const label = vehicle.status === "driving" ? `${escapeHtml(vehicle.trip.from)} → ${escapeHtml(vehicle.trip.to)}` : "Be-/Entladen";
    return `<div class="progress" data-progress-vehicle="${escapeHtml(vehicle.id)}">
      <div class="progress-text"><span>${label} · bis ${formatClock(progress.until).split("· ")[1]}</span><span class="progress-rest">noch ${formatDuration(progress.remaining)}</span></div>
      <div class="bar blue"><span style="width:${Math.round(progress.ratio * 100)}%"></span></div>
    </div>`;
  }

  function statusTag(vehicle) {
    const map = { idle: ["green", "Bereit"], driving: ["blue", "Unterwegs"], handling: ["amber", "Be-/Entladen"] };
    const [cls, text] = map[vehicle.status];
    return `<span class="tag ${cls}">${text}</span>`;
  }

  // ===== Karte (SVG wird einmalig aufgebaut, danach nur Klassen/Marker aktualisiert) =====

  let mapBounds=null, mapView=null, touchPoints=new Map(), panStart=null;
  function viewBoxText() { return `${mapView.x} ${mapView.y} ${mapView.w} ${mapView.h}`; }
  function setMapView(v) {
    if (!mapBounds) return;
    const w=Math.max(mapBounds.w/6,Math.min(mapBounds.w,v.w));
    const h=w*mapBounds.h/mapBounds.w;
    const x=Math.max(mapBounds.x,Math.min(mapBounds.x+mapBounds.w-w,v.x));
    const y=Math.max(mapBounds.y,Math.min(mapBounds.y+mapBounds.h-h,v.y));
    mapView={x,y,w,h}; $("map").setAttribute("viewBox",viewBoxText());
  }
  function fitMap() { if (mapBounds) setMapView({...mapBounds}); }
  function zoomMap(factor) {
    const cx=mapView.x+mapView.w/2,cy=mapView.y+mapView.h/2;
    const w=mapView.w*factor,h=mapView.h*factor;
    setMapView({x:cx-w/2,y:cy-h/2,w,h});
  }
  function setupMapGestures() {
    const svg=$("map");
    svg.addEventListener("wheel",e=>{e.preventDefault();zoomMap(e.deltaY>0?1.2:1/1.2)},{passive:false});
    svg.addEventListener("pointerdown",e=>{touchPoints.set(e.pointerId,{x:e.clientX,y:e.clientY});panStart={view:{...mapView},points:new Map(touchPoints)};});
    svg.addEventListener("pointermove",e=>{
      if(!touchPoints.has(e.pointerId))return;
      touchPoints.set(e.pointerId,{x:e.clientX,y:e.clientY});
      if(!panStart)return;
      const rect=svg.getBoundingClientRect();
      const before=[...panStart.points.values()],after=[...touchPoints.values()];
      if(before.length===2&&after.length===2){
        const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
        const ratio=dist(...before)/Math.max(1,dist(...after));
        const w=panStart.view.w*ratio,h=panStart.view.h*ratio;
        const mx=(after[0].x+after[1].x)/2-(before[0].x+before[1].x)/2;
        const my=(after[0].y+after[1].y)/2-(before[0].y+before[1].y)/2;
        setMapView({x:panStart.view.x+(panStart.view.w-w)/2-mx/rect.width*panStart.view.w,y:panStart.view.y+(panStart.view.h-h)/2-my/rect.height*panStart.view.h,w,h});
      }else if(before.length===1&&after.length===1){
        setMapView({...panStart.view,x:panStart.view.x-(after[0].x-before[0].x)/rect.width*panStart.view.w,y:panStart.view.y-(after[0].y-before[0].y)/rect.height*panStart.view.h});
      }
    });
    const end=e=>{touchPoints.delete(e.pointerId);panStart=touchPoints.size?{view:{...mapView},points:new Map(touchPoints)}:null;};
    svg.addEventListener("pointerup",end);svg.addEventListener("pointercancel",end);
  }
  function openRegionPopup(id) {
    const r=REGIONS.find(x=>x.id===id);if(!r)return;
    const can=state.balance>=r.price;
    $("city-popup-title").textContent=r.label;
    $("city-popup-body").innerHTML=`<div class="card"><h2>🔒 Region gesperrt</h2><p>${r.cities.length} Städte warten auf dich.</p><div class="row"><span>Freischaltpreis</span><strong>${money(r.price)}</strong></div><button class="button button-primary button-block" data-unlock-region="${r.id}" ${can?'':'disabled'}>${can?'Region freischalten':`Es fehlen ${money(r.price-state.balance)}`}</button></div>`;
    $("city-popup").hidden=false;$("city-popup-backdrop").hidden=false;
  }
  function renderRegions() {
    if(!$("region-list"))return;
    $("region-list").innerHTML=REGIONS.map(r=>{
      const owned=state.unlockedRegions.includes(r.id),can=state.balance>=r.price;
      return `<article class="region-row"><div><strong>${escapeHtml(r.label)}</strong><span>${r.cities.length} Städte</span></div>${owned?'<span class="tag green">Freigeschaltet</span>':`<button class="button ${can?'button-primary':'button-secondary'}" data-unlock-region="${r.id}" ${can?'':'disabled'}>${money(r.price)}<small>${can?'Freischalten':`fehlen ${money(r.price-state.balance)}`}</small></button>`}</article>`;
    }).join("");
  }
  // Vereinfachte, von den tatsächlichen geografischen Umrissen inspirierte Grenzlinien.
  // Koordinaten sind (Breitengrad, Längengrad); bewusst keine aus Städten erzeugten Rechtecke.
  const REGION_OUTLINES = {
    BW: [[49.57,8.36],[49.62,8.85],[49.72,9.24],[49.78,9.64],[49.73,10.10],[49.47,10.38],[49.16,10.28],[48.89,10.33],[48.64,10.16],[48.37,10.23],[48.10,10.12],[47.85,9.97],[47.62,9.62],[47.52,9.16],[47.58,8.72],[47.58,8.18],[47.72,7.54],[48.06,7.56],[48.31,7.71],[48.54,7.80],[48.75,8.00],[49.03,8.09],[49.25,8.20],[49.45,8.11]],
    HE: [[51.63,9.58],[51.50,10.11],[51.37,10.30],[51.15,10.16],[50.99,10.47],[50.82,10.25],[50.59,10.50],[50.40,10.21],[50.18,10.11],[50.07,9.69],[49.86,9.54],[49.99,9.10],[50.12,8.86],[50.04,8.46],[49.95,8.12],[50.19,8.00],[50.45,8.14],[50.67,8.06],[50.82,8.31],[51.05,8.27],[51.27,8.52],[51.39,9.00]],
    TH: [[51.64,10.12],[51.57,10.72],[51.52,11.20],[51.48,11.79],[51.63,12.14],[51.45,12.59],[51.18,12.65],[50.98,12.35],[50.79,12.46],[50.63,12.20],[50.43,11.87],[50.39,11.34],[50.55,10.94],[50.38,10.57],[50.58,10.28],[50.88,10.12],[51.16,10.32],[51.35,10.21]],
    SN: [[51.69,12.15],[51.62,12.75],[51.58,13.28],[51.64,13.80],[51.39,14.22],[51.14,14.75],[50.93,14.82],[50.76,14.46],[50.84,14.09],[50.61,13.89],[50.51,13.48],[50.57,13.02],[50.35,12.58],[50.43,12.14],[50.71,12.25],[50.98,12.38],[51.25,12.44]],
    AT: [[47.57,9.53],[47.49,10.00],[47.30,10.16],[47.27,10.65],[47.08,10.82],[47.13,11.33],[46.91,11.79],[46.77,12.21],[46.66,12.73],[46.55,13.18],[46.59,13.72],[46.47,14.11],[46.47,14.67],[46.62,15.08],[46.66,15.57],[46.87,15.99],[47.01,16.45],[47.13,16.98],[47.48,16.76],[47.73,16.59],[47.84,16.20],[48.02,16.48],[48.24,16.95],[48.57,16.93],[48.73,16.45],[48.65,15.93],[48.85,15.49],[48.81,15.02],[48.61,14.62],[48.51,14.17],[48.71,13.82],[48.78,13.38],[48.57,13.03],[48.25,12.87],[48.03,12.53],[47.82,12.15],[47.71,11.66],[47.53,11.19],[47.60,10.69],[47.55,10.19]],
    CZ: [[50.83,12.11],[50.98,12.61],[50.88,13.17],[50.94,13.71],[50.78,14.24],[50.89,14.69],[50.99,15.17],[50.88,15.63],[50.65,16.10],[50.37,16.52],[50.23,16.94],[49.97,17.28],[49.63,17.02],[49.41,16.63],[49.05,16.85],[48.76,16.61],[48.64,16.05],[48.79,15.51],[48.75,15.02],[48.61,14.54],[48.73,14.11],[48.57,13.62],[48.76,13.26],[49.02,12.93],[49.35,12.49],[49.72,12.39],[50.04,12.20],[50.36,12.05],[50.58,12.21]]
  };
  function convexHull(points) {
    const ps=[...points].sort((a,b)=>a.x-b.x||a.y-b.y);
    const cross=(o,a,b)=>(a.x-o.x)*(b.y-o.y)-(a.y-o.y)*(b.x-o.x);
    const lo=[],hi=[];
    for(const p of ps){while(lo.length>1&&cross(lo[lo.length-2],lo[lo.length-1],p)<=0)lo.pop();lo.push(p);}
    for(const p of [...ps].reverse()){while(hi.length>1&&cross(hi[hi.length-2],hi[hi.length-1],p)<=0)hi.pop();hi.push(p);}
    return lo.slice(0,-1).concat(hi.slice(0,-1));
  }
  function regionPolygon(region) {
    if (region.id === "BY") return BAVARIA_OUTLINE.map(([lat,lon])=>project(lat,lon));
    if (region.id === "HE") {
      // Hessen und Thüringen als gemeinsame Spielregion, mit zwei geografischen Teilflächen.
      return REGION_OUTLINES.HE.map(([lat,lon])=>project(lat,lon));
    }
    return (REGION_OUTLINES[region.id] || []).map(([lat,lon])=>project(lat,lon));
  }
  function regionPolygons(region) {
    if(region.id === "HE") return [REGION_OUTLINES.HE,REGION_OUTLINES.TH].map(poly=>poly.map(([lat,lon])=>project(lat,lon)));
    return [regionPolygon(region)];
  }
  function buildMap() {
    const svg = $("map");
    const regions=REGIONS.map(r=>{
      const owned=state.unlockedRegions.includes(r.id);
      const polygons=regionPolygons(r);
      const shapes=polygons.map(poly=>`<polygon points="${poly.map(p=>`${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}" data-locked-region="${owned?'':r.id}"/>`).join('');
      const center= r.id==='BY' ? project(49.05,11.2) :
        r.id==='HE' ? project(50.65,10.2) :
        r.id==='AT' ? project(47.5,13.8) :
        r.id==='CZ' ? project(49.9,14.5) :
        r.id==='BW' ? project(48.6,8.9) : project(51.1,13.25);
      const lock=owned?'':`<g class="region-lock" data-locked-region="${r.id}" role="button" tabindex="0" aria-label="${escapeHtml(r.label)} freischalten"><circle cx="${center.x}" cy="${center.y}" r="19"/><path d="M ${center.x-5} ${center.y-3} v-4 a5 5 0 0 1 10 0 v4 M ${center.x-7} ${center.y-3} h14 v11 h-14 z" fill="none" stroke="#62748a" stroke-width="1.6" stroke-linejoin="round"/><text class="region-label" x="${center.x}" y="${center.y+11}" text-anchor="middle">${escapeHtml(r.label)}</text></g>`;
      return `<g class="region-area ${owned?'is-open':'is-locked'} region-${r.id}">${shapes}${lock}</g>`;
    }).join("");
    // Straßen: jede Stadt mit ihren 2–3 nächsten Nachbarn verbinden
    const roads = new Set();
    citiesFor(state).forEach((a) => {
      citiesFor(state).filter((b) => b !== a).sort((b, c) => distances[a][b] - distances[a][c]).slice(0, 3)
        .forEach((b) => roads.add([a, b].sort().join("|")));
    });
    const roadLines = Array.from(roads).map((key) => {
      const [a, b] = key.split("|");
      const pa = cityCoordinates[a];
      const pb = cityCoordinates[b];
      return `<line x1="${pa.x}" y1="${pa.y}" x2="${pb.x}" y2="${pb.y}"/>`;
    }).join("");
    const labelPos = { tr: [-11, -9, "start"], r: [9, 4, "start"], l: [-9, 4, "end"], t: [0, -10, "middle"], b: [0, 17, "middle"] };
    const nodes = ALL_CITY_GEO.filter(c=>state.unlockedRegions.includes(c.region)).map((c) => {
      const p = cityCoordinates[c.name];
      const [dx, dy, anchor] = labelPos[c.label] || labelPos.r;
      return `<g class="city-node" data-city="${escapeHtml(c.name)}" role="button" tabindex="0" aria-label="${escapeHtml(c.name)} auswählen">
        <circle class="city-hit" cx="${p.x}" cy="${p.y}" r="16"/>
        <circle class="city-halo" cx="${p.x}" cy="${p.y}" r="11"/>
        <circle class="city-dot" cx="${p.x}" cy="${p.y}" r="5"/>
        <text x="${p.x + dx}" y="${p.y + dy}" text-anchor="${anchor}">${escapeHtml(c.name)}</text>
      </g>`;
    }).join("");
    // viewBox an die Umrisslinie anpassen (mit etwas Rand für Beschriftungen)
          const pts = REGIONS.flatMap(r=>regionPolygons(r).flat());
    const minX = Math.min(...pts.map((p) => p.x)) - 6;
    const minY = Math.min(...pts.map((p) => p.y)) - 6;
    const maxX = Math.max(...pts.map((p) => p.x)) + 6;
    const maxY = Math.max(...pts.map((p) => p.y)) + 6;
    mapBounds={x:minX,y:minY,w:maxX-minX,h:maxY-minY};
    if (!mapView) {
      // Anfangsansicht: Bayern und angrenzende Regionen größer; ganze Karte bleibt per Knopf erreichbar.
      const focus=project(49.1,11.8);
      const w=mapBounds.w*0.72,h=mapBounds.h*0.72;
      mapView={x:focus.x-w/2,y:focus.y-h/2,w,h};
    }
    svg.setAttribute("viewBox", viewBoxText());
          svg.innerHTML = `<title>Logistikkarte mit freischaltbaren Regionen</title>
        ${regions}
      <g class="map-roads" aria-hidden="true">${roadLines}</g>
      <g id="trip-lines" aria-hidden="true"></g>
      ${nodes}
      <g id="vehicle-markers" aria-label="Standorte der Fahrzeuge"></g>`;
  }

  function renderMap() {
    const vehicle = activeVehicle();
    const targets = new Set(groupByOrder(palletsOnVehicle(vehicle.id)).flatMap(g=>g.pallets.map(p=>palletTarget(p,g.order))));
    document.querySelectorAll(".city-node").forEach((node) => {
      const city = node.dataset.city;
      const on = city === selectedCity;
      node.classList.toggle("is-selected", on);
      node.classList.toggle("has-pickup", state.orders.some((o) => waitingAt(o, city).length > 0));
      node.classList.toggle("is-target", targets.has(city));
      node.classList.toggle("is-warehouse", Boolean(warehouseAt(city)));
      node.setAttribute("aria-pressed", String(on));
    });
    // Gestrichelte Linie für fahrende Fahrzeuge
    $("trip-lines").innerHTML = state.vehicles.filter((v) => v.status === "driving").map((v) => {
      const a = cityCoordinates[v.trip.from];
      const b = cityCoordinates[v.trip.to];
      return `<line class="trip-line" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"/>`;
    }).join("");
    renderVehicleMarkers();
  }

  function renderVehicleMarkers() {
    const group = $("vehicle-markers");
    if (!group || activeView !== "map") return;
    const parked = new Map();
    const markers = [];
    state.vehicles.forEach((v) => {
      if (v.status === "driving") {
        const a = cityCoordinates[v.trip.from];
        const b = cityCoordinates[v.trip.to];
        const r = vehicleProgress(v).ratio;
        markers.push({ v, x: a.x + (b.x - a.x) * r, y: a.y + (b.y - a.y) * r, driving: true });
      } else {
        if (!parked.has(v.city)) parked.set(v.city, []);
        parked.get(v.city).push(v);
      }
    });
    parked.forEach((list, city) => {
      const base = cityCoordinates[city];
      // Symbole oberhalb bzw. unterhalb, je nachdem wo der Stadtname steht
      const baseAngle = cityGeo[city].label === "t" ? 1.57 : -1.57;
      list.forEach((v, i) => {
        const angle = baseAngle + (i - (list.length - 1) / 2) * 0.9;
        markers.push({ v, x: base.x + Math.cos(angle) * 15, y: base.y + Math.sin(angle) * 15, driving: false });
      });
    });
    group.innerHTML = markers.map(({ v, x, y, driving }) =>
      `<g class="vehicle-marker ${v.id === selectedVehicleId ? "is-selected" : ""} ${driving ? "is-driving" : ""}" data-marker-vehicle="${escapeHtml(v.id)}" transform="translate(${x.toFixed(1)} ${y.toFixed(1)})">
        <title>${escapeHtml(v.name)}</title><circle class="vehicle-marker-halo" r="8.5"></circle>
        <text class="vehicle-marker-symbol" y=".5">${vehicleType(v).short}</text></g>`).join("");
  }

  function renderCityInfo() {
    const city = selectedCity;
    const vehicle = activeVehicle();
    const here = state.vehicles.filter((v) => v.status !== "driving" && v.city === city);
    const pickups = state.orders.filter((o) => waitingAt(o, city).length > 0);
    const deliveries = state.orders.filter(o=>orderTargets(o).includes(city));
    const line = (o, text) => `<div class="row"><span>${o.id} · ${text}</span><strong>${money(o.reward)}</strong></div>`;

    let driveButton = "";
    if (isIdle(vehicle) && vehicle.city !== city) {
      const cost = tripCost(vehicle, vehicle.city, city);
      driveButton = state.balance >= cost
        ? `<button class="button button-primary button-block" type="button" data-drive-to="${escapeHtml(city)}">${escapeHtml(vehicle.name)} hierher schicken<small>${distances[vehicle.city][city]} km · ${formatDuration(travelMinutes(vehicle, vehicle.city, city))} · ${money(cost)}</small></button>`
        : `<p class="hint">Zu wenig Geld für die Fahrt hierher (${money(cost)}).</p>`;
    }

    $("city-info").innerHTML = `
      <div class="card city-info">
        <h2>${escapeHtml(city)}${warehouseAt(city) ? `<span class="tag amber">Lager ${palletsInWarehouse(city).length}/${warehouseAt(city).capacity}</span>` : ""}</h2>
        ${driveButton}
        <div class="city-section"><h3>Fahrzeuge hier</h3>${here.length ? here.map((v) => `<div class="row"><span>${escapeHtml(v.name)}</span>${statusTag(v)}</div>`).join("") : '<div class="empty">Keine</div>'}</div>
        <div class="city-section"><h3>Abholung hier</h3>${pickups.length ? pickups.map((o) => line(o, `${waitingAt(o, city).length} Pal. → ${escapeHtml(orderTargets(o).join(", "))}`)).join("") : '<div class="empty">Keine</div>'}</div>
        <div class="city-section"><h3>Lieferungen hierher</h3>${deliveries.length ? deliveries.map((o) => line(o, `von ${escapeHtml(o.stops.map((s) => s.city).join(" + "))}`)).join("") : '<div class="empty">Keine</div>'}</div>
      </div>`;
  }

  function openCityPopup(city) {
    selectedCity=city;
    renderCityInfo(); renderMap();
    $("city-popup-body").innerHTML=$("city-info").innerHTML;
    $("city-popup-title").textContent=city;
    $("city-popup").hidden=false;
    $("city-popup-backdrop").hidden=false;
    $("city-popup-close").focus();
  }
  function closeCityPopup() { $("city-popup").hidden=true; $("city-popup-backdrop").hidden=true; }
  // Stoppliste eines Sonderauftrags: Abholorte mit Status, dann Ziel
  function stopsMarkup(order) {
    if (!order.special) return "";
    if(isMultiDrop(order)) {
      const origin=order.stops[0].city;
      const remaining=order.pallets.filter(p=>p.status==="waiting").length;
      const head=`<div class="stop"><span class="stop-num ${remaining?'':'done'}">${remaining?'A':'✓'}</span><span class="stop-main"><strong>${escapeHtml(origin)}</strong> · ${order.pallets.length} Paletten aufnehmen</span></div>`;
      const targets=order.destinations.map((city,i)=>{
        const ps=order.pallets.filter(p=>p.to===city),done=ps.filter(p=>p.status==="delivered").length;
        return `<div class="stop"><span class="stop-num ${done===ps.length?'done':'dest'}">${done===ps.length?'✓':i+1}</span><span class="stop-main"><strong>${escapeHtml(city)}</strong> · ${ps.length} Paletten abliefern</span><span class="tag ${done===ps.length?'green':''}">${done}/${ps.length}</span></div>`;
      }).join("");
      return `<div class="stops">${head}${targets}</div>`;
    }
    const rows = order.stops.map((stop, i) => {
      const fromHere = order.pallets.filter((p) => p.from === stop.city);
      const waiting = fromHere.filter((p) => p.status === "waiting").length;
      const done = waiting === 0;
      const tag = done ? '<span class="tag green">abgeholt</span>' : (waiting < fromHere.length ? `<span class="tag amber">${waiting} offen</span>` : "");
      return `<div class="stop"><span class="stop-num ${done ? "done" : ""}">${done ? "✓" : i + 1}</span>
        <span class="stop-main"><strong>${escapeHtml(stop.city)}</strong> <span>· ${plural(fromHere.length, "Palette", "Paletten")} abholen</span></span>${tag}</div>`;
    }).join("");
    const delivered = order.pallets.filter((p) => p.status === "delivered").length;
    return `<div class="stops">${rows}
      <div class="stop"><span class="stop-num dest">Z</span>
        <span class="stop-main"><strong>${escapeHtml(order.destination)}</strong> <span>· alles abliefern</span></span>
        ${delivered ? `<span class="tag green">${delivered}/${order.pallets.length} da</span>` : ""}</div>
    </div>`;
  }

  // Eine passende Aktion für das gewählte Fahrzeug – nur wenn ausführbar
  function orderActionMarkup(order, vehicle) {
    if (!isIdle(vehicle)) return "";
    const here = waitingAt(order, vehicle.city).length;
    if (here > 0 && freeCapacity(vehicle) > 0) {
      return `<button class="button button-primary button-block" type="button" data-order-load="${order.id}">Mit ${escapeHtml(vehicle.name)} hier laden<small>${Math.min(here, freeCapacity(vehicle))} von ${here} Paletten in ${escapeHtml(vehicle.city)}</small></button>`;
    }
    let target = null;
    if (freeCapacity(vehicle) > 0) {
      const stops = openStops(order).map((s) => s.city).filter((c) => c !== vehicle.city);
      target = stops.sort((a, b) => distances[vehicle.city][a] - distances[vehicle.city][b])[0] || null;
    }
    const carrying = palletsOnVehicle(vehicle.id).some((p) => orderIdOfPallet(p) === order.id);
    if (!target && carrying) target = orderTargets(order).find(c=>c!==vehicle.city && palletsOnVehicle(vehicle.id).some(p=>orderIdOfPallet(p)===order.id && palletTarget(p,order)===c)) || null;
    if (!target) return "";
    const cost = tripCost(vehicle, vehicle.city, target);
    if (state.balance < cost) return "";
    return `<button class="button button-secondary button-block" type="button" data-drive-to="${escapeHtml(target)}">${escapeHtml(vehicle.name)} nach ${escapeHtml(target)} schicken<small>${distances[vehicle.city][target]} km · ${formatDuration(travelMinutes(vehicle, vehicle.city, target))} · ${money(cost)}</small></button>`;
  }

  function renderOrders() {
    const vehicle = activeVehicle();
    const sorted = [...state.orders].sort((a, b) => (isOffer(a) - isOffer(b)) || ((a.expiresAt ?? 0) - (b.expiresAt ?? 0)));
    const offerCount = offers().length;
    $("order-count").textContent = `${offerCount} Angebote · ${state.orders.length - offerCount} aktiv`;
    $("order-list").innerHTML = sorted.length ? sorted.map((order) => {
      const offer = isOffer(order);
      const count = order.pallets.length;
      const onVehicles = order.pallets.filter((p) => p.status === "vehicle").length;
      const stored = order.pallets.filter((p) => p.status === "warehouse").length;
      const tags = [];
      if (newOfferIds.has(order.id)) tags.push('<span class="tag amber">NEU</span>');
      if (offer && Number.isFinite(order.expiresAt)) tags.push(`<span class="tag" data-expires="${order.id}">Verfällt: ${formatExpiry(order)}</span>`);
      if (order.special) tags.unshift('<span class="tag special">★ Sonderauftrag</span>');
      if (count > vehicleTypes.van.capacity) tags.push('<span class="tag">Lkw empfohlen</span>');
      // Kombinationshilfe: gleiches Ziel wie die aktuelle Ladung des gewählten Fahrzeugs
      const cargoTargets = new Set(groupByOrder(palletsOnVehicle(vehicle.id)).filter(g=>g.order.id!==order.id).flatMap(g=>g.pallets.map(p=>palletTarget(p,g.order))));
      if (offer && orderTargets(order).some(c=>cargoTargets.has(c))) tags.push(`<span class="tag green">Gleiches Ziel wie Ladung ${escapeHtml(vehicle.name)}</span>`);
      if (!offer) {
        tags.push('<span class="tag blue">In Arbeit</span>');
        if (onVehicles) tags.push(`<span class="tag">${onVehicles} im Fahrzeug</span>`);
        if (stored) tags.push(`<span class="tag amber">${stored} im Lager</span>`);
      }
      return `<article class="card order-card ${offer ? "" : "is-active"} ${order.special ? "is-special" : ""}">
        <div class="order-top"><span class="order-route">${escapeHtml(routeTitle(order))}</span><span class="order-reward">${money(order.reward)}</span></div>
        <div class="order-meta"><span>${order.id}</span><span>·</span><span>${plural(count, "Palette", "Paletten")}</span><span>·</span><span>${order.special ? `Route ab ca. ${bestRouteKm(order)} km` : `${distances[order.stops[0].city][order.destination]} km`}</span></div>
        ${stopsMarkup(order)}
        ${tags.length ? `<div class="order-meta">${tags.join("")}</div>` : ""}
        ${orderActionMarkup(order, vehicle)}
      </article>`;
    }).join("") : '<div class="card empty">Gerade keine Aufträge. Neue Angebote kommen, sobald die Spielzeit läuft.</div>';
  }

  function renderWarehouse() {
    const previousChoice = $("build-city")?.value;
    const totalStored = palletsInWarehouse().length;
    const totalCap = state.warehouses.reduce((s, w) => s + w.capacity, 0);
    const totalRent = state.warehouses.reduce((s, w) => s + warehouseRent(w), 0);

    const cards = state.warehouses.map((w) => {
      const stored = palletsInWarehouse(w.city);
      const groups = groupByOrder(stored);
      const here = state.vehicles.filter((v) => isIdle(v) && v.city === w.city);
      const main = w.city === WAREHOUSE_CITY;
      let upgrade;
      if (w.level >= WAREHOUSE_MAX_LEVEL) upgrade = '<p class="sell-hint">Voll ausgebaut.</p>';
      else {
        const price = upgradePrice(w);
        const missing = price - state.balance;
        upgrade = `<button class="button ${missing > 0 ? "button-secondary" : "button-primary"} button-block" type="button" data-upgrade-warehouse="${escapeHtml(w.city)}" ${missing > 0 ? "disabled" : ""}>
          Ausbauen auf ${w.capacity + WAREHOUSE_STEP_CAPACITY} Stellplätze · ${money(price)}
          <small>${missing > 0 ? `fehlen ${money(missing)}` : `Miete danach ${money(warehouseRent(w) + WAREHOUSE_RENT_PER_LEVEL)} / Tag`}</small></button>`;
      }
      const blocker = closeBlocker(w);
      const close = main ? "" : blocker
        ? `<p class="sell-hint">Auflösen: ${escapeHtml(blocker)}</p>`
        : `<button class="button button-danger button-block" type="button" data-close-warehouse="${escapeHtml(w.city)}">Lager auflösen<small>Rückerstattung ${money(Math.round(w.invested * WAREHOUSE_REFUND / 10) * 10)}</small></button>`;
      return `<article class="card warehouse-card ${main ? "is-main" : ""}">
        <div class="vehicle-head">
          <span><span class="vehicle-name">Lager ${escapeHtml(w.city)}</span>
          <span class="vehicle-sub">Stufe ${w.level}/${WAREHOUSE_MAX_LEVEL} · Miete ${money(warehouseRent(w))} / Tag</span></span>
          ${main ? '<span class="tag special">Hauptlager</span>' : ""}
        </div>
        <div class="row"><span>Belegung</span><strong>${stored.length} / ${w.capacity} Paletten</strong></div>
        <div class="bar"><span style="width:${Math.min(100, stored.length / w.capacity * 100)}%"></span></div>
        ${groups.length ? `<div class="cargo-list">${groups.map(({ order, pallets }) =>
          `<div class="cargo-item"><span>${order.id} → ${escapeHtml(orderTargets(order).join(", "))}</span><strong>${pallets.length} Pal.</strong></div>`).join("")}</div>` : '<div class="empty">Leer.</div>'}
        <div class="row"><span>Fahrzeuge vor Ort</span><strong>${here.length ? here.map((v) => escapeHtml(v.name)).join(", ") : "keine"}</strong></div>
        ${upgrade}
        ${close}
      </article>`;
    }).join("");

    const free = citiesFor(state).filter((c) => !warehouseAt(c));
    const missing = WAREHOUSE_BUILD_PRICE - state.balance;
    const build = free.length ? `
      <div class="card">
        <h2>Neues Lager bauen</h2>
        <p class="hint">${money(WAREHOUSE_BUILD_PRICE)} einmalig · ${WAREHOUSE_STEP_CAPACITY} Stellplätze · Miete ${money(WAREHOUSE_BASE_RENT)} pro Tag. Ein zusätzliches Lager lohnt sich als Umschlagpunkt in einer Region mit vielen Aufträgen.</p>
        <label class="field-label" for="build-city">Standort</label>
        <select id="build-city" class="select">${free.map((c) => {
          const pickups = state.orders.filter((o) => waitingAt(o, c).length).length;
          return `<option value="${escapeHtml(c)}">${escapeHtml(c)} · ${distances[WAREHOUSE_CITY][c]} km von ${WAREHOUSE_CITY}${pickups ? ` · ${pickups} Abholung${pickups === 1 ? "" : "en"}` : ""}</option>`;
        }).join("")}</select>
        <button class="button ${missing > 0 ? "button-secondary" : "button-primary"} button-block" type="button" data-build-warehouse ${missing > 0 ? "disabled" : ""}>
          Lager bauen · ${money(WAREHOUSE_BUILD_PRICE)}<small>${missing > 0 ? `fehlen ${money(missing)}` : "Miete ab dem nächsten Tagesabschluss"}</small></button>
      </div>` : "";

    $("warehouse-details").innerHTML = `
      <div class="card finance-grid">
        <div><span>Lager</span><strong>${state.warehouses.length}</strong></div>
        <div><span>Belegung gesamt</span><strong>${totalStored} / ${totalCap}</strong></div>
        <div><span>Miete gesamt</span><strong class="negative">${money(totalRent)}<small> / Tag</small></strong></div>
      </div>
      ${cards}
      ${build}
      <p class="hint">Ein- und Auslagern geht über die Dispo-Leiste, wenn ein Fahrzeug an einem deiner Lager steht. So kannst du Ware zwischen Fahrzeugen umschlagen.</p>`;
    const select = $("build-city");
    if (select && previousChoice && free.includes(previousChoice)) select.value = previousChoice;
  }

  function renderFleet() {
    // Laufende Namenseingabe über das Neuzeichnen retten (z. B. wenn währenddessen ein Fahrzeug ankommt)
    const openInput = $("rename-input");
    const draft = openInput ? { value: openInput.value, focused: document.activeElement === openInput,
      start: openInput.selectionStart, end: openInput.selectionEnd } : null;
    const shop = Object.entries(vehicleTypes).map(([type, spec]) => {
      const missing = spec.price - state.balance;
      return `<div class="shop-item">
        <div class="shop-info"><strong>${spec.label}</strong>
          <span>${spec.capacity} Paletten · ${spec.speedKmh} km/h · ${String(spec.costPerKm).replace(".", ",")} €/km</span>
          <span>Fixkosten ${money(spec.dailyCost)} / Tag</span></div>
        <button class="button ${missing > 0 ? "button-secondary" : "button-primary"}" type="button" data-buy-vehicle="${type}" ${missing > 0 ? "disabled" : ""}>
          ${money(spec.price)}<small>${missing > 0 ? `fehlen ${money(missing)}` : "kaufen"}</small></button>
      </div>`;
    }).join("");

    const cards = state.vehicles.map((v) => {
      const type = vehicleType(v);
      const loaded = palletsOnVehicle(v.id);
      const groups = groupByOrder(loaded);
      const blocker = sellBlocker(v);
      const sell = blocker
        ? `<p class="sell-hint">Verkauf: ${escapeHtml(blocker)}</p>`
        : `<button class="button button-danger button-block" type="button" data-sell-vehicle="${escapeHtml(v.id)}">Verkaufen<small>Erlös ${money(resaleValue(v))}</small></button>`;
      return `<article class="card vehicle-card ${v.id === selectedVehicleId ? "is-selected" : ""}" data-select-vehicle="${escapeHtml(v.id)}" aria-label="${escapeHtml(v.name)}">
        ${v.id === renamingVehicleId ? `
        <form class="rename-form" data-rename-form="${escapeHtml(v.id)}">
          <label class="rename-label" for="rename-input">Name von ${escapeHtml(v.name)}</label>
          <input id="rename-input" class="rename-input" type="text" value="${escapeHtml(v.name)}" maxlength="${MAX_NAME_LENGTH}" autocomplete="off" enterkeyhint="done">
          <div class="rename-actions">
            <button class="button button-secondary" type="button" data-rename-cancel>Abbrechen</button>
            <button class="button button-primary" type="submit">Speichern</button>
          </div>
        </form>
        <div class="vehicle-head"><span class="vehicle-sub">${type.label} · ${type.capacity} Pal. · ${type.speedKmh} km/h · ${String(type.costPerKm).replace(".", ",")} €/km</span>${statusTag(v)}</div>` : `
        <div class="vehicle-head"><span><span class="vehicle-name-row"><span class="vehicle-name">${escapeHtml(v.name)}</span>
          <button class="rename-button" type="button" data-rename-vehicle="${escapeHtml(v.id)}" aria-label="${escapeHtml(v.name)} umbenennen" title="Umbenennen"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/></svg></button></span>
          <span class="vehicle-sub">${type.label} · ${type.capacity} Pal. · ${type.speedKmh} km/h · ${String(type.costPerKm).replace(".", ",")} €/km</span></span>${statusTag(v)}</div>`}
        ${progressMarkup(v)}
        <div class="row"><span>Standort</span><strong>${v.status === "driving" ? "unterwegs" : escapeHtml(v.city)}</strong></div>
        <div class="row"><span>Beladung</span><strong>${loaded.length} / ${type.capacity} Paletten</strong></div>
        <div class="bar"><span style="width:${loaded.length / type.capacity * 100}%"></span></div>
        ${groups.length ? `<div class="cargo-list">${groups.map((g) => {
          const rest = openStops(g.order).map((s) => s.city);
          return `<div class="cargo-item"><span>${g.order.id} → ${escapeHtml(orderTargets(g.order).join(", "))}${rest.length ? ` · noch ${escapeHtml(rest.join(", "))}` : ""}</span><strong>${g.pallets.length} Pal.</strong></div>`;
        }).join("")}</div>` : ""}
        <div class="row"><span>Fixkosten</span><strong>${money(type.dailyCost)} / Tag</strong></div>
        <div class="row"><span>Aktueller Wert</span><strong>${money(resaleValue(v))}</strong></div>
        ${sell}
      </article>`;
    }).join("");

    $("vehicle-details").innerHTML = `
      <div class="card">
        <h2>Fahrzeug kaufen</h2>
        <p class="hint">Neue Fahrzeuge stehen sofort in ${WAREHOUSE_CITY} bereit.</p>
        <div class="shop-list">${shop}</div>
      </div>
      <div class="view-head"><h2 class="sub-title">Deine Fahrzeuge</h2><span class="pill">${state.vehicles.length}</span></div>
      ${cards}`;
    const newInput = $("rename-input");
    if (draft && newInput) {
      newInput.value = draft.value;
      if (draft.focused) { newInput.focus(); newInput.setSelectionRange(draft.start, draft.end); }
    }
  }

  function renderFinance() {
    const t = state.totals;
    const now = state.clock.minutes;
    const today = Math.floor(now / 1440);
    const daily = dailyFixedCosts();
    const operating = t.revenue - t.fuel - t.fixed - t.rent;
    const fleetValue = state.vehicles.reduce((sum, v) => sum + resaleValue(v), 0);
    const cls = (v) => (v < 0 ? "negative" : v > 0 ? "positive" : "");
    const minus = (v) => (v ? `−${money(v)}` : money(0));
    const row = (label, value, c = "") => `<div class="row"><span>${label}</span><strong class="${c}">${value}</strong></div>`;

    // Laufende Kosten pro Tag
    const typeRows = Object.entries(vehicleTypes).map(([type, spec]) => {
      const n = state.vehicles.filter((v) => v.type === type).length;
      return n ? row(`${n} × ${spec.name} à ${money(spec.dailyCost)}`, money(n * spec.dailyCost)) : "";
    }).join("");

    // Tagesauswertung der letzten 7 Tage
    const days = [];
    for (let d = Math.max(0, today - 6); d <= today; d++) days.push({ d, ...dayResult(d) });
    const max = Math.max(1, ...days.map((x) => Math.max(x.income, x.expense)));
    const chart = days.map((x) => `
      <div class="day-row ${x.d === today ? "is-today" : ""}">
        <span class="day-label">Tag ${x.d + 1}${x.d === today ? "<small>läuft</small>" : ""}</span>
        <span class="day-bars" aria-label="Einnahmen ${money(x.income)}, Ausgaben ${money(x.expense)}">
          <span class="day-bar income"><span style="width:${(x.income / max * 100).toFixed(1)}%"></span></span>
          <span class="day-bar expense"><span style="width:${(x.expense / max * 100).toFixed(1)}%"></span></span>
        </span>
        <span class="day-net ${cls(x.net)}">${signedMoney(x.net)}</span>
      </div>`).join("");

    const ledger = state.ledger.slice(0, 15).map((e) => `
      <div class="ledger-item">
        <span class="ledger-main"><strong>${escapeHtml(e.text)}</strong><span>${formatClock(e.t)} · ${CATEGORIES[e.cat]?.label || ""}</span></span>
        <span class="ledger-amount ${cls(e.amount)}">${signedMoney(e.amount)}</span>
      </div>`).join("");

    const warning = state.balance < 0 ? `
      <div class="card warning-card">
        <strong>Kontostand im Minus</strong>
        <p>Neue Fahrten sind erst wieder möglich, wenn genug Guthaben vorhanden ist. Zustellen, Ein- und Auslagern geht weiterhin. Notfalls kannst du im Fuhrpark ein Fahrzeug verkaufen.</p>
      </div>` : "";

    $("finance-details").innerHTML = `
      <div class="card finance-grid">
        <div><span>Kontostand</span><strong class="${state.balance < 0 ? "negative" : ""}">${money(state.balance)}</strong></div>
        <div><span>Betriebsergebnis</span><strong class="${cls(operating)}">${signedMoney(operating)}</strong></div>
        <div><span>Heute bisher</span><strong class="${cls(dayResult(today).net)}">${signedMoney(dayResult(today).net)}</strong></div>
        <div><span>Laufende Kosten</span><strong class="negative">${money(daily.total)}<small> / Tag</small></strong></div>
      </div>
      ${warning}
      <div class="card">
        <h2>Laufende Kosten pro Tag</h2>
        ${typeRows}
        ${state.warehouses.map((w) => row(`Lager ${escapeHtml(w.city)} (Stufe ${w.level})`, money(warehouseRent(w)))).join("")}
        <div class="row total"><span>Summe</span><strong class="negative">${money(daily.total)}</strong></div>
        <p class="cost-note">Abbuchung täglich um 00:00 – nächste in ${formatDuration((today + 1) * 1440 - now)}. Fahrtkosten werden direkt bei Abfahrt berechnet.</p>
      </div>
      <div class="card">
        <h2>Letzte 7 Tage</h2>
        <div class="chart-legend"><span><i class="legend-bar income"></i>Einnahmen</span><span><i class="legend-bar expense"></i>Ausgaben</span><span>Ergebnis</span></div>
        <div class="day-chart">${chart}</div>
        <p class="cost-note">Ohne Investitionen in Fahrzeuge und Lager. Beim laufenden Tag kommen die Fixkosten erst um 00:00 dazu.</p>
      </div>
      <div class="card">
        <h2>Gesamt</h2>
        ${row("Vergütungen", money(t.revenue), "positive")}
        ${row("Fahrtkosten", minus(t.fuel), "negative")}
        ${row("Fixkosten Fahrzeuge", minus(t.fixed), "negative")}
        ${row("Lagermiete", minus(t.rent), "negative")}
        <div class="row total"><span>Betriebsergebnis</span><strong class="${cls(operating)}">${signedMoney(operating)}</strong></div>
        <div class="city-section"><h3>Investitionen</h3>
          ${row("Fahrzeugkäufe", minus(t.buy), t.buy ? "negative" : "")}
          ${row("Fahrzeugverkäufe", money(t.sell), t.sell ? "positive" : "")}
          ${row("Lagerinvestitionen", minus(t.whBuy), t.whBuy ? "negative" : "")}
          ${row("Lagerauflösungen", money(t.whSell), t.whSell ? "positive" : "")}
          ${row("Aktueller Wert des Fuhrparks", money(fleetValue))}
        </div>
        <div class="city-section"><h3>Aufträge</h3>
          ${row("Erledigt", String(state.stats.completed))}
          ${row("Verfallene Angebote", String(state.stats.expired))}
        </div>
      </div>
      <div class="card">
        <h2>Letzte Buchungen</h2>
        ${ledger || '<div class="empty">Noch keine Buchungen.</div>'}
      </div>`;
  }

  function renderDock() {
    $("dock-vehicles").innerHTML = state.vehicles.map((v) => {
      const type = vehicleType(v);
      const on = v.id === selectedVehicleId;
      return `<button class="vehicle-chip ${on ? "is-selected" : ""}" type="button" role="tab" aria-selected="${on}" data-select-vehicle="${escapeHtml(v.id)}">
        <i class="chip-dot ${v.status}" aria-hidden="true"></i>
        <span class="chip-text"><strong>${escapeHtml(v.name)}</strong><span>${escapeHtml(vehicleStatusText(v))} · ${palletsOnVehicle(v.id).length}/${type.capacity}</span></span>
      </button>`;
    }).join("");

    // Gewähltes Fahrzeug in der Leiste sichtbar halten (bei vielen Fahrzeugen)
    const chip = document.querySelector(".vehicle-chip.is-selected");
    const bar = $("dock-vehicles");
    if (chip && (chip.offsetLeft < bar.scrollLeft || chip.offsetLeft + chip.offsetWidth > bar.scrollLeft + bar.clientWidth)) {
      bar.scrollLeft = chip.offsetLeft - 12;
    }
    const vehicle = activeVehicle();
    dockActions = availableActions(vehicle);
    const container = $("dock-actions");
    if (!isIdle(vehicle)) {
      container.innerHTML = `<div class="dock-info">${progressMarkup(vehicle)}</div>`;
      return;
    }
    container.innerHTML = dockActions.map((a, i) =>
      `<button class="button ${a.style} ${a.wide ? "wide" : ""}" type="button" data-action-index="${i}">${escapeHtml(a.label)}<small>${escapeHtml(a.sub)}</small></button>`).join("");
  }

  // Fahrziel-Auswahl
  function openSheet() {
    if (!isIdle(activeVehicle())) return;
    sheetOpen = true;
    $("sheet").hidden = false;
    $("sheet-backdrop").hidden = false;
    renderSheet();
    $("sheet-close").focus();
  }
  function closeSheet() {
    sheetOpen = false;
    $("sheet").hidden = true;
    $("sheet-backdrop").hidden = true;
  }
  function renderSheet() {
    const vehicle = activeVehicle();
    if (!isIdle(vehicle)) { closeSheet(); return; }
    const options = destinationOptions(vehicle);
    $("sheet-title").textContent = `${vehicle.name} ab ${vehicle.city}`;
    const empty = palletsOnVehicle(vehicle.id).length === 0;
    const optionMarkup = (o) => `
      <button class="dest-option" type="button" data-drive-to="${escapeHtml(o.city)}">
        <span class="dest-top">${escapeHtml(o.city)}<span>−${money(o.cost)}</span></span>
        <span class="dest-sub">${o.distance} km · ${formatDuration(o.minutes)}${empty ? " · Leerfahrt" : ""}</span>
        ${o.tags.length ? `<span class="dest-tags">${o.tags.map((t) => `<span class="tag ${t.cls}">${escapeHtml(t.text)}</span>`).join("")}</span>` : ""}
      </button>`;
    const relevant = options.filter((o) => o.tags.length);
    const others = options.filter((o) => !o.tags.length);
    $("sheet-body").innerHTML = options.length
      ? (relevant.length ? `<div class="sheet-section">Mit Aufgaben</div>${relevant.map(optionMarkup).join("")}` : "") +
        (others.length ? `<div class="sheet-section">Weitere Ziele</div>${others.map(optionMarkup).join("")}` : "")
      : `<p class="hint">Für keine Fahrt ist genug Geld vorhanden (${money(state.balance)}).</p>`;
  }

  // ===== Spielstand exportieren / importieren =====

  function saveSummary(data) {
    return {
      day: Math.floor(data.clock.minutes / 1440) + 1,
      time: formatClock(data.clock.minutes),
      balance: data.balance,
      vehicles: data.vehicles.length,
      warehouses: data.warehouses.length,
      completed: data.stats?.completed ?? 0
    };
  }

  function exportSave() {
    persist();
    const snapshot = JSON.parse(JSON.stringify(state));
    snapshot.clock.speed = 0;
    const now = new Date();
    const file = {
      format: EXPORT_FORMAT,
      gameVersion: GAME_VERSION,
      saveVersion: SAVE_VERSION,
      exportedAt: now.toISOString(),
      summary: saveSummary(snapshot),
      state: snapshot
    };
    const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const name = `logis-spielstand-tag${file.summary.day}-${date}.json`;
    const blob = new Blob([JSON.stringify(file, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    showMessage(`Spielstand exportiert: ${name}`);
  }

  // Liest eine Exportdatei (oder einen rohen Spielstand) und prüft sie vollständig – ohne das laufende Spiel zu verändern.
  function parseImport(text) {
    let parsed;
    try { parsed = JSON.parse(text); } catch (_) { throw new Error("Die Datei ist keine gültige Spielstand-Datei."); }
    let data;
    let exportedAt = null;
    if (parsed && parsed.format === EXPORT_FORMAT) {
      data = parsed.state;
      exportedAt = parsed.exportedAt || null;
    } else if (parsed && Number.isInteger(parsed.version) && Array.isArray(parsed.vehicles)) {
      data = parsed; // roher Spielstand (z. B. aus dem Browser-Speicher kopiert)
    } else {
      throw new Error("Die Datei enthält keinen Spielstand dieses Spiels.");
    }
    const { data: upgraded, from } = upgradeSave(data);
    return { data: upgraded, from, exportedAt, summary: saveSummary(upgraded) };
  }

  function handleImportFile(file) {
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) { fail("Die Datei ist zu groß für einen Spielstand."); return; }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        pendingImport = parseImport(String(reader.result));
        pendingImport.fileName = file.name;
        setSpeed(0);
        renderSaveTools();
        showMessage("Spielstand geprüft. Bitte unter Finanzen bestätigen.");
        $("save-tools")?.scrollIntoView({ block: "nearest" });
      } catch (error) {
        pendingImport = null;
        renderSaveTools();
        fail(`Import nicht möglich: ${error.message}`);
      }
    };
    reader.onerror = () => fail("Die Datei konnte nicht gelesen werden.");
    reader.readAsText(file);
  }

  function applyImport() {
    if (!pendingImport) return;
    persist();
    try { localStorage.setItem(PRE_IMPORT_KEY, JSON.stringify(state)); } catch (_) { /* Sicherung optional */ }
    adoptState(pendingImport.data);
    const from = pendingImport.from;
    const label = SAVE_VERSION_LABELS[from] || "älterer Version";
    const day = pendingImport.summary.day;
    pendingImport = null;
    persist();
    render();
    const origin = from < SAVE_VERSION ? `aus ${label}, ` : "";
    showMessage(`Spielstand importiert (${origin}Tag ${day}). Der vorherige Stand wurde gesichert. Starte die Zeit mit ▶.`);
  }

  function restorePreImport() {
    let raw;
    try { raw = localStorage.getItem(PRE_IMPORT_KEY); } catch (_) { raw = null; }
    if (!raw) { fail("Keine Sicherung vorhanden."); return; }
    if (!window.confirm("Den Spielstand von vor dem letzten Import wiederherstellen? Der aktuelle Stand wird ersetzt.")) return;
    try {
      const { data } = upgradeSave(JSON.parse(raw));
      localStorage.removeItem(PRE_IMPORT_KEY);
      adoptState(data);
      persist();
      render();
      showMessage("Spielstand von vor dem Import wiederhergestellt.");
    } catch (error) {
      fail(`Wiederherstellen nicht möglich: ${error.message}`);
    }
  }

  // Übernimmt einen geprüften Spielstand als aktuelles Spiel.
  function adoptState(data) {
    state = data;
    state.clock.speed = 0;
    selectedVehicleId = state.vehicles.some((v) => v.id === state.selectedVehicleId) ? state.selectedVehicleId : state.vehicles[0].id;
    selectedCity = cities.includes(state.selectedCity) ? state.selectedCity : activeVehicle().city;
    newOfferIds.clear();
    renamingVehicleId = null;
    buildMap(); fitMap(); closeCityPopup();
    closeSheet();
    lastTickReal = performance.now();
  }

  function hasPreImportBackup() {
    try { return Boolean(localStorage.getItem(PRE_IMPORT_KEY)); } catch (_) { return false; }
  }

  function renderSaveTools() {
    const node = $("save-tools");
    if (!node) return;
    const s = saveSummary(state);
    let preview = "";
    if (pendingImport) {
      const p = pendingImport.summary;
      const exported = pendingImport.exportedAt ? new Date(pendingImport.exportedAt).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" }) : "unbekannt";
      const older = pendingImport.from < SAVE_VERSION ? `<p class="cost-note">Stammt aus ${SAVE_VERSION_LABELS[pendingImport.from] || "einer älteren Version"} und wird beim Import auf ${GAME_VERSION} umgestellt.</p>` : "";
      preview = `
        <div class="import-preview">
          <strong>Spielstand aus Datei</strong>
          <span class="import-file">${escapeHtml(pendingImport.fileName || "")}</span>
          <div class="row"><span>Spielzeit</span><strong>${p.time}</strong></div>
          <div class="row"><span>Kontostand</span><strong class="${p.balance < 0 ? "negative" : ""}">${money(p.balance)}</strong></div>
          <div class="row"><span>Fahrzeuge · Lager</span><strong>${p.vehicles} · ${p.warehouses}</strong></div>
          <div class="row"><span>Erledigte Aufträge</span><strong>${p.completed}</strong></div>
          <div class="row"><span>Exportiert</span><strong>${exported}</strong></div>
          ${older}
          <p class="cost-note">Der aktuelle Spielstand (${s.time}, ${money(s.balance)}) wird ersetzt und vorher gesichert.</p>
          <div class="rename-actions">
            <button class="button button-secondary" type="button" data-import-cancel>Abbrechen</button>
            <button class="button button-primary" type="button" data-import-apply>Importieren</button>
          </div>
        </div>`;
    }
    node.innerHTML = `
      <h2>Spielstand</h2>
      <p class="hint">Automatisch gespeichert auf diesem Gerät. Als Datei kannst du ihn sichern oder auf ein anderes Gerät übertragen. Dateien aus älteren Versionen werden beim Import automatisch umgestellt.</p>
      <div class="save-buttons">
        <button class="button button-primary" type="button" data-export-save>Exportieren<small>Datei herunterladen</small></button>
        <button class="button button-secondary" type="button" data-import-pick>Importieren<small>Datei auswählen</small></button>
      </div>
      ${preview}
      ${hasPreImportBackup() && !pendingImport ? '<button class="button button-secondary button-block" type="button" data-import-restore>Stand vor letztem Import wiederherstellen</button>' : ""}`;
  }

  // ===== Ereignisse =====

  function selectVehicle(id) {
    if (!state.vehicles.some((v) => v.id === id)) return;
    selectedVehicleId = id;
    const v = activeVehicle();
    if (v.status !== "driving") selectedCity = v.city;
    persist();
    render();
  }

  function driveTo(city) {
    const vehicle = activeVehicle();
    if (startTrip(vehicle, city)) {
      closeCityPopup();
      closeSheet();
      persist();
      render();
    }
  }

  function connectEvents() {
    document.querySelectorAll(".tab").forEach((tab) => tab.addEventListener("click", () => {
      activeView = tab.dataset.view;
      render();
      if (activeView === "orders") newOfferIds.clear();
      $("content").scrollTop = 0;
    }));
    document.querySelectorAll(".clock-button").forEach((b) => b.addEventListener("click", () => setSpeed(Number(b.dataset.speed))));

    document.addEventListener("click", (event) => {
      const t = event.target;
      if(t.closest("#city-popup-close") || t.closest("#city-popup-backdrop")){closeCityPopup();return;}
      const locked=t.closest("[data-locked-region]");
      if(locked && locked.dataset.lockedRegion){openRegionPopup(locked.dataset.lockedRegion);return;}
      const unlock=t.closest("[data-unlock-region]");
      if(unlock){mutate(()=>unlockRegion(unlock.dataset.unlockRegion));return;}
      const mapBtn=t.closest("[data-map-control]");
      if(mapBtn){const action=mapBtn.dataset.mapControl;if(action==='fit')fitMap();else zoomMap(action==='in'?1/1.4:1.4);return;}
      if (t.closest("[data-build-warehouse]")) { const c = $("build-city"); if (c) mutate(() => buildWarehouse(c.value)); return; }
      const up = t.closest("[data-upgrade-warehouse]");
      if (up) { mutate(() => upgradeWarehouse(up.dataset.upgradeWarehouse)); return; }
      const cl = t.closest("[data-close-warehouse]");
      if (cl) { mutate(() => closeWarehouse(cl.dataset.closeWarehouse)); return; }
      if (t.closest("[data-export-save]")) { exportSave(); return; }
      if (t.closest("[data-import-pick]")) { const input = $("import-file"); input.value = ""; input.click(); return; }
      if (t.closest("[data-import-apply]")) { applyImport(); return; }
      if (t.closest("[data-import-cancel]")) { pendingImport = null; renderSaveTools(); showMessage("Import abgebrochen."); return; }
      if (t.closest("[data-import-restore]")) { restorePreImport(); return; }
      const buy = t.closest("[data-buy-vehicle]");
      if (buy) { mutate(() => buyVehicle(buy.dataset.buyVehicle)); return; }
      const sell = t.closest("[data-sell-vehicle]");
      if (sell) { mutate(() => sellVehicle(sell.dataset.sellVehicle)); return; }
      const renameBtn = t.closest("[data-rename-vehicle]");
      if (renameBtn) { startRename(renameBtn.dataset.renameVehicle); return; }
      if (t.closest("[data-rename-cancel]")) { cancelRename(); return; }
      if (t.closest(".rename-form")) return; // Klicks im Eingabeformular nicht als Fahrzeugauswahl werten
      const select = t.closest("[data-select-vehicle]");
      if (select) { selectVehicle(select.dataset.selectVehicle); return; }
      const marker = t.closest("[data-marker-vehicle]");
      if (marker) { selectVehicle(marker.dataset.markerVehicle); return; }
      const drive = t.closest("[data-drive-to]");
      if (drive) { driveTo(drive.dataset.driveTo); return; }
      const load = t.closest("[data-order-load]");
      if (load) { mutate(() => loadAtStop(activeVehicle(), load.dataset.orderLoad)); return; }
      const action = t.closest("[data-action-index]");
      if (action) {
        const a = dockActions[Number(action.dataset.actionIndex)];
        if (a) mutate(a.run);
        return;
      }
      const cityNode = t.closest(".city-node");
      if (cityNode) { openCityPopup(cityNode.dataset.city); return; }
      if (t.closest("#sheet-close") || t.closest("#sheet-backdrop")) closeSheet();
    });
    $("map").addEventListener("keydown", (e) => {
      const node = e.target.closest(".city-node");
      if (node && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openCityPopup(node.dataset.city); }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && renamingVehicleId) { cancelRename(); return; }
              if (e.key === "Escape" && !$("city-popup").hidden) { closeCityPopup(); return; }
        if (e.key === "Escape" && sheetOpen) closeSheet();
    });
    document.addEventListener("submit", (e) => {
      if (!e.target.closest(".rename-form")) return;
      e.preventDefault();
      submitRename();
    });

    $("new-game").addEventListener("click", () => {
      if (!window.confirm("Neues Spiel starten? Der aktuelle Spielstand wird überschrieben.")) return;
      state = createNewGame();
      buildMap(); fitMap(); closeCityPopup();
      selectedVehicleId = state.vehicles[0].id;
      selectedCity = state.vehicles[0].city;
      newOfferIds.clear();
      renamingVehicleId = null;
      pendingImport = null;
      closeSheet();
      activeView = "map";
      persist();
      render();
      showMessage(`Neues Spiel: 2.000 € Startkapital. Fahrzeuge und Lager in ${WAREHOUSE_CITY}. Laufende Kosten: ${money(dailyFixedCosts().total)} pro Tag. Starte die Zeit mit ▶.`);
    });
    $("import-file").addEventListener("change", (e) => handleImportFile(e.target.files?.[0]));
    window.addEventListener("pagehide", persist);
    document.addEventListener("visibilitychange", () => { if (document.hidden) persist(); });
  }

  buildMap();
  setupMapGestures();
  connectEvents();
  render();
  persist();
  showMessage(loadNotice || `Willkommen – Version ${GAME_VERSION}. Das Spiel ist pausiert – starte die Zeit mit ▶.`, loadNoticeIsError);
  setInterval(tick, TICK_MS);
})();
