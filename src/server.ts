import "dotenv/config";
import express from "express";
import cors from "cors";
import { z } from "zod";
import { prisma } from "./db.js";
import { buildingDefinitions, settlePlanetEconomy } from "./economy.js";

const app = express();
app.use(cors());
app.use(express.json({ limit: "100kb" }));

app.get("/health", (_req, res) => {
  res.json({ ok: true, game: "Imperio Galáctico", version: "0.4.0" });
});

app.get("/", (_req, res) => {
  res.type("html").send(`<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Imperio Galáctico</title>
<style>
body{font-family:system-ui;background:#0b1020;color:#eef2ff;max-width:760px;margin:40px auto;padding:0 18px}
.card{background:#151e35;border:1px solid #2d3b5d;border-radius:14px;padding:18px;margin:14px 0}
input,button{padding:11px;border-radius:8px;border:1px solid #405276;margin:5px 4px 5px 0}
button{background:#536dfe;color:white;cursor:pointer}pre{white-space:pre-wrap;overflow-wrap:anywhere}
small{color:#aab8d5}
</style></head><body>
<h1>🚀 Imperio Galáctico</h1><p>Prototipo de prueba 0.4.0</p>
<div class="card"><h2>Estado del servidor</h2><button onclick="health()">Comprobar conexión</button><pre id="health">Sin comprobar</pre></div>
<div class="card"><h2>Crear comandante de prueba</h2><input id="name" placeholder="Nombre del comandante" maxlength="24"><button onclick="createPlayer()">Crear jugador</button><pre id="player">Todavía no hay jugador creado</pre></div>
<div class="card"><h2>Generar galaxia de prueba</h2><button onclick="generate()">Generar 2 sectores</button><pre id="galaxy">Todavía no se generó la galaxia</pre></div>
<div class="card"><small>Prototipo de desarrollo. No introducir datos personales ni usarlo como juego público. Las rutas de prueba no tienen autenticación.</small></div>
<script>
async function health(){const r=await fetch('/health');document.querySelector('#health').textContent=JSON.stringify(await r.json(),null,2)}
async function createPlayer(){const commanderName=document.querySelector('#name').value;const r=await fetch('/api/dev/players',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({commanderName})});document.querySelector('#player').textContent=JSON.stringify(await r.json(),null,2)}
async function generate(){const r=await fetch('/api/dev/galaxy/generate',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({sectorCount:2})});document.querySelector('#galaxy').textContent=JSON.stringify(await r.json(),null,2)}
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

app.get("/api/planets/:planetId/economy", async (req, res) => {
  const planet = await prisma.$transaction(tx => settlePlanetEconomy(tx, req.params.planetId));
  if (!planet) return res.status(404).json({ error: "Planeta no encontrado." });
  res.json(serialize(planet));
});

app.post("/api/planets/:planetId/buildings", async (req, res) => {
  const parsed = z.object({ buildingType: z.string().min(3).max(40) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Tipo de edificio inválido." });
  const definition = buildingDefinitions[parsed.data.buildingType];
  if (!definition) return res.status(400).json({ error: "Ese edificio no está disponible." });

  try {
    const job = await prisma.$transaction(async tx => {
      const planet = await settlePlanetEconomy(tx, req.params.planetId);
      if (!planet) throw new Error("PLANET_NOT_FOUND");
      const alreadyBuilt = await tx.building.findUnique({
        where: { planetId_type: { planetId: planet.id, type: parsed.data.buildingType } }
      });
      if (alreadyBuilt) throw new Error("BUILDING_EXISTS");
      const activeJobs = await tx.constructionJob.count({ where: { planetId: planet.id, status: "building" } });
      if (activeJobs >= 1) throw new Error("QUEUE_FULL");
      if (planet.iron < definition.cost.iron || planet.titanium < definition.cost.titanium || planet.crystal < definition.cost.crystal) {
        throw new Error("INSUFFICIENT_RESOURCES");
      }
      await tx.planet.update({
        where: { id: planet.id },
        data: {
          iron: { decrement: definition.cost.iron },
          titanium: { decrement: definition.cost.titanium },
          crystal: { decrement: definition.cost.crystal }
        }
      });
      const now = new Date();
      return tx.constructionJob.create({
        data: {
          planetId: planet.id, buildingType: parsed.data.buildingType, targetLevel: 1,
          startedAt: now, completesAt: new Date(now.getTime() + definition.durationSeconds * 1000),
          status: "building"
        }
      });
    });
    return res.status(201).json(serialize(job));
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    const errors: Record<string, string> = {
      PLANET_NOT_FOUND: "Planeta no encontrado.",
      BUILDING_EXISTS: "Este edificio ya está construido en el planeta.",
      QUEUE_FULL: "La cola de construcción está ocupada.",
      INSUFFICIENT_RESOURCES: "No hay recursos suficientes."
    };
    return res.status(code === "PLANET_NOT_FOUND" ? 404 : 400).json({ error: errors[code] ?? "No se pudo iniciar la construcción." });
  }
});

function serialize(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value, (_key, item) => typeof item === "bigint" ? item.toString() : item));
}

const port = Number(process.env.PORT ?? 3000);
app.listen(port, "0.0.0.0", () => console.log(`Imperio Galáctico API escuchando en :${port}`));
