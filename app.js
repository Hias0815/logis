(() => {
  "use strict";

  // ===== Logistikspiel V0.4 =====
  // Neu in V0.4: Fahrzeuge kaufen und verkaufen, automatische Pause wenn alle Fahrzeuge bereit sind,
  // Lager in Ingolstadt.
  // Normale Aufträge gehen von A nach B; der Spieler kombiniert sie selbst. Sonderaufträge (A + B → C) sind die Ausnahme.

  const GAME_VERSION = "V0.4";
  const SAVE_KEY = "logis-save-v04";
  // Ältere Speicherstände (nur zum Übernehmen)
  const LEGACY_KEYS = ["alpenlogistik-save-v032", "alpenlogistik-save-v031", "alpenlogistik-save-v3", "alpenlogistik-save-v2", "alpenlogistik-save-v1"];
  const BACKUP_KEY = "logis-save-backup";
  const SAVE_VERSION = 6; // interne Spielstandversion (V0.4)
  const START_WAREHOUSE_CAPACITY = 20;
  const WAREHOUSE_CITY = "Ingolstadt";  // zentraler Standort; hier werden auch neue Fahrzeuge ausgeliefert
  const ORDER_PREFIX = "T";             // Auftragsnummern: T-1001 …

  // Zeit: Bei 1× entspricht 1 Spielstunde 1 Sekunde Echtzeit.
  const GAME_MINUTES_PER_REAL_MS = 60 / 1000;
  const START_MINUTES = 6 * 60;
  const HANDLING_MINUTES_PER_PALLET = 10;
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
  const ROAD_FACTOR = 1.22; // Luftlinie → Straßen-km
  const KM_PER_LAT = 111;
  const KM_PER_LON = 73;
  const MAP_SCALE = 1.1;    // SVG-Einheiten pro km
  const MAP_ORIGIN = { lon: 8.85, lat: 50.62 };

  const cities = CITY_GEO.map((c) => c.name);
  const cityGeo = Object.fromEntries(CITY_GEO.map((c) => [c.name, c]));
  const project = (lat, lon) => ({
    x: Math.round(((lon - MAP_ORIGIN.lon) * KM_PER_LON * MAP_SCALE + 10) * 10) / 10,
    y: Math.round(((MAP_ORIGIN.lat - lat) * KM_PER_LAT * MAP_SCALE + 8) * 10) / 10
  });
  const cityCoordinates = Object.fromEntries(CITY_GEO.map((c) => [c.name, project(c.lat, c.lon)]));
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
    van: { label: "Kleiner Transporter", name: "Transporter", short: "T", capacity: 4, costPerKm: 1.2, speedKmh: 75, price: 6000 },
    truck: { label: "Großer Lkw", name: "Lkw", short: "LK", capacity: 20, costPerKm: 2.1, speedKmh: 60, price: 18000 }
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
  const newOfferIds = new Set();
  let lastTickReal = performance.now();
  let lastAutosaveReal = performance.now();

  // ===== Aufträge erzeugen =====

  // Normaler Auftrag: ein Abholort → ein Ziel.
  // Sonderauftrag (selten): 2–3 Abholorte in der Nähe zueinander → ein Ziel.
  function generateOrder(target, options = {}) {
    const special = options.special ?? Math.random() < SPECIAL_ORDER_CHANCE;
    const first = options.from || pick(cities);
    const stopCount = special ? (Math.random() < 0.3 ? 3 : 2) : 1;
    const nearby = shuffle(cities.filter((c) => c !== first && distances[first][c] <= MAX_PICKUP_SPREAD_KM));
    const stopCities = [first, ...nearby.slice(0, stopCount - 1)];
    const destination = pick(cities.filter((c) => !stopCities.includes(c) && distances[first][c] >= 60));

    let counts;
    if (special) {
      counts = stopCities.map(() => randInt(2, 7));
      while (counts.reduce((a, b) => a + b, 0) > MAX_ORDER_PALLETS) counts = counts.map((n) => Math.max(1, n - 1));
    } else {
      // 40 % kleine Aufträge (passen in den Transporter), sonst 5–12 Paletten.
      // Bewusst unter 20, damit sich mehrere Aufträge im Lkw kombinieren lassen.
      counts = [Math.random() < 0.4 ? randInt(1, 4) : randInt(5, 12)];
    }

    const id = `${ORDER_PREFIX}-${target.nextOrderNumber++}`;
    let palletNo = 0;
    const pallets = [];
    stopCities.forEach((city, i) => {
      for (let k = 0; k < counts[i]; k++) {
        palletNo++;
        pallets.push({ id: `${id}-P${String(palletNo).padStart(2, "0")}`, from: city, status: "waiting", city, vehicleId: null });
      }
    });

    const cargoKm = pallets.reduce((sum, p) => sum + distances[p.from][destination], 0);
    const factor = 0.9 + Math.random() * 0.35;
    const bonus = special ? stopCities.length * SPECIAL_STOP_BONUS : 0;
    const reward = Math.round((cargoKm * REWARD_PER_PALLET_KM + bonus + REWARD_BASE) * factor / 10) * 10;
    const now = target.clock.minutes;
    return {
      id, destination, reward, special,
      stops: stopCities.map((city, i) => ({ city, count: counts[i] })),
      createdAt: now,
      expiresAt: now + randInt(OFFER_MIN_LIFETIME, OFFER_MAX_LIFETIME),
      pallets
    };
  }

  function scheduleNextOrder(target) {
    target.nextOrderAt = target.clock.minutes + randInt(NEW_ORDER_MIN_GAP, NEW_ORDER_MAX_GAP);
  }

  // ===== Spielstand =====

  function createNewGame() {
    const game = {
      version: SAVE_VERSION,
      balance: 2000, revenue: 0, costs: 0,
      vehicleSpend: 0, vehicleSales: 0,
      stats: { completed: 0, expired: 0 },
      clock: { minutes: START_MINUTES, speed: 0 },
      nextOrderNumber: 1001, nextOrderAt: 0, nextVehicleNumber: 2,
      selectedCity: "München", selectedVehicleId: "van-01",
      vehicles: [
        newVehicle("van-01", "van", "Transporter 01", "München", 0),
        newVehicle("truck-01", "truck", "Lkw 01", "München", 0)
      ],
      warehouse: { city: WAREHOUSE_CITY, capacity: START_WAREHOUSE_CAPACITY },
      orders: []
    };
    // Zum Start: zwei normale Aufträge ab München (zum Kombinieren), Rest zufällig
    game.orders.push(generateOrder(game, { from: "München", special: false }));
    game.orders.push(generateOrder(game, { from: "München", special: false }));
    for (let i = 2; i < START_OFFERS; i++) game.orders.push(generateOrder(game));
    scheduleNextOrder(game);
    return game;
  }

  function newVehicle(id, type, name, city, boughtAt) {
    return { id, type, name, city, status: "idle", trip: null, busyUntil: null, handlingStart: null,
      purchasePrice: vehicleTypes[type].price, boughtAt };
  }

  function validateState(data) {
    const errors = [];
    const isNum = Number.isFinite;
    if (!data || typeof data !== "object") return ["Kein Objekt"];
    if (!isNum(data.balance) || !isNum(data.revenue) || !isNum(data.costs)) errors.push("Finanzwerte ungültig");
    if (!data.clock || !isNum(data.clock.minutes) || data.clock.minutes < 0) errors.push("Spielzeit ungültig");
    if (!isNum(data.nextOrderNumber) || !isNum(data.nextOrderAt)) errors.push("Auftragsgenerator ungültig");
    if (!isNum(data.vehicleSpend) || !isNum(data.vehicleSales) || !isNum(data.nextVehicleNumber)) errors.push("Fahrzeugdaten ungültig");
    if (!data.warehouse || !cities.includes(data.warehouse.city) || !isNum(data.warehouse.capacity)) errors.push("Lager ungültig");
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
      if (!isNum(v?.purchasePrice) || !isNum(v?.boughtAt)) errors.push(`Kaufdaten ${v?.id}`);
    });
    let stored = 0;
    data.orders.forEach((order) => {
      if (!order || typeof order.id !== "string" || !Array.isArray(order.pallets) || order.pallets.length === 0) { errors.push("Auftrag ungültig"); return; }
      if (!Array.isArray(order.stops) || order.stops.length === 0 || order.stops.some((s) => !cities.includes(s?.city))) errors.push(`Abholorte ${order.id}`);
      if (!cities.includes(order.destination) || !isNum(order.reward)) errors.push(`Auftrag ${order.id}`);
      order.pallets.forEach((p) => {
        if (!PALLET_STATUSES.includes(p?.status)) errors.push(`Palette ${p?.id}`);
        if (!cities.includes(p?.from) || !cities.includes(p?.city)) errors.push(`Palettenort ${p?.id}`);
        if (p?.status === "vehicle" && !vehicleIds.has(p.vehicleId)) errors.push(`Palette ${p.id} ohne Fahrzeug`);
        if (p?.status === "warehouse") stored++;
      });
    });
    if (data.warehouse && stored > data.warehouse.capacity) errors.push("Lager überfüllt");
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
      let data = JSON.parse(raw);
      const from = data?.version;
      if (data?.version === 1) data = migrateV1toV2(data);
      if (data?.version === 2) data = migrateV2toV3(data);
      if (data?.version === 3) data = migrateV3toV4(data);
      if (data?.version === 4) data = migrateV4toV5(data);
      if (data?.version === 5) data = migrateV5toV6(data);
      if (data?.version !== SAVE_VERSION) throw new Error(`Unbekannte Version ${data?.version}`);
      if (!data.stats) data.stats = { completed: 0, expired: 0 };
      const errors = validateState(data);
      if (errors.length) throw new Error(errors.slice(0, 3).join("; "));
      if (from !== SAVE_VERSION) {
        const label = { 1: "V0.1", 2: "V0.2", 3: "V0.3", 4: "V0.31", 5: "V0.32" }[from] || "älterer Version";
        const moved = data.movedWarehouseFrom ? ` Das Lager ist von ${data.movedWarehouseFrom} nach ${WAREHOUSE_CITY} umgezogen.` : "";
        loadNotice = `Spielstand aus ${label} übernommen.${moved} Neu: Fahrzeuge kaufen und verkaufen im Fuhrpark.`;
      }
      delete data.movedWarehouseFrom;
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
  function routeTitle(order) { return `${order.stops.map((s) => s.city).join(" + ")} → ${order.destination}`; }

  function palletsOnVehicle(vehicleId) {
    return state.orders.flatMap((o) => o.pallets.filter((p) => p.status === "vehicle" && p.vehicleId === vehicleId));
  }
  function palletsInWarehouse() {
    return state.orders.flatMap((o) => o.pallets.filter((p) => p.status === "warehouse"));
  }
  function waitingAt(order, city) { return order.pallets.filter((p) => p.status === "waiting" && p.city === city); }
  function openStops(order) { return order.stops.filter((s) => waitingAt(order, s.city).length > 0); }
  function freeCapacity(vehicle) { return vehicleType(vehicle).capacity - palletsOnVehicle(vehicle.id).length; }
  function warehouseFree() { return state.warehouse.capacity - palletsInWarehouse().length; }

  // Kürzeste Reihenfolge der Abholorte (bei max. 3 Stopps: alle Varianten probieren)
  function bestRouteKm(order) {
    const permutations = (list) => list.length <= 1 ? [list] : list.flatMap((x, i) => permutations([...list.slice(0, i), ...list.slice(i + 1)]).map((p) => [x, ...p]));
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
    state.clock.minutes += delta * GAME_MINUTES_PER_REAL_MS * state.clock.speed;

    const messages = processVehicleEvents();
    const marketChanged = processMarket();
    // Automatische Pause: Ein Fahrzeug ist gerade fertig geworden und jetzt sind ALLE Fahrzeuge bereit.
    if (messages.length && state.vehicles.every(isIdle)) {
      state.clock.speed = 0;
      messages.push("Alle Fahrzeuge sind bereit – Spiel pausiert.");
    }
    if (messages.length) showMessage(messages.join(" "));
    if (messages.length || marketChanged) {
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
    if (!destination || destination === vehicle.city || !distances[vehicle.city]?.[destination]) return fail("Ungültiges Fahrziel.");
    const cost = tripCost(vehicle, vehicle.city, destination);
    if (state.balance < cost) return fail(`Zu wenig Geld: ${money(cost)} benötigt.`);
    const distance = distances[vehicle.city][destination];
    const now = state.clock.minutes;
    vehicle.trip = { from: vehicle.city, to: destination, departAt: now, arriveAt: now + travelMinutes(vehicle, vehicle.city, destination), distance };
    vehicle.status = "driving";
    state.balance -= cost;
    state.costs += cost;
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
    const next = restStops.length ? ` Noch abzuholen: ${restStops.join(", ")}.` : ` Alles abgeholt – weiter nach ${order.destination}.`;
    showMessage(`${plural(amount, "Palette", "Paletten")} aus ${order.id} werden geladen.${next}${pausedHint()}`);
    return true;
  }

  function deliverOrder(vehicle, orderId) {
    if (!requireIdle(vehicle)) return false;
    const order = getOrder(orderId);
    if (!order || vehicle.city !== order.destination) return fail("Zustellung hier nicht möglich.");
    const cargo = order.pallets.filter((p) => p.status === "vehicle" && p.vehicleId === vehicle.id);
    if (!cargo.length) return fail("Keine passenden Paletten geladen.");
    cargo.forEach((p) => { p.status = "delivered"; p.vehicleId = null; p.city = order.destination; });
    startHandling(vehicle, cargo.length);
    if (order.pallets.every((p) => p.status === "delivered")) {
      state.balance += order.reward;
      state.revenue += order.reward;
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
    if (vehicle.city !== state.warehouse.city) return fail(`Das Lager ist in ${state.warehouse.city}.`);
    const cargo = palletsOnVehicle(vehicle.id).filter((p) => orderIdOfPallet(p) === orderId);
    const amount = Math.min(cargo.length, warehouseFree());
    if (amount <= 0) return fail("Nichts einzulagern oder Lager voll.");
    cargo.slice(0, amount).forEach((p) => { p.status = "warehouse"; p.vehicleId = null; p.city = state.warehouse.city; });
    startHandling(vehicle, amount);
    showMessage(`${plural(amount, "Palette", "Paletten")} aus ${orderId} werden eingelagert.${pausedHint()}`);
    return true;
  }

  function takeFromWarehouse(vehicle, orderId) {
    if (!requireIdle(vehicle)) return false;
    if (vehicle.city !== state.warehouse.city) return fail(`Das Lager ist in ${state.warehouse.city}.`);
    const order = getOrder(orderId);
    const stored = order ? order.pallets.filter((p) => p.status === "warehouse") : [];
    const amount = Math.min(stored.length, freeCapacity(vehicle));
    if (amount <= 0) return fail("Nichts auszulagern oder kein Platz frei.");
    stored.slice(0, amount).forEach((p) => { p.status = "vehicle"; p.vehicleId = vehicle.id; p.city = vehicle.city; });
    startHandling(vehicle, amount);
    showMessage(`${plural(amount, "Palette", "Paletten")} aus ${orderId} werden ausgelagert.${pausedHint()}`);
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
    state.balance -= spec.price;
    state.vehicleSpend += spec.price;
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
    state.balance += value;
    state.vehicleSales += value;
    if (selectedVehicleId === id) selectedVehicleId = state.vehicles[0].id;
    showMessage(`${vehicle.name} verkauft: +${money(value)}.`);
    return true;
  }

  // Nur Aktionen, die das Fahrzeug JETZT ausführen kann. Mengen: immer so viel wie möglich.
  function availableActions(vehicle) {
    if (!isIdle(vehicle)) return [];
    const city = vehicle.city;
    const free = freeCapacity(vehicle);
    const cargoGroups = groupByOrder(palletsOnVehicle(vehicle.id));
    const actions = [];

    cargoGroups.filter((g) => g.order.destination === city).forEach(({ order, pallets }) => {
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
        actions.push({ style: "button-primary", label: `${order.special ? "★ " : ""}Laden ${order.id}`, sub: `${amount}${amount < waiting ? ` von ${waiting}` : ""} Pal.${stopInfo} → ${order.destination}`, run: () => loadAtStop(vehicle, order.id) });
      });
    }

    if (city === state.warehouse.city) {
      const whFree = warehouseFree();
      if (whFree > 0) {
        cargoGroups.filter((g) => g.order.destination !== city).forEach(({ order, pallets }) => {
          const amount = Math.min(pallets.length, whFree);
          actions.push({ style: "button-secondary", label: `Einlagern ${order.id}`, sub: `${amount} Pal. ins Lager`, run: () => storeInWarehouse(vehicle, order.id) });
        });
      }
      if (free > 0) {
        groupByOrder(palletsInWarehouse()).forEach(({ order, pallets }) => {
          const amount = Math.min(pallets.length, free);
          actions.push({ style: "button-secondary", label: `Auslagern ${order.id}`, sub: `${amount} Pal. → ${order.destination}`, run: () => takeFromWarehouse(vehicle, order.id) });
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
    return cities.filter((c) => c !== vehicle.city).map((city) => {
      const tags = [];
      cargoGroups.filter((g) => g.order.destination === city)
        .forEach((g) => tags.push({ cls: "green", text: `Ziel ${g.order.id} · ${g.pallets.length} Pal.` }));
      state.orders.forEach((o) => {
        const waiting = waitingAt(o, city).length;
        if (!waiting) return;
        // Abholorte von Aufträgen, die das Fahrzeug schon begonnen hat, besonders hervorheben
        const mine = cargoGroups.some((g) => g.order.id === o.id);
        tags.push({ cls: mine ? "amber" : "blue", text: `${mine ? "Weiter " : "Abholung "}${o.id} · ${waiting} Pal.` });
      });
      if (city === state.warehouse.city) {
        tags.push({ cls: "", text: `Lager · ${palletsInWarehouse().length}/${state.warehouse.capacity}` });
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
    renderOrders();
    renderWarehouse();
    renderFleet();
    renderFinance();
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
    label.textContent = { 0: "Pausiert", 1: "Läuft 1×", 2: "Läuft 2×" }[state.clock.speed];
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

  function renderHeader() { $("header-balance").textContent = money(state.balance); }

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

  function buildMap() {
    const svg = $("map");
    const land = BAVARIA_OUTLINE.map(([lat, lon]) => { const p = project(lat, lon); return `${p.x},${p.y}`; }).join(" ");
    // Straßen: jede Stadt mit ihren 2–3 nächsten Nachbarn verbinden
    const roads = new Set();
    cities.forEach((a) => {
      cities.filter((b) => b !== a).sort((b, c) => distances[a][b] - distances[a][c]).slice(0, 3)
        .forEach((b) => roads.add([a, b].sort().join("|")));
    });
    const roadLines = Array.from(roads).map((key) => {
      const [a, b] = key.split("|");
      const pa = cityCoordinates[a];
      const pb = cityCoordinates[b];
      return `<line x1="${pa.x}" y1="${pa.y}" x2="${pb.x}" y2="${pb.y}"/>`;
    }).join("");
    const labelPos = { tr: [-11, -9, "start"], r: [9, 4, "start"], l: [-9, 4, "end"], t: [0, -10, "middle"], b: [0, 17, "middle"] };
    const nodes = CITY_GEO.map((c) => {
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
    const pts = BAVARIA_OUTLINE.map(([lat, lon]) => project(lat, lon));
    const minX = Math.min(...pts.map((p) => p.x)) - 6;
    const minY = Math.min(...pts.map((p) => p.y)) - 6;
    const maxX = Math.max(...pts.map((p) => p.x)) + 6;
    const maxY = Math.max(...pts.map((p) => p.y)) + 6;
    svg.setAttribute("viewBox", `${minX} ${minY} ${maxX - minX} ${maxY - minY}`);
    svg.innerHTML = `<title>Stilisierte Karte von Bayern</title>
      <polygon class="map-land" points="${land}"/>
      <g class="map-roads" aria-hidden="true">${roadLines}</g>
      <g id="trip-lines" aria-hidden="true"></g>
      ${nodes}
      <g id="vehicle-markers" aria-label="Standorte der Fahrzeuge"></g>`;
  }

  function renderMap() {
    const vehicle = activeVehicle();
    const targets = new Set(groupByOrder(palletsOnVehicle(vehicle.id)).map((g) => g.order.destination));
    document.querySelectorAll(".city-node").forEach((node) => {
      const city = node.dataset.city;
      const on = city === selectedCity;
      node.classList.toggle("is-selected", on);
      node.classList.toggle("has-pickup", state.orders.some((o) => waitingAt(o, city).length > 0));
      node.classList.toggle("is-target", targets.has(city));
      node.classList.toggle("is-warehouse", city === state.warehouse.city);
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
    const deliveries = state.orders.filter((o) => o.destination === city);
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
        <h2>${escapeHtml(city)}${city === state.warehouse.city ? `<span class="tag amber">Lager ${palletsInWarehouse().length}/${state.warehouse.capacity}</span>` : ""}</h2>
        ${driveButton}
        <div class="city-section"><h3>Fahrzeuge hier</h3>${here.length ? here.map((v) => `<div class="row"><span>${escapeHtml(v.name)}</span>${statusTag(v)}</div>`).join("") : '<div class="empty">Keine</div>'}</div>
        <div class="city-section"><h3>Abholung hier</h3>${pickups.length ? pickups.map((o) => line(o, `${waitingAt(o, city).length} Pal. → ${escapeHtml(o.destination)}`)).join("") : '<div class="empty">Keine</div>'}</div>
        <div class="city-section"><h3>Lieferungen hierher</h3>${deliveries.length ? deliveries.map((o) => line(o, `von ${escapeHtml(o.stops.map((s) => s.city).join(" + "))}`)).join("") : '<div class="empty">Keine</div>'}</div>
      </div>`;
  }

  // Stoppliste eines Sonderauftrags: Abholorte mit Status, dann Ziel
  function stopsMarkup(order) {
    if (!order.special) return "";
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
    if (!target && carrying && vehicle.city !== order.destination) target = order.destination;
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
      const cargoTargets = new Set(groupByOrder(palletsOnVehicle(vehicle.id)).filter((g) => g.order.id !== order.id).map((g) => g.order.destination));
      if (offer && cargoTargets.has(order.destination)) tags.push(`<span class="tag green">Gleiches Ziel wie Ladung ${escapeHtml(vehicle.name)}</span>`);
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
    const stored = palletsInWarehouse();
    const groups = groupByOrder(stored);
    $("warehouse-details").innerHTML = `
      <div class="card">
        <h2>Lager ${escapeHtml(state.warehouse.city)}</h2>
        <div class="row"><span>Belegung</span><strong>${stored.length} / ${state.warehouse.capacity} Paletten</strong></div>
        <div class="bar"><span style="width:${Math.min(100, stored.length / state.warehouse.capacity * 100)}%"></span></div>
      </div>
      <div class="card">
        <h2>Bestand</h2>
        ${groups.length ? groups.map(({ order, pallets }) => `<div class="row"><span>${order.id} · Ziel ${escapeHtml(order.destination)}</span><strong>${plural(pallets.length, "Palette", "Paletten")}</strong></div>`).join("") : '<div class="empty">Das Lager ist leer.</div>'}
      </div>
      <p class="hint">Ein- und Auslagern geht über die Dispo-Leiste, wenn ein Fahrzeug in ${escapeHtml(state.warehouse.city)} steht.</p>`;
  }

  function renderFleet() {
    const shop = Object.entries(vehicleTypes).map(([type, spec]) => {
      const missing = spec.price - state.balance;
      return `<div class="shop-item">
        <div class="shop-info"><strong>${spec.label}</strong>
          <span>${spec.capacity} Paletten · ${spec.speedKmh} km/h · ${String(spec.costPerKm).replace(".", ",")} €/km</span></div>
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
        <div class="vehicle-head"><span><span class="vehicle-name">${escapeHtml(v.name)}</span><br><span class="vehicle-sub">${type.label} · ${type.capacity} Pal. · ${type.speedKmh} km/h · ${String(type.costPerKm).replace(".", ",")} €/km</span></span>${statusTag(v)}</div>
        ${progressMarkup(v)}
        <div class="row"><span>Standort</span><strong>${v.status === "driving" ? "unterwegs" : escapeHtml(v.city)}</strong></div>
        <div class="row"><span>Beladung</span><strong>${loaded.length} / ${type.capacity} Paletten</strong></div>
        <div class="bar"><span style="width:${loaded.length / type.capacity * 100}%"></span></div>
        ${groups.length ? `<div class="cargo-list">${groups.map((g) => {
          const rest = openStops(g.order).map((s) => s.city);
          return `<div class="cargo-item"><span>${g.order.id} → ${escapeHtml(g.order.destination)}${rest.length ? ` · noch ${escapeHtml(rest.join(", "))}` : ""}</span><strong>${g.pallets.length} Pal.</strong></div>`;
        }).join("")}</div>` : ""}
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
  }

  function renderFinance() {
    $("total-revenue").textContent = money(state.revenue);
    $("total-costs").textContent = money(state.costs);
    const profit = state.revenue - state.costs;
    const node = $("total-profit");
    node.textContent = money(profit);
    node.className = profit >= 0 ? "positive" : "negative";
    $("completed-count").textContent = String(state.stats.completed);
    $("vehicle-spend").textContent = money(state.vehicleSpend);
    $("vehicle-sales").textContent = money(state.vehicleSales);
    $("fleet-value").textContent = money(state.vehicles.reduce((sum, v) => sum + resaleValue(v), 0));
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
      const buy = t.closest("[data-buy-vehicle]");
      if (buy) { mutate(() => buyVehicle(buy.dataset.buyVehicle)); return; }
      const sell = t.closest("[data-sell-vehicle]");
      if (sell) { mutate(() => sellVehicle(sell.dataset.sellVehicle)); return; }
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
      if (cityNode) { selectedCity = cityNode.dataset.city; renderMap(); renderCityInfo(); return; }
      if (t.closest("#sheet-close") || t.closest("#sheet-backdrop")) closeSheet();
    });
    $("map").addEventListener("keydown", (e) => {
      const node = e.target.closest(".city-node");
      if (node && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); selectedCity = node.dataset.city; renderMap(); renderCityInfo(); }
    });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && sheetOpen) closeSheet(); });

    $("new-game").addEventListener("click", () => {
      if (!window.confirm("Neues Spiel starten? Der aktuelle Spielstand wird überschrieben.")) return;
      state = createNewGame();
      selectedVehicleId = state.vehicles[0].id;
      selectedCity = state.vehicles[0].city;
      newOfferIds.clear();
      closeSheet();
      activeView = "map";
      persist();
      render();
      showMessage(`Neues Spiel: 2.000 € Startkapital. Fahrzeuge in München, Lager in ${WAREHOUSE_CITY}. Starte die Zeit mit ▶.`);
    });
    window.addEventListener("pagehide", persist);
    document.addEventListener("visibilitychange", () => { if (document.hidden) persist(); });
  }

  buildMap();
  connectEvents();
  render();
  persist();
  showMessage(loadNotice || `Willkommen – Version ${GAME_VERSION}. Das Spiel ist pausiert – starte die Zeit mit ▶.`, loadNoticeIsError);
  setInterval(tick, TICK_MS);
})();
