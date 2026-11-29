import "dotenv/config";
import express from "express";
import cors from "cors";
import { z } from "zod";
import { prisma } from "./db.js";
import { telegramAuthRouter, requireLinkedPlayer, type AuthenticatedRequest } from "./telegram-auth.js";
import { telegramBotRouter } from "./telegram-bot.js";
import { buildingDefinitions, costForLevel, durationForLevel, settlePlanetEconomy, storageCapacityFor } from "./economy.js";

const app = express();
app.use(cors());
app.use(express.json({ limit: "100kb" }));
app.use("/api/telegram/auth", telegramAuthRouter);
app.use("/api/telegram", telegramBotRouter);
app.use("/api/dev", (_req, res) => res.status(404).json({ error: "Herramientas de desarrollo deshabilitadas." }));
app.use("/api", (req, res, next) => {
  const authorization = req.get("authorization") ?? "";
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  if (!botToken) return res.status(503).json({ error: "Autenticación de Telegram no configurada." });
  if (!authorization.startsWith("tma ")) return res.status(401).json({ error: "Autenticación de Telegram requerida." });
  // La validación criptográfica y la búsqueda del comandante se realizan en el middleware común.
  return requireLinkedPlayer(req as AuthenticatedRequest, res, next);
});

app.get("/health", (_req, res) => {
  res.json({ ok: true, game: "Imperio Galáctico", version: "0.7.0" });
});

app.get("/", (_req, res) => {
  res.type("html").send(`<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Imperio Galáctico</title>
<style>
:root{color-scheme:dark}*{box-sizing:border-box}body{font-family:system-ui;background:#090f1f;color:#eef2ff;max-width:1000px;margin:24px auto;padding:0 16px}
header{padding:12px 0 20px}h1{margin:0;font-size:clamp(26px,5vw,38px)}h2{margin:0 0 12px;font-size:20px}.sub{color:#aab8d5}
.card{background:#141e35;border:1px solid #2b3b5d;border-radius:16px;padding:18px;margin:14px 0}
input,button{font:inherit;padding:11px 13px;border-radius:9px;border:1px solid #405276;margin:5px 5px 5px 0;max-width:100%}
input{background:#0c1529;color:#fff}button{background:#536dfe;color:white;cursor:pointer}button:disabled{opacity:.5;cursor:wait}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:10px}.resource{background:#0c1529;border:1px solid #293958;border-radius:12px;padding:12px}.resource b{display:block;font-size:20px;margin-top:5px}.muted{color:#aab8d5;font-size:13px}
.buildings{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px}.building{background:#0c1529;border:1px solid #293958;border-radius:12px;padding:13px}.building button{width:100%}
#dashboard{display:none}.notice{padding:10px;border-radius:9px;background:#202d49;margin-top:10px}.planet-title{display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;align-items:center}
</style></head><body>
<header><h1>🚀 Imperio Galáctico</h1><div class="sub">Panel de comandante · versión 0.7.0</div></header>
<section class="card"><h2>Buscar comandante</h2><p class="muted">Ingresá el nombre exacto para abrir su planeta principal.</p>
<input id="searchName" placeholder="Ej.: Aetheriusar" maxlength="24"><button id="searchBtn" onclick="searchPlayer()">Abrir planeta</button><div id="searchMessage" class="muted"></div></section>
<section id="dashboard">
<div class="card"><div class="planet-title"><div><div class="muted" id="commanderLabel"></div><h2 id="planetName">Planeta</h2><div class="muted" id="planetMeta"></div></div><button onclick="refreshPlanet()">Actualizar</button></div></div>
<div class="card"><h2>Recursos planetarios</h2><div id="resources" class="grid"></div></div>
<div class="card"><h2>Población y trabajo</h2><div id="population" class="grid"></div></div>
<div class="card"><h2>Edificios</h2><div id="buildingList" class="buildings"></div></div>
<div class="card"><h2>Construcciones en curso</h2><div id="jobs"></div></div>
<div class="card"><div class="muted">Los valores de costos, producción y duración son parámetros iniciales de prueba y podrán equilibrarse durante las pruebas.</div></div>
</section>
<section class="card"><details><summary>Herramientas de prueba</summary><p><button onclick="health()">Comprobar conexión</button></p><pre id="health">Sin comprobar</pre>
<h3>Crear comandante de prueba</h3><input id="newName" placeholder="Nombre del comandante" maxlength="24"><button onclick="createPlayer()">Crear comandante</button><pre id="created"></pre>
<h3>Generar galaxia</h3><button onclick="generate()">Generar 2 sectores (sin duplicar los existentes)</button><pre id="galaxy"></pre></details></section>
<script>
let currentPlanetId=null,currentCommander='';
const labels={iron:'Hierro',titanium:'Titanio',uranium:'Uranio',crystal:'Cristal',fuel:'Combustible',food:'Alimentos',credits:'Créditos galácticos',energy:'Energía'};
const buildingLabels={iron_mine:'Mina de hierro',titanium_mine:'Mina de titanio',uranium_mine:'Mina de uranio',crystal_mine:'Mina de cristal',fuel_refinery:'Refinería de combustible',farm:'Granja',power_plant:'Central energética',warehouse:'Almacén',barracks:'Cuartel',laboratory:'Laboratorio',shipyard:'Astillero'};
const fmt=n=>Number(n||0).toLocaleString('es-AR');
async function api(url,opts){const r=await fetch(url,opts);let d={};try{d=await r.json()}catch{}if(!r.ok)throw new Error(d.error||('Error HTTP '+r.status));return d}
async function searchPlayer(){const name=document.querySelector('#searchName').value.trim(),msg=document.querySelector('#searchMessage');if(!name){msg.textContent='Escribí el nombre del comandante.';return}msg.textContent='Buscando...';document.querySelector('#searchBtn').disabled=true;try{const d=await api('/api/players/search?commanderName='+encodeURIComponent(name));if(!d.matches?.length){msg.textContent='No se encontró ese comandante.';return}const player=d.matches[0];if(d.matches.length>1)msg.textContent='Hay varios comandantes con ese nombre; se muestra el más antiguo.';else msg.textContent='Comandante encontrado: '+player.commanderName;currentCommander=player.commanderName;currentPlanetId=player.mainPlanet?.id;if(!currentPlanetId){msg.textContent='El comandante no tiene planeta principal asignado.';return}document.querySelector('#dashboard').style.display='block';await refreshPlanet()}catch(e){msg.textContent=e.message}finally{document.querySelector('#searchBtn').disabled=false}}
async function refreshPlanet(){if(!currentPlanetId)return;try{const [p,catalog]=await Promise.all([api('/api/planets/'+encodeURIComponent(currentPlanetId)+'/summary'),api('/api/buildings')]);document.querySelector('#commanderLabel').textContent='Comandante: '+currentCommander;document.querySelector('#planetName').textContent=p.name;document.querySelector('#planetMeta').textContent='Planeta principal · '+fmt(p.population)+' habitantes';document.querySelector('#resources').innerHTML=Object.entries(labels).map(([k,v])=>'<div class="resource"><span class="muted">'+v+'</span><b>'+fmt(p.resources[k])+'</b></div>').join('');document.querySelector('#population').innerHTML='<div class="resource"><span class="muted">Habitantes</span><b>'+fmt(p.population)+'</b></div><div class="resource"><span class="muted">Trabajadores</span><b>'+fmt(p.workers)+'</b></div><div class="resource"><span class="muted">Capacidad de almacén</span><b>'+fmt(p.storage.standardCapacity)+'</b></div>';
const levels=Object.fromEntries(p.buildings.map(b=>[b.type,b.level]));document.querySelector('#buildingList').innerHTML=catalog.map(b=>{const level=levels[b.type]||0,c=b.baseCost;const production=Object.entries(b.hourlyProduction||{}).map(([k,v])=>fmt(v)+' '+(labels[k]||k)+'/h').join(', ')||'Sin producción directa';return '<div class="building"><b>'+buildingLabels[b.type]+'</b><div class="muted">Nivel '+level+' · '+production+'</div><div class="muted">Costo base: '+fmt(c.iron)+' hierro, '+fmt(c.titanium)+' titanio, '+fmt(c.crystal)+' cristal</div><button onclick="construct(this.dataset.type)" data-type="'+b.type+'">'+(level?'Mejorar':'Construir')+'</button></div>'}).join('');
document.querySelector('#jobs').innerHTML=p.constructionJobs.length?p.constructionJobs.map(j=>'<div class="notice">'+(buildingLabels[j.buildingType]||j.buildingType)+' · nivel '+j.targetLevel+' · '+(j.status==='completed'?'Completado':'En curso, finaliza '+new Date(j.completesAt).toLocaleString('es-AR'))+'</div>').join(''):'No hay construcciones en curso.'}catch(e){document.querySelector('#searchMessage').textContent='No se pudo actualizar: '+e.message}}
async function construct(type){if(!currentPlanetId)return;try{await api('/api/planets/'+encodeURIComponent(currentPlanetId)+'/buildings',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({buildingType:type})});document.querySelector('#searchMessage').textContent='Construcción iniciada.';await refreshPlanet()}catch(e){document.querySelector('#searchMessage').textContent=e.message;await refreshPlanet()}}
async function health(){try{document.querySelector('#health').textContent=JSON.stringify(await api('/health'),null,2)}catch(e){document.querySelector('#health').textContent=e.message}}
async function createPlayer(){try{document.querySelector('#created').textContent=JSON.stringify(await api('/api/dev/players',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({commanderName:document.querySelector('#newName').value})}),null,2)}catch(e){document.querySelector('#created').textContent=e.message}}
async function generate(){try{document.querySelector('#galaxy').textContent=JSON.stringify(await api('/api/dev/galaxy/generate',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({sectorCount:2})}),null,2)}catch(e){document.querySelector('#galaxy').textContent=e.message}}
</script></body></html>`);
});
const createPlayerSchema = z.object({ commanderName: z.string().trim().min(3).max(24) });

app.post("/api/dev/players", async (req, res) => {
  const parsed = createPlayerSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Nombre inválido: debe tener entre 3 y 24 caracteres." });
  try {
    const player = await prisma.player.create({
      data: {
        commanderName: parsed.data.commanderName,
        mainPlanet: { create: {
          name: `Capital de ${parsed.data.commanderName}`,
          planetType: "terrestre", size: "mediano", isMainPlanet: true,
          iron: 5000n, titanium: 2000n, uranium: 500n, crystal: 1500n,
          fuel: 3000n, food: 5000n, credits: 10000n, energy: 1000n
        } }
      },
      include: { mainPlanet: true }
    });
    return res.status(201).json(serialize(player));
  } catch {
    return res.status(500).json({ error: "No se pudo crear el jugador. Revisá la conexión con PostgreSQL." });
  }
});

app.get("/api/players/search", async (req: AuthenticatedRequest, res) => {
  const parsed = z.string().trim().min(3).max(24).safeParse(req.query.commanderName);
  if (!parsed.success) return res.status(400).json({ error: "Ingresá un nombre de comandante de entre 3 y 24 caracteres." });
  try {
    const matches = await prisma.player.findMany({
      where: { commanderName: { equals: parsed.data, mode: "insensitive" } },
      orderBy: { createdAt: "asc" },
      take: 10,
      include: { mainPlanet: { select: { id: true, name: true, isMainPlanet: true } } }
    });
    return res.json({ matches: serialize(matches), count: matches.length });
  } catch {
    return res.status(500).json({ error: "No se pudo buscar el comandante. Revisá los logs de Railway." });
  }
});

app.get("/api/players/:id", async (req, res) => {
  const player = await prisma.player.findUnique({ where: { id: req.params.id }, include: { mainPlanet: true, ownedPlanets: true } });
  if (!player) return res.status(404).json({ error: "Jugador no encontrado" });
  res.json(serialize(player));
});

app.get("/api/galaxy/sectors", async (_req, res) => {
  const sectors = await prisma.sector.findMany({
    orderBy: { number: "asc" },
    include: { systems: { orderBy: { number: "asc" }, include: { planets: true } } }
  });
  res.json(serialize(sectors));
});

app.post("/api/dev/galaxy/generate", async (req, res) => {
  const parsed = z.object({ sectorCount: z.number().int().min(1).max(10).default(2) }).safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: "sectorCount debe ser un entero entre 1 y 10." });
  const numbers = await prisma.$transaction(async tx => {
    const created: number[] = [];
    for (let s = 1; s <= parsed.data.sectorCount; s++) {
      const sector = await tx.sector.upsert({
        where: { number: s }, update: {}, create: { number: s, name: `Sector ${s}` }
      });
      for (let sys = 1; sys <= 3; sys++) {
        const system = await tx.starSystem.upsert({
          where: { sectorId_number: { sectorId: sector.id, number: sys } },
          update: {}, create: { sectorId: sector.id, number: sys, name: `Sistema ${s}-${sys}` }
        });
        for (let p = 1; p <= 5; p++) {
          await tx.planet.upsert({
            where: { id: `seed-${s}-${sys}-${p}` }, update: {},
            create: {
              id: `seed-${s}-${sys}-${p}`, name: `Mundo ${s}-${sys}-${p}`,
              planetType: ["rocoso", "helado", "desértico", "oceánico", "terrestre"][p - 1],
              size: ["pequeño", "mediano", "grande"][(s + sys + p) % 3],
              systemId: system.id
            }
          });
        }
      }
      created.push(sector.number);
    }
    return created;
  });
  res.status(201).json({ generatedSectorNumbers: numbers, message: "Galaxia de prueba generada." });
});


async function canAccessPlanet(planetId: string, playerId: string): Promise<boolean> {
  const count = await prisma.planet.count({
    where: { id: planetId, OR: [{ mainOwnerId: playerId }, { ownerId: playerId }] }
  });
  return count > 0;
}

app.get("/api/planets/:planetId/economy", async (req: AuthenticatedRequest, res) => {\n  if (!req.playerId || !(await canAccessPlanet(req.params.planetId, req.playerId))) return res.status(403).json({ error: "No tenés acceso a ese planeta." });
  const planet = await prisma.$transaction(tx => settlePlanetEconomy(tx, req.params.planetId));
  if (!planet) return res.status(404).json({ error: "Planeta no encontrado." });
  res.json(serialize(planet));
});

app.post("/api/planets/:planetId/buildings", async (req: AuthenticatedRequest, res) => {\n  if (!req.playerId || !(await canAccessPlanet(req.params.planetId, req.playerId))) return res.status(403).json({ error: "No tenés acceso a ese planeta." });
  const parsed = z.object({ buildingType: z.string().min(3).max(40) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Tipo de edificio inválido." });
  const type = parsed.data.buildingType;
  const definition = buildingDefinitions[type];
  if (!definition) return res.status(400).json({ error: "Ese edificio no está disponible." });

  try {
    const job = await prisma.$transaction(async tx => {
      const planet = await settlePlanetEconomy(tx, req.params.planetId);
      if (!planet) throw new Error("PLANET_NOT_FOUND");

      const current = await tx.building.findUnique({
        where: { planetId_type: { planetId: planet.id, type } }
      });
      const queued = await tx.constructionJob.findFirst({
        where: { planetId: planet.id, buildingType: type, status: "building" }
      });
      if (queued) throw new Error("SAME_BUILDING_QUEUED");

      const targetLevel = (current?.level ?? 0) + 1;
      if (targetLevel > 20) throw new Error("LEVEL_LIMIT");
      const activeJobs = await tx.constructionJob.count({ where: { planetId: planet.id, status: "building" } });
      if (activeJobs >= 2) throw new Error("QUEUE_FULL");

      const cost = costForLevel(type, targetLevel)!;
      if (planet.iron < cost.iron || planet.titanium < cost.titanium || planet.crystal < cost.crystal) {
        throw new Error("INSUFFICIENT_RESOURCES");
      }
      await tx.planet.update({
        where: { id: planet.id },
        data: {
          iron: { decrement: cost.iron },
          titanium: { decrement: cost.titanium },
          crystal: { decrement: cost.crystal }
        }
      });
      const now = new Date();
      return tx.constructionJob.create({
        data: {
          planetId: planet.id, buildingType: type, targetLevel,
          startedAt: now, completesAt: new Date(now.getTime() + durationForLevel(type, targetLevel) * 1000),
          status: "building"
        }
      });
    }, { isolationLevel: "Serializable", timeout: 15000 });
    return res.status(201).json(serialize(job));
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    const errors: Record<string, string> = {
      PLANET_NOT_FOUND: "Planeta no encontrado.",
      SAME_BUILDING_QUEUED: "Ya hay una mejora de este edificio en curso.",
      LEVEL_LIMIT: "El edificio alcanzó el nivel máximo de prueba (20).",
      QUEUE_FULL: "La cola admite hasta 2 construcciones simultáneas.",
      INSUFFICIENT_RESOURCES: "No hay recursos suficientes para ese nivel."
    };
    return res.status(code === "PLANET_NOT_FOUND" ? 404 : 400).json({ error: errors[code] ?? "No se pudo iniciar la construcción. Si persiste, revisá los logs de Railway." });
  }
});

app.get("/api/planets/:planetId/summary", async (req: AuthenticatedRequest, res) => {\n  if (!req.playerId || !(await canAccessPlanet(req.params.planetId, req.playerId))) return res.status(403).json({ error: "No tenés acceso a ese planeta." });
  const planet = await prisma.$transaction(tx => settlePlanetEconomy(tx, req.params.planetId));
  if (!planet) return res.status(404).json({ error: "Planeta no encontrado." });
  const capacity = storageCapacityFor(planet.buildings);
  res.json(serialize({
    id: planet.id, name: planet.name, population: planet.population, workers: planet.workers,
    resources: {
      iron: planet.iron, titanium: planet.titanium, uranium: planet.uranium,
      crystal: planet.crystal, fuel: planet.fuel, food: planet.food,
      credits: planet.credits, energy: planet.energy
    },
    storage: { standardCapacity: capacity, energyCapacity: capacity * 2n },
    buildings: planet.buildings,
    constructionJobs: planet.constructionJobs
  }));
});

app.get("/api/buildings", (_req, res) => {
  res.json(Object.entries(buildingDefinitions).map(([type, definition]) => ({
    type, baseCost: serialize(definition.cost), baseDurationSeconds: definition.durationSeconds,
    hourlyProduction: definition.production
  })));
});

function serialize(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value, (_key, item) => typeof item === "bigint" ? item.toString() : item));
}

const port = Number(process.env.PORT ?? 3000);
app.listen(port, "0.0.0.0", () => console.log(`Imperio Galáctico API escuchando en :${port}`));
