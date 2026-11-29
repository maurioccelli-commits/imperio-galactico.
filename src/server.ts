import "dotenv/config";
import express from "express";
import { z } from "zod";
import { prisma } from "./db.js";
import { telegramAuthRouter, requireTelegram, requireLinkedPlayer, type AuthenticatedRequest } from "./telegram-auth.js";
import { telegramBotRouter } from "./telegram-bot.js";
import { registerTelegramWebhook } from "./telegram-webhook-registration.js";
import { buildingDefinitions, costForLevel, durationForLevel, settlePlanetEconomy, storageCapacityFor } from "./economy.js";
import { researchDefinitions, researchCost, researchDuration, settleResearch } from "./research.js";

const app = express();
app.use(express.json({ limit: "100kb" }));
app.use("/api/telegram/auth", telegramAuthRouter);
app.use("/api/telegram", telegramBotRouter);
app.use("/api/dev", (_req, res) => res.status(404).json({ error: "Herramientas de desarrollo deshabilitadas." }));
app.use("/api", requireTelegram, requireLinkedPlayer);

app.get("/health", (_req, res) => {
  res.json({ ok: true, game: "Imperio Galáctico", version: "0.7.0" });
});

app.get("/", (_req, res) => {
  res.type("html").send(`<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<script src="https://telegram.org/js/telegram-web-app.js?65"></script>
<title>Imperio Galáctico</title>
<style>
:root{color-scheme:dark}*{box-sizing:border-box}body{font-family:system-ui;background:#090f1f;color:#eef2ff;max-width:900px;margin:18px auto;padding:0 14px}
header{padding:12px 0 18px}h1{margin:0;font-size:clamp(26px,5vw,36px)}.muted{color:#aab8d5;font-size:13px}
.card{background:#141e35;border:1px solid #2b3b5d;border-radius:15px;padding:16px;margin:12px 0}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:9px}.item{background:#0c1529;border:1px solid #293958;border-radius:11px;padding:11px}.item b{display:block;font-size:19px;margin-top:5px}
button{font:inherit;padding:11px 14px;border:0;border-radius:9px;background:#536dfe;color:#fff;width:100%;margin-top:8px}
button:disabled{opacity:.5}.building{padding:12px 0;border-bottom:1px solid #293958}.job{padding:12px 0;border-bottom:1px solid #293958}.job:last-child{border-bottom:0}.jobbar{height:8px;background:#293958;border-radius:99px;overflow:hidden;margin:8px 0}.jobbar>span{display:block;height:100%;background:#536dfe;border-radius:99px;width:0}.jobmeta{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap}.notice{background:#202d49;padding:12px;border-radius:9px;margin-top:10px}
</style></head><body>
<header><h1>🚀 Imperio Galáctico</h1><div class="muted">Centro de mando · acceso seguro por Telegram</div></header>
<section class="card"><div id="status">Verificando identidad de Telegram…</div></section>
<section id="game" hidden>
 <section class="card"><div class="muted" id="commander"></div><h2 id="planet">Planeta principal</h2><div class="muted" id="population"></div></section>
 <section class="card"><h3>Recursos</h3><div class="grid" id="resources"></div></section>
 <section class="card"><h3>Edificios</h3><div id="buildings"></div></section>
 <section class="card"><h3>Construcciones</h3><div id="jobs"></div></section>
 <section class="card"><h3>Investigación tecnológica</h3><div class="muted">Desarrollá tecnologías para desbloquear nuevas ramas del imperio.</div><div id="research"></div></section>
</section>
<script>
const tg=window.Telegram?.WebApp;
const statusEl=document.getElementById('status');
const authHeaders=()=>({Authorization:'tma '+(tg?.initData||''),'content-type':'application/json'});
const labels={iron:'Hierro',titanium:'Titanio',uranium:'Uranio',crystal:'Cristal',fuel:'Combustible',food:'Alimentos',credits:'Créditos',energy:'Energía'};
const buildingNames={iron_mine:'Mina de hierro',titanium_mine:'Mina de titanio',uranium_mine:'Mina de uranio',crystal_mine:'Mina de cristal',fuel_refinery:'Refinería',farm:'Granja',power_plant:'Central energética',warehouse:'Almacén',barracks:'Cuartel',laboratory:'Laboratorio',shipyard:'Astillero'};
const fmt=n=>Number(n||0).toLocaleString('es-AR');
const remaining=ms=>{const seconds=Math.max(0,Math.ceil(ms/1000));const h=Math.floor(seconds/3600);const m=Math.floor((seconds%3600)/60);const s=seconds%60;return h>0?h+' h '+m+' min':m>0?m+' min '+s+' s':s+' s'};
function updateResearchCountdown(){
 const el=document.querySelector('[data-research-start]');
 if(!el)return;
 const now=Date.now(),start=Number(el.dataset.researchStart),end=Number(el.dataset.researchEnd),duration=Math.max(1,end-start);
 const bar=el.querySelector('.jobbar>span');if(bar)bar.style.width=Math.max(0,Math.min(100,((now-start)/duration)*100))+'%';
 const label=el.querySelector('[data-research-countdown]');
 if(label)label.textContent=now>=end?'Investigación finalizada; actualizando…':remaining(end-now)+' restantes';
}
function updateConstructionCountdowns(){
 const now=Date.now();
 document.querySelectorAll('[data-job-start]').forEach(el=>{
  const start=Number(el.dataset.jobStart),end=Number(el.dataset.jobEnd),duration=Math.max(1,end-start);
  const progress=Math.max(0,Math.min(100,((now-start)/duration)*100));
  const bar=el.querySelector('.jobbar>span');if(bar)bar.style.width=progress+'%';
  const label=el.querySelector('[data-job-countdown]');
  if(label)label.textContent=now>=end?'Finalizando…':remaining(end-now)+' restantes';
 });
 updateResearchCountdown();
}
async function api(url,options={}){const r=await fetch(url,{...options,headers:{...authHeaders(),...(options.headers||{})}});const data=await r.json().catch(()=>({}));if(!r.ok)throw new Error(data.error||('HTTP '+r.status));return data}
async function refresh(){
 const me=await api('/api/telegram/auth/me');
 if(!me.linked){
  statusEl.innerHTML='Telegram verificado. Tu cuenta todavía no está vinculada. Si tenés un código de recuperación emitido por el administrador, ingresalo acá. No escribas solamente el nombre del comandante.';
  const form=document.createElement('form');form.id='legacy-claim-form';
  form.innerHTML='<label for="legacy-code">Código de recuperación</label><input id="legacy-code" type="password" autocomplete="off" required minlength="40" maxlength="60" style="display:block;width:100%;padding:12px;margin:8px 0;background:#0c1529;color:#eef2ff;border:1px solid #536dfe;border-radius:8px"><button type="submit">Vincular mi cuenta existente</button><div id="claim-result" class="muted" role="status"></div>';
  statusEl.appendChild(form);
  form.addEventListener('submit',async event=>{
    event.preventDefault();const button=form.querySelector('button');const result=document.getElementById('claim-result');const code=document.getElementById('legacy-code').value.trim();button.disabled=true;result.textContent='Verificando código…';
    try{await api('/api/telegram/auth/claim-legacy',{method:'POST',body:JSON.stringify({code})});result.textContent='Cuenta vinculada. Actualizando…';await refresh()}
    catch(error){result.textContent=error.message;button.disabled=false}
  });
  return
}
 document.getElementById('game').hidden=false;
 document.getElementById('commander').textContent='Comandante: '+me.player.commanderName;
 if(!me.player.mainPlanet){statusEl.textContent='La cuenta está vinculada, pero no tiene planeta principal.';return}
 const id=me.player.mainPlanet.id;
 const [p,catalog,research]=await Promise.all([api('/api/planets/'+encodeURIComponent(id)+'/summary'),api('/api/buildings'),api('/api/research')]);
 document.getElementById('planet').textContent=p.name;
 document.getElementById('population').textContent=fmt(p.population)+' habitantes · '+fmt(p.workers)+' trabajadores';
 document.getElementById('resources').innerHTML=Object.entries(labels).map(([k,v])=>'<div class="item"><span class="muted">'+v+'</span><b>'+fmt(p.resources[k])+'</b></div>').join('');
 const levels=Object.fromEntries(p.buildings.map(b=>[b.type,b.level]));
 document.getElementById('buildings').innerHTML=catalog.map(b=>'<div class="building"><b>'+buildingNames[b.type]+'</b><div class="muted">Nivel '+(levels[b.type]||0)+'</div><button data-type="'+b.type+'">'+(levels[b.type]?'Mejorar':'Construir')+'</button></div>').join('');
 document.querySelectorAll('#buildings button').forEach(button=>button.addEventListener('click',async()=>{button.disabled=true;try{await api('/api/planets/'+encodeURIComponent(id)+'/buildings',{method:'POST',body:JSON.stringify({buildingType:button.dataset.type})});await refresh()}catch(e){statusEl.textContent=e.message;button.disabled=false}}));
 const jobs=p.constructionJobs||[];
 document.getElementById('jobs').innerHTML=jobs.length?jobs.map(j=>{
  if(j.status==='completed')return '<div class="job"><b>'+(buildingNames[j.buildingType]||j.buildingType)+'</b><div class="muted">Nivel '+j.targetLevel+' · <strong>Completado</strong></div></div>';
  const start=Date.parse(j.startedAt),end=Date.parse(j.completesAt);
  return '<div class="job" data-job-start="'+start+'" data-job-end="'+end+'"><div class="jobmeta"><b>'+(buildingNames[j.buildingType]||j.buildingType)+'</b><span class="muted">Nivel '+j.targetLevel+'</span></div><div class="jobbar"><span></span></div><div class="muted" data-job-countdown></div><div class="muted">Finalización estimada: '+new Date(end).toLocaleString('es-AR')+'</div></div>';
 }).join(''):'No hay construcciones en curso.';
 updateConstructionCountdowns();

 const researchNames=Object.fromEntries(research.technologies.map(t=>[t.id,t.name]));
 const active=research.activeJob;
 const researchEl=document.getElementById('research');
 const activeHtml=active?'<div class="notice" data-research-start="'+Date.parse(active.startedAt)+'" data-research-end="'+Date.parse(active.completesAt)+'"><b>Investigación en curso: '+(researchNames[active.technologyId]||active.technologyId)+'</b><div class="jobbar"><span></span></div><div class="muted" data-research-countdown></div></div>':'<div class="muted">No hay investigaciones en curso.</div>';
 researchEl.innerHTML=activeHtml+research.technologies.map(t=>{
  const costs='Fe: '+fmt(t.nextCost.iron)+' · Ti: '+fmt(t.nextCost.titanium)+' · Cr: '+fmt(t.nextCost.crystal)+' · U: '+fmt(t.nextCost.uranium);
  const prereq=t.prerequisites.length?'Requisitos: '+t.prerequisites.map(r=>(researchNames[r.technologyId]||r.technologyId)+' nivel '+r.level).join(', '):'Sin requisitos previos';
  return '<div class="building"><div class="jobmeta"><b>'+t.name+'</b><span class="muted">'+t.branch+'</span></div><div class="muted">'+t.description+'</div><div class="muted">Nivel '+t.level+'/'+t.maxLevel+' · Laboratorio nivel '+t.labLevel+'</div><div class="muted">'+prereq+'</div><div class="muted">Costo siguiente nivel: '+costs+'</div><div class="muted">Duración: '+Math.ceil(t.nextDurationSeconds/60)+' min</div><button data-research="'+t.id+'" '+(t.canStart?'':'disabled')+'>'+(t.level>=t.maxLevel?'Completada':t.canStart?'Investigar':'Bloqueada: '+t.reason)+'</button></div>';
 }).join('');
 researchEl.querySelectorAll('button[data-research]').forEach(button=>button.addEventListener('click',async()=>{
  button.disabled=true;
  try{await api('/api/research',{method:'POST',body:JSON.stringify({technologyId:button.dataset.research,planetId:id})});await refresh()}
  catch(e){statusEl.textContent=e.message;button.disabled=false}
 }));
 updateResearchCountdown();

 statusEl.textContent='Identidad verificada. Sesión de Telegram activa.';
}
if(tg){
 tg.ready();tg.expand();
 refresh().catch(e=>statusEl.textContent=e.message);
 setInterval(updateConstructionCountdowns,1000);
 setInterval(()=>refresh().catch(e=>statusEl.textContent=e.message),30000);
}else{statusEl.textContent='Abrí Imperio Galáctico desde el bot de Telegram para iniciar sesión.'}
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
      where: { id: req.playerId, commanderName: { equals: parsed.data, mode: "insensitive" } },
      orderBy: { createdAt: "asc" },
      take: 10,
      include: { mainPlanet: { select: { id: true, name: true, isMainPlanet: true } } }
    });
    return res.json({ matches: serialize(matches), count: matches.length });
  } catch {
    return res.status(500).json({ error: "No se pudo buscar el comandante. Revisá los logs de Railway." });
  }
});

app.get("/api/players/:id", async (req: AuthenticatedRequest, res) => {
  if (req.params.id !== req.playerId) return res.status(403).json({ error: "No podés consultar otro comandante." });
  const player = await prisma.player.findUnique({ where: { id: req.params.id }, include: { mainPlanet: true, ownedPlanets: true } });
  if (!player) return res.status(404).json({ error: "Jugador no encontrado" });
  res.json(serialize(player));
});

app.get("/api/galaxy/sectors", async (_req, res) => {
  const sectors = await prisma.sector.findMany({
    orderBy: { number: "asc" },
    include: { systems: { orderBy: { number: "asc" }, include: { planets: { select: { id: true, name: true, planetType: true, size: true, isMainPlanet: true, systemId: true } } } } }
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

app.get("/api/planets/:planetId/economy", async (req: AuthenticatedRequest, res) => {
  const planetId = req.params.planetId;
  if (typeof planetId !== "string") return res.status(400).json({ error: "Identificador de planeta inválido." });
  if (!req.playerId || !(await canAccessPlanet(planetId, req.playerId))) return res.status(403).json({ error: "No tenés acceso a ese planeta." });
  const planet = await prisma.$transaction(tx => settlePlanetEconomy(tx, planetId));
  if (!planet) return res.status(404).json({ error: "Planeta no encontrado." });
  res.json(serialize(planet));
});

app.post("/api/planets/:planetId/buildings", async (req: AuthenticatedRequest, res) => {
  const planetId = req.params.planetId;
  if (typeof planetId !== "string") return res.status(400).json({ error: "Identificador de planeta inválido." });
  if (!req.playerId || !(await canAccessPlanet(planetId, req.playerId))) return res.status(403).json({ error: "No tenés acceso a ese planeta." });
  const parsed = z.object({ buildingType: z.string().min(3).max(40) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Tipo de edificio inválido." });
  const type = parsed.data.buildingType;
  const definition = buildingDefinitions[type];
  if (!definition) return res.status(400).json({ error: "Ese edificio no está disponible." });

  try {
    const job = await prisma.$transaction(async tx => {
      const planet = await settlePlanetEconomy(tx, planetId);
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

      const baseCost = costForLevel(type, targetLevel)!;
      const metallurgy = await tx.researchProgress.findUnique({
        where: { playerId_technologyId: { playerId: req.playerId!, technologyId: "metallurgy" } }
      });
      // Metalurgia avanzada reduce un 3% por nivel el costo de construcción.
      const discountPercent = Math.min(15, (metallurgy?.level ?? 0) * 3);
      const cost = {
        iron: baseCost.iron * BigInt(100 - discountPercent) / 100n,
        titanium: baseCost.titanium * BigInt(100 - discountPercent) / 100n,
        crystal: baseCost.crystal * BigInt(100 - discountPercent) / 100n
      };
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

app.get("/api/planets/:planetId/summary", async (req: AuthenticatedRequest, res) => {
  const planetId = req.params.planetId;
  if (typeof planetId !== "string") return res.status(400).json({ error: "Identificador de planeta inválido." });
  if (!req.playerId || !(await canAccessPlanet(planetId, req.playerId))) return res.status(403).json({ error: "No tenés acceso a ese planeta." });
  const planet = await prisma.$transaction(tx => settlePlanetEconomy(tx, planetId));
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


app.get("/api/research", async (req: AuthenticatedRequest, res) => {
  const playerId = req.playerId;
  if (!playerId) return res.status(401).json({ error: "Sesión no válida." });
  await prisma.$transaction(tx => settleResearch(tx, playerId));
  const player = await prisma.player.findUnique({
    where: { id: playerId },
    include: { mainPlanet: { include: { buildings: true } }, researchProgress: true,
      researchJobs: { where: { status: "researching" }, orderBy: { startedAt: "asc" }, take: 1 } }
  });
  if (!player) return res.status(404).json({ error: "Comandante no encontrado." });
  const levels = Object.fromEntries(player.researchProgress.map(item => [item.technologyId, item.level]));
  const labLevel = player.mainPlanet?.buildings.find(item => item.type === "laboratory")?.level ?? 0;
  const activeJob = player.researchJobs[0] ?? null;
  const technologies = researchDefinitions.map(definition => {
    const level = levels[definition.id] ?? 0;
    const missing = definition.prerequisites.filter(req => (levels[req.technologyId] ?? 0) < req.level);
    const cost = researchCost(definition.id, level + 1)!;
    const unlocked = missing.length === 0 && labLevel >= definition.labLevel;
    const resources = player.mainPlanet;
    const enough = !!resources && resources.iron >= cost.iron && resources.titanium >= cost.titanium &&
      resources.crystal >= cost.crystal && resources.uranium >= cost.uranium;
    let reason = "";
    if (level >= definition.maxLevel) reason = "Nivel máximo alcanzado";
    else if (labLevel < definition.labLevel) reason = "Requiere laboratorio nivel " + definition.labLevel;
    else if (missing.length) reason = "Requiere " + missing.map(item => researchDefinitions.find(d => d.id === item.technologyId)?.name + " nivel " + item.level).join(" y ");
    else if (activeJob) reason = "Ya hay una investigación en curso";
    else if (!enough) reason = "Recursos insuficientes";
    return { ...definition, level, unlocked, canStart: unlocked && !activeJob && level < definition.maxLevel && enough,
      reason, nextCost: { iron: cost.iron.toString(), titanium: cost.titanium.toString(), crystal: cost.crystal.toString(), uranium: cost.uranium.toString() },
      nextDurationSeconds: researchDuration(definition.id, level + 1) };
  });
  res.json(serialize({ planetId: player.mainPlanet?.id ?? null, labLevel, technologies, activeJob }));
});

app.post("/api/research", async (req: AuthenticatedRequest, res) => {
  const playerId = req.playerId;
  if (!playerId) return res.status(401).json({ error: "Sesión no válida." });
  const parsed = z.object({ technologyId: z.string().min(2).max(50), planetId: z.string().min(1) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Solicitud de investigación inválida." });
  const definition = researchDefinitions.find(item => item.id === parsed.data.technologyId);
  if (!definition) return res.status(404).json({ error: "Tecnología no encontrada." });
  try {
    const job = await prisma.$transaction(async tx => {
      await settleResearch(tx, playerId);
      const planet = await tx.planet.findFirst({
        where: { id: parsed.data.planetId, OR: [{ ownerId: playerId }, { mainOwnerId: playerId }] },
        include: { buildings: true }
      });
      if (!planet) throw new Error("PLANET_FORBIDDEN");
      const labLevel = planet.buildings.find(item => item.type === "laboratory")?.level ?? 0;
      if (labLevel < definition.labLevel) throw new Error("LAB_REQUIRED");
      const active = await tx.researchJob.findFirst({ where: { playerId, status: "researching" } });
      if (active) throw new Error("RESEARCH_BUSY");
      const progress = await tx.researchProgress.findMany({ where: { playerId } });
      const levels = Object.fromEntries(progress.map(item => [item.technologyId, item.level]));
      if (definition.prerequisites.some(item => (levels[item.technologyId] ?? 0) < item.level)) throw new Error("PREREQUISITES");
      const targetLevel = (levels[definition.id] ?? 0) + 1;
      if (targetLevel > definition.maxLevel) throw new Error("MAX_LEVEL");
      const cost = researchCost(definition.id, targetLevel)!;
      if (planet.iron < cost.iron || planet.titanium < cost.titanium || planet.crystal < cost.crystal || planet.uranium < cost.uranium) throw new Error("INSUFFICIENT_RESOURCES");
      await tx.planet.update({ where: { id: planet.id }, data: {
        iron: { decrement: cost.iron }, titanium: { decrement: cost.titanium },
        crystal: { decrement: cost.crystal }, uranium: { decrement: cost.uranium }
      } });
      const now = new Date();
      return tx.researchJob.create({ data: {
        playerId, planetId: planet.id, technologyId: definition.id, targetLevel,
        startedAt: now, completesAt: new Date(now.getTime() + researchDuration(definition.id, targetLevel) * 1000),
        status: "researching"
      } });
    }, { isolationLevel: "Serializable", timeout: 15000 });
    return res.status(201).json(serialize(job));
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    const messages: Record<string, string> = {
      PLANET_FORBIDDEN: "No tenés acceso a ese planeta.",
      LAB_REQUIRED: "El laboratorio no tiene el nivel requerido.",
      RESEARCH_BUSY: "Ya hay una investigación en curso.",
      PREREQUISITES: "Todavía no cumplís los requisitos tecnológicos.",
      MAX_LEVEL: "Esta tecnología alcanzó su nivel máximo.",
      INSUFFICIENT_RESOURCES: "No hay recursos suficientes para investigar."
    };
    return res.status(code === "PLANET_FORBIDDEN" ? 403 : 400).json({ error: messages[code] ?? "No se pudo iniciar la investigación." });
  }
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
app.listen(port, "0.0.0.0", () => {
  console.log(`Imperio Galáctico API escuchando en :${port}`);
  void registerTelegramWebhook();
});
