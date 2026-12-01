import "dotenv/config";
import express from "express";
import { adminRouter, adminConsoleHtml } from "./admin-console.js";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "./db.js";
import { telegramAuthRouter, requireTelegram, requireLinkedPlayer, type AuthenticatedRequest } from "./telegram-auth.js";
import { telegramBotRouter } from "./telegram-bot.js";
import { startRetentionCleanupScheduler } from "./retention.js";
import { registerTelegramWebhook } from "./telegram-webhook-registration.js";
import { buildingDefinitions, costForLevel, durationForLevel, settlePlanetEconomy, storageCapacityFor } from "./economy.js";
import { researchDefinitions, researchCost, researchDuration, settleResearch } from "./research.js";
import { getSeasonOverview, ensureActiveSeason } from "./seasons.js";
import { ensureGalaxy, planetCatalog, shipCatalog } from "./galaxy.js";
import { findHyperlanePath } from "./hyperlanes.js";
import { resolveFleetBattle } from "./fleet-combat.js";
import { canFoundColony, colonizationFuelCost, resolveColonizationArrival } from "./colonization.js";
import { fleetMovementFuelCost, fleetReturnTravelSeconds, isFleetMovementDue, isInterceptEligible, shouldReturnPirateInterceptionFleet, fleetMovementRetryAt, shouldTransferFleetOnArrival, retrySerializableTransaction, selectSafeFleetReturnPlanet, isNeutralPirateBase } from "./fleet-movements.js";
import { isPirateRaidCooldownActive, resolvePirateRaidFromBattle } from "./pirate-raid.js";
import { aggregatePirateShipCounts } from "./pirate-difficulty.js";
import { buildPirateFleet, pirateProgressScore } from "./pirate-difficulty.js";

const app = express();
app.use(express.json({ limit: "100kb" }));
app.use("/api/telegram/auth", telegramAuthRouter);
app.use("/api/telegram", telegramBotRouter);
app.use("/api/dev", (_req, res) => res.status(404).json({ error: "Herramientas de desarrollo deshabilitadas." }));
app.use("/api/admin", adminRouter);
app.get("/admin", (_req, res) => {
  res.setHeader("Cache-Control", "no-store, private");
  res.type("html").send(adminConsoleHtml);
});
app.use("/api", requireTelegram, requireLinkedPlayer);

app.get("/health", (_req, res) => {
  res.json({ ok: true, game: "Imperio Galáctico", version: "0.7.0" });
});

app.get("/", (_req, res) => {
  res.type("html").send(`<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#070d1b"><script src="https://telegram.org/js/telegram-web-app.js?65"></script>
<title>Imperio Galáctico · Centro de mando</title>
<style>
:root{color-scheme:dark;--bg:#070d1b;--panel:#101b30;--panel2:#14233c;--line:#263b5d;--muted:#91a5c6;--text:#edf4ff;--cyan:#52d8f5;--blue:#6688ff;--green:#63e6b1;--gold:#f4c76b;--red:#ff788e}
*{box-sizing:border-box}body{margin:0;background:radial-gradient(ellipse at 50% -15%,#1c3761 0%,#0a1428 42%,var(--bg) 78%);color:var(--text);font:14px/1.45 system-ui,-apple-system,Segoe UI,sans-serif;min-height:100vh}
button{font:inherit;cursor:pointer;color:inherit}.shell{max-width:1100px;margin:auto;padding:16px 16px 96px}.top{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 2px 18px}.brand{display:flex;align-items:center;gap:11px}.logo{width:42px;height:42px;border-radius:13px;display:grid;place-items:center;background:linear-gradient(145deg,#1c4770,#172344);border:1px solid #3b6a93;font-size:22px;box-shadow:0 0 28px #36c7ee22}.eyebrow{color:var(--cyan);font-size:10px;letter-spacing:2px;text-transform:uppercase;font-weight:800}.brand h1{font-size:18px;margin:1px 0 0;letter-spacing:.3px}.status{border:1px solid #285a56;background:#102b2b;color:#8af0c5;padding:7px 10px;border-radius:30px;font-size:11px}
.hero{position:relative;overflow:hidden;border:1px solid #34537a;border-radius:22px;padding:22px;background:linear-gradient(110deg,#172b49ee,#101a31ee 62%,#1c3150dd);box-shadow:0 18px 55px #0005;margin-bottom:14px}.hero:after{content:"";position:absolute;width:230px;height:230px;border-radius:50%;right:2%;top:-45%;background:radial-gradient(circle at 35% 35%,#8ceaff,#3474b9 38%,#17284b 67%,transparent 69%);opacity:.42;filter:blur(1px)}.hero-content{position:relative;z-index:1;max-width:72%}.hero h2{font-size:clamp(23px,4vw,34px);line-height:1.1;margin:6px 0}.hero p{color:#b6c8e3;margin:5px 0}.hero-meta{display:flex;gap:8px;flex-wrap:wrap;margin-top:15px}.chip{border:1px solid #3a557a;background:#0c1930aa;border-radius:30px;padding:6px 10px;color:#c8d9f3;font-size:11px}
.section-head{display:flex;align-items:end;justify-content:space-between;gap:12px;margin:23px 2px 10px}.section-head h3{font-size:15px;margin:0}.section-head span{font-size:11px;color:var(--muted)}
.world-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:10px}.world-card{background:linear-gradient(145deg,#122943,#0b192b);border:1px solid #315477;border-radius:12px;padding:13px;text-align:left;color:inherit;cursor:pointer}.world-card.active{border-color:#63c9f4;box-shadow:0 0 0 1px #63c9f455}.world-card b{display:block;margin-bottom:5px}.world-card small{display:block;color:#9bb2ca;margin-top:4px}.world-card .world-role{font-size:10px;letter-spacing:.08em;color:#70ddeb;text-transform:uppercase;margin-bottom:7px}.resources{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:9px}.resource{background:linear-gradient(145deg,#15243d,#0e192c);border:1px solid var(--line);border-radius:14px;padding:12px;min-width:0}.resource-top{display:flex;align-items:center;gap:7px;color:#9fb4d5;font-size:11px}.resource-icon{width:27px;height:27px;border-radius:9px;display:grid;place-items:center;background:#243958;color:#9cecff;font-size:15px}.resource strong{display:block;font-size:clamp(15px,2.5vw,20px);margin-top:7px;letter-spacing:.2px;overflow-wrap:anywhere}.resource small{color:#748bab;font-size:10px}
.layout{display:grid;grid-template-columns:1.2fr .8fr;gap:12px}.panel{background:linear-gradient(145deg,#121f35,#0e182a);border:1px solid var(--line);border-radius:17px;padding:15px;min-width:0}.panel h3{font-size:14px;margin:0 0 12px}.building-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.building{background:#0b1628;border:1px solid #243957;border-radius:12px;padding:11px}.building-head{display:flex;align-items:center;gap:8px}.building-icon{font-size:19px}.building b{font-size:12px}.building small{display:block;color:var(--muted);margin-top:3px}.mini-bar,.progress{height:6px;border-radius:20px;background:#263954;overflow:hidden;margin-top:9px}.mini-bar i,.progress i{display:block;height:100%;background:linear-gradient(90deg,#3db8e9,#7c8dff);border-radius:20px}.activity{display:flex;gap:10px;padding:10px 0;border-bottom:1px solid #22334e}.activity:last-child{border:0}.activity-icon{width:30px;height:30px;border-radius:10px;background:#1b3451;display:grid;place-items:center;flex:none}.activity b{font-size:12px}.activity small{display:block;color:var(--muted);font-size:11px;margin-top:2px}
.nav{position:sticky;bottom:10px;z-index:5;display:flex;gap:6px;padding:7px;background:#0b1425ee;border:1px solid #2a4265;border-radius:16px;backdrop-filter:blur(14px);margin-top:18px;box-shadow:0 12px 35px #0008}.nav button{flex:1;background:transparent;border:0;border-radius:11px;padding:9px 4px;color:#91a5c6;font-size:11px}.nav button.active{background:#1b3456;color:#8eeaff;box-shadow:inset 0 0 0 1px #3d668e}.nav button span{display:block;font-size:17px;margin-bottom:2px}
.view{display:none}.view.active{display:block}.action{border:1px solid #456da0;background:linear-gradient(120deg,#24507b,#334b91);border-radius:10px;padding:10px 13px;color:white;font-weight:700}.action:disabled{opacity:.4;cursor:not-allowed}.ghost{background:#13233a;border:1px solid #2d4566;border-radius:9px;padding:8px 10px;color:#bcd2ee}.build-action{display:flex;flex-direction:column;align-items:stretch;gap:5px;text-align:left;min-height:40px}.build-action:disabled{opacity:1;color:#d6e7ff;border-color:#42658c;background:#172d49}.build-state{font-weight:700;font-size:12px}.build-progress{height:5px;border-radius:9px;background:#091426;overflow:hidden}.build-progress i{display:block;width:0;height:100%;background:linear-gradient(90deg,#38bdf8,#6ee7b7);border-radius:9px}.build-action small{font-size:10px;color:#9db9d9}.muted{color:var(--muted)}.notice{padding:11px;border-radius:12px;background:#172b46;border:1px solid #34577d;margin:10px 0}
.tech-layout{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(260px,.85fr);gap:12px;align-items:start}.tree{background:linear-gradient(150deg,#111f36,#0a1425);border:1px solid var(--line);border-radius:17px;padding:13px;overflow:hidden}.tree-head{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:12px}.tree-head h3{margin:0;font-size:14px}.branch{border:1px solid #263b59;border-radius:13px;padding:10px;margin:9px 0;background:#0b1729}.branch-title{display:flex;align-items:center;gap:7px;font-size:11px;font-weight:800;letter-spacing:1px;margin-bottom:8px}.branch-nodes{display:flex;align-items:stretch;gap:7px;flex-wrap:wrap}.tech-node{flex:1 1 125px;min-width:0;text-align:left;border:1px solid #314967;background:#14243b;border-radius:11px;padding:10px;position:relative}.tech-node:focus-visible,.nav button:focus-visible,button:focus-visible{outline:2px solid #8ceaff;outline-offset:2px}.tech-node.selected{border-color:#76ddff;box-shadow:0 0 0 1px #76ddff55,0 0 20px #43bfe522;background:#18304b}.tech-node.locked{opacity:.55}.tech-node.done{border-color:#3d896f}.tech-node.researching{border-color:#b49aff;box-shadow:0 0 18px #a98bff22}.node-icon{font-size:19px}.node-name{display:block;font-weight:750;font-size:11px;margin:4px 0}.node-level{font-size:10px;color:#a9bddb}.node-state{font-size:9px;color:var(--cyan);margin-top:5px}.branch-arrow{text-align:center;color:#526d91;font-size:13px;padding:2px}
.detail{background:linear-gradient(145deg,#172944,#101b2e);border:1px solid #355174;border-radius:17px;padding:16px;position:sticky;top:10px}.detail-icon{font-size:30px}.detail h3{margin:6px 0 2px;font-size:18px}.detail p{color:#b2c4df;font-size:12px}.detail-row{display:flex;justify-content:space-between;gap:12px;padding:8px 0;border-bottom:1px solid #2a3e5b;font-size:11px}.detail-row span:first-child{color:#8fa6c8}.detail-row b{text-align:right}.costs{display:grid;grid-template-columns:repeat(2,1fr);gap:7px;margin:12px 0}.cost{background:#0d192b;border:1px solid #283d5b;border-radius:9px;padding:8px;font-size:10px;color:#9eb4d4}.cost b{display:block;color:#e6f1ff;font-size:13px;margin-top:3px}.tree-legend{display:flex;gap:12px;flex-wrap:wrap;color:#91a5c6;font-size:10px;margin-top:12px}.dot{display:inline-block;width:7px;height:7px;border-radius:50%;margin-right:4px;background:#526987}.dot.green{background:#63e6b1}.dot.blue{background:#52d8f5}.dot.purple{background:#b49aff}
.season-board{display:grid;gap:10px}.season-top{display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap}.season-stats{display:flex;gap:8px;flex-wrap:wrap}.season-stat{background:#0b1729;border:1px solid #2b4262;border-radius:10px;padding:8px 11px;font-size:11px;color:#a9bddb}.season-stat b{display:block;color:#edf4ff;font-size:14px}.rank-row{display:flex;justify-content:space-between;gap:10px;padding:9px 0;border-bottom:1px solid #22334e;font-size:12px}.rank-row:last-child{border:0}.rank-row.mine{color:#8eeaff}.event-row{padding:10px 0;border-bottom:1px solid #22334e}.event-row:last-child{border:0}.event-row b{font-size:12px}.event-row small{display:block;color:#91a5c6;font-size:11px;margin-top:3px}.event-state{color:#52d8f5;font-size:10px;text-transform:uppercase;letter-spacing:.7px}.jobs{display:grid;gap:9px}.job-card{padding:12px;background:#0c182a;border:1px solid #2b4262;border-radius:12px}.job-card b{font-size:12px}.job-card small{display:block;color:var(--muted);margin-top:4px;line-height:1.5}.empty{color:var(--muted);font-size:12px;padding:12px 0}
#status{font-size:11px;color:#8eabc9;text-align:center;padding:5px}
@media(max-width:720px){.shell{padding:10px 11px 90px}.hero{padding:18px}.hero-content{max-width:78%}.resources{grid-template-columns:repeat(2,minmax(0,1fr))}.layout,.tech-layout{grid-template-columns:1fr}.detail{position:static}.building-list{grid-template-columns:repeat(2,minmax(0,1fr))}.tech-node{flex-basis:calc(50% - 5px)}.top{padding-bottom:12px}}
@media(min-width:900px){.shell{padding-top:22px}.hero{padding:28px}.branch{padding:12px}.tech-node{padding:12px}}

.galaxy3d-toolbar{position:relative;z-index:2;display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px}.galaxy3d-toolbar span{font-size:11px;color:#b8d7f5;text-align:center}.galaxy3d-toolbar button:disabled{opacity:.4}.galaxy-legacy{position:relative;z-index:1;margin-top:12px;color:#9db8d8;font-size:11px}.galaxy-legacy summary{cursor:pointer;padding:8px}.galaxy-legacy[open]{border-top:1px solid #29466b;padding-top:5px}#galaxy3d-stage{position:relative;width:100%;height:clamp(340px,62vh,620px);min-height:340px;border-radius:13px;overflow:hidden;background:radial-gradient(ellipse at 50% 48%,#142d4d,#050b17 72%);touch-action:none}#galaxy3d-stage canvas{display:block;width:100%;height:100%;outline:none}#galaxy3d-loading{position:absolute;inset:0;display:grid;place-items:center;color:#9fc8ec;font-size:12px;pointer-events:none}#galaxy3d-info{position:relative;z-index:1;margin:10px 0 0;font-size:11px}.galaxy-map{position:relative;overflow:hidden;border:1px solid #29466b;border-radius:17px;background:radial-gradient(ellipse at 50% 50%,#1a3455,#0b172b 58%,#07101e);padding:16px}.galaxy-map:before{content:"";position:absolute;inset:0;background-image:radial-gradient(1px 1px at 12% 22%,#d8efff 98%,transparent),radial-gradient(1px 1px at 70% 28%,#d8efff 98%,transparent),radial-gradient(2px 2px at 35% 74%,#9acbff 98%,transparent);background-size:160px 140px;opacity:.65;pointer-events:none}.sector-grid,.system-grid,.planet-grid,.ship-grid{position:relative;z-index:1;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}.sector-card,.system-card,.planet-card{background:#0d1b30eF;border:1px solid #345477;border-radius:12px;padding:11px;text-align:left;color:#e5f0ff}.sector-card.selected,.system-card.selected{border-color:#69dcf5;box-shadow:0 0 18px #3ac8ef33}.sector-card b,.system-card b,.planet-card b{display:block;font-size:12px}.sector-card small,.system-card small,.planet-card small{color:#8ea9cb;font-size:10px}.system-star{font-size:20px}.planet-card{background:#0c192b;border-color:#2a4160}.planet-card.owned{border-color:#5bba92}.map-detail{margin-top:12px}.ship-card{background:#0b1729;border:1px solid #2b4566;border-radius:12px;padding:11px}.ship-card h4{margin:5px 0;font-size:12px}.ship-card p{font-size:10px;color:#9db2cf;min-height:35px}.ship-stats{display:flex;gap:7px;flex-wrap:wrap;color:#8fdcf0;font-size:10px;margin:7px 0}.ship-card input,.ship-card select{background:#0a1425;border:1px solid #344f70;border-radius:7px;color:white;padding:7px;width:100%;margin:4px 0}.planet-detail{margin-top:10px}.map-subhead{display:flex;justify-content:space-between;gap:8px;align-items:center;margin:14px 0 8px}.map-subhead h3{font-size:13px;margin:0}.map-note{color:#9cb2d0;font-size:11px;line-height:1.5}.map-bonus{color:#7ee0a2;font-size:10px}@media(max-width:520px){.sector-grid,.system-grid,.planet-grid,.ship-grid{grid-template-columns:1fr}.galaxy-map{padding:10px}}
.fleet-controls{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;align-items:end}.fleet-controls label{display:grid;gap:5px;color:var(--muted);font-size:11px}.fleet-controls select,.fleet-controls input{width:100%;min-width:0;background:#0b1628;border:1px solid #304765;color:var(--text);border-radius:9px;padding:10px}.fleet-controls .action{grid-column:1/-1}@media(max-width:620px){.fleet-controls{grid-template-columns:1fr}.nav{overflow-x:auto}.nav button{min-width:62px;font-size:10px}}.route-preview-card{background:#0c192c;border:1px solid #304968;border-radius:14px;padding:13px;margin:10px 0}.route-preview-card.recommended{border-color:#5b91d0;background:linear-gradient(145deg,#193653,#10223a)}.route-preview-card header{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:12px}.route-preview-card header b{font-size:13px;color:#d9eaff}.route-preview-card header strong{font-size:19px;color:#9cecff;white-space:nowrap}.route-path{display:flex;flex-direction:column;align-items:stretch;gap:4px}.route-stop{display:flex;flex-direction:column;background:#0a1424;border:1px solid #2c4564;border-radius:9px;padding:8px;font-size:12px;font-weight:700;min-width:0;width:100%;box-sizing:border-box}.route-stop small{font-size:10px;font-weight:400;color:#9bb0cb;margin-top:3px}.route-arrow{display:block;text-align:center;transform:rotate(90deg);height:14px;line-height:14px;color:#83b9ee;font-weight:800}.route-meta{font-size:11px;color:#a9bdd5;margin:10px 0 8px}.route-legs{display:grid;grid-template-columns:repeat(auto-fit,minmax(105px,1fr));gap:6px}.route-leg{display:flex;justify-content:space-between;gap:8px;background:#142943;border-radius:8px;padding:7px 9px;font-size:11px}.route-leg span{color:#a9bdd5}.route-preview-foot{font-size:11px;color:#9db4d0;padding:7px 2px 2px}
/* Paneles compactos: resumen visible, detalles bajo demanda */
.compact-panel{padding:0!important;overflow:hidden}.compact-panel>summary{list-style:none;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:13px 14px;cursor:pointer;min-height:48px}.compact-panel>summary::-webkit-details-marker{display:none}.compact-panel>summary:after{content:"＋";color:#8edff5;font-size:16px;font-weight:800}.compact-panel[open]>summary:after{content:"−"}.compact-summary-main{min-width:0}.compact-summary-title{display:block;font-size:12px;font-weight:800;color:#e6f2ff}.compact-summary-meta{display:block;color:#91a8c8;font-size:10px;margin-top:2px}.compact-hint{font-size:10px;color:#83b9df;white-space:nowrap}.compact-content{padding:0 13px 13px}.compact-content>.map-subhead:first-child,.compact-content>h3:first-child{display:none}.compact-branch{padding:0;overflow:hidden}.compact-branch>summary{list-style:none;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0;padding:10px 11px}.compact-branch>summary::-webkit-details-marker{display:none}.compact-branch>summary:after{content:"＋";color:#8edff5}.compact-branch[open]>summary:after{content:"−"}.compact-branch .branch-nodes{padding:0 10px 10px}.compact-content .fleet-controls{padding-top:2px}.compact-panel[open] .compact-hint{display:none}
@media(max-width:520px){.compact-panel>summary{padding:11px 12px}.compact-content{padding:0 10px 11px}.compact-hint{font-size:9px}}
</style></head><body><main class="shell">
<header class="top"><div class="brand"><div class="logo">✦</div><div><div class="eyebrow">Comando imperial</div><h1>IMPERIO GALÁCTICO</h1></div></div><div class="status" id="connection">● CONECTANDO</div></header>
<div id="status">Verificando identidad de Telegram…</div>
<section id="login" class="panel" hidden></section>
<section id="game" hidden>
<div class="view active" id="view-home">
<section class="hero"><div class="hero-content"><div class="eyebrow">Centro de mando · Sector principal</div><h2 id="planet">Capital imperial</h2><button class="ghost" id="return-capital" style="margin:5px 0 8px" hidden>↩ Volver a la capital</button><button class="ghost" id="rename-world" style="margin:5px 0 8px">✎ Renombrar mundo</button><p id="commander">Comandante</p><div class="hero-meta"><span class="chip" id="population">Población —</span><span class="chip" id="workers">Trabajadores —</span><span class="chip" id="lab">Laboratorio —</span></div></div></section>
<div class="section-head"><h3>🪐 Mis mundos</h3><span id="owned-world-count">Imperio</span></div><section class="panel"><div id="owned-worlds" class="world-grid"><div class="empty">Cargando mundos imperiales…</div></div></section>
<div class="section-head"><h3>📡 Estado de recursos</h3><span id="resource-cap">Almacenamiento</span></div><div class="resources" id="resources"></div>
<div class="section-head"><h3>🏗️ Infraestructura imperial</h3><span>Edificios y niveles</span></div><section class="panel"><div class="building-list" id="buildings"></div></section>
<div class="layout" style="margin-top:12px"><section class="panel"><h3>⏳ Actividad en curso</h3><div class="jobs" id="jobs"></div></section><section class="panel"><h3>🧭 Próximo objetivo</h3><div id="next-goal" class="activity"><div class="activity-icon">🔬</div><div><b>Desarrollar el imperio</b><small>Consultá el árbol tecnológico para conocer tus próximos avances.</small></div></div><button class="action" style="width:100%;margin-top:9px" data-go="research">Abrir centro tecnológico</button></section></div>
</div>
<div class="view" id="view-buildings"><div class="section-head"><h3>🏗️ Construcciones</h3><span>Infraestructura del planeta</span></div><section class="panel"><div class="building-list" id="buildings-full"></div></section><section class="panel" style="margin-top:12px"><h3>Cola de construcción</h3><div class="jobs" id="jobs-full"></div></section></div>
<div class="view" id="view-research"><div class="section-head"><h3>🧬 Centro tecnológico</h3><span id="research-lab">Laboratorio —</span></div><div class="notice" id="active-research">Sin investigaciones activas.</div><div class="tech-layout"><section class="tree"><div class="tree-head"><h3>Árbol de investigación</h3><span class="muted" style="font-size:10px">Seleccioná una tecnología</span></div><div id="tree-nodes"></div><div class="tree-legend"><span><i class="dot green"></i>Completada</span><span><i class="dot blue"></i>Disponible</span><span><i class="dot purple"></i>Investigando</span><span><i class="dot"></i>Bloqueada</span></div></section><aside class="detail" id="tech-detail"><div class="detail-icon">🔬</div><h3>Seleccioná una tecnología</h3><p>Explorá las ramas para conocer requisitos, costos y beneficios.</p></aside></div></div>
<div class="view" id="view-galaxy"><div class="section-head"><h3>🌌 Cartografía estelar</h3><span>Galaxia · Sectores · Sistemas · Mundos</span></div><div class="hero-meta" style="margin-bottom:10px"><span class="chip">✦ 4 sectores</span><span class="chip">☄ 16 sistemas</span><span class="chip">◎ 80 mundos</span></div><section class="galaxy-map"><div class="galaxy3d-toolbar"><button class="ghost" id="galaxy-back" disabled>← Volver</button><span id="galaxy-breadcrumb">Galaxia conocida</span><div style="display:flex;gap:5px"><button class="ghost" id="galaxy-zoom-out" aria-label="Alejar">−</button><button class="ghost" id="galaxy-zoom-in" aria-label="Acercar">+</button><button class="ghost" id="galaxy-reset">Centrar</button></div></div><div id="galaxy3d-stage" aria-label="Mapa estelar tridimensional interactivo"><div id="galaxy3d-loading">Preparando visualización 3D…</div></div><div id="galaxy3d-info" class="notice">Seleccioná un sector, sistema o planeta en el mapa 3D.</div><details class="galaxy-legacy"><summary>Vista clásica y accesible</summary><div class="sector-grid" id="sector-grid"><div class="muted">Cartografiando la galaxia…</div></div></details></section><div class="map-detail"><div class="map-subhead"><h3 id="map-sector-title">Seleccioná un sector</h3><span class="muted" id="map-sector-meta"></span></div><div class="system-grid" id="system-grid"></div><section class="panel" style="margin-top:12px"><div class="map-subhead"><h3 id="map-system-title">Planetas del sistema</h3><span class="muted">Inspección orbital</span></div><div class="planet-grid" id="planet-grid"></div><div id="planet-detail" class="notice">Seleccioná un mundo para conocer sus recursos y condiciones.</div></section></div></div><div class="view" id="view-fleet">
<div class="section-head"><h3>🚀 Flota imperial</h3><span>Astillero · Unidades · Exploración</span></div>
<section class="panel"><div class="map-subhead"><h3>Astillero</h3><span class="muted">Construcción de naves</span></div><div id="shipyard-status" class="muted">Consultando flotas…</div><div class="ship-grid" id="ship-grid"></div></section>
<section class="panel" style="margin-top:12px"><div class="map-subhead"><h3>Unidades estacionadas</h3><span class="muted">Distribución por planeta</span></div><div id="fleet-list" class="empty">Sin naves registradas.</div></section>
<section class="panel" style="margin-top:12px"><div class="map-subhead"><h3>🚀 Traslado de flotas</h3><span class="muted">Mover unidades entre planetas propios</span></div><div class="fleet-controls"><label>Origen<select id="move-origin"></select></label><label>Destino<select id="move-target"></select></label><label>Tipo de nave<select id="move-type"></select></label><label>Cantidad<input id="move-count" type="number" min="1" max="100" value="1"></label><button class="action" id="launch-movement">Enviar flota</button></div><div id="move-status" class="notice">Prepará un traslado entre tus planetas.</div></section>
<section class="panel" style="margin-top:12px"><div class="map-subhead"><h3>🌀 Rutas hiperespaciales</h3><span class="muted">Construí atajos entre sistemas descubiertos</span></div><p class="map-note">Una ruta imperial reduce un 55% la distancia efectiva y el combustible de los viajes directos entre esos dos sistemas. Cada ruta cuesta 2.000 créditos, 1.000 de combustible y 500 de cristal, descontados del planeta propio con más créditos del sistema de origen.</p><div class="fleet-controls"><label>Sistema de origen<select id="route-from"></select></label><label>Sistema descubierto de destino<select id="route-to"></select></label><button class="ghost" id="preview-hyperlane">Calcular trayecto</button><button class="action" id="build-hyperlane">Establecer ruta</button></div><div id="hyperlane-preview" class="notice">La vista previa calcula recorrido y distancia sin gastar recursos ni crear rutas.</div><div id="hyperlane-status" class="notice">Consultando sistemas y rutas imperiales…</div><div id="hyperlane-list" class="jobs"></div></section><section class="panel" style="margin-top:12px"><div class="map-subhead"><h3>📡 Contactos detectados</h3><span class="muted">Convoyes enemigos en mundos cartografiados</span></div><div id="fleet-contacts" class="jobs"><div class="muted">Buscando señales de flotas…</div></div><div class="fleet-controls" style="margin-top:12px"><label>Contacto objetivo<select id="intercept-contact"><option value="">Seleccioná un convoy detectado</option></select></label><label>Planeta de salida<select id="intercept-origin"></select></label><label>Cazas interceptores<input id="intercept-fighter" type="number" min="0" max="100" value="0"></label><label>Corbetas<input id="intercept-corvette" type="number" min="0" max="100" value="0"></label><label>Fragatas<input id="intercept-frigate" type="number" min="0" max="100" value="0"></label><label>Cruceros<input id="intercept-cruiser" type="number" min="0" max="100" value="0"></label><button class="action" id="preview-interception">Calcular alcance y tiempo</button><button class="action" id="launch-interception" disabled>Despachar intercepción</button></div><div id="intercept-preview" class="notice">Elegí un contacto y una flota militar. Esta comprobación no envía naves ni consume recursos.</div></section>
<section class="panel" style="margin-top:12px"><div class="map-subhead"><h3>🪐 Nueva colonia</h3><span class="muted">Fundar un asentamiento en un mundo descubierto</span></div><div class="fleet-controls"><label>Planeta de origen<select id="colony-origin"></select></label><label>Mundo objetivo<select id="colony-target"></select></label><label>Colonizadoras<input id="colony-count" type="number" min="1" max="5" value="1"></label><label>Cazas de escolta<input id="colony-fighters" type="number" min="0" value="0"></label><label>Corbetas de escolta<input id="colony-corvettes" type="number" min="0" value="0"></label><label>Fragatas de escolta<input id="colony-frigates" type="number" min="0" value="0"></label><label>Cruceros de escolta<input id="colony-cruisers" type="number" min="0" value="0"></label><button class="action" id="launch-colonization">Enviar convoy colonizador</button></div><div id="colony-status" class="notice">Descubrí primero un sistema con mundos habitables.</div></section>
<section class="panel" style="margin-top:12px"><div class="map-subhead"><h3>🔭 Nueva expedición</h3><span class="muted">Enviar exploradoras a otro sistema</span></div><p class="map-note">Las exploradoras consumen combustible y permanecen fuera de servicio hasta completar el viaje de ida y vuelta.</p><div class="fleet-controls"><label>Planeta de origen<select id="explore-origin"></select></label><label>Sistema objetivo<select id="explore-system"><option value="">Seleccioná un sistema</option></select></label><label>Planeta objetivo<select id="explore-target" disabled><option value="">Primero seleccioná un sistema</option></select></label><label>Naves exploradoras<input id="explore-count" type="number" min="1" max="100" value="1"></label><button class="action" id="launch-exploration">Iniciar expedición</button></div><div id="explore-status" class="notice">Prepará una expedición para descubrir nuevos sistemas.</div></section>
<section class="panel" style="margin-top:12px"><div class="map-subhead"><h3>🛰️ Expediciones y movimientos</h3><span class="muted">Estado de las misiones</span></div><div id="fleet-missions" class="empty">Consultando misiones…</div></section><section class="panel" style="margin-top:12px"><div class="map-subhead"><h3>⚔️ Informes de combate</h3><span class="muted">Intercepciones resueltas</span></div><div id="fleet-battles" class="jobs"><div class="muted">Consultando informes…</div></div></section>
</div><div class="view" id="view-events"><div class="section-head"><h3>📅 Eventos galácticos</h3><span>Lo que está ocurriendo y lo que viene</span></div><section class="panel season-board" id="season-overview"><div class="muted">Cargando temporada…</div></section><div class="section-head"><h3>🌠 Calendario de acontecimientos</h3><span>Próximos y activos</span></div><section class="panel" id="season-events"><div class="muted">Consultando calendario…</div></section></div><div class="view" id="view-registry"><div class="section-head"><h3>📜 Registro imperial</h3><span>Hechos que ya sucedieron</span></div><section class="panel"><div class="map-subhead"><h3>Crónica del comandante</h3><span class="muted">Construcciones, investigaciones y descubrimientos</span></div><div id="registry-list" class="jobs"><div class="muted">Cargando registro…</div></div></section><section class="panel" style="margin-top:12px"><div class="map-subhead"><h3>🚀 Registro de flotas</h3><span class="muted">Movimientos finalizados y fallidos</span></div><div id="fleet-history" class="jobs"><div class="muted">Cargando historial de flotas…</div></div></section></div>
<nav class="nav"><button class="active" data-view="home"><span>⌂</span>Comando</button><button data-view="buildings"><span>▦</span>Edificios</button><button data-view="research"><span>⌘</span>Tecnología</button><button data-view="galaxy"><span>✦</span>Galaxia</button><button data-view="fleet"><span>🚀</span>Flota</button><button data-view="events"><span>📅</span>Eventos</button><button data-view="registry"><span>📜</span>Registro</button></nav>
</section></main>
<script>
const tg=window.Telegram?.WebApp,statusEl=document.getElementById('status'),loginEl=document.getElementById('login');
const authHeaders=()=>({Authorization:'tma '+(tg?.initData||''),'content-type':'application/json'});
const fmt=n=>Number(n||0).toLocaleString('es-AR');
const labels={iron:['Hierro','⛓'],titanium:['Titanio','◆'],uranium:['Uranio','☢'],crystal:['Cristal','◇'],fuel:['Combustible','◉'],food:['Alimentos','✚'],credits:['Créditos','¤'],energy:['Energía','ϟ']};
const buildingMeta={iron_mine:['Mina de hierro','⛏'],titanium_mine:['Mina de titanio','◆'],uranium_mine:['Mina de uranio','☢'],crystal_mine:['Mina de cristal','◇'],fuel_refinery:['Refinería','⚗'],farm:['Granja','♧'],power_plant:['Central energética','ϟ'],warehouse:['Almacén','▤'],barracks:['Cuartel','⚔'],laboratory:['Laboratorio','⌘'],shipyard:['Astillero','🚀']};
const techIcons={metallurgy:'⚒',computing:'⌘',efficient_mining:'⛏',interstellar_propulsion:'🚀',quantum_physics:'✧',imperial_logistics:'▤',planetary_shields:'◈',advanced_colonization:'◎'};
const branchMeta={'Industria':['INDUSTRIA','#63c9f4'],'Ciencia':['CIENCIA','#b49aff'],'Exploración':['EXPLORACIÓN','#70ddeb'],'Economía':['ECONOMÍA','#7ee0a2'],'Defensa':['DEFENSA','#ffbd70'],'Expansión':['EXPANSIÓN','#ff91b9']};
const order=['Industria','Ciencia','Exploración','Economía','Defensa','Expansión'];
let planetId=null,mainPlanetId=null,currentPlayerId=null,ownedWorlds=[],lastPlanet=null,lastResearch=null,selectedTech=null,galaxyData=null,shipData=null,selectedSector=null,selectedSystem=null,selectedPlanet=null,planetDiscoveries=[];
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const remaining=ms=>{const s=Math.max(0,Math.ceil(ms/1000)),h=Math.floor(s/3600),m=Math.floor(s%3600/60),r=s%60;return h?h+' h '+m+' min':m?m+' min '+r+' s':r+' s'};
async function api(url,options={}){const r=await fetch(url,{...options,headers:{...authHeaders(),...(options.headers||{})}});const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||('HTTP '+r.status));return d}
function showView(name){document.querySelectorAll('.view').forEach(v=>v.classList.toggle('active',v.id==='view-'+name));document.querySelectorAll('.nav button').forEach(b=>b.classList.toggle('active',b.dataset.view===name));if(name==='research')renderResearch();if(name==='galaxy'){loadGalaxy();requestAnimationFrame(()=>window.__resizeGalaxy3D?.())}if(name==='fleet')loadFleet();if(name==='registry')loadRegistry();window.scrollTo({top:0,behavior:'smooth'})}
document.querySelectorAll('[data-view]').forEach(b=>b.addEventListener('click',()=>showView(b.dataset.view)));
document.querySelectorAll('[data-go]').forEach(b=>b.addEventListener('click',()=>showView(b.dataset.go)));

const starIcons={amarilla:"☀️",azul:"🔵",roja:"🔴",binaria:"☀️☀️",neutron:"✴️"};
function loadGalaxy(){api("/api/galaxy/movements").then(()=>Promise.all([api("/api/galaxy/sectors"),api("/api/galaxy/ships"),api("/api/galaxy/missions")])).then(([g,s,m])=>{galaxyData=g;shipData=s;planetDiscoveries=m.planetDiscoveries||[];renderGalaxy();renderShipyard()}).catch(e=>{document.getElementById("sector-grid").innerHTML='<div class="empty">'+esc(e.message)+'</div>'})}
async function loadOwnedWorlds(){const root=document.getElementById("owned-worlds");try{const data=await api("/api/players/"+encodeURIComponent(currentPlayerId));ownedWorlds=(data.ownedPlanets||[]).filter(p=>p.ownerId===currentPlayerId||p.mainOwnerId===currentPlayerId||p.id===mainPlanetId);if(!ownedWorlds.some(p=>p.id===mainPlanetId)&&data.mainPlanet)ownedWorlds.unshift(data.mainPlanet);ownedWorlds.sort((a,b)=>a.id===mainPlanetId?-1:b.id===mainPlanetId?1:String(a.name).localeCompare(String(b.name)));document.getElementById("owned-world-count").textContent=ownedWorlds.length+" mundos";root.innerHTML=ownedWorlds.length?ownedWorlds.map(p=>'<button class="world-card '+(p.id===planetId?"active":"")+'" data-world="'+esc(p.id)+'"><span class="world-role">'+(p.id===mainPlanetId?"Capital imperial":"Colonia")+'</span><b>🪐 '+esc(p.name)+'</b><small>'+esc(p.planetType||"Mundo")+' · '+esc(p.size||"")+'</small><small>'+(p.id===planetId?"● Centro de mando abierto":"Abrir centro de mando")+'</small></button>').join(""):'<div class="empty">Todavía no hay mundos bajo tu control.</div>';root.querySelectorAll("[data-world]").forEach(b=>b.addEventListener("click",()=>openOwnedPlanet(b.dataset.world)))}catch(e){root.innerHTML='<div class="empty">'+esc(e.message)+'</div>'}}
async function openOwnedPlanet(id){planetId=id;showView("home");statusEl.textContent="Abriendo centro de mando del planeta…";try{await refresh();statusEl.textContent="Centro de mando actualizado."}catch(e){statusEl.textContent=e.message}}
async function renameCurrentWorld(){
 const current=lastPlanet;if(!current)return;
 const overlay=document.createElement("div");overlay.style.cssText="position:fixed;inset:0;z-index:20;background:#020817dd;display:grid;place-items:center;padding:18px";
 overlay.innerHTML='<form id="rename-world-form" style="width:min(100%,390px);background:#14233c;border:1px solid #45658b;border-radius:16px;padding:18px;box-shadow:0 20px 70px #000b"><h3 style="margin:0 0 8px">✎ Renombrar mundo</h3><p class="muted" style="font-size:12px">Elegí un nombre de 3 a 24 caracteres. No puede repetirse dentro de tu imperio.</p><input id="rename-world-input" maxlength="24" minlength="3" required value="'+esc(current.name)+'" style="width:100%;padding:12px;background:#091426;color:white;border:1px solid #456da0;border-radius:9px;margin:8px 0 14px"><div style="display:flex;gap:8px"><button type="button" class="ghost" id="cancel-rename" style="flex:1">Cancelar</button><button class="action" style="flex:1">Guardar nombre</button></div><p id="rename-world-error" class="muted" style="font-size:11px;margin:10px 0 0"></p></form>';
 document.body.appendChild(overlay);const form=overlay.querySelector("#rename-world-form"),input=overlay.querySelector("#rename-world-input");input.focus();input.select();
 overlay.querySelector("#cancel-rename").onclick=()=>overlay.remove();
 overlay.addEventListener("click",e=>{if(e.target===overlay)overlay.remove()});
 form.addEventListener("submit",async e=>{e.preventDefault();const name=input.value.trim(),error=overlay.querySelector("#rename-world-error"),save=form.querySelector("button:not([type='button'])");if(name.length<3||name.length>24){error.textContent="El nombre debe tener entre 3 y 24 caracteres.";return}save.disabled=true;error.textContent="Guardando…";try{await api("/api/planets/"+encodeURIComponent(planetId)+"/rename",{method:"POST",body:JSON.stringify({name})});overlay.remove();statusEl.textContent="Mundo renombrado correctamente.";await refresh();loadGalaxy()}catch(err){error.textContent=err.message;save.disabled=false}});
}
function renderGalaxy(){
 if(!galaxyData)return;const sectors=galaxyData.sectors||[],catalog=galaxyData.planetCatalog||{};
 if(!selectedSector||!sectors.some(s=>s.id===selectedSector))selectedSector=sectors[0]?.id;
 document.getElementById("sector-grid").innerHTML=sectors.map(s=>'<button class="sector-card '+(s.id===selectedSector?"selected":"")+'" data-sector="'+s.id+'"><b>✦ '+esc(s.name)+'</b><small>Sector '+s.number+' · '+s.systems.length+' sistemas</small></button>').join("");
 document.querySelectorAll("[data-sector]").forEach(b=>b.addEventListener("click",()=>{selectedSector=b.dataset.sector;selectedSystem=null;selectedPlanet=null;renderGalaxy()}));
 const sector=sectors.find(s=>s.id===selectedSector);if(!sector)return;
 document.getElementById("map-sector-title").textContent=sector.name;document.getElementById("map-sector-meta").textContent="Sector "+sector.number+" · "+sector.regionType;
 if(!selectedSystem||!sector.systems.some(s=>s.id===selectedSystem))selectedSystem=sector.systems[0]?.id;
 document.getElementById("system-grid").innerHTML=sector.systems.map(sys=>'<button class="system-card '+(sys.id===selectedSystem?"selected":"")+'" data-system="'+sys.id+'"><span class="system-star">'+(starIcons[sys.starType]||"✦")+'</span><b>'+esc(sys.name)+'</b><small>'+sys.planets.length+' mundos · '+esc(sys.starType)+'</small></button>').join("");
 document.querySelectorAll("[data-system]").forEach(b=>b.addEventListener("click",()=>{selectedSystem=b.dataset.system;selectedPlanet=null;renderGalaxy()}));
 const system=sector.systems.find(s=>s.id===selectedSystem);if(!system)return;
 document.getElementById("map-system-title").textContent="Sistema "+system.name;
 document.getElementById("planet-grid").innerHTML=system.planets.map(p=>{const known=planetDiscoveries.some(x=>x.planetId===p.id)||(p.ownerId||p.mainOwnerId||p.isMainPlanet);const d=known?(catalog[p.planetType]||{name:p.planetType,icon:"🪐"}):{name:"Desconocido",icon:"❔"};return '<button class="planet-card '+((p.ownerId||p.mainOwnerId||p.isMainPlanet)?"owned":"")+'" data-planet="'+p.id+'"><b>'+d.icon+" "+(known?esc(p.name):"Planeta sin explorar")+'</b><small>'+(known?esc(d.name)+" · "+esc(p.size)+" · Órbita "+p.orbit:"Datos desconocidos")+'</small></button>'}).join("");
 document.querySelectorAll("[data-planet]").forEach(b=>b.addEventListener("click",()=>{selectedPlanet=b.dataset.planet;renderGalaxy()}));
 const planet=system.planets.find(p=>p.id===selectedPlanet);if(!planet){document.getElementById("planet-detail").innerHTML="Elegí un planeta para ver su ficha.";return}
 const known=planetDiscoveries.some(x=>x.planetId===planet.id)||(planet.ownerId||planet.mainOwnerId||planet.isMainPlanet);if(!known){document.getElementById("planet-detail").innerHTML='<div class="planet-detail"><h3>❔ Planeta sin explorar</h3><p class="map-note">Las coordenadas están registradas, pero todavía no hay información sobre este mundo. Enviá una exploradora para identificarlo.</p></div>';return}
 const d=catalog[planet.planetType]||{name:planet.planetType,icon:"🪐",habitability:planet.habitability||0,description:"Mundo sin catalogar.",bonuses:{}};
 const bonus=Object.entries(d.bonuses||{}).map(([k,v])=>(labels[k]?.[0]||k)+" +"+Math.round(v*100)+"%").join(" · ")||"Sin bonificación productiva";
 const isOwned=planet.ownerId===currentPlayerId||planet.mainOwnerId===currentPlayerId||planet.isMainPlanet;document.getElementById("planet-detail").innerHTML='<div class="planet-detail"><h3>'+d.icon+" "+esc(planet.name)+'</h3><p class="map-note">'+esc(d.description)+'</p><p class="map-note">Habitabilidad: '+d.habitability+'% · Tamaño: '+esc(planet.size)+' · Órbita '+planet.orbit+'</p><p class="map-bonus">Bonificaciones: '+esc(bonus)+'</p><p class="map-note">'+(isOwned?"Mundo bajo control imperial.":"Mundo sin colonizar.")+'</p>'+(isOwned?'<button class="action" id="open-owned-planet" style="width:100%;margin-top:10px">Abrir centro de mando</button>':"")+'</div>';const openButton=document.getElementById("open-owned-planet");if(openButton)openButton.addEventListener("click",()=>openOwnedPlanet(planet.id));
}
function renderShipyard(){
 if(!shipData)return;const planets=shipData.planets||[],catalog=shipData.catalog||[];
 document.getElementById("shipyard-status").textContent=planets.length?"Elegí un planeta propio con astillero del nivel requerido.":"Todavía no tenés planetas propios disponibles.";
 document.getElementById("ship-grid").innerHTML=catalog.map(s=>'<article class="ship-card"><div>'+s.icon+'</div><h4>'+esc(s.name)+'</h4><span class="muted">'+esc(s.role)+' · Astillero '+s.shipyard+'</span><p>'+esc(s.description)+'</p><div class="ship-stats"><span>⚡ '+s.speed+'</span><span>📦 '+s.cargo+'</span><span>⚔ '+s.attack+'</span><span>🛡 '+s.defense+'</span></div><small class="map-note">Costo: '+Object.entries(s.cost).map(([k,v])=>(labels[k]?.[0]||k)+" "+fmt(v)).join(" · ")+'</small><select id="ship-planet-'+s.id+'">'+planets.map(p=>'<option value="'+p.id+'">'+esc(p.name)+'</option>').join("")+'</select><input id="ship-count-'+s.id+'" type="number" min="1" max="100" value="1"><button class="action" style="width:100%" data-build-ship="'+s.id+'" '+(!planets.length?"disabled":"")+'>Construir flota</button></article>').join("");
 document.querySelectorAll("[data-build-ship]").forEach(b=>b.addEventListener("click",async()=>{const id=b.dataset.buildShip,planet=document.getElementById("ship-planet-"+id).value,count=Number(document.getElementById("ship-count-"+id).value);b.disabled=true;try{await api("/api/galaxy/ships/build",{method:"POST",body:JSON.stringify({planetId:planet,shipType:id,quantity:count})});await loadGalaxy();document.getElementById("shipyard-status").textContent="Naves construidas y añadidas a tu flota."}catch(e){document.getElementById("shipyard-status").textContent=e.message}finally{b.disabled=false}}));
 document.getElementById("fleet-list").innerHTML=(shipData.ships||[]).length?shipData.ships.map(s=>'<div class="job-card"><b>'+esc(catalog.find(c=>c.id===s.shipType)?.name||s.shipType)+'</b> · '+s.quantity+' unidades <small> · '+esc(s.planet.name)+'</small></div>').join(""):"Todavía no hay naves en tu flota.";
}


async function loadFleet(){
 try{
  const [ships,missions,movements,contacts,battles]=await Promise.all([api("/api/galaxy/ships"),api("/api/galaxy/missions"),api("/api/galaxy/movements"),api("/api/galaxy/contacts"),api("/api/galaxy/battles")]);
  const galaxy=await api("/api/galaxy/sectors");
  shipData=ships;galaxyData=galaxy;planetDiscoveries=missions.planetDiscoveries||[];renderGalaxy();renderShipyard();renderFleetMissions({...missions,movements:movements.movements});renderFleetContacts(contacts.contacts||[]);renderBattleReports(battles.battles||[]);renderExplorationControls();renderMovementControls(missions);await loadHyperlanes();
 }catch(e){document.getElementById("shipyard-status").textContent=e.message;document.getElementById("fleet-missions").textContent="No se pudieron cargar las misiones."}
}

async function loadHyperlanes(){
 const status=document.getElementById("hyperlane-status"),list=document.getElementById("hyperlane-list");
 try{
  const data=await api("/api/galaxy/routes"),from=document.getElementById("route-from"),to=document.getElementById("route-to");
  const options=(data.ownedSystems||[]).map(s=>'<option value="'+esc(s.id)+'">'+esc(s.name)+' · '+esc(s.sectorName)+'</option>').join("");
  const targets=(data.discoveredSystems||[]).map(s=>'<option value="'+esc(s.id)+'">'+esc(s.name)+' · '+esc(s.sectorName)+'</option>').join("");
  const oldFrom=from.value,oldTo=to.value;from.innerHTML=options||'<option value="">Sin sistemas propios</option>';to.innerHTML=targets||'<option value="">Sin sistemas descubiertos</option>';
  if((data.ownedSystems||[]).some(s=>s.id===oldFrom))from.value=oldFrom;if((data.discoveredSystems||[]).some(s=>s.id===oldTo))to.value=oldTo;
  const routeCards=(data.routes||[]).map(r=>'<article class="job-card"><b>🌀 '+esc(r.fromSystem.name)+' ↔ '+esc(r.toSystem.name)+'</b><small> Distancia original: '+Number(r.distance).toFixed(1)+' · Atajo imperial activo</small></article>');
 const pathCards=(data.networkPaths||[]).map(p=>'<article class="job-card"><b>🧭 '+esc(p.fromName)+' → '+esc(p.toName)+'</b><small>Trayecto: '+p.systems.map(esc).join(' → ')+'</small><small>Distancia hiperespacial: '+Number(p.distance).toFixed(2)+' · '+p.segments+' tramo(s)</small></article>');
 const planetCards=(data.discoveredPlanets||[]).map(p=>'<article class="job-card"><b>🪐 '+esc(p.name)+'</b><small>'+esc(p.sectorName)+' · Sistema '+esc(p.systemName)+' · '+esc(p.planetType||"Mundo")+(p.orbit?' · Órbita '+esc(p.orbit):"")+(p.habitability!=null?' · Habitabilidad '+p.habitability+'%':"")+'</small></article>');
 const planetSection=planetCards.length?'<h3 style="margin:14px 0 8px">Planetas explorados</h3>'+planetCards.join(""):"";
 list.innerHTML=routeCards.concat(pathCards).join("")+planetSection||'<div class="empty">Todavía no estableciste rutas hiperespaciales. Al conectar sistemas aparecerán aquí los trayectos encadenados disponibles.</div>';
  status.textContent=(data.ownedSystems||[]).length+' sistemas con mundos propios · '+(data.discoveredSystems||[]).length+' sistemas descubiertos.';
  document.getElementById("build-hyperlane").disabled=!(data.ownedSystems||[]).length||!(data.discoveredSystems||[]).length;document.getElementById("preview-hyperlane").disabled=!(data.ownedSystems||[]).length||!(data.discoveredSystems||[]).length;document.getElementById("hyperlane-preview").textContent="Elegí origen y destino y calculá el trayecto. Esta consulta no consume recursos ni modifica tu imperio.";
 }catch(e){status.textContent=e.message}
}
document.getElementById("preview-hyperlane")?.addEventListener("click",async()=>{
 const button=document.getElementById("preview-hyperlane"),output=document.getElementById("hyperlane-preview");
 const fromSystemId=document.getElementById("route-from").value,toSystemId=document.getElementById("route-to").value;
 if(!fromSystemId||!toSystemId){output.textContent="Seleccioná un sistema de origen y uno de destino.";return;}
 button.disabled=true;output.textContent="Calculando la mejor ruta disponible…";
 try{
  const result=await api("/api/galaxy/routes/preview",{method:"POST",body:JSON.stringify({fromSystemId,toSystemId})});
  const routes=result.alternatives||[result];
  const escapeHtml=value=>String(value).replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
  output.innerHTML=routes.map((route,index)=>{
   const path=route.systems.map((system,position)=>'<span class="route-stop">'+escapeHtml(system.name)+'<small>'+escapeHtml(system.sectorName)+'</small></span>').join('<span class="route-arrow">→</span>');
   const legs=route.legDistances.map((distance,leg)=>'<div class="route-leg"><span>Tramo '+(leg+1)+'</span><b>'+distance.toFixed(2)+'</b></div>').join('');
   return '<article class="route-preview-card '+(index===0?'recommended':'')+'"><header><b>'+(index===0?'★ Ruta recomendada':'Ruta alternativa '+(index+1))+'</b><strong>'+route.distance.toFixed(2)+'</strong></header><div class="route-path">'+path+'</div><div class="route-meta">'+route.segments+' tramo(s) · '+(route.usesHyperlane?'Usa atajos hiperespaciales':'Trayecto directo')+'</div><div class="route-legs">'+legs+'</div></article>';
  }).join('')+'<div class="route-preview-foot">Vista previa solamente: no se gastaron recursos ni se modificaron datos.</div>';
 }catch(e){output.textContent=e.message}
 finally{button.disabled=false}
});
document.getElementById("build-hyperlane")?.addEventListener("click",async()=>{
 const button=document.getElementById("build-hyperlane"),status=document.getElementById("hyperlane-status");
 button.disabled=true;status.textContent="Estableciendo ruta…";
 try{const result=await api("/api/galaxy/routes",{method:"POST",body:JSON.stringify({fromSystemId:document.getElementById("route-from").value,toSystemId:document.getElementById("route-to").value})});status.textContent="Ruta establecida: "+result.route.fromSystem.name+" ↔ "+result.route.toSystem.name+". Se descontaron los recursos indicados.";await loadHyperlanes();await loadFleet()}
 catch(e){status.textContent=e.message;button.disabled=false}
});

function renderBattleReports(battles){
 const root=document.getElementById("fleet-battles");if(!root)return;
 const shipNames={fighter:"Cazas",corvette:"Corbetas",frigate:"Fragatas",cruiser:"Cruceros",explorer:"Exploradoras",transport:"Transportes",colonizer:"Colonizadoras"};
 root.innerHTML=battles.length?battles.map(b=>{
  const own=b.isAttacker?"Tu flota":"Flota defensora",opponent=b.isPirateRaid?"Corsarios del Vacío":(b.opponentName||"Comandante rival");
  const outcome=b.isPirateRaid?(b.outcome==="pirate_victory"?"Incursión pirata: saqueo exitoso":"Incursión pirata rechazada"):(b.outcome==="attacker_victory"?(b.isAttacker?"Victoria":"Derrota"):(b.isAttacker?"Intercepción rechazada":"Defensa exitosa"));
  const ownLosses=Object.entries(b.isAttacker?b.attackerLosses:b.defenderLosses).map(([type,q])=>(shipNames[type]||type)+" × "+q).join(", ")||"Sin bajas";
  const enemyLosses=Object.entries(b.isAttacker?b.defenderLosses:b.attackerLosses).map(([type,q])=>(shipNames[type]||type)+" × "+q).join(", ")||"Sin bajas";
  const loot=b.isPirateRaid&&!b.isAttacker&&b.loot?Object.entries(b.loot).filter(([,q])=>Number(q)>0).map(([key,q])=>(labels[key]?.[0]||key)+" −"+fmt(q)).join(" · "):"";
  const survivors=b.isPirateRaid&&!b.isAttacker&&b.attackerSurvivors?Object.entries(b.attackerSurvivors).filter(([,q])=>Number(q)>0).map(([type,q])=>(shipNames[type]||type)+" × "+q).join(", "):"";
  return '<article class="job-card"><b>⚔️ '+esc(outcome)+'</b><small>'+esc(own)+' · Atacante: '+esc(opponent)+' · Planeta: '+esc(b.targetPlanetName||"Mundo")+'</small><small>Potencia propia: '+(b.isAttacker?b.attackPower:b.defensePower)+' · Potencia rival: '+(b.isAttacker?b.defensePower:b.attackPower)+'</small><small>Bajas propias: '+esc(ownLosses)+'</small><small>Bajas enemigas: '+esc(enemyLosses)+'</small>'+(b.isPirateRaid&&!b.isAttacker?'<small>Recursos saqueados: '+esc(loot||"Ninguno")+'</small><small>Supervivientes piratas en retirada: '+esc(survivors||"Ninguna nave")+'</small>':'')+'<small class="muted">'+new Date(b.createdAt).toLocaleString("es-AR")+'</small></article>';
 }).join(""):'<div class="empty">Todavía no hay combates registrados.</div>';
}
function renderFleetContacts(contacts){
 const root=document.getElementById("fleet-contacts");if(!root)return;
 const contactSelect=document.getElementById("intercept-contact"),originSelect=document.getElementById("intercept-origin"),preview=document.getElementById("intercept-preview");
 const previous=contactSelect.value,previousOrigin=originSelect.value;
 root.innerHTML=contacts.length?contacts.map(contact=>'<article class="job-card"><div style="display:flex;justify-content:space-between;gap:10px"><b>⚠️ Flota hostil detectada</b><small>'+new Date(contact.arrivesAt).toLocaleString('es-AR',{dateStyle:'medium',timeStyle:'short'})+'</small></div><small>Comandante: '+esc(contact.commanderName)+' · Destino: '+esc(contact.targetPlanet?.name||'Mundo registrado')+'</small><small class="muted">Señal detectada en un mundo cartografiado. La composición de la flota hostil permanece oculta.</small></article>').join(''):'<div class="empty">No hay convoyes enemigos detectados en mundos que conozcas.</div>';
 contactSelect.innerHTML='<option value="">Seleccioná un convoy detectado</option>'+contacts.map(x=>'<option value="'+x.id+'">'+esc(x.commanderName)+' · '+esc(x.targetPlanet?.name||'Destino desconocido')+'</option>').join('');
 if(contacts.some(x=>x.id===previous))contactSelect.value=previous;
 const planets=shipData?.planets||[];
 originSelect.innerHTML=planets.map(p=>'<option value="'+p.id+'">'+esc(p.name)+'</option>').join('');
 if(planets.some(p=>p.id===previousOrigin))originSelect.value=previousOrigin;
 const button=document.getElementById("preview-interception"),launch=document.getElementById("launch-interception");
 button.disabled=!contacts.length||!planets.length;launch.disabled=true;
 let previewValid=false;
 const fleetNow=()=>({fighter:Number(document.getElementById("intercept-fighter").value),corvette:Number(document.getElementById("intercept-corvette").value),frigate:Number(document.getElementById("intercept-frigate").value),cruiser:Number(document.getElementById("intercept-cruiser").value)});
 [contactSelect,originSelect,...["fighter","corvette","frigate","cruiser"].map(t=>document.getElementById("intercept-"+t))].forEach(el=>el.addEventListener("change",()=>{previewValid=false;launch.disabled=true}));
 button.onclick=async()=>{
  button.disabled=true;launch.disabled=true;previewValid=false;preview.textContent="Calculando distancia, velocidad y combustible de ida y regreso…";
  try{
   const result=await api("/api/galaxy/interceptions/preview",{method:"POST",body:JSON.stringify({contactMovementId:contactSelect.value,originPlanetId:originSelect.value,fleet:fleetNow()})});
   preview.textContent=(result.canReach?"✓ Intercepción dentro del plazo. ":"✕ No llega a tiempo. ")+"Distancia: "+result.distance.toFixed(1)+" ua · Tiempo propio: "+remaining(result.travelSeconds*1000)+" · Tiempo restante del convoy: "+remaining(result.remainingSeconds*1000)+" · Combustible ida y regreso: "+fmt(result.fuelRequired)+".";
   previewValid=!!result.canReach;launch.disabled=!previewValid;
  }catch(e){preview.textContent=e.message}
  finally{button.disabled=false}
 };
 launch.onclick=async()=>{
  if(!previewValid)return;
  launch.disabled=true;preview.textContent="Despachando escuadrón de intercepción…";
  try{
   const result=await api("/api/galaxy/interceptions/launch",{method:"POST",body:JSON.stringify({contactMovementId:contactSelect.value,originPlanetId:originSelect.value,fleet:fleetNow()})});
   preview.textContent="Intercepción despachada. Llegada estimada: "+new Date(result.arrivesAt).toLocaleString("es-AR")+". Se reservó combustible para ida y regreso.";
   previewValid=false;await loadFleet();
  }catch(e){preview.textContent=e.message;launch.disabled=false}
 };
}
function renderExplorationControls(){
  const origins=shipData?.planets||[],sectors=galaxyData?.sectors||[];
  const origin=document.getElementById("explore-origin"),systemSelect=document.getElementById("explore-system"),target=document.getElementById("explore-target");
  const scouts=(shipData?.ships||[]).filter(x=>x.shipType==="scout");
  const previousOrigin=origin.value;
  origin.innerHTML=origins.map(p=>'<option value="'+p.id+'">'+esc(p.name)+'</option>').join("");
  if(origins.some(p=>p.id===previousOrigin))origin.value=previousOrigin;
  const originPlanet=origins.find(p=>p.id===origin.value),originSystemId=originPlanet?.systemId||null;
  const availableSystems=[];
  sectors.forEach(sector=>(sector.systems||[]).forEach(system=>{
    const available=(system.planets||[]).filter(p=>!p.ownerId&&!p.mainOwnerId&&!p.isMainPlanet);
    if(available.length&&system.id!==originSystemId)availableSystems.push({sector,system,planets:available});
  }));
  const previousSystem=systemSelect.value;
  systemSelect.innerHTML='<option value="">Seleccioná un sistema</option>'+availableSystems.map(({sector,system,planets})=>'<option value="'+system.id+'">'+esc(sector.name)+' · Sistema '+sector.number+'-'+system.number+' ('+planets.length+' mundos disponibles)</option>').join("");
  if(availableSystems.some(x=>x.system.id===previousSystem))systemSelect.value=previousSystem;
  const renderTargetOptions=()=>{
    const selected=availableSystems.find(x=>x.system.id===systemSelect.value);
    if(!selected){target.innerHTML='<option value="">Primero seleccioná un sistema</option>';target.disabled=true;return}
    const catalog=galaxyData?.planetCatalog||{};
    target.innerHTML='<option value="">Seleccioná un planeta</option>'+selected.planets.map(p=>{
      const discovered=planetDiscoveries.some(d=>d.planetId===p.id);
      const meta=discovered?(catalog[p.planetType]||{}):{};
      const details=discovered?' · '+esc(p.name)+' · '+esc(meta.name||p.planetType)+' · '+esc(p.size)+' · '+(meta.habitability??p.habitability??0)+'% hab.':' · Mundo sin identificar';
      return '<option value="'+p.id+'">Órbita '+p.orbit+details+'</option>';
    }).join("");
    target.disabled=false;
  };
  systemSelect.onchange=renderTargetOptions;
  origin.onchange=renderExplorationControls;
  renderTargetOptions();
  const launch=document.getElementById("launch-exploration");
  launch.disabled=!origins.length||!scouts.length||!availableSystems.length;
  document.getElementById("explore-status").textContent=!origins.length?"No tenés planetas propios para organizar expediciones.":!scouts.length?"Necesitás construir naves exploradoras en el astillero.":!availableSystems.length?"No quedan planetas sin colonizar para explorar.":"Exploradoras disponibles: "+scouts.reduce((n,x)=>n+x.quantity,0)+".";
  launch.onclick=async()=>{
   const planetId=origin.value,targetPlanetId=target.value,quantity=Number(document.getElementById("explore-count").value);
   if(!systemSelect.value||!targetPlanetId){document.getElementById("explore-status").textContent="Seleccioná primero un sistema y después un planeta.";return}
   launch.disabled=true;
   try{const result=await api("/api/galaxy/explore",{method:"POST",body:JSON.stringify({planetId,targetPlanetId,quantity})});document.getElementById("explore-status").textContent="Expedición iniciada. Llegada estimada: "+new Date(result.arrivesAt).toLocaleString("es-AR");await loadFleet()}
   catch(e){document.getElementById("explore-status").textContent=e.message;launch.disabled=false}
  };
 }
function renderMovementControls(missionData){
 const planets=shipData?.planets||[],systems=(galaxyData?.sectors||[]).flatMap(s=>s.systems||[]);
 const origin=document.getElementById("move-origin"),target=document.getElementById("move-target"),type=document.getElementById("move-type");
 origin.innerHTML=planets.map(p=>'<option value="'+p.id+'">'+esc(p.name)+'</option>').join("");
 target.innerHTML=planets.map(p=>'<option value="'+p.id+'">'+esc(p.name)+'</option>').join("");
 type.innerHTML=(shipData?.catalog||[]).map(s=>'<option value="'+s.id+'">'+esc(s.name)+'</option>').join("");
 document.getElementById("launch-movement").onclick=async()=>{const button=document.getElementById("launch-movement");button.disabled=true;try{const result=await api("/api/galaxy/move",{method:"POST",body:JSON.stringify({originPlanetId:origin.value,targetPlanetId:target.value,shipType:type.value,quantity:Number(document.getElementById("move-count").value)})});document.getElementById("move-status").textContent="Flota en camino. Llegada: "+new Date(result.arrivesAt).toLocaleString("es-AR");await loadFleet()}catch(e){document.getElementById("move-status").textContent=e.message}finally{button.disabled=false}};
 const discoveredPlanets=new Set(planetDiscoveries.map(x=>x.planetId));
 const planetsInMap=systems.flatMap(s=>s.planets.map(p=>({...p,systemName:s.name,sectorName:s.sector?.name,systemId:s.id})));
 const colonyTargets=planetsInMap.filter(p=>!p.ownerId&&!p.mainOwnerId&&!p.isMainPlanet&&p.habitability>0&&discoveredPlanets.has(p.id));
 const co=document.getElementById("colony-origin"),ct=document.getElementById("colony-target");
 co.innerHTML=planets.map(p=>'<option value="'+p.id+'">'+esc(p.name)+'</option>').join("");
 ct.innerHTML=colonyTargets.map(p=>'<option value="'+p.id+'">'+esc(p.name)+' · '+esc(p.systemName)+' · Habitabilidad '+p.habitability+'%</option>').join("");
 document.getElementById("colony-status").textContent=colonyTargets.length?"Mundos aptos descubiertos: "+colonyTargets.length+". Las escoltas regresan al origen; la colonizadora funda la colonia.":"No hay mundos aptos disponibles. Explorá sistemas nuevos primero.";
 const launch=document.getElementById("launch-colonization");launch.disabled=!colonyTargets.length;
 launch.onclick=async()=>{launch.disabled=true;try{const result=await api("/api/galaxy/colonize",{method:"POST",body:JSON.stringify({originPlanetId:co.value,targetPlanetId:ct.value,colonizers:Number(document.getElementById("colony-count").value),escorts:{fighter:Number(document.getElementById("colony-fighters").value),corvette:Number(document.getElementById("colony-corvettes").value),frigate:Number(document.getElementById("colony-frigates").value),cruiser:Number(document.getElementById("colony-cruisers").value)}})});document.getElementById("colony-status").textContent="Convoy enviado. Llegada estimada: "+new Date(result.arrivesAt).toLocaleString("es-AR");await loadFleet()}catch(e){document.getElementById("colony-status").textContent=e.message;launch.disabled=false}};
}

function renderFleetMissions(data){
 const missions=(data?.missions||[]).filter(m=>m.status==='outbound'||m.status==='returning'),movements=data?.movements||[];planetDiscoveries=data?.planetDiscoveries||planetDiscoveries;
 document.getElementById("fleet-missions").innerHTML=missions.length?missions.map(m=>{
  const state=m.status==="outbound"?"En ruta al objetivo":m.status==="returning"?"Regresando a la base":m.status==="completed"?"Expedición completada":"Cancelada";
  const when=m.status==="outbound"?m.arrivesAt:m.status==="returning"?m.returnsAt:null;
  return '<article class="job-card"><b>'+esc(m.targetPlanet?.name||m.targetSystem?.name||"Planeta")+'</b> · '+esc(state)+'<small> · '+m.quantity+' exploradoras · '+Math.round(m.distance)+' unidades de distancia'+(when?' · '+(m.status==="outbound"?"Llegada ":"Regreso ")+new Date(when).toLocaleString("es-AR"):"")+'</small></article>'
 }).join(""):"No hay expediciones de exploración activas.";
 const movementHtml=movements.map(m=>{const label=m.missionType==="colonize"?"Colonización":m.missionType==="intercept"?"Intercepción":m.missionType==="return"?"Regreso de flota":"Traslado de flota";const state=m.missionType==="intercept"?"En camino a interceptar":m.status==="outbound"?"En tránsito":m.status==="completed"?(m.missionType==="colonize"?"Colonia fundada":"Traslado completado"):"Convoy rechazado";const ships=Object.entries(m.fleet||{}).filter(([type])=>!type.startsWith("_")).map(([type,q])=>type+" × "+q).join(", ");return '<article class="job-card" data-movement-state data-movement-status="'+esc(m.status)+'" data-movement-arrives="'+esc(m.arrivesAt||"")+'"><b>'+esc(label)+"</b> · <span data-movement-state-label>"+esc(state)+"</span>"+'<small> · '+esc(m.originPlanet?.name||"Origen")+" → "+esc(m.targetPlanet?.name||"Destino")+" · "+esc(ships)+" · "+Math.round(m.distance)+" ua"+(m.routeSystemNames?.length>1?" · Ruta: "+m.routeSystemNames.map(esc).join(" → "):"")+"</small><small data-route-progress data-departed='"+esc(m.departedAt||"")+"' data-arrives='"+esc(m.arrivesAt||"")+"' data-leg-distances='"+esc(JSON.stringify(m.routeLegDistances||[]))+"' data-route-names='"+esc(JSON.stringify(m.routeSystemNames||[]))+"'></small></article>";}).join("");
 document.getElementById("fleet-missions").innerHTML+=movementHtml;
}

function renderResources(p){const r=p.resources,cap=Number(p.storage?.standardCapacity||0);document.getElementById('resource-cap').textContent='Capacidad: '+fmt(cap);document.getElementById('resources').innerHTML=Object.entries(labels).map(([k,v])=>'<article class="resource"><div class="resource-top"><span class="resource-icon">'+v[1]+'</span>'+v[0]+'</div><strong>'+fmt(r[k])+'</strong><small>'+(k==='energy'?'Reserva energética':(k==='credits'?'Tesorería imperial':'Existencias'))+'</small></article>').join('')}
function renderBuildings(p,catalog){const levels=Object.fromEntries(p.buildings.map(b=>[b.type,b.level])),activeJobs=(p.constructionJobs||[]).filter(j=>j.status==='building');const html=catalog.map(b=>{const m=buildingMeta[b.type]||[b.type,'▦'],lv=levels[b.type]||0,job=activeJobs.find(j=>j.buildingType===b.type);const action=job?'<span class="build-state">🏗 Construyendo nivel '+job.targetLevel+'</span><span class="build-progress"><i data-build-progress></i></span><small data-build-time>Calculando…</small>':(lv?'Mejorar':'Construir');return '<article class="building"><div class="building-head"><span class="building-icon">'+m[1]+'</span><b>'+m[0]+'</b></div><small>Nivel '+lv+'</small><div class="mini-bar"><i style="width:'+Math.min(100,lv*5)+'%"></i></div><button class="ghost build-action" style="width:100%;margin-top:9px" data-build="'+esc(b.type)+'" '+(job?'disabled data-build-start="'+Date.parse(job.startedAt)+'" data-build-end="'+Date.parse(job.completesAt)+'"':'')+'>'+action+'</button></article>'}).join('');document.getElementById('buildings').innerHTML=html;document.getElementById('buildings-full').innerHTML=html;document.querySelectorAll('[data-build]:not(:disabled)').forEach(btn=>btn.addEventListener('click',async()=>{btn.disabled=true;btn.textContent='Iniciando…';try{await api('/api/planets/'+encodeURIComponent(planetId)+'/buildings',{method:'POST',body:JSON.stringify({buildingType:btn.dataset.build})});await refresh()}catch(e){statusEl.textContent=e.message;btn.disabled=false;btn.textContent='Reintentar'}}));tickJobs()}
function jobMarkup(j){const m=buildingMeta[j.buildingType]||[j.buildingType,'▦'];if(j.status==='completed')return '<article class="job-card"><b>'+m[0]+' · Nivel '+j.targetLevel+'</b><br><small>Completado</small></article>';const start=Date.parse(j.startedAt),end=Date.parse(j.completesAt);return '<article class="job-card" data-job-start="'+start+'" data-job-end="'+end+'"><b>'+m[0]+' · Nivel '+j.targetLevel+'</b><div class="progress"><i></i></div><small data-job-time>Calculando…</small></article>'}
function renderJobs(p){const jobs=p.constructionJobs||[],queue=jobs.filter(j=>j.status==='building'),queueHtml=queue.length?queue.map(jobMarkup).join(''):'<div class="empty">No hay construcciones en curso.</div>',historyHtml=jobs.length?jobs.map(jobMarkup).join(''):'<div class="empty">Todavía no hay actividad registrada.</div>';['jobs','jobs-full'].forEach(id=>document.getElementById(id).innerHTML=queueHtml);const activityRoot=document.getElementById('activity-jobs');if(activityRoot)activityRoot.innerHTML=historyHtml;tickJobs()}
function tickJobs(){const now=Date.now();document.querySelectorAll('[data-movement-state]').forEach(el=>{const end=Date.parse(el.dataset.movementArrives||'');const label=el.querySelector('[data-movement-state-label]');if(label&&el.dataset.movementStatus==='outbound'&&Number.isFinite(end)&&now>=end)label.textContent='Llegada en proceso'});document.querySelectorAll('[data-route-progress]').forEach(el=>{try{const start=Date.parse(el.dataset.departed),end=Date.parse(el.dataset.arrives),legs=JSON.parse(el.dataset.legDistances||"[]"),names=JSON.parse(el.dataset.routeNames||"[]");if(!legs.length||names.length<2||!Number.isFinite(start)||!Number.isFinite(end)){el.textContent="Ruta registrada · esperando datos de etapas";return}const total=legs.reduce((a,b)=>a+Number(b||0),0),ratio=Math.max(0,Math.min(1,(now-start)/Math.max(1,end-start)));if(ratio>=1){el.textContent="Llegada en proceso · destino "+names[names.length-1];return}let traveledDistance=total*ratio,index=0;while(index<legs.length-1&&traveledDistance>=Number(legs[index]||0)){traveledDistance-=Number(legs[index]||0);index++}const leg=Number(legs[index]||0),pct=leg>0?Math.round(traveledDistance/leg*100):0;el.textContent="Etapa "+(index+1)+"/"+legs.length+" · "+names[index]+" → "+names[index+1]+" · "+pct+"% · Restante: "+remaining(end-now)+" · Llegada: "+new Date(end).toLocaleString("es-AR",{dateStyle:"short",timeStyle:"short"});}catch{el.textContent="Ruta registrada"}});document.querySelectorAll('[data-job-start]').forEach(el=>{const s=Number(el.dataset.jobStart),e=Number(el.dataset.jobEnd),pct=Math.max(0,Math.min(100,(now-s)/Math.max(1,e-s)*100));el.querySelector('.progress i').style.width=pct+'%';el.querySelector('[data-job-time]').textContent=now>=e?'Finalizando…':remaining(e-now)+' restantes'});document.querySelectorAll('[data-build-start]').forEach(el=>{const s=Number(el.dataset.buildStart),e=Number(el.dataset.buildEnd),pct=Math.max(0,Math.min(100,(now-s)/Math.max(1,e-s)*100)),bar=el.querySelector('[data-build-progress]'),time=el.querySelector('[data-build-time]');if(bar)bar.style.width=pct+'%';if(time)time.textContent=now>=e?'Finalizando…':remaining(e-now)+' restantes'})}
function renderResearch(){if(!lastResearch)return;const data=lastResearch,techs=data.technologies,active=data.activeJob,names=Object.fromEntries(techs.map(t=>[t.id,t.name]));document.getElementById('research-lab').textContent='Laboratorio nivel '+data.labLevel;document.getElementById('active-research').innerHTML=active?'<b>🧪 Investigando: '+esc(names[active.technologyId]||active.technologyId)+'</b><div class="progress"><i id="research-progress"></i></div><small id="research-time" class="muted"></small>':'No hay investigaciones activas.';
 if(active){const s=Date.parse(active.startedAt),e=Date.parse(active.completesAt),pct=Math.max(0,Math.min(100,(Date.now()-s)/Math.max(1,e-s)*100));document.getElementById('research-progress').style.width=pct+'%';document.getElementById('research-time').textContent=Date.now()>=e?'Finalizando…':remaining(e-Date.now())+' restantes'}
 const groups=order.map(branch=>{const list=techs.filter(t=>t.branch===branch);if(!list.length)return '';const meta=branchMeta[branch];return '<section class="branch"><div class="branch-title" style="color:'+meta[1]+'">✦ '+meta[0]+'</div><div class="branch-nodes">'+list.map(t=>{const state=t.level>=t.maxLevel?'done':active?.technologyId===t.id?'researching':t.canStart?'available':'locked';const stateLabel=state==='done'?'COMPLETADA':state==='researching'?'EN INVESTIGACIÓN':state==='available'?'DISPONIBLE':'BLOQUEADA';return '<button class="tech-node '+(state==='locked'?'locked':'')+' '+(state==='done'?'done':'')+' '+(state==='researching'?'researching':'')+' '+(selectedTech===t.id?'selected':'')+'" data-tech="'+t.id+'"><span class="node-icon">'+(techIcons[t.id]||'✧')+'</span><span class="node-name">'+esc(t.name)+'</span><span class="node-level">Nivel '+t.level+'/'+t.maxLevel+'</span><span class="node-state">'+stateLabel+'</span></button>'}).join('')+'</div></section>'}).join('');document.getElementById('tree-nodes').innerHTML=groups;
 document.querySelectorAll('[data-tech]').forEach(b=>b.addEventListener('click',()=>{selectedTech=b.dataset.tech;renderResearch();renderTechDetail(techs.find(t=>t.id===selectedTech),names)}));
 const current=techs.find(t=>t.id===selectedTech)||techs.find(t=>t.canStart)||techs[0];if(current){selectedTech=current.id;renderTechDetail(current,names)}
 compactTechBranches();
}
function renderTechDetail(t,names){if(!t)return;const prereq=t.prerequisites.length?t.prerequisites.map(r=>(names[r.technologyId]||r.technologyId)+' nivel '+r.level).join(' · '):'Sin requisitos previos';const c=t.nextCost;const costs=[['Hierro',c.iron],['Titanio',c.titanium],['Cristal',c.crystal],['Uranio',c.uranium]].map(x=>'<div class="cost">'+x[0]+'<b>'+fmt(x[1])+'</b></div>').join('');const active=lastResearch.activeJob,ownActive=active?.technologyId===t.id;const action=t.level>=t.maxLevel?'<button class="action" disabled style="width:100%">Nivel máximo alcanzado</button>':ownActive?'<button class="action" disabled style="width:100%">Investigación en curso</button>':t.canStart?'<button class="action" id="start-research" style="width:100%">Iniciar investigación</button>':'<button class="action" disabled style="width:100%">'+esc(t.reason||'Requisitos pendientes')+'</button>';document.getElementById('tech-detail').innerHTML='<div class="detail-icon">'+(techIcons[t.id]||'✧')+'</div><div class="eyebrow">'+esc(t.branch)+'</div><h3>'+esc(t.name)+'</h3><p>'+esc(t.description)+'</p><div class="detail-row"><span>Progreso</span><b>Nivel '+t.level+' / '+t.maxLevel+'</b></div><div class="progress"><i style="width:'+(t.level/t.maxLevel*100)+'%"></i></div><div class="detail-row"><span>Laboratorio requerido</span><b>Nivel '+t.labLevel+'</b></div><div class="detail-row"><span>Requisitos previos</span><b>'+esc(prereq)+'</b></div><div class="detail-row"><span>Tiempo estimado</span><b>'+Math.ceil(t.nextDurationSeconds/60)+' min</b></div><div class="eyebrow" style="margin-top:13px">Costo del siguiente nivel</div><div class="costs">'+costs+'</div>'+action;
 const start=document.getElementById('start-research');if(start)start.addEventListener('click',async()=>{start.disabled=true;start.textContent='Iniciando…';try{await api('/api/research',{method:'POST',body:JSON.stringify({technologyId:t.id,planetId})});await refresh()}catch(e){statusEl.textContent=e.message;start.disabled=false;start.textContent='Iniciar investigación'}})}
function renderSeason(data){
 const root=document.getElementById('season-overview'),eventsRoot=document.getElementById('season-events');if(!root||!data)return;
 const season=data.season,events=data.events||[],leaders=data.leaderboard||[];
 const date=d=>new Date(d).toLocaleDateString('es-AR',{day:'2-digit',month:'short'});
 root.innerHTML='<div class="season-top"><div><div class="eyebrow">Temporada '+season.number+'</div><h3 style="font-size:19px;margin:4px 0">'+esc(season.name)+'</h3><small class="muted">'+date(season.startsAt)+' — '+date(season.endsAt)+'</small></div><div class="season-stats"><div class="season-stat">Tu posición<b>#'+fmt(data.myStanding.rank)+'</b></div><div class="season-stat">Puntos de temporada<b>'+fmt(data.myStanding.score)+'</b></div><div class="season-stat">Días restantes<b>'+fmt(season.daysRemaining)+'</b></div></div></div><div class="section-head"><h3>Clasificación imperial</h3><span>Top 20 · temporada actual</span></div>'+(leaders.length?leaders.map(x=>'<div class="rank-row '+(x.playerId===data.playerId?'mine':'')+'"><span><b>#'+x.rank+'</b> · '+esc(x.commanderName)+'</span><b>'+fmt(x.score)+' pts</b></div>').join(''):'<div class="empty">Todavía no hay comandantes clasificados.</div>');
 const statusLabel={scheduled:'Próximo',active:'En curso',completed:'Finalizado'};
 const upcoming=events.filter(e=>e.status!=='completed');
 eventsRoot.innerHTML=upcoming.length?upcoming.map(e=>'<article class="event-row"><span class="event-state">'+(statusLabel[e.status]||'Próximo')+' · '+date(e.startsAt)+(e.endsAt?' — '+date(e.endsAt):'')+'</span><br><b>'+esc(e.title)+'</b><small>'+esc(e.description)+'</small></article>').join(''):'<div class="empty">No hay eventos próximos ni activos por ahora.</div>';
}
async function loadRegistry(){
 const root=document.getElementById('registry-list'),fleetRoot=document.getElementById('fleet-history');if(!root)return;root.innerHTML='<div class="muted">Consultando acontecimientos pasados…</div>';if(fleetRoot)fleetRoot.innerHTML='<div class="muted">Consultando movimientos de flotas…</div>';
 try{const data=await api('/api/registry');const entries=data.entries||[],movements=data.fleetMovements||[];
  root.innerHTML=entries.length?entries.map(e=>'<article class="job-card"><div class="row" style="display:flex;justify-content:space-between;gap:10px"><b>'+esc(e.title)+'</b><small>'+new Date(e.date).toLocaleString('es-AR',{dateStyle:'medium',timeStyle:'short'})+'</small></div><small>'+esc(e.description)+'</small></article>').join(''):'<div class="empty">Todavía no hay acontecimientos históricos registrados.</div>';
  if(fleetRoot)fleetRoot.innerHTML=movements.length?movements.map(m=>{const done=m.status==='completed',state=done?(m.missionType==='colonize'?'Colonia fundada':'Traslado completado'):'Movimiento fallido';const ships=Object.entries(m.fleet||{}).map(([type,q])=>type+' × '+q).join(', ');const date=m.completedAt||m.arrivesAt||m.departedAt;return '<article class="job-card"><div class="row" style="display:flex;justify-content:space-between;gap:10px"><b>'+esc(m.missionType==='colonize'?'Colonización':'Traslado de flota')+' · '+esc(state)+'</b><small>'+new Date(date).toLocaleString('es-AR',{dateStyle:'medium',timeStyle:'short'})+'</small></div><small>'+esc(m.originPlanet?.name||'Origen')+' → '+esc(m.targetPlanet?.name||'Destino')+' · '+esc(ships)+' · '+Math.round(m.distance)+' ua'+(m.routeSystemNames?.length>1?' · Ruta: '+m.routeSystemNames.map(esc).join(' → '):'')+'</small></article>'}).join(''):'<div class="empty">Todavía no hay movimientos de flota finalizados.</div>';
 }catch(e){root.innerHTML='<div class="empty">'+esc(e.message)+'</div>';if(fleetRoot)fleetRoot.innerHTML='<div class="empty">'+esc(e.message)+'</div>'}
}

function applyCompactPanels(){
 const selectors=['#view-home > section.panel','#view-buildings > section.panel','#view-fleet > section.panel','#view-registry > section.panel','#view-events > section.panel','#view-galaxy .map-detail > section.panel'];
 selectors.forEach(selector=>document.querySelectorAll(selector).forEach(panel=>{
  if(panel.dataset.compact==='1')return;
  const heading=panel.querySelector('.map-subhead h3, h3')||panel.previousElementSibling?.querySelector('h3');
  const title=(heading?.textContent||'Detalles del imperio').trim();
  const count=panel.querySelectorAll('.job-card,.ship-card,.building,.planet-card,.world-card').length;
  const shouldOpen=!!(panel.querySelector('#owned-worlds')||panel.querySelector('#ship-grid'));
  const details=document.createElement('details');details.className=panel.className+' compact-panel';details.style.cssText=panel.style.cssText;
  const summary=document.createElement('summary');
  const main=document.createElement('span');main.className='compact-summary-main';
  const name=document.createElement('span');name.className='compact-summary-title';name.textContent=title;
  const meta=document.createElement('span');meta.className='compact-summary-meta';meta.textContent=count?count+' elementos · consultar detalles':'Resumen y acciones disponibles';
  main.append(name,meta);const hint=document.createElement('span');hint.className='compact-hint';hint.textContent='Desplegar';summary.append(main,hint);
  const body=document.createElement('div');body.className='compact-content';
  while(panel.firstChild)body.append(panel.firstChild);
  details.append(summary,body);panel.replaceWith(details);details.dataset.compact='1';
  if(shouldOpen)details.open=true;
 }));
}
function compactTechBranches(){
 document.querySelectorAll('#tree-nodes .branch').forEach((branch,index)=>{
  if(branch.tagName==='DETAILS')return;
  const title=branch.querySelector('.branch-title'),nodes=branch.querySelector('.branch-nodes');if(!title||!nodes)return;
  const details=document.createElement('details');details.className=branch.className+' compact-branch';
  const open=branch.querySelector('.tech-node.selected,.tech-node.researching');
  if(index===0||open)details.open=true;
  details.append(title,nodes);branch.replaceWith(details);
 });
}

async function refresh(){const me=await api('/api/telegram/auth/me');if(!me.linked){document.getElementById('game').hidden=true;loginEl.hidden=false;loginEl.innerHTML='<h3>Vincular comandante</h3><p class="muted">Telegram está verificado, pero esta cuenta todavía no está vinculada.</p><form id="claim-form"><label>Código de recuperación</label><input id="claim-code" type="password" required minlength="40" maxlength="60" autocomplete="off" style="display:block;width:100%;padding:12px;margin:8px 0;background:#091426;color:white;border:1px solid #456da0;border-radius:8px"><button class="action">Vincular cuenta existente</button><p id="claim-result" class="muted"></p></form><hr style="border-color:#263b5d;margin:18px 0"><button type="button" class="action" id="bootstrap-test">Crear comandante inicial de pruebas</button><p id="bootstrap-result" class="muted">Disponible únicamente para el administrador autorizado en el entorno de pruebas.</p>';document.getElementById('claim-form').addEventListener('submit',async e=>{e.preventDefault();const b=e.target.querySelector('button'),o=document.getElementById('claim-result');b.disabled=true;o.textContent='Verificando…';try{await api('/api/telegram/auth/claim-legacy',{method:'POST',body:JSON.stringify({code:document.getElementById('claim-code').value.trim()})});await refresh()}catch(err){o.textContent=err.message;b.disabled=false}});document.getElementById('bootstrap-test').addEventListener('click',async e=>{const b=e.currentTarget,o=document.getElementById('bootstrap-result');b.disabled=true;o.textContent='Verificando permisos y preparando la cuenta…';try{await api('/api/telegram/auth/bootstrap-test-commander',{method:'POST'});await refresh()}catch(err){o.textContent=err.message;b.disabled=false}});return}
 loginEl.hidden=true;document.getElementById('game').hidden=false;if(!me.player.mainPlanet){statusEl.textContent='La cuenta no tiene planeta principal.';return}currentPlayerId=me.player.id;mainPlanetId=me.player.mainPlanet.id;if(!planetId)planetId=mainPlanetId;loadOwnedWorlds();const [p,catalog,research,season]=await Promise.all([api('/api/planets/'+encodeURIComponent(planetId)+'/summary'),api('/api/buildings'),api('/api/research'),api('/api/season')]);lastPlanet=p;lastResearch=research;renderSeason(season);document.getElementById('planet').textContent=p.name;const returnCapital=document.getElementById('return-capital');returnCapital.hidden=planetId===mainPlanetId;returnCapital.onclick=()=>openOwnedPlanet(mainPlanetId);const renameWorld=document.getElementById('rename-world');renameWorld.onclick=renameCurrentWorld;document.getElementById('commander').textContent='COMANDANTE · '+me.player.commanderName;document.getElementById('population').textContent=fmt(p.population)+' habitantes';document.getElementById('workers').textContent=fmt(p.workers)+' trabajadores';document.getElementById('lab').textContent='Laboratorio nivel '+research.labLevel;renderResources(p);renderBuildings(p,catalog);renderJobs(p);renderResearch();applyCompactPanels();document.getElementById('connection').textContent='● TELEGRAM CONECTADO';statusEl.textContent='Sesión imperial segura · datos actualizados'}
if(tg){tg.ready();tg.expand();refresh().catch(e=>{statusEl.textContent=e.message;document.getElementById('connection').textContent='● ERROR DE CONEXIÓN'});setInterval(tickJobs,1000);setInterval(()=>refresh().catch(e=>statusEl.textContent=e.message),30000)}else{statusEl.textContent='Abrí Imperio Galáctico desde el bot de Telegram para iniciar sesión.'}
</script>
<script>
(function(){const stage=document.getElementById("galaxy3d-stage");const fallback=document.querySelector(".galaxy-legacy");const loading=document.getElementById("galaxy3d-loading");let recovered=false;function showFallback(reason){if(recovered)return;recovered=true;if(fallback)fallback.open=true;if(loading){loading.style.display="grid";loading.textContent="No se pudo iniciar el mapa 3D. La vista clásica está disponible debajo.";}const info=document.getElementById("galaxy3d-info");if(info)info.textContent=reason||"Se activó la vista clásica para que puedas seguir jugando.";}window.addEventListener("error",function(e){if(e.target&&e.target.tagName==="SCRIPT"&&e.target.type==="module")showFallback("No se pudo cargar el módulo 3D. Se abrió la vista clásica.");},true);window.addEventListener("unhandledrejection",function(e){showFallback("Falló la inicialización 3D. Se abrió la vista clásica.");});setTimeout(function(){if(stage&&!stage.querySelector("canvas"))showFallback("El mapa 3D no respondió a tiempo. Se abrió la vista clásica.");},9000);})();
</script>
<script type="module">
import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.180.0/build/three.module.js";
(function(){
 const stage=document.getElementById("galaxy3d-stage");if(!stage)return;
 const info=document.getElementById("galaxy3d-info"),crumb=document.getElementById("galaxy-breadcrumb"),back=document.getElementById("galaxy-back"),reset=document.getElementById("galaxy-reset"),zoomIn=document.getElementById("galaxy-zoom-in"),zoomOut=document.getElementById("galaxy-zoom-out"),loading=document.getElementById("galaxy3d-loading");
 const tg=window.Telegram&&window.Telegram.WebApp;let data=null,level="galaxy",sector=null,system=null,planet=null,selected=null,renderer,scene,camera,raycaster,root,stars=[],objects=[],target=new THREE.Vector3(),cameraGoal=new THREE.Vector3(0,8,22),targetGoal=new THREE.Vector3(),drag=null,pinch=0,pointers=new Map(),frame=0,animating=false;
 const colors={terrestre:0x368acb,rocoso:0x8b8174,desertico:0xc78a45,"desértico":0xc78a45,oceanico:0x176fbd,"oceánico":0x176fbd,helado:0xb9e3f3,volcanico:0xd34c2e,"volcánico":0xd34c2e,gaseoso:0xd5ae70,cristalino:0x71d9db,toxico:0x8bba48,"tóxico":0x8bba48,unknown:0x66758a};
 const names={terrestre:"Terrestre",rocoso:"Rocoso",desertico:"Desértico","desértico":"Desértico",oceanico:"Oceánico","oceánico":"Oceánico",helado:"Helado",volcanico:"Volcánico","volcánico":"Volcánico",gaseoso:"Gaseoso",cristalino:"Cristalino",toxico:"Tóxico","tóxico":"Tóxico",unknown:"Desconocido"};
 function auth(){return {Authorization:"tma "+(tg&&tg.initData||""),"content-type":"application/json"}}
 function esc(v){return String(v==null?"":v).replace(/[&<>"]/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]})}
 function init(){
  try{renderer=new THREE.WebGLRenderer({antialias:true,alpha:true,powerPreference:"low-power"});renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,1.6));renderer.setSize(stage.clientWidth,stage.clientHeight);renderer.outputColorSpace=THREE.SRGBColorSpace;stage.appendChild(renderer.domElement);
   scene=new THREE.Scene();scene.fog=new THREE.FogExp2(0x050b17,.012);camera=new THREE.PerspectiveCamera(48,stage.clientWidth/stage.clientHeight,.1,1200);camera.position.copy(cameraGoal);
   scene.add(new THREE.AmbientLight(0x9bbce8,.78));const key=new THREE.PointLight(0xffffff,180,500);key.position.set(0,30,20);scene.add(key);
   root=new THREE.Group();scene.add(root);raycaster=new THREE.Raycaster();
   const starGeo=new THREE.BufferGeometry(),pos=[];for(let i=0;i<1100;i++){pos.push((Math.random()-.5)*500,(Math.random()-.5)*300,(Math.random()-.5)*500)}starGeo.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));const dust=new THREE.Points(starGeo,new THREE.PointsMaterial({color:0x9bcaff,size:.65,transparent:true,opacity:.7}));scene.add(dust);
   stage.addEventListener("pointerdown",down);stage.addEventListener("pointermove",move);stage.addEventListener("pointerup",up);stage.addEventListener("pointercancel",up);stage.addEventListener("wheel",wheel,{passive:false});zoomIn.addEventListener("click",()=>zoom(.72));zoomOut.addEventListener("click",()=>zoom(1.38));window.addEventListener("resize",resize);
   back.addEventListener("click",goBack);reset.addEventListener("click",renderLevel);animate();loading.style.display="none";load();
  }catch(e){loading.textContent="Este dispositivo no pudo iniciar WebGL. Usá la vista clásica de abajo.";const fallback=document.querySelector(".galaxy-legacy");if(fallback)fallback.open=true;}
 }
 function normalizeType(type){return String(type||"unknown").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"")}
 function visualTypeFor(id){
  const styles=["terrestre","rocoso","desertico","oceanico","helado","volcanico","gaseoso","cristalino","toxico"];
  const key=String(id||"mundo");let hash=2166136261;
  for(let i=0;i<key.length;i++){hash^=key.charCodeAt(i);hash=Math.imul(hash,16777619)}
  return styles[(hash>>>0)%styles.length];
 }
 function planetTexture(type){
   const kind=normalizeType(type),canvas=document.createElement("canvas");canvas.width=768;canvas.height=384;const ctx=canvas.getContext("2d");
   const palettes={terrestre:["#092f66","#176da0","#287c49","#70a75b","#b9a477"],rocoso:["#34343a","#68666a","#aaa39a","#d0c5b2"],desertico:["#70401f","#ad6934","#d59a52","#efc77e"],oceanico:["#05285c","#075da2","#168bb8","#6bd0d0"],helado:["#3d718c","#85b9ce","#d9f4fb","#ffffff"],volcanico:["#211d25","#64282a","#b9472e","#f58b3e"],gaseoso:["#704a38","#b77b50","#e5bd88","#8d789e"],cristalino:["#164f65","#328f9a","#8ce5e4","#d0ffff"],toxico:["#283d25","#5f8738","#a9c64a","#d3dc75"]};
   const c=palettes[kind]||["#26374d","#50657e","#8195a9","#b5c2cf"];let seed=Array.from(kind).reduce((a,ch)=>a+ch.charCodeAt(0),7919);const rand=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296};
   const grids=[new Float32Array(200),new Float32Array(800),new Float32Array(3200)];for(const g of grids)for(let i=0;i<g.length;i++)g[i]=rand();
   const smooth=t=>t*t*(3-2*t),noise=(g,w,h,x,y)=>{const gx=x*w,gy=y*h,ix=Math.floor(gx),iy=Math.floor(gy),fx=smooth(gx-ix),fy=smooth(gy-iy),at=(xx,yy)=>g[(yy%h)*w+(xx%w)];return(at(ix,iy)*(1-fx)+at(ix+1,iy)*fx)*(1-fy)+(at(ix,iy+1)*(1-fx)+at(ix+1,iy+1)*fx)*fy};
   const img=ctx.createImageData(768,384),gas=kind==="gaseoso",earth=kind==="terrestre",ocean=kind==="oceanico",ice=kind==="helado";
   for(let y=0;y<384;y++)for(let x=0;x<768;x++){const u=x/768,v=y/384,n=noise(grids[0],20,10,u,v)*.5+noise(grids[1],40,20,u,v)*.32+noise(grids[2],80,40,u,v)*.18,band=(Math.sin(v*46+Math.sin(u*18)*2)+1)/2;let idx;
    if(gas)idx=band>.76?3:band>.54?2:band>.34?1:0;else if(earth)idx=n>.56?4:n>.49?3:n>.39?2:1;else if(ocean)idx=n>.68?3:n>.58?2:n>.48?1:0;else if(ice)idx=n>.68?3:n>.5?2:n>.34?1:0;else if(kind==="volcanico")idx=n>.78?3:n>.57?2:n>.36?1:0;else idx=n>.72?3:n>.5?2:n>.28?1:0;
    const h=c[Math.min(idx,c.length-1)].slice(1),shade=.76+noise(grids[2],80,40,u,v)*.38,k=(y*768+x)*4;img.data[k]=Math.min(255,parseInt(h.slice(0,2),16)*shade);img.data[k+1]=Math.min(255,parseInt(h.slice(2,4),16)*shade);img.data[k+2]=Math.min(255,parseInt(h.slice(4,6),16)*shade);img.data[k+3]=255;
   }ctx.putImageData(img,0,0);const tex=new THREE.CanvasTexture(canvas);tex.colorSpace=THREE.SRGBColorSpace;tex.wrapS=THREE.RepeatWrapping;tex.anisotropy=8;return tex;
  }
  function cloudTexture(){const c=document.createElement("canvas");c.width=512;c.height=256;const x=c.getContext("2d");let seed=481;const rand=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296};for(let i=0;i<230;i++){const y=rand()*256,h=2+rand()*12;x.globalAlpha=.025+rand()*.12;x.fillStyle="#fff";x.beginPath();x.ellipse(rand()*512,y,20+rand()*100,h,0,0,Math.PI*2);x.fill()}x.globalAlpha=1;const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.wrapS=THREE.RepeatWrapping;return t}

  function sphere(color,r,detail,type){
   const mat=new THREE.MeshStandardMaterial({color:type?0xffffff:color,map:type?planetTexture(type):null,roughness:.88,metalness:.02});
   const geometry=new THREE.SphereGeometry(r,detail||28,detail||20);
   if(type&&r>3){
    const pos=geometry.attributes.position,kind=normalizeType(type);
    // Relieve topográfico sutil: el contorno general debe seguir siendo planetario.
    const amplitude=kind==="gaseoso"?.002:kind==="helado"?.008:kind==="cristalino"?.012:kind==="volcanico"?.018:.014;
    for(let i=0;i<pos.count;i++){
     const x=pos.getX(i)/r,y=pos.getY(i)/r,z=pos.getZ(i)/r;
     const continental=Math.sin(x*5.1+y*3.7+z*2.9)*Math.cos(y*4.8-z*3.2);
     const mountains=Math.sin(x*13.2+z*9.4)*Math.cos(y*11.7-z*8.1)*.18;
     const crater=(kind==="rocoso"||kind==="volcanico")?Math.max(0,Math.sin(x*17+z*11)*Math.cos(y*16)-.78)*-.10:0;
     const rr=r*(1+amplitude*(continental*.72+mountains+crater));
     pos.setXYZ(i,x*rr,y*rr,z*rr);
    }
    geometry.computeVertexNormals();
   }
   return new THREE.Mesh(geometry,mat)
  }
 function add(obj,meta){obj.userData.galaxy=meta;root.add(obj);objects.push(obj);return obj}
 function label(text,pos){const canvas=document.createElement("canvas");canvas.width=512;canvas.height=96;const c=canvas.getContext("2d");c.font="bold 34px system-ui";c.fillStyle="#dceeff";c.textAlign="center";c.shadowColor="#36a9ff";c.shadowBlur=12;c.fillText(text,256,55);const tex=new THREE.CanvasTexture(canvas);const sp=new THREE.Sprite(new THREE.SpriteMaterial({map:tex,transparent:true,depthWrite:false}));sp.position.copy(pos);sp.scale.set(6,1.12,1);root.add(sp);return sp}
 function clear(){while(root.children.length){const o=root.children.pop();if(o.geometry)o.geometry.dispose();if(o.material){if(Array.isArray(o.material))o.material.forEach(m=>m.dispose());else o.material.dispose()}}objects=[]}
 function positionCamera(pos,look){cameraGoal.copy(pos);targetGoal.copy(look);animating=true}
 function renderLevel(){
  if(!data)return;clear();selected=null;
  const sectors=data.sectors||[];
  if(level==="galaxy"){
   crumb.textContent="Galaxia conocida";back.disabled=true;
   sectors.forEach((s,i)=>{const x=(i%2)*19-9.5,z=Math.floor(i/2)*16-8;const p=new THREE.Vector3(x,0,z);const glow=sphere(0x245b94,3.5,24);glow.material.emissive=new THREE.Color(0x123b70);glow.material.emissiveIntensity=.8;glow.position.copy(p);add(glow,{kind:"sector",id:s.id,item:s});label(s.name,p.clone().add(new THREE.Vector3(0,5,0)));});
   positionCamera(new THREE.Vector3(0,33,48),new THREE.Vector3(0,0,0));info.innerHTML="Vista galáctica · "+sectors.length+" sectores. Tocá un sector para acercarte.";
  }else if(level==="sector"){
   const s=sectors.find(x=>x.id===sector);if(!s){level="galaxy";return renderLevel()}crumb.textContent=s.name;back.disabled=false;
   (s.systems||[]).forEach((sys,i)=>{const a=i*Math.PI*2/Math.max(1,s.systems.length),p=new THREE.Vector3(Math.cos(a)*11,0,Math.sin(a)*11);const col={amarilla:0xffd36b,azul:0x75baff,roja:0xff6d63,binaria:0xffd18a,neutron:0xc5a6ff}[sys.starType]||0xffdb91;const star=sphere(col,1.35,32);star.material.emissive=new THREE.Color(col);star.material.emissiveIntensity=1.2;star.position.copy(p);add(star,{kind:"system",id:sys.id,item:sys});label(sys.name,p.clone().add(new THREE.Vector3(0,2.7,0)));});positionCamera(new THREE.Vector3(0,27,36),new THREE.Vector3(0,0,0));info.innerHTML="Sector "+esc(s.name)+" · Tocá una estrella para explorar su sistema.";
  }else if(level==="system"){
   const s=sectors.find(x=>x.id===sector),sys=s&&s.systems.find(x=>x.id===system);if(!sys){level="sector";return renderLevel()}crumb.textContent=s.name+" / "+sys.name;back.disabled=false;
   const col={amarilla:0xffd36b,azul:0x75baff,roja:0xff6d63,binaria:0xffd18a,neutron:0xc5a6ff}[sys.starType]||0xffd36b;const sun=sphere(col,2.2,48);sun.material.emissive=new THREE.Color(col);sun.material.emissiveIntensity=1.8;add(sun,{kind:"star",item:sys});
   (sys.planets||[]).forEach((p,i)=>{const radius=5+i*2.55;const orbit=new THREE.Mesh(new THREE.RingGeometry(radius-.018,radius+.018,96),new THREE.MeshBasicMaterial({color:0x45688d,side:THREE.DoubleSide,transparent:true,opacity:.42}));orbit.rotation.x=Math.PI/2;root.add(orbit);const a=i*2.399;const pos=new THREE.Vector3(Math.cos(a)*radius,0,Math.sin(a)*radius);const known=p.planetType!=="unknown";const visualType=known?p.planetType:visualTypeFor(p.id);const color=colors[visualType]||colors.unknown;const size=p.size==="grande"?.95:p.size==="pequeño"?.55:.72;const mesh=sphere(color,size,40,visualType);mesh.position.copy(pos);add(mesh,{kind:"planet",id:p.id,item:p,known:known});if(known){const at=new THREE.Vector3(pos.x,pos.y+1.4,pos.z);label(p.name,at)}});
   positionCamera(new THREE.Vector3(0,25,34),new THREE.Vector3(0,0,0));info.innerHTML="Sistema "+esc(sys.name)+" · "+sys.planets.length+" órbitas. Seleccioná un planeta para verlo de cerca.";
  }else if(level==="planet"){
   const s=sectors.find(x=>x.id===sector),sys=s&&s.systems.find(x=>x.id===system),p=sys&&sys.planets.find(x=>x.id===planet);if(!p){level="system";return renderLevel()}crumb.textContent=s.name+" / "+sys.name+" / "+(p.name||"Mundo");back.disabled=false;
   const kind=normalizeType(p.planetType),known=kind!=="unknown",visualType=known?p.planetType:visualTypeFor(p.id),visualKind=normalizeType(visualType),col=colors[visualType]||colors.unknown;const world=sphere(col,7,160,visualType);world.material.roughness=visualKind==="gaseoso"?.62:.94;world.material.metalness=visualKind==="cristalino"?.18:.02;add(world,{kind:"planetFocus",item:p,known:known});
   const cloud=new THREE.Mesh(new THREE.SphereGeometry(7.075,96,64),new THREE.MeshLambertMaterial({map:cloudTexture(),transparent:true,opacity:kind==="gaseoso"?.24:.34,depthWrite:false}));cloud.userData.cloudLayer=true;root.add(cloud);
   const atmosphereColor=kind==="helado"?0x9deaff:kind==="volcanico"?0xff7849:kind==="toxico"?0x9ce65b:kind==="gaseoso"?0xffd49b:0x4bbdff;root.add(new THREE.Mesh(new THREE.SphereGeometry(7.22,96,64),new THREE.MeshBasicMaterial({color:atmosphereColor,transparent:true,opacity:.13,side:THREE.BackSide,blending:THREE.AdditiveBlending,depthWrite:false})));
   if(kind==="gaseoso"){const ring=new THREE.Mesh(new THREE.RingGeometry(9.1,12.2,128),new THREE.MeshBasicMaterial({color:0xd8c39c,transparent:true,opacity:.48,side:THREE.DoubleSide,depthWrite:false}));ring.rotation.x=Math.PI*.38;ring.rotation.y=.12;root.add(ring)}
   const light=new THREE.PointLight(0xffffff,190,110);light.position.set(-13,9,11);root.add(light);positionCamera(new THREE.Vector3(0,1.8,21),new THREE.Vector3(0,0,0));
   const mine=p.ownerId===window.__galaxyPlayerId||p.mainOwnerId===window.__galaxyPlayerId||p.isMainPlanet;
   info.innerHTML=known?("<b>"+esc(p.name)+"</b> · "+esc(names[p.planetType]||p.planetType)+" · Órbita "+p.orbit+"<br>"+(mine?"Mundo bajo control imperial.":"Mundo identificado. Datos de colonización disponibles en la vista clásica.")): "<b>Mundo sin explorar</b><br>Enviá una nave exploradora para conocer sus características.";
  }
 }
 function load(){fetch("/api/galaxy/sectors",{headers:auth()}).then(r=>{if(!r.ok)throw Error("No se pudo cargar la cartografía");return r.json()}).then(d=>{data=d;renderLevel();const fallback=document.querySelector(".galaxy-legacy");if(fallback)fallback.open=false}).catch(e=>{loading.style.display="grid";loading.textContent=e.message+" · Se abrió la vista clásica.";const fallback=document.querySelector(".galaxy-legacy");if(fallback)fallback.open=true;info.textContent="No se pudo cargar la cartografía 3D. Usá la vista clásica para continuar."})}
 function choose(hit){const m=hit&&hit.object&&hit.object.userData.galaxy;if(!m)return;if(m.kind==="sector"){sector=m.id;level="sector"}else if(m.kind==="system"){system=m.id;level="system"}else if(m.kind==="planet"){planet=m.id;level="planet"}else if(m.kind==="planetFocus"){return}renderLevel()}
 function down(e){stage.setPointerCapture(e.pointerId);pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});if(pointers.size===2){const pts=Array.from(pointers.values());pinch=Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y);drag=null;return}drag={x:e.clientX,y:e.clientY,moved:false,button:e.button};}
 function move(e){if(pointers.has(e.pointerId)){pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});if(pointers.size===2){const pts=Array.from(pointers.values()),next=Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y);if(pinch>0)zoom(pinch/Math.max(1,next));pinch=next;return}}if(!drag)return;const dx=e.clientX-drag.x,dy=e.clientY-drag.y;if(Math.abs(dx)+Math.abs(dy)>5)drag.moved=true;if(drag.moved){cameraGoal.x-=dx*.035;cameraGoal.y+=dy*.025;drag.x=e.clientX;drag.y=e.clientY;}}
 function up(e){pointers.delete(e.pointerId);if(pointers.size<2)pinch=0;if(!drag)return;const was=drag.moved;drag=null;if(!was){const rect=renderer.domElement.getBoundingClientRect();const pointer=new THREE.Vector2(((e.clientX-rect.left)/rect.width)*2-1,-((e.clientY-rect.top)/rect.height)*2+1);raycaster.setFromCamera(pointer,camera);const hits=raycaster.intersectObjects(objects,false);if(hits.length)choose(hits[0])}}
 function zoom(factor){const offset=cameraGoal.clone().sub(targetGoal).multiplyScalar(factor);const distance=offset.length();if(distance<5||distance>180)return;cameraGoal.copy(targetGoal).add(offset)}
 function wheel(e){e.preventDefault();zoom(e.deltaY>0?1.12:.89)}
 function goBack(){if(level==="planet")level="system";else if(level==="system")level="sector";else if(level==="sector")level="galaxy";renderLevel()}
 function resize(){if(!renderer||!camera)return;const w=stage.clientWidth,h=stage.clientHeight;if(w<=0||h<=0)return;camera.aspect=w/h;camera.updateProjectionMatrix();renderer.setSize(w,h)}
  window.__resizeGalaxy3D=resize;
 function animate(){frame=requestAnimationFrame(animate);if(!renderer)return;camera.position.lerp(cameraGoal,.075);target.lerp(targetGoal,.075);camera.lookAt(target);if(level==="planet"){root.children.forEach(o=>{if(o.userData&&o.userData.galaxy?.kind==="planetFocus")o.rotation.y+=.0011;else if(o.userData?.cloudLayer)o.rotation.y+=.00155})}renderer.render(scene,camera)}
 document.addEventListener("visibilitychange",function(){if(document.hidden)cancelAnimationFrame(frame);else animate()});
 init();
})();
</script><script>
(function(){
 const tg=window.Telegram&&window.Telegram.WebApp;
 if(!tg||!tg.initData)return;
 fetch("/api/admin/session",{headers:{authorization:"tma "+tg.initData},cache:"no-store"})
  .then(response=>response.ok?response.json():null)
  .then(session=>{
   if(!session||!session.administrator)return;
   const nav=document.querySelector(".nav");
   if(!nav)return;
   const button=document.createElement("button");
   button.type="button";
   button.innerHTML="<span>⚙️</span>Admin";
   button.addEventListener("click",()=>{window.location.href="/admin"});
   nav.appendChild(button);
  })
  .catch(()=>{});
})();
</script></body></html>`);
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

app.post("/api/planets/:id/rename", async (req: AuthenticatedRequest, res) => {
  if (!req.playerId) return res.status(401).json({ error: "Sesión no válida." });
  const planetId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const parsed = z.object({ name: z.string().trim().min(3).max(24) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "El nombre debe tener entre 3 y 24 caracteres." });
  try {
    const planet = await prisma.planet.findFirst({
      where: { id: planetId, OR: [{ ownerId: req.playerId }, { mainOwnerId: req.playerId }] }
    });
    if (!planet) return res.status(404).json({ error: "Ese mundo no pertenece a tu imperio." });
    const duplicate = await prisma.planet.findFirst({
      where: {
        id: { not: planet.id },
        name: { equals: parsed.data.name, mode: "insensitive" },
        OR: [{ ownerId: req.playerId }, { mainOwnerId: req.playerId }]
      },
      select: { id: true }
    });
    if (duplicate) return res.status(409).json({ error: "Ya tenés otro mundo con ese nombre. Elegí uno diferente." });
    const updated = await prisma.planet.update({ where: { id: planet.id }, data: { name: parsed.data.name } });
    return res.json(serialize(updated));
  } catch (error) {
    console.error("No se pudo renombrar el mundo:", error);
    return res.status(500).json({ error: "No se pudo guardar el nuevo nombre del mundo." });
  }
});

app.get("/api/galaxy/sectors", async (req:AuthenticatedRequest, res) => {
 if(req.playerId)await settleFleetMovements(req.playerId);
 const sectors=await prisma.sector.findMany({orderBy:{number:"asc"},include:{systems:{orderBy:{number:"asc"},include:{planets:{select:{id:true,name:true,planetType:true,size:true,isMainPlanet:true,systemId:true,ownerId:true,mainOwnerId:true,orbit:true,habitability:true}}}}}});
 const discoveries=req.playerId?await prisma.planetDiscovery.findMany({where:{playerId:req.playerId},select:{planetId:true}}):[];
 const known=new Set(discoveries.map(x=>x.planetId));
 const safeSectors=sectors.map(sector=>({...sector,systems:sector.systems.map(system=>({...system,planets:system.planets.map(p=>{const visible=known.has(p.id)||p.ownerId===req.playerId||p.mainOwnerId===req.playerId;return {...(visible?p:{...p,name:"Mundo desconocido",planetType:"unknown",size:"unknown",habitability:0}),ownerId:p.ownerId?(p.ownerId===req.playerId?req.playerId:"occupied"):null,mainOwnerId:p.mainOwnerId?(p.mainOwnerId===req.playerId?req.playerId:"occupied"):null}})}))}));
 res.json(serialize({sectors:safeSectors,planetCatalog}));
});
app.get("/api/galaxy/ships",async(req:AuthenticatedRequest,res)=>{
 if(!req.playerId)return res.status(401).json({error:"Sesión no válida."});
 const [ships,planets]=await Promise.all([
  prisma.ship.findMany({where:{playerId:req.playerId},include:{planet:{select:{id:true,name:true}}},orderBy:{shipType:"asc"}}),
  prisma.planet.findMany({where:{OR:[{ownerId:req.playerId},{mainOwnerId:req.playerId}]},select:{id:true,name:true,systemId:true,buildings:true}})
 ]);
 res.json(serialize({catalog:Object.entries(shipCatalog).map(([id,s])=>({id,...s,cost:Object.fromEntries(Object.entries(s.cost).map(([k,v])=>[k,v.toString()]))})),ships,planets}));
});
app.post("/api/galaxy/ships/build",async(req:AuthenticatedRequest,res)=>{
 if(!req.playerId)return res.status(401).json({error:"Sesión no válida."});
 const parsed=z.object({planetId:z.string().min(1),shipType:z.string().min(2),quantity:z.number().int().min(1).max(100)}).safeParse(req.body);
 if(!parsed.success)return res.status(400).json({error:"Pedido de construcción inválido."});
 const def=shipCatalog[parsed.data.shipType];if(!def)return res.status(404).json({error:"Tipo de nave inexistente."});
 try{
  const result=await retrySerializableTransaction(() => prisma.$transaction(async tx=>{
   const planet=await tx.planet.findFirst({where:{id:parsed.data.planetId,OR:[{ownerId:req.playerId!},{mainOwnerId:req.playerId!}]},include:{buildings:true}});
   if(!planet)throw new Error("PLANET_FORBIDDEN");
   if((planet.buildings.find(b=>b.type==="shipyard")?.level??0)<def.shipyard)throw new Error("SHIPYARD_REQUIRED");
   const costs=Object.fromEntries(Object.entries(def.cost).map(([k,v])=>[k,v*BigInt(parsed.data.quantity)])) as Record<string,bigint>;
   for(const [key,value] of Object.entries(costs))if((planet as any)[key]<value)throw new Error("INSUFFICIENT_RESOURCES");
   const update:Record<string,any>={};for(const [key,value] of Object.entries(costs))update[key]={decrement:value};
   await tx.planet.update({where:{id:planet.id},data:update});
   return tx.ship.upsert({where:{playerId_planetId_shipType:{playerId:req.playerId!,planetId:planet.id,shipType:parsed.data.shipType}},create:{playerId:req.playerId!,planetId:planet.id,shipType:parsed.data.shipType,quantity:parsed.data.quantity},update:{quantity:{increment:parsed.data.quantity}}});
  },{isolationLevel:"Serializable",timeout:15000}));
  return res.status(201).json(serialize(result));
 }catch(error){
  const code=error instanceof Error?error.message:"";
  const messages:Record<string,string>={PLANET_FORBIDDEN:"No tenés acceso a ese planeta.",SHIPYARD_REQUIRED:"El astillero no tiene el nivel requerido.",INSUFFICIENT_RESOURCES:"No hay recursos suficientes para esa flota."};
  return res.status(code==="PLANET_FORBIDDEN"?403:400).json({error:messages[code]??"No se pudo construir la nave."});
 }
});


async function calculateHyperlaneDistance(playerId:string,fromSystem:{id:string;x:number;y:number},toSystem:{id:string;x:number;y:number},db:any=prisma,blockedEdges:Set<string>=new Set()):Promise<{distance:number;systems:string[];legDistances:number[]}>{
 const direct=Math.max(1,Math.hypot(fromSystem.x-toSystem.x,fromSystem.y-toSystem.y));
 const routes=await db.hyperlaneRoute.findMany({where:{playerId},select:{fromSystemId:true,toSystemId:true,distance:true}});
 return findHyperlanePath(fromSystem.id,toSystem.id,direct,routes,blockedEdges);
}

async function calculateHyperlaneAlternatives(playerId:string,fromSystem:{id:string;x:number;y:number},toSystem:{id:string;x:number;y:number}):Promise<Array<{distance:number;systems:string[];legDistances:number[]}>>{
 const primary=await calculateHyperlaneDistance(playerId,fromSystem,toSystem);
 const candidates=[primary];
 for(let i=1;i<primary.systems.length;i++){
  const blocked=new Set([[primary.systems[i-1],primary.systems[i]].sort().join("::")]);
  const alternative=await calculateHyperlaneDistance(playerId,fromSystem,toSystem,prisma,blocked);
  if(!candidates.some(route=>route.systems.join("|")===alternative.systems.join("|")))candidates.push(alternative);
 }
 return candidates.sort((a,b)=>a.distance-b.distance).slice(0,3);
}

async function settleFleetMissions(playerId: string) {
 const now=new Date();
 const missions=await prisma.fleetMission.findMany({where:{playerId,status:{in:["outbound","returning"]}}});
 for(const mission of missions){
  if(mission.status==="outbound" && mission.arrivesAt<=now){
   await retrySerializableTransaction(() => prisma.$transaction(async tx=>{
    const current=await tx.fleetMission.findUnique({where:{id:mission.id}});
    if(!current || current.status!=="outbound" || current.arrivesAt>now)return;
    if(current.targetPlanetId){await tx.planetDiscovery.upsert({where:{playerId_planetId:{playerId,planetId:current.targetPlanetId}},create:{playerId,planetId:current.targetPlanetId},update:{}});await tx.systemDiscovery.upsert({where:{playerId_systemId:{playerId,systemId:current.targetSystemId}},create:{playerId,systemId:current.targetSystemId},update:{}});}
    await tx.fleetMission.update({where:{id:current.id},data:{status:"returning",discoveredAt:now,returnsAt:new Date(now.getTime()+current.travelSeconds*1000)}});
   },{isolationLevel:"Serializable",timeout:15000}));
  } else if(mission.status==="returning" && mission.returnsAt && mission.returnsAt<=now){
   await retrySerializableTransaction(() => prisma.$transaction(async tx=>{
    const current=await tx.fleetMission.findUnique({where:{id:mission.id}});
    if(!current || current.status!=="returning" || !current.returnsAt || current.returnsAt>now)return;
    const [origin,capital]=await Promise.all([
     tx.planet.findFirst({where:{id:current.originPlanetId,OR:[{ownerId:playerId},{mainOwnerId:playerId}]} }),
     tx.planet.findFirst({where:{mainOwnerId:playerId}})
    ]);
    const safeHome=selectSafeFleetReturnPlanet(origin,capital,playerId);
    if(!safeHome){await tx.fleetMission.update({where:{id:current.id},data:{returnsAt:fleetMovementRetryAt(new Date())}});return;} // No acreditar exploradoras en un planeta enemigo ni cerrar la misión.
    await tx.ship.upsert({where:{playerId_planetId_shipType:{playerId,planetId:safeHome.id,shipType:current.shipType}},create:{playerId,planetId:safeHome.id,shipType:current.shipType,quantity:current.quantity},update:{quantity:{increment:current.quantity}}});
    await tx.fleetMission.update({where:{id:current.id},data:{status:"completed"}});
   },{isolationLevel:"Serializable",timeout:15000}));
  }
 }
}
app.get("/api/galaxy/missions",async(req:AuthenticatedRequest,res)=>{
 if(!req.playerId)return res.status(401).json({error:"Sesión no válida."});
 await settleFleetMissions(req.playerId);
 const [missions,discoveries,planetDiscoveries]=await Promise.all([
  prisma.fleetMission.findMany({where:{playerId:req.playerId},include:{originPlanet:{select:{id:true,name:true}},targetSystem:{include:{sector:{select:{name:true,number:true}}}},targetPlanet:{select:{id:true,name:true,planetType:true,habitability:true,size:true,orbit:true}}},orderBy:{departedAt:"desc"},take:30}),
  prisma.systemDiscovery.findMany({where:{playerId:req.playerId},select:{systemId:true,discoveredAt:true}}),
  prisma.planetDiscovery.findMany({where:{playerId:req.playerId},select:{planetId:true,discoveredAt:true}})
 ]);
 res.json(serialize({missions,discoveries,planetDiscoveries}));
});
app.post("/api/galaxy/explore",async(req:AuthenticatedRequest,res)=>{
 if(!req.playerId)return res.status(401).json({error:"Sesión no válida."});
 const parsed=z.object({planetId:z.string().min(1),targetPlanetId:z.string().min(1),quantity:z.number().int().min(1).max(100)}).safeParse(req.body);
 if(!parsed.success)return res.status(400).json({error:"Expedición inválida."});
 try{
  const now=new Date();
  const mission=await retrySerializableTransaction(()=>prisma.$transaction(async tx=>{
   const origin=await tx.planet.findFirst({where:{id:parsed.data.planetId,OR:[{ownerId:req.playerId!},{mainOwnerId:req.playerId!}]},include:{system:true}});
   if(!origin)throw new Error("PLANET_FORBIDDEN");
   if(!origin.system)throw new Error("ORIGIN_UNMAPPED");
   const target=await tx.planet.findUnique({where:{id:parsed.data.targetPlanetId},include:{system:{include:{sector:true}}}});
   if(!target||!target.system)throw new Error("TARGET_MISSING");
   if(origin.systemId===target.system.id)throw new Error("SAME_SYSTEM");
   const [ships,active,already]=await Promise.all([
    tx.ship.findUnique({where:{playerId_planetId_shipType:{playerId:req.playerId!,planetId:origin.id,shipType:"scout"}}}),
    tx.fleetMission.count({where:{playerId:req.playerId!,status:{in:["outbound","returning"]}}}),
    tx.planetDiscovery.findUnique({where:{playerId_planetId:{playerId:req.playerId!,planetId:target.id}}})
   ]);
   if(active>=3)throw new Error("MISSION_LIMIT");
   if(already)throw new Error("ALREADY_DISCOVERED");
   if(!ships || ships.quantity<parsed.data.quantity)throw new Error("SCOUTS_REQUIRED");
   // Las expediciones usan la misma red hiperespacial que los traslados y las colonizaciones.
   const {distance}=await calculateHyperlaneDistance(req.playerId!,origin.system,target.system,tx);
   const travelSeconds=Math.max(60,Math.ceil(distance/shipCatalog.scout.speed*3600));
   const fuelCost=BigInt(Math.ceil(distance*parsed.data.quantity*2));
   if(origin.fuel<fuelCost)throw new Error("FUEL_REQUIRED");
   await tx.ship.update({where:{id:ships.id},data:{quantity:{decrement:parsed.data.quantity}}});
   await tx.planet.update({where:{id:origin.id},data:{fuel:{decrement:fuelCost}}});
   return tx.fleetMission.create({data:{playerId:req.playerId!,originPlanetId:origin.id,targetSystemId:target.system.id,targetPlanetId:target.id,shipType:"scout",quantity:parsed.data.quantity,distance,travelSeconds,departedAt:now,arrivesAt:new Date(now.getTime()+travelSeconds*1000)}});
  },{isolationLevel:"Serializable",timeout:15000}));
  return res.status(201).json(serialize(mission));
 }catch(error){
  const code=error instanceof Error?error.message:"";
  const messages:Record<string,string>={PLANET_FORBIDDEN:"No tenés acceso al planeta de origen.",ORIGIN_UNMAPPED:"El planeta de origen no está situado en un sistema estelar.",SAME_SYSTEM:"Elegí otro sistema para explorar.",TARGET_MISSING:"Sistema de destino inexistente.",MISSION_LIMIT:"Ya tenés tres expediciones en curso.",ALREADY_DISCOVERED:"Ese planeta ya fue explorado por tu imperio.",SCOUTS_REQUIRED:"No tenés suficientes naves exploradoras estacionadas.",FUEL_REQUIRED:"No hay combustible suficiente para la expedición."};
  return res.status(code==="PLANET_FORBIDDEN"?403:400).json({error:messages[code]??"No se pudo iniciar la expedición."});
 }
});


async function settleFleetMovements(playerId: string) {
 const due=await prisma.fleetMovement.findMany({where:{playerId,status:"outbound",arrivesAt:{lte:new Date()}}});
 for(const movement of due){
  await retrySerializableTransaction(()=>prisma.$transaction(async tx=>{
   const current=await tx.fleetMovement.findUnique({where:{id:movement.id}});
   if(!current||!isFleetMovementDue(current.status,current.arrivesAt,new Date()))return;
   const fleet=(current.fleet||{}) as Record<string,number>;
   const target=await tx.planet.findUnique({where:{id:current.targetPlanetId},include:{system:true}});
   if(!target){await tx.fleetMovement.update({where:{id:current.id},data:{status:"failed"}});return;}
   if(current.missionType==="intercept"){
    const targetMovementId=String((fleet as any)._targetMovementId||"");
    const attackingFleet=Object.fromEntries(Object.entries(fleet).filter(([type,qty])=>!type.startsWith("_")&&Number(qty)>0)) as Record<string,number>;
    const defender=targetMovementId?await tx.fleetMovement.findFirst({where:{id:targetMovementId,missionType:{in:["colonize","pirate_raid"]},status:"outbound"},include:{player:true}}):null;
    const findSafeHome=async(returnPlayerId:string,homePlanetId:string)=>{
     const [origin,capital]=await Promise.all([
      tx.planet.findFirst({where:{id:homePlanetId,OR:[{ownerId:returnPlayerId},{mainOwnerId:returnPlayerId}]},include:{system:true}}),
      tx.planet.findFirst({where:{mainOwnerId:returnPlayerId},include:{system:true}})
     ]);
     return selectSafeFleetReturnPlanet(origin,capital,returnPlayerId);
    };
    const returnFleet=async(returnPlayerId:string,homePlanetId:string,meetingPlanetId:string,ships:Record<string,number>)=>{
     const alive=Object.fromEntries(Object.entries(ships).filter(([,qty])=>qty>0));
     if(!Object.keys(alive).length)return true;
     const [home,meeting]=await Promise.all([
      findSafeHome(returnPlayerId,homePlanetId),
      tx.planet.findUnique({where:{id:meetingPlanetId},include:{system:true}})
     ]);
     if(!home)return false;
     if(!meeting?.system||!home.system){
      for(const [type,qty] of Object.entries(alive))await tx.ship.upsert({where:{playerId_planetId_shipType:{playerId:returnPlayerId,planetId:home.id,shipType:type}},create:{playerId:returnPlayerId,planetId:home.id,shipType:type,quantity:qty},update:{quantity:{increment:qty}}});
      return true;
     }
     const {distance,systems,legDistances}=await calculateHyperlaneDistance(returnPlayerId,meeting.system,home.system,tx)
     const speeds=Object.keys(alive).map(type=>shipCatalog[type]?.speed||60);
     const travelSeconds=fleetReturnTravelSeconds(distance,speeds);
     await tx.fleetMovement.create({data:{playerId:returnPlayerId,originPlanetId:meetingPlanetId,targetPlanetId:home.id,missionType:"return",fleet:alive,routeSystems:systems,routeLegDistances:legDistances,distance,travelSeconds,arrivesAt:new Date(Date.now()+travelSeconds*1000)}});
     return true;
    };
    if(!defender || !isInterceptEligible(defender.status,defender.arrivesAt,current.arrivesAt)){
     if(!await findSafeHome(playerId,current.originPlanetId)){await tx.fleetMovement.update({where:{id:current.id},data:{arrivesAt:fleetMovementRetryAt(new Date())}});return;}
     await returnFleet(playerId,current.originPlanetId,current.targetPlanetId,attackingFleet);
     await tx.fleetMovement.update({where:{id:current.id},data:{status:"completed"}});
     return;
    }
    const defenderIsPirate=defender.player.commanderName==="Corsarios del Vacío";
    const attackerHome=await findSafeHome(playerId,current.originPlanetId);
    if(!attackerHome){await tx.fleetMovement.update({where:{id:current.id},data:{arrivesAt:fleetMovementRetryAt(new Date())}});return;}
    // Los Corsarios usan bases neutrales: no exigirles un planeta propio.
    // Sus supervivientes regresan mediante pirate_return, cuyo procesador
    // redirige la flota si la base original fue colonizada.
    const returnPirateFleet=async(homePlanetId:string,meetingPlanetId:string,ships:Record<string,number>)=>{
     const alive=Object.fromEntries(Object.entries(ships).filter(([type,qty])=>!type.startsWith("_")&&Number(qty)>0));
     if(!Object.keys(alive).length)return true;
     const [home,meeting]=await Promise.all([
      tx.planet.findUnique({where:{id:homePlanetId},include:{system:true}}),
      tx.planet.findUnique({where:{id:meetingPlanetId},include:{system:true}})
     ]);
     if(!meeting?.system)return false;
     let destination=home;
     if(!destination?.system){
      destination=await tx.planet.findFirst({
       where:{ownerId:null,mainOwnerId:null,systemId:{not:null}},
       include:{system:true},orderBy:{createdAt:"asc"}
      });
     }
     if(!destination?.system)return false;
     const route=await calculateHyperlaneDistance(defender.playerId,meeting.system,destination.system,tx);
     const speeds=Object.keys(alive).map(type=>shipCatalog[type]?.speed||60);
     const travelSeconds=fleetReturnTravelSeconds(route.distance,speeds);
     await tx.fleetMovement.create({data:{
      playerId:defender.playerId,originPlanetId:meetingPlanetId,targetPlanetId:destination.id,
      missionType:"pirate_return",fleet:alive,routeSystems:route.systems,routeLegDistances:route.legDistances,
      distance:route.distance,travelSeconds,arrivesAt:new Date(Date.now()+travelSeconds*1000)
     }});
     return true;
    };
    if(!defenderIsPirate && !await findSafeHome(defender.playerId,defender.originPlanetId)){
     await tx.fleetMovement.update({where:{id:current.id},data:{arrivesAt:fleetMovementRetryAt(new Date())}});return;
    }
    const defenderFleet=(defender.fleet||{}) as Record<string,number>;
    const battle=resolveFleetBattle(attackingFleet,defenderFleet,shipCatalog);
    const {attackPower,defensePower,attackerWon}=battle;
    const a=battle.attacker,d=battle.defender;
    // Programar primero el retorno pirata. Si no hay una ruta/base utilizable,
    // se aplaza todo el combate sin acreditar ni duplicar naves de ningún bando.
    if(defenderIsPirate && shouldReturnPirateInterceptionFleet(attackerWon,d.survivors.colonizer||0) && !await returnPirateFleet(defender.originPlanetId,current.targetPlanetId,d.survivors)){
     await tx.fleetMovement.update({where:{id:current.id},data:{arrivesAt:fleetMovementRetryAt(new Date())}});return;
    }
    await returnFleet(playerId,current.originPlanetId,current.targetPlanetId,a.survivors);
    if(attackerWon){
     if(!defenderIsPirate)await returnFleet(defender.playerId,defender.originPlanetId,defender.targetPlanetId,d.survivors);
     await tx.fleetMovement.update({where:{id:defender.id},data:{status:"intercepted"}});
    }else{
     const colonizers=d.survivors.colonizer||0;
     if(colonizers>0)await tx.fleetMovement.update({where:{id:defender.id},data:{fleet:d.survivors,status:"outbound"}});
     else{
      if(!defenderIsPirate)await returnFleet(defender.playerId,defender.originPlanetId,defender.targetPlanetId,d.survivors);
      await tx.fleetMovement.update({where:{id:defender.id},data:{fleet:d.survivors,status:"failed"}});
     }
    }
    await tx.battleReport.create({data:{attackerMovementId:current.id,defenderMovementId:defender.id,attackerPlayerId:playerId,defenderPlayerId:defender.playerId,targetPlanetId:current.targetPlanetId,outcome:attackerWon?"attacker_victory":"defender_holds",attackPower,defensePower,attackerLosses:a.lost,defenderLosses:d.lost}});
    await tx.fleetMovement.update({where:{id:current.id},data:{status:"completed"}});
    return;
   }
   if(current.missionType==="colonize"){
    // Validar primero un destino propio para las escoltas. Esta comprobación
    // debe ocurrir antes de fundar el planeta o consumir colonizadores.
    const [origin,capital,ownedPlanetCount,colonizationProgress]=await Promise.all([
     tx.planet.findFirst({where:{id:current.originPlanetId,OR:[{ownerId:playerId},{mainOwnerId:playerId}]},include:{system:true}}),
     tx.planet.findFirst({where:{mainOwnerId:playerId},include:{system:true}}),
     tx.planet.count({where:{OR:[{ownerId:playerId},{mainOwnerId:playerId}]}}),
     tx.researchProgress.findUnique({where:{playerId_technologyId:{playerId,technologyId:"advanced_colonization"}}})
    ]);
    const safeHome=selectSafeFleetReturnPlanet(origin,capital,playerId);
    if(!safeHome){await tx.fleetMovement.update({where:{id:current.id},data:{arrivesAt:fleetMovementRetryAt(new Date())}});return;} // No alterar la colonia ni consumir naves sin regreso seguro.
    const colonyLimit=3+(colonizationProgress?.level??0);
    const targetAvailable=canFoundColony(target,ownedPlanetCount,colonyLimit);
    const arrival=resolveColonizationArrival(fleet,targetAvailable);
    if(arrival.success)await tx.planet.update({where:{id:target.id},data:{ownerId:playerId}});
    const escorts=Object.fromEntries(Object.entries(arrival.escortsToReturn).filter(([,qty])=>Number(qty)>0));
    if(Object.keys(escorts).length){
     const meeting=await tx.planet.findUnique({where:{id:target.id},include:{system:true}});
     if(safeHome.system&&meeting?.system){
      const route=await calculateHyperlaneDistance(playerId,meeting.system,safeHome.system,tx);
      const speeds=Object.keys(escorts).map(type=>shipCatalog[type]?.speed||60);
      const travelSeconds=fleetReturnTravelSeconds(route.distance,speeds);
      await tx.fleetMovement.create({data:{
       playerId,originPlanetId:target.id,targetPlanetId:safeHome.id,missionType:"return",fleet:escorts,
       routeSystems:route.systems,routeLegDistances:route.legDistances,distance:route.distance,
       travelSeconds,arrivesAt:new Date(Date.now()+travelSeconds*1000)
      }});
     }else{
      // Respaldo sin ruta: acreditar solo en un planeta propio validado.
      for(const [type,qty] of Object.entries(escorts))await tx.ship.upsert({where:{playerId_planetId_shipType:{playerId,planetId:safeHome.id,shipType:type}},create:{playerId,planetId:safeHome.id,shipType:type,quantity:qty},update:{quantity:{increment:qty}}});
     }
    }
    if(!arrival.success){await tx.fleetMovement.update({where:{id:current.id},data:{status:"failed"}});return;}
   } else if(current.missionType==="pirate_raid"){
    const defenderPlayerId=target.mainOwnerId||target.ownerId;
    // Las naves piratas nunca se depositan directamente en una base que
    // haya sido colonizada. Si falta una ruta, quedan en un retorno pendiente.
    const returnPirateFleet=async(survivors:Record<string,number>)=>{
     const alive=Object.fromEntries(Object.entries(survivors).filter(([,qty])=>Number(qty)>0));
     if(!Object.keys(alive).length)return;
     const [home,meeting]=await Promise.all([
      tx.planet.findUnique({where:{id:current.originPlanetId},include:{system:true}}),
      tx.planet.findUnique({where:{id:target.id},include:{system:true}})
     ]);
     if(home?.system&&meeting?.system){
      const route=await calculateHyperlaneDistance(playerId,meeting.system,home.system,tx);
      const speeds=Object.keys(alive).map(type=>shipCatalog[type]?.speed||60);
      const travelSeconds=fleetReturnTravelSeconds(route.distance,speeds);
      await tx.fleetMovement.create({data:{
       playerId,originPlanetId:target.id,targetPlanetId:home.id,missionType:"pirate_return",
       fleet:alive,routeSystems:route.systems,routeLegDistances:route.legDistances,
       distance:route.distance,travelSeconds,arrivesAt:new Date(Date.now()+travelSeconds*1000)
      }});
      return;
     }
     if(home&&isNeutralPirateBase(home.ownerId,home.mainOwnerId)){
      for(const [type,qty] of Object.entries(alive))await tx.ship.upsert({
       where:{playerId_planetId_shipType:{playerId,planetId:home.id,shipType:type}},
       create:{playerId,planetId:home.id,shipType:type,quantity:qty},
       update:{quantity:{increment:qty}}
      });
      return;
     }
     // Sin base neutral ni ruta válida, conservar las naves en un movimiento
     // de espera. pirate_return buscará una guarida neutral al reintentarlo.
     await tx.fleetMovement.create({data:{
      playerId,originPlanetId:target.id,targetPlanetId:target.id,missionType:"pirate_return",
      fleet:alive,distance:0,travelSeconds:60,arrivesAt:new Date(Date.now()+60_000)
     }});
    };
    if(!defenderPlayerId||defenderPlayerId===playerId){
     await returnPirateFleet(fleet);
     await tx.fleetMovement.update({where:{id:current.id},data:{status:"failed"}});
     return;
    }
    const settledTarget=await settlePlanetEconomy(tx,target.id);
    if(!settledTarget){
     await returnPirateFleet(fleet);
     await tx.fleetMovement.update({where:{id:current.id},data:{status:"failed"}});
     return;
    }
    const garrison=await tx.ship.findMany({where:{playerId:defenderPlayerId,planetId:target.id}});
    const defenderFleet=Object.fromEntries(garrison.filter(ship=>ship.quantity>0).map(ship=>[ship.shipType,ship.quantity]));
    const battle=resolveFleetBattle(fleet,defenderFleet,shipCatalog);
    const survivingCargo=Object.entries(battle.attacker.survivors).reduce((sum,[type,qty])=>sum+(shipCatalog[type]?.cargo||0)*(Number(qty)||0),0);
    const raid=resolvePirateRaidFromBattle(battle,{
     iron:settledTarget.iron,titanium:settledTarget.titanium,uranium:settledTarget.uranium,
     crystal:settledTarget.crystal,fuel:settledTarget.fuel,food:settledTarget.food,
     credits:settledTarget.credits,energy:settledTarget.energy
    },survivingCargo);
    for(const [type,qty] of Object.entries(raid.battle.defender.lost)){
     await tx.ship.updateMany({where:{playerId:defenderPlayerId,planetId:target.id,shipType:type},data:{quantity:{decrement:qty}}});
    }
    await tx.planet.update({where:{id:target.id},data:{
     iron:{decrement:raid.loot.iron},titanium:{decrement:raid.loot.titanium},
     uranium:{decrement:raid.loot.uranium},crystal:{decrement:raid.loot.crystal},
     fuel:{decrement:raid.loot.fuel},food:{decrement:raid.loot.food},
     credits:{decrement:raid.loot.credits},energy:{decrement:raid.loot.energy}
    }});
    await tx.battleReport.create({data:{
     attackerMovementId:current.id,defenderMovementId:current.id,
     attackerPlayerId:playerId,defenderPlayerId,targetPlanetId:target.id,
     outcome:raid.battle.attackerWon?"pirate_victory":"planet_defended",
     attackPower:raid.battle.attackPower,defensePower:raid.battle.defensePower,
     attackerLosses:raid.battle.attacker.lost,defenderLosses:raid.battle.defender.lost,
     loot:Object.fromEntries(Object.entries(raid.loot).map(([key,value])=>[key,value.toString()])),
     attackerSurvivors:raid.battle.attacker.survivors
    }});
    await returnPirateFleet(raid.battle.attacker.survivors);
    await tx.fleetMovement.update({where:{id:current.id},data:{status:"completed"}});
   } else if(current.missionType==="pirate_return"){
    // Las bases piratas ocupan mundos neutrales: no deben pasar por la
    // validación de propiedad reservada a las flotas de jugadores.
    const pirate=await tx.player.findUnique({where:{id:playerId},select:{commanderName:true}});
    if(pirate?.commanderName!=="Corsarios del Vacío")return;
    if(target.ownerId||target.mainOwnerId){
     // Si alguien colonizó la guarida durante el regreso, buscar otro mundo neutral.
     const fallback=await tx.planet.findFirst({
      where:{id:{not:target.id},ownerId:null,mainOwnerId:null,systemId:{not:null}},
      include:{system:true},orderBy:{createdAt:"asc"}
     });
     if(!fallback?.system||!target.system){await tx.fleetMovement.update({where:{id:current.id},data:{arrivesAt:fleetMovementRetryAt(new Date(),3600)}});return;} // Conservar la flota hasta tener una base neutral.
     const route=await calculateHyperlaneDistance(playerId,target.system,fallback.system,tx);
     const returningFleet=Object.fromEntries(Object.entries(fleet).filter(([type,qty])=>!type.startsWith("_")&&Number(qty)>0));
     const speeds=Object.keys(returningFleet).map(type=>shipCatalog[type]?.speed||60);
     const travelSeconds=fleetReturnTravelSeconds(route.distance,speeds);
     await tx.fleetMovement.create({data:{
      playerId,originPlanetId:target.id,targetPlanetId:fallback.id,missionType:"pirate_return",
      fleet:returningFleet,routeSystems:route.systems,routeLegDistances:route.legDistances,
      distance:route.distance,travelSeconds,arrivesAt:new Date(Date.now()+travelSeconds*1000)
     }});
     await tx.fleetMovement.update({where:{id:current.id},data:{status:"completed"}});
     return;
    }
    for(const [type,qty] of Object.entries(fleet)){
     if(type.startsWith("_")||qty<=0)continue;
     await tx.ship.upsert({
      where:{playerId_planetId_shipType:{playerId,planetId:target.id,shipType:type}},
      create:{playerId,planetId:target.id,shipType:type,quantity:qty},
      update:{quantity:{increment:qty}}
     });
    }
   } else if(shouldTransferFleetOnArrival(current.missionType)){
    const targetStillOwned=target.ownerId===playerId||target.mainOwnerId===playerId;
    if(!targetStillOwned){
     // El planeta pudo cambiar de dueño durante el viaje. No depositar naves
     // del jugador en un mundo enemigo: redirigirlas al origen propio o capital.
     const [origin,capital]=await Promise.all([
      tx.planet.findFirst({where:{id:current.originPlanetId,OR:[{ownerId:playerId},{mainOwnerId:playerId}]},include:{system:true}}),
      tx.planet.findFirst({where:{mainOwnerId:playerId},include:{system:true}})
     ]);
     const safeHome=selectSafeFleetReturnPlanet(origin,capital,playerId);
     if(!safeHome){await tx.fleetMovement.update({where:{id:current.id},data:{arrivesAt:fleetMovementRetryAt(new Date())}});return;} // Conservar el movimiento y las naves hasta disponer de un destino propio.
     const survivingFleet=Object.fromEntries(Object.entries(fleet).filter(([type,qty])=>!type.startsWith("_")&&Number(qty)>0));
     if(safeHome){
      if(target.system&&safeHome.system&&Object.keys(survivingFleet).length){
       const route=await calculateHyperlaneDistance(playerId,target.system,safeHome.system,tx);
       const speeds=Object.keys(survivingFleet).map(type=>shipCatalog[type]?.speed||60);
       const travelSeconds=fleetReturnTravelSeconds(route.distance,speeds);
       await tx.fleetMovement.create({data:{
        playerId,originPlanetId:target.id,targetPlanetId:safeHome.id,missionType:"return",
        fleet:survivingFleet,routeSystems:route.systems,routeLegDistances:route.legDistances,
        distance:route.distance,travelSeconds,arrivesAt:new Date(Date.now()+travelSeconds*1000)
       }});
      }else{
       for(const [type,qty] of Object.entries(survivingFleet))await tx.ship.upsert({
        where:{playerId_planetId_shipType:{playerId,planetId:safeHome.id,shipType:type}},
        create:{playerId,planetId:safeHome.id,shipType:type,quantity:qty},
        update:{quantity:{increment:qty}}
       });
      }
     }
     await tx.fleetMovement.update({where:{id:current.id},data:{status:"failed"}});
     return;
    }
    for(const [type,qty] of Object.entries(fleet))if(!type.startsWith("_")&&qty>0)await tx.ship.upsert({where:{playerId_planetId_shipType:{playerId,planetId:target.id,shipType:type}},create:{playerId,planetId:target.id,shipType:type,quantity:qty},update:{quantity:{increment:qty}}});
   } else {
    await tx.fleetMovement.update({where:{id:current.id},data:{status:"failed"}});
    return;
   }
   await tx.fleetMovement.update({where:{id:current.id},data:{status:"completed"}});
  },{isolationLevel:"Serializable",timeout:15000}));
 }
}

app.get("/api/galaxy/battles",async(req:AuthenticatedRequest,res)=>{
 if(!req.playerId)return res.status(401).json({error:"Sesión no válida."});
 const battles=await prisma.battleReport.findMany({where:{OR:[{attackerPlayerId:req.playerId},{defenderPlayerId:req.playerId}]},orderBy:{createdAt:"desc"},take:30});
 const playerIds=[...new Set(battles.flatMap(b=>[b.attackerPlayerId,b.defenderPlayerId]))];
 const [players,planets]=await Promise.all([
  prisma.player.findMany({where:{id:{in:playerIds}},select:{id:true,commanderName:true}}),
  prisma.planet.findMany({where:{id:{in:battles.map(b=>b.targetPlanetId)}},select:{id:true,name:true}})
 ]);
 const playerNames=new Map(players.map(p=>[p.id,p.commanderName])),planetNames=new Map(planets.map(p=>[p.id,p.name]));
 return res.json(serialize({battles:battles.map(b=>({id:b.id,isAttacker:b.attackerPlayerId===req.playerId,isPirateRaid:b.outcome==="pirate_victory"||b.outcome==="planet_defended",opponentName:playerNames.get(b.attackerPlayerId===req.playerId?b.defenderPlayerId:b.attackerPlayerId)||"Comandante",targetPlanetName:planetNames.get(b.targetPlanetId)||"Mundo",outcome:b.outcome,attackPower:b.attackPower,defensePower:b.defensePower,attackerLosses:b.attackerLosses,defenderLosses:b.defenderLosses,loot:b.loot||null,attackerSurvivors:b.attackerSurvivors||null,createdAt:b.createdAt}))}));
});

async function ensurePirateFleetContact(playerId:string) {
 const commanderName="Corsarios del Vacío";
 // El NPC es global: serializar su creación evita duplicados cuando dos
 // comandantes consultan contactos por primera vez al mismo tiempo.
 const pirate=await prisma.$transaction(async tx=>{
  await tx.$queryRaw`SELECT 1 AS locked FROM (SELECT pg_advisory_xact_lock(hashtext('imperio-galactico'), hashtext('corsarios-del-vacio'))) AS lock_guard`;
  const existing=await tx.player.findFirst({where:{commanderName}});
  return existing??tx.player.create({data:{commanderName}});
 });
 await settleFleetMovements(pirate.id);
 const target=await prisma.planet.findFirst({where:{OR:[{ownerId:playerId},{mainOwnerId:playerId}],systemId:{not:null}},include:{system:true},orderBy:{isMainPlanet:"desc"}});
 if(!target?.system)return;
 const targetSystem=target.system;
 await prisma.planetDiscovery.upsert({where:{playerId_planetId:{playerId,planetId:target.id}},create:{playerId,planetId:target.id},update:{}});
 const now=new Date();
 await prisma.$transaction(async tx=>{
  // Serializa la decisión por jugador y planeta: dos solicitudes simultáneas no pueden
  // observar la misma ausencia de incursión y crear dos flotas piratas.
  await tx.$queryRaw`SELECT 1 AS locked FROM (SELECT pg_advisory_xact_lock(hashtext(${playerId}), hashtext(${target.id}))) AS lock_guard`;
  const active=await tx.fleetMovement.findFirst({where:{playerId:pirate.id,targetPlanetId:target.id,missionType:"pirate_raid",status:"outbound",arrivesAt:{gt:now}}});
  if(active)return;
  const returning=await tx.fleetMovement.findFirst({where:{playerId:pirate.id,originPlanetId:target.id,missionType:{in:["return","pirate_return"]},status:"outbound"}});
  if(returning)return;
  const lastRaid=await tx.fleetMovement.findFirst({
   where:{playerId:pirate.id,targetPlanetId:target.id,missionType:"pirate_raid",status:{in:["completed","failed"]}},
   orderBy:{departedAt:"desc"},select:{departedAt:true}
  });
  if(isPirateRaidCooldownActive(lastRaid?.departedAt??null,now))return;
  const origin=await tx.planet.findFirst({where:{id:{not:target.id},ownerId:null,mainOwnerId:null,systemId:{not:null}},include:{system:true},orderBy:{createdAt:"asc"}});
  if(!origin?.system)return;
  const [ownedPlanets,ownedShips,research]=await Promise.all([
   tx.planet.findMany({where:{OR:[{ownerId:playerId},{mainOwnerId:playerId}]},select:{buildings:{select:{level:true}}}}),
   tx.ship.findMany({where:{playerId},select:{shipType:true,quantity:true}}),
   tx.researchProgress.findMany({where:{playerId},select:{level:true}})
  ]);
  const progressScore=pirateProgressScore({
   ships:aggregatePirateShipCounts(ownedShips),
   planetBuildingLevels:ownedPlanets.map(planet=>planet.buildings.reduce((sum,building)=>sum+building.level,0)),
   researchLevels:research.map(item=>item.level)
  },shipCatalog);
  const pirateFleet=buildPirateFleet(progressScore,shipCatalog).fleet;
  // Las incursiones piratas usan la misma red hiperespacial que el resto
  // de las flotas; así las rutas imperiales también afectan su distancia y tiempo.
  const route=await calculateHyperlaneDistance(pirate.id,origin.system,targetSystem,tx);
  const pirateSpeed=Math.min(...Object.keys(pirateFleet).map(type=>shipCatalog[type]?.speed||60));
  const travelSeconds=Math.max(900,Math.ceil(route.distance/pirateSpeed*3600));
  await tx.fleetMovement.create({data:{
   playerId:pirate.id,originPlanetId:origin.id,targetPlanetId:target.id,
   missionType:"pirate_raid",fleet:pirateFleet,
   routeSystems:route.systems,routeLegDistances:route.legDistances,distance:route.distance,
   travelSeconds,departedAt:now,arrivesAt:new Date(now.getTime()+travelSeconds*1000)
  }});
 });
}

app.get("/api/galaxy/contacts",async(req:AuthenticatedRequest,res)=>{
 if(!req.playerId)return res.status(401).json({error:"Sesión no válida."});
 await settleFleetMovements(req.playerId);
 await ensurePirateFleetContact(req.playerId);
 const discoveries=await prisma.planetDiscovery.findMany({where:{playerId:req.playerId},select:{planetId:true}});
 const planetIds=discoveries.map(item=>item.planetId);
 if(!planetIds.length)return res.json({contacts:[]});
 const contacts=await prisma.fleetMovement.findMany({
  where:{playerId:{not:req.playerId},missionType:{in:["colonize","pirate_raid"]},status:"outbound",arrivesAt:{gt:new Date()},targetPlanetId:{in:planetIds}},
  include:{player:{select:{commanderName:true}},targetPlanet:{select:{id:true,name:true}}},
  orderBy:{arrivesAt:"asc"},take:50
 });
 return res.json({contacts:contacts.map(item=>({id:item.id,missionType:item.missionType,arrivesAt:item.arrivesAt,targetPlanet:item.targetPlanet,commanderName:item.player.commanderName}))});
});

app.post("/api/galaxy/interceptions/preview",async(req:AuthenticatedRequest,res)=>{
 if(!req.playerId)return res.status(401).json({error:"Sesión no válida."});
 const parsed=z.object({
  contactMovementId:z.string().min(1),
  originPlanetId:z.string().min(1),
  fleet:z.object({fighter:z.number().int().min(0).max(100),corvette:z.number().int().min(0).max(100),frigate:z.number().int().min(0).max(100),cruiser:z.number().int().min(0).max(100)})
 }).safeParse(req.body);
 if(!parsed.success)return res.status(400).json({error:"Datos de intercepción inválidos."});
 const selected=Object.entries(parsed.data.fleet).filter(([,qty])=>qty>0) as [string,number][];
 if(!selected.length)return res.status(400).json({error:"Seleccioná al menos una nave militar."});
 try{
  const now=new Date();
  const [contact,origin,ships]=await Promise.all([
   prisma.fleetMovement.findFirst({where:{id:parsed.data.contactMovementId,playerId:{not:req.playerId},missionType:{in:["colonize","pirate_raid"]},status:"outbound",arrivesAt:{gt:now}},include:{targetPlanet:{include:{system:true}}}}),
   prisma.planet.findFirst({where:{id:parsed.data.originPlanetId,OR:[{ownerId:req.playerId},{mainOwnerId:req.playerId}]},include:{system:true}}),
   prisma.ship.findMany({where:{playerId:req.playerId,planetId:parsed.data.originPlanetId,shipType:{in:selected.map(([type])=>type)}}})
  ]);
  if(!contact||!contact.targetPlanet?.system)throw new Error("CONTACT_EXPIRED");
  if(!origin?.system)throw new Error("ORIGIN_INVALID");
  for(const [type,qty] of selected){const available=ships.find(s=>s.shipType===type)?.quantity??0;if(available<qty)throw new Error("SHIPS_REQUIRED");}
  const {distance}=await calculateHyperlaneDistance(req.playerId!,origin.system,contact.targetPlanet.system);
  const speed=Math.min(...selected.map(([type])=>shipCatalog[type].speed));
  const quantity=selected.reduce((sum,[,qty])=>sum+qty,0);
  const travelSeconds=Math.max(60,Math.ceil(distance/speed*3600));
  const remainingSeconds=Math.max(0,Math.ceil((contact.arrivesAt.getTime()-now.getTime())/1000));
  const fuelRequired=Math.ceil(distance*quantity*3);
  if(origin.fuel<BigInt(fuelRequired))throw new Error("FUEL_REQUIRED");
  return res.json({canReach:travelSeconds<remainingSeconds,distance,travelSeconds,remainingSeconds,fuelRequired});
 }catch(error){
  const code=error instanceof Error?error.message:"";
  const messages:Record<string,string>={CONTACT_EXPIRED:"El convoy ya no está disponible; actualizá los contactos.",ORIGIN_INVALID:"El planeta de salida no pertenece a tu imperio o no está situado en el mapa.",SHIPS_REQUIRED:"No tenés esa cantidad de naves militares en el planeta elegido.",FUEL_REQUIRED:"El planeta de salida no tiene combustible suficiente para esa intercepción."};
  return res.status(400).json({error:messages[code]??"No se pudo calcular la intercepción."});
 }
});

app.post("/api/galaxy/interceptions/launch",async(req:AuthenticatedRequest,res)=>{
 if(!req.playerId)return res.status(401).json({error:"Sesión no válida."});
 const parsed=z.object({contactMovementId:z.string().min(1),originPlanetId:z.string().min(1),fleet:z.object({fighter:z.number().int().min(0).max(100),corvette:z.number().int().min(0).max(100),frigate:z.number().int().min(0).max(100),cruiser:z.number().int().min(0).max(100)})}).safeParse(req.body);
 if(!parsed.success)return res.status(400).json({error:"Orden de intercepción inválida."});
 const selected=Object.entries(parsed.data.fleet).filter(([,qty])=>qty>0) as [string,number][];
 if(!selected.length)return res.status(400).json({error:"Seleccioná al menos una nave militar."});
 try{
  const movement=await retrySerializableTransaction(()=>prisma.$transaction(async tx=>{
   const [contact,origin,ships]=await Promise.all([
    tx.fleetMovement.findFirst({where:{id:parsed.data.contactMovementId,playerId:{not:req.playerId!},missionType:{in:["colonize","pirate_raid"]},status:"outbound",arrivesAt:{gt:new Date()}},include:{targetPlanet:{include:{system:true}}}}),
    tx.planet.findFirst({where:{id:parsed.data.originPlanetId,OR:[{ownerId:req.playerId!},{mainOwnerId:req.playerId!}]},include:{system:true}}),
    tx.ship.findMany({where:{playerId:req.playerId!,planetId:parsed.data.originPlanetId,shipType:{in:selected.map(([type])=>type)}}})
   ]);
   if(!contact||!contact.targetPlanet?.system)throw new Error("CONTACT_EXPIRED");
   if(!origin?.system)throw new Error("ORIGIN_INVALID");
   for(const [type,qty] of selected)if((ships.find(s=>s.shipType===type)?.quantity??0)<qty)throw new Error("SHIPS_REQUIRED");
   const {distance,systems,legDistances}=await calculateHyperlaneDistance(req.playerId!,origin.system,contact.targetPlanet.system,tx)
   const speed=Math.min(...selected.map(([type])=>shipCatalog[type].speed));
   const quantity=selected.reduce((sum,[,qty])=>sum+qty,0);
   const travelSeconds=Math.max(60,Math.ceil(distance/speed*3600));
   const remainingSeconds=Math.max(0,Math.ceil((contact.arrivesAt.getTime()-Date.now())/1000));
   if(travelSeconds>=remainingSeconds)throw new Error("TOO_LATE");
   const fuel=BigInt(Math.ceil(distance*quantity*3));
   if(origin.fuel<fuel)throw new Error("FUEL_REQUIRED");
   for(const [type,qty] of selected)await tx.ship.update({where:{playerId_planetId_shipType:{playerId:req.playerId!,planetId:origin.id,shipType:type}},data:{quantity:{decrement:qty}}});
   await tx.planet.update({where:{id:origin.id},data:{fuel:{decrement:fuel}}});
   return tx.fleetMovement.create({data:{playerId:req.playerId!,originPlanetId:origin.id,targetPlanetId:contact.targetPlanet.id,missionType:"intercept",fleet:{...parsed.data.fleet,_targetMovementId:contact.id},routeSystems:systems,routeLegDistances:legDistances,distance,travelSeconds,arrivesAt:new Date(Date.now()+travelSeconds*1000)}});
  },{isolationLevel:"Serializable",timeout:15000}));
  return res.status(201).json(serialize(movement));
 }catch(error){
  const code=error instanceof Error?error.message:"";
  const messages:Record<string,string>={CONTACT_EXPIRED:"El convoy ya no está disponible; actualizá los contactos.",ORIGIN_INVALID:"El planeta de salida no pertenece a tu imperio o no está situado en el mapa.",SHIPS_REQUIRED:"No tenés suficientes naves militares en el origen.",FUEL_REQUIRED:"No hay combustible suficiente para ida y regreso.",TOO_LATE:"El convoy ya está demasiado cerca de su destino para alcanzarlo."};
  return res.status(400).json({error:messages[code]??"No se pudo despachar la intercepción."});
 }
});


app.get("/api/galaxy/routes",async(req:AuthenticatedRequest,res)=>{
 if(!req.playerId)return res.status(401).json({error:"Sesión no válida."});
 const [owned,discovered,planetDiscoveries,routes]=await Promise.all([
  prisma.planet.findMany({where:{OR:[{ownerId:req.playerId},{mainOwnerId:req.playerId}],systemId:{not:null}},select:{system:{include:{sector:true}}}}),
  prisma.systemDiscovery.findMany({where:{playerId:req.playerId},include:{system:{include:{sector:true}}}}),
  prisma.planetDiscovery.findMany({where:{playerId:req.playerId},include:{planet:{include:{system:{include:{sector:true}}}}}}),
  prisma.hyperlaneRoute.findMany({where:{playerId:req.playerId},include:{fromSystem:{include:{sector:true}},toSystem:{include:{sector:true}}},orderBy:{createdAt:"desc"}})
 ]);
 const ownMap=new Map(owned.filter(x=>x.system).map(x=>[x.system!.id,{id:x.system!.id,name:x.system!.name,sectorName:x.system!.sector.name}]));
 const discoveredMap=new Map<string,{id:string;name:string;sectorName:string}>();
 const discoveredPlanets=planetDiscoveries.filter(item=>item.planet.system).map(item=>({id:item.planet.id,name:item.planet.name,systemId:item.planet.system!.id,systemName:item.planet.system!.name,sectorName:item.planet.system!.sector.name,planetType:item.planet.planetType,habitability:item.planet.habitability,size:item.planet.size,orbit:item.planet.orbit,discoveredAt:item.discoveredAt})).sort((a,b)=>a.sectorName.localeCompare(b.sectorName)||a.systemName.localeCompare(b.systemName)||a.name.localeCompare(b.name));
 for(const item of discovered)discoveredMap.set(item.system.id,{id:item.system.id,name:item.system.name,sectorName:item.system.sector.name});
 for(const item of planetDiscoveries)if(item.planet.system)discoveredMap.set(item.planet.system.id,{id:item.planet.system.id,name:item.planet.system.name,sectorName:item.planet.system.sector.name});
 const graph=new Map<string,Array<{to:string;cost:number}>>();
 for(const route of routes){
  const cost=route.distance*0.45;
  if(!graph.has(route.fromSystemId))graph.set(route.fromSystemId,[]);
  if(!graph.has(route.toSystemId))graph.set(route.toSystemId,[]);
  graph.get(route.fromSystemId)!.push({to:route.toSystemId,cost});
  graph.get(route.toSystemId)!.push({to:route.fromSystemId,cost});
 }
 const systemNames=new Map<string,string>();
 for(const [id,system] of ownMap)systemNames.set(id,system.name);
 for(const [id,system] of discoveredMap)systemNames.set(id,system.name);
 const networkPaths:Array<{fromSystemId:string;toSystemId:string;fromName:string;toName:string;systems:string[];distance:number;segments:number}>=[];
 for(const [originId,origin] of ownMap){
  const distances=new Map<string,number>([[originId,0]]);
  const previous=new Map<string,string>();
  const pending=new Set<string>([originId]);
  while(pending.size){
   let current:string|undefined;
   for(const id of pending)if(current===undefined||(distances.get(id)??Infinity)<(distances.get(current)??Infinity))current=id;
   if(!current)break;
   pending.delete(current);
   for(const edge of graph.get(current)??[]){
    const candidate=(distances.get(current)??Infinity)+edge.cost;
    if(candidate<(distances.get(edge.to)??Infinity)){
     distances.set(edge.to,candidate);previous.set(edge.to,current);pending.add(edge.to);
    }
   }
  }
  for(const [targetId,target] of discoveredMap){
   const distance=distances.get(targetId);
   if(distance===undefined||targetId===originId)continue;
   const path=[targetId];let cursor=targetId;
   while(cursor!==originId){const parent=previous.get(cursor);if(!parent)break;path.unshift(parent);cursor=parent;}
   if(path[0]!==originId)continue;
   networkPaths.push({fromSystemId:originId,toSystemId:targetId,fromName:origin.name,toName:target.name,systems:path.map(id=>systemNames.get(id)??"Sistema desconocido"),distance:Number(distance.toFixed(2)),segments:path.length-1});
  }
 }
 return res.json(serialize({ownedSystems:[...ownMap.values()],discoveredSystems:[...discoveredMap.values()],discoveredPlanets,routes,networkPaths}));
});
app.post("/api/galaxy/routes/preview",async(req:AuthenticatedRequest,res)=>{
 if(!req.playerId)return res.status(401).json({error:"Sesión no válida."});
 const parsed=z.object({fromSystemId:z.string().min(1),toSystemId:z.string().min(1)}).safeParse(req.body);
 if(!parsed.success)return res.status(400).json({error:"Elegí los dos sistemas para calcular el trayecto."});
 try{
  if(parsed.data.fromSystemId===parsed.data.toSystemId)return res.status(400).json({error:"Elegí dos sistemas diferentes."});
  const [originPlanet,discovered,planetDiscovery,from,to]=await Promise.all([
   prisma.planet.findFirst({where:{systemId:parsed.data.fromSystemId,OR:[{ownerId:req.playerId},{mainOwnerId:req.playerId}]},select:{id:true}}),
   prisma.systemDiscovery.findUnique({where:{playerId_systemId:{playerId:req.playerId,systemId:parsed.data.toSystemId}}}),
   prisma.planetDiscovery.findFirst({where:{playerId:req.playerId,planet:{systemId:parsed.data.toSystemId}},select:{id:true}}),
   prisma.starSystem.findUnique({where:{id:parsed.data.fromSystemId},include:{sector:true}}),
   prisma.starSystem.findUnique({where:{id:parsed.data.toSystemId},include:{sector:true}})
  ]);
  if(!originPlanet)return res.status(403).json({error:"El sistema de origen debe contener un planeta propio."});
  if(!discovered&&!planetDiscovery)return res.status(403).json({error:"Primero tenés que descubrir el sistema de destino."});
  if(!from||!to)return res.status(404).json({error:"No se encontró uno de los sistemas."});
  const alternatives=await calculateHyperlaneAlternatives(req.playerId,from,to);
  const allIds=[...new Set(alternatives.flatMap(route=>route.systems))];
  const systems=allIds.length?await prisma.starSystem.findMany({where:{id:{in:allIds}},select:{id:true,name:true,sector:{select:{name:true}}}}):[];
  const byId=new Map(systems.map(system=>[system.id,system]));
  const routes=alternatives.map(route=>({distance:Number(route.distance.toFixed(2)),systems:route.systems.map(id=>{const system=byId.get(id);return {id,name:system?.name??"Sistema desconocido",sectorName:system?.sector.name??""};}),legDistances:route.legDistances.map(value=>Number(value.toFixed(2))),segments:route.legDistances.length,usesHyperlane:route.systems.length>2||route.legDistances.some(value=>value<Math.max(1,Math.hypot(from.x-to.x,from.y-to.y)))}));
  return res.json(serialize({from:{id:from.id,name:from.name,sectorName:from.sector.name},to:{id:to.id,name:to.name,sectorName:to.sector.name},...routes[0],alternatives:routes}));
 }catch(error){
  console.error("No se pudo calcular la vista previa de ruta:",error);
  return res.status(503).json({error:"No se pudo calcular el trayecto. Intentá nuevamente."});
 }
});
app.post("/api/galaxy/routes",async(req:AuthenticatedRequest,res)=>{
 if(!req.playerId)return res.status(401).json({error:"Sesión no válida."});
 const parsed=z.object({fromSystemId:z.string().min(1),toSystemId:z.string().min(1)}).safeParse(req.body);
 if(!parsed.success)return res.status(400).json({error:"Elegí los dos sistemas para establecer la ruta."});
 try{
  const route=await retrySerializableTransaction(()=>prisma.$transaction(async tx=>{
   if(parsed.data.fromSystemId===parsed.data.toSystemId)throw new Error("SAME_SYSTEM");
   const [origin,discovered,existing,from,to]=await Promise.all([
    tx.planet.findFirst({where:{systemId:parsed.data.fromSystemId,OR:[{ownerId:req.playerId!},{mainOwnerId:req.playerId!}]},orderBy:{credits:"desc"}}),
    tx.systemDiscovery.findUnique({where:{playerId_systemId:{playerId:req.playerId!,systemId:parsed.data.toSystemId}}}),
    tx.hyperlaneRoute.findFirst({where:{playerId:req.playerId!,OR:[{fromSystemId:parsed.data.fromSystemId,toSystemId:parsed.data.toSystemId},{fromSystemId:parsed.data.toSystemId,toSystemId:parsed.data.fromSystemId}]}}),
    tx.starSystem.findUnique({where:{id:parsed.data.fromSystemId},include:{sector:true}}),
    tx.starSystem.findUnique({where:{id:parsed.data.toSystemId},include:{sector:true}})
   ]);
   const planetDiscovery=discovered?null:await tx.planetDiscovery.findFirst({where:{playerId:req.playerId!,planet:{systemId:parsed.data.toSystemId}}});
   if(!origin)throw new Error("ORIGIN_NOT_OWNED");
   if(!discovered&&!planetDiscovery)throw new Error("TARGET_NOT_DISCOVERED");
   if(existing)throw new Error("ROUTE_EXISTS");
   if(!from||!to)throw new Error("SYSTEM_MISSING");
   if(origin.credits<2000n||origin.fuel<1000n||origin.crystal<500n)throw new Error("RESOURCES");
   const distance=Math.max(1,Math.hypot(from.x-to.x,from.y-to.y));
   await tx.planet.update({where:{id:origin.id},data:{credits:{decrement:2000n},fuel:{decrement:1000n},crystal:{decrement:500n}}});
   return tx.hyperlaneRoute.create({data:{playerId:req.playerId!,fromSystemId:from.id,toSystemId:to.id,distance},include:{fromSystem:true,toSystem:true}});
  },{isolationLevel:"Serializable",timeout:15000}));
  return res.status(201).json(serialize({route}));
 }catch(error){
  const code=error instanceof Error?error.message:"";
  const messages:Record<string,string>={SAME_SYSTEM:"Elegí dos sistemas diferentes.",ORIGIN_NOT_OWNED:"El sistema de origen debe contener un planeta propio.",TARGET_NOT_DISCOVERED:"Primero tenés que descubrir el sistema de destino.",ROUTE_EXISTS:"Ya existe una ruta imperial entre esos sistemas.",SYSTEM_MISSING:"No se encontró uno de los sistemas.",RESOURCES:"El planeta de origen necesita 2.000 créditos, 1.000 de combustible y 500 de cristal."};
  return res.status(400).json({error:messages[code]??"No se pudo establecer la ruta."});
 }
});

app.get("/api/galaxy/movements",async(req:AuthenticatedRequest,res)=>{
 if(!req.playerId)return res.status(401).json({error:"Sesión no válida."});
 await settleFleetMovements(req.playerId);
 const movements=await prisma.fleetMovement.findMany({where:{playerId:req.playerId,status:"outbound"},include:{originPlanet:{select:{id:true,name:true,system:{select:{id:true,name:true,x:true,y:true}}}},targetPlanet:{select:{id:true,name:true,system:{select:{id:true,name:true,x:true,y:true}}}}},orderBy:{arrivesAt:"asc"},take:40});
 const enrichedRoutes=await Promise.all(movements.map(async m=>{
  let routeSystems=Array.isArray(m.routeSystems)?m.routeSystems.map(String):[];
  let routeLegDistances=Array.isArray(m.routeLegDistances)?m.routeLegDistances.map(Number):[];
  let distance=Number(m.distance||0);
  const from=m.originPlanet?.system,to=m.targetPlanet?.system;
  if((routeSystems.length<2||!routeLegDistances.length||distance<=0)&&from&&to){
   const calculated=await calculateHyperlaneDistance(req.playerId!,from,to);
   routeSystems=calculated.systems;
   routeLegDistances=calculated.legDistances;
   distance=calculated.distance;
  }
  return {...m,routeSystems,routeLegDistances,distance};
 }));
 const routeIds=[...new Set(enrichedRoutes.flatMap(m=>m.routeSystems))];
 const routeRecords=routeIds.length?await prisma.starSystem.findMany({where:{id:{in:routeIds}},select:{id:true,name:true}}):[];
 const routeNames=new Map(routeRecords.map(s=>[s.id,s.name]));
 const enriched=enrichedRoutes.map(m=>({...m,routeSystemNames:m.routeSystems.map(id=>routeNames.get(String(id))??"Sistema desconocido")}));
 res.json(serialize({movements:enriched}));
});

app.post("/api/galaxy/move",async(req:AuthenticatedRequest,res)=>{
 if(!req.playerId)return res.status(401).json({error:"Sesión no válida."});
 const parsed=z.object({originPlanetId:z.string().min(1),targetPlanetId:z.string().min(1),shipType:z.string().min(2),quantity:z.number().int().min(1).max(1000)}).safeParse(req.body);
 if(!parsed.success)return res.status(400).json({error:"Movimiento de flota inválido."});
 const def=shipCatalog[parsed.data.shipType];if(!def)return res.status(400).json({error:"Tipo de nave desconocido."});
 try{
  const movement=await retrySerializableTransaction(()=>prisma.$transaction(async tx=>{
   const [origin,target,ships]=await Promise.all([
    tx.planet.findFirst({where:{id:parsed.data.originPlanetId,OR:[{ownerId:req.playerId!},{mainOwnerId:req.playerId!}]},include:{system:true}}),
    tx.planet.findFirst({where:{id:parsed.data.targetPlanetId,OR:[{ownerId:req.playerId!},{mainOwnerId:req.playerId!}]},include:{system:true}}),
    tx.ship.findUnique({where:{playerId_planetId_shipType:{playerId:req.playerId!,planetId:parsed.data.originPlanetId,shipType:parsed.data.shipType}}})
   ]);
   if(!origin||!target)throw new Error("PLANET_FORBIDDEN");
   if(origin.id===target.id)throw new Error("SAME_PLANET");
   if(!origin.system||!target.system)throw new Error("SYSTEM_MISSING");
   if(!ships||ships.quantity<parsed.data.quantity)throw new Error("SHIPS_REQUIRED");
   const {distance,systems,legDistances}=await calculateHyperlaneDistance(req.playerId!,origin.system,target.system,tx)
   const travelSeconds=Math.max(60,Math.ceil(distance/def.speed*3600));
   const fuel=fleetMovementFuelCost(distance,parsed.data.quantity);
   if(origin.fuel<fuel)throw new Error("FUEL_REQUIRED");
   await tx.ship.update({where:{id:ships.id},data:{quantity:{decrement:parsed.data.quantity}}});
   await tx.planet.update({where:{id:origin.id},data:{fuel:{decrement:fuel}}});
   return tx.fleetMovement.create({data:{playerId:req.playerId!,originPlanetId:origin.id,targetPlanetId:target.id,missionType:"transfer",fleet:{[parsed.data.shipType]:parsed.data.quantity},routeSystems:systems,routeLegDistances:legDistances,distance,travelSeconds,arrivesAt:new Date(Date.now()+travelSeconds*1000)}});
  },{isolationLevel:"Serializable",timeout:15000}));
  return res.status(201).json(serialize(movement));
 }catch(error){const code=error instanceof Error?error.message:"";const messages:Record<string,string>={PLANET_FORBIDDEN:"El origen y el destino deben ser planetas propios.",SAME_PLANET:"Elegí un planeta de destino distinto.",SYSTEM_MISSING:"Ambos planetas deben estar ubicados en el mapa.",SHIPS_REQUIRED:"No tenés suficientes naves de ese tipo en el origen.",FUEL_REQUIRED:"No hay combustible suficiente para el viaje."};return res.status(400).json({error:messages[code]??"No se pudo iniciar el movimiento."});}
});

app.post("/api/galaxy/colonize",async(req:AuthenticatedRequest,res)=>{
 if(!req.playerId)return res.status(401).json({error:"Sesión no válida."});
 const parsed=z.object({originPlanetId:z.string().min(1),targetPlanetId:z.string().min(1),colonizers:z.number().int().min(1).max(20),escorts:z.object({fighter:z.number().int().min(0).max(100).default(0),corvette:z.number().int().min(0).max(100).default(0),frigate:z.number().int().min(0).max(100).default(0),cruiser:z.number().int().min(0).max(100).default(0)}).default({fighter:0,corvette:0,frigate:0,cruiser:0})}).safeParse(req.body);
 if(!parsed.success)return res.status(400).json({error:"Orden de colonización inválida."});
 try{
  const movement=await retrySerializableTransaction(()=>prisma.$transaction(async tx=>{
   const [origin,target,colonizer,discovery,progress,count]=await Promise.all([
    tx.planet.findFirst({where:{id:parsed.data.originPlanetId,OR:[{ownerId:req.playerId!},{mainOwnerId:req.playerId!}]},include:{system:true}}),
    tx.planet.findUnique({where:{id:parsed.data.targetPlanetId},include:{system:true}}),
    tx.ship.findUnique({where:{playerId_planetId_shipType:{playerId:req.playerId!,planetId:parsed.data.originPlanetId,shipType:"colonizer"}}}),
    tx.planetDiscovery.findUnique({where:{playerId_planetId:{playerId:req.playerId!,planetId:parsed.data.targetPlanetId}}}),
    tx.researchProgress.findUnique({where:{playerId_technologyId:{playerId:req.playerId!,technologyId:"advanced_colonization"}}}),
    tx.planet.count({where:{OR:[{ownerId:req.playerId!},{mainOwnerId:req.playerId!}]}})
   ]);
   if(!origin||!origin.system)throw new Error("PLANET_FORBIDDEN");
   if(!target||!target.system)throw new Error("TARGET_MISSING");
   if(target.ownerId||target.mainOwnerId||target.habitability<=0)throw new Error("TARGET_UNAVAILABLE");
   if(!discovery)throw new Error("NOT_DISCOVERED");
   if(count>=3+(progress?.level??0))throw new Error("COLONY_LIMIT");
   if(!colonizer||colonizer.quantity<parsed.data.colonizers)throw new Error("COLONIZERS_REQUIRED");
   const fleet:Record<string,number>={colonizer:parsed.data.colonizers};
   for(const [type,qty] of Object.entries(parsed.data.escorts))if(qty>0)fleet[type]=qty;
   for(const [type,qty] of Object.entries(fleet)){const available=await tx.ship.findUnique({where:{playerId_planetId_shipType:{playerId:req.playerId!,planetId:origin.id,shipType:type}}});if(!available||available.quantity<qty)throw new Error("ESCORTS_REQUIRED");}
   const speed=Math.min(...Object.keys(fleet).map(type=>shipCatalog[type].speed));
   const {distance,systems,legDistances}=await calculateHyperlaneDistance(req.playerId!,origin.system,target.system,tx)
   const travelSeconds=Math.max(60,Math.ceil(distance/speed*3600));
   const fuel=colonizationFuelCost(distance,fleet);
   if(origin.fuel<fuel)throw new Error("FUEL_REQUIRED");
   for(const [type,qty] of Object.entries(fleet))await tx.ship.update({where:{playerId_planetId_shipType:{playerId:req.playerId!,planetId:origin.id,shipType:type}},data:{quantity:{decrement:qty}}});
   await tx.planet.update({where:{id:origin.id},data:{fuel:{decrement:fuel}}});
   return tx.fleetMovement.create({data:{playerId:req.playerId!,originPlanetId:origin.id,targetPlanetId:target.id,missionType:"colonize",fleet,routeSystems:systems,routeLegDistances:legDistances,distance,travelSeconds,arrivesAt:new Date(Date.now()+travelSeconds*1000)}});
  },{isolationLevel:"Serializable",timeout:15000}));
  return res.status(201).json(serialize(movement));
 }catch(error){const code=error instanceof Error?error.message:"";const messages:Record<string,string>={PLANET_FORBIDDEN:"El origen debe ser un planeta propio con sistema asignado.",TARGET_MISSING:"No se encontró el mundo objetivo.",TARGET_UNAVAILABLE:"El mundo ya está ocupado o no admite colonias.",NOT_DISCOVERED:"Primero tenés que descubrir el sistema con una expedición.",COLONY_LIMIT:"Alcanzaste el límite de colonias. Investigá Colonización avanzada.",COLONIZERS_REQUIRED:"No tenés suficientes naves colonizadoras.",ESCORTS_REQUIRED:"No tenés suficientes naves para la escolta elegida.",FUEL_REQUIRED:"No hay combustible suficiente para el convoy."};return res.status(400).json({error:messages[code]??"No se pudo iniciar la colonización."});}
});

async function canAccessPlanet(planetId: string, playerId: string): Promise<boolean> {
  const count = await prisma.planet.count({
    where: { id: planetId, OR: [{ mainOwnerId: playerId }, { ownerId: playerId }] }
  });
  return count > 0;
}

async function settleOwnedPlanetEconomy(tx: Prisma.TransactionClient, planetId: string, playerId: string) {
  const owned = await tx.planet.findFirst({
    where: { id: planetId, OR: [{ ownerId: playerId }, { mainOwnerId: playerId }] },
    select: { id: true }
  });
  if (!owned) return null;
  return settlePlanetEconomy(tx, planetId);
}

app.get("/api/planets/:planetId/economy", async (req: AuthenticatedRequest, res) => {
  const planetId = req.params.planetId;
  if (typeof planetId !== "string") return res.status(400).json({ error: "Identificador de planeta inválido." });
  if (!req.playerId || !(await canAccessPlanet(planetId, req.playerId))) return res.status(403).json({ error: "No tenés acceso a ese planeta." });
  const planet = await retrySerializableTransaction(() => prisma.$transaction(tx => settleOwnedPlanetEconomy(tx, planetId, req.playerId!), { isolationLevel: "Serializable", timeout: 15000 }));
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
    const job = await retrySerializableTransaction(() => prisma.$transaction(async tx => {
      // La propiedad se revalida dentro de la transacción que descuenta recursos
      // y crea el trabajo; la comprobación previa por sí sola permite una carrera.
      const ownedPlanet = await tx.planet.findFirst({
        where: { id: planetId, OR: [{ ownerId: req.playerId! }, { mainOwnerId: req.playerId! }] },
        select: { id: true }
      });
      if (!ownedPlanet) throw new Error("PLANET_FORBIDDEN");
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
    }, { isolationLevel: "Serializable", timeout: 15000 }));
    return res.status(201).json(serialize(job));
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    const errors: Record<string, string> = {
      PLANET_FORBIDDEN: "El planeta ya no pertenece a tu imperio.",
      PLANET_NOT_FOUND: "Planeta no encontrado.",
      SAME_BUILDING_QUEUED: "Ya hay una mejora de este edificio en curso.",
      LEVEL_LIMIT: "El edificio alcanzó el nivel máximo de prueba (20).",
      QUEUE_FULL: "La cola admite hasta 2 construcciones simultáneas.",
      INSUFFICIENT_RESOURCES: "No hay recursos suficientes para ese nivel."
    };
    return res.status(code === "PLANET_FORBIDDEN" ? 403 : code === "PLANET_NOT_FOUND" ? 404 : 400).json({ error: errors[code] ?? "No se pudo iniciar la construcción. Si persiste, revisá los logs de Railway." });
  }
});

app.get("/api/planets/:planetId/summary", async (req: AuthenticatedRequest, res) => {
  const planetId = req.params.planetId;
  if (typeof planetId !== "string") return res.status(400).json({ error: "Identificador de planeta inválido." });
  if (!req.playerId || !(await canAccessPlanet(planetId, req.playerId))) return res.status(403).json({ error: "No tenés acceso a ese planeta." });
  const planet = await retrySerializableTransaction(() => prisma.$transaction(tx => settleOwnedPlanetEconomy(tx, planetId, req.playerId!), { isolationLevel: "Serializable", timeout: 15000 }));
  if (!planet) return res.status(404).json({ error: "Planeta no encontrado." });
  const logistics = await prisma.researchProgress.findUnique({ where: { playerId_technologyId: { playerId: req.playerId!, technologyId: "imperial_logistics" } } });
  const capacity = storageCapacityFor(planet.buildings, logistics?.level ?? 0);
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
  await retrySerializableTransaction(() => prisma.$transaction(tx => settleResearch(tx, playerId), { isolationLevel: "Serializable", timeout: 15000 }));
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
      nextDurationSeconds: researchDuration(definition.id, level + 1, levels.computing ?? 0) };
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
    const job = await retrySerializableTransaction(() => prisma.$transaction(async tx => {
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
      const computingLevel = levels.computing ?? 0;
      if (planet.iron < cost.iron || planet.titanium < cost.titanium || planet.crystal < cost.crystal || planet.uranium < cost.uranium) throw new Error("INSUFFICIENT_RESOURCES");
      await tx.planet.update({ where: { id: planet.id }, data: {
        iron: { decrement: cost.iron }, titanium: { decrement: cost.titanium },
        crystal: { decrement: cost.crystal }, uranium: { decrement: cost.uranium }
      } });
      const now = new Date();
      return tx.researchJob.create({ data: {
        playerId, planetId: planet.id, technologyId: definition.id, targetLevel,
        startedAt: now, completesAt: new Date(now.getTime() + researchDuration(definition.id, targetLevel, computingLevel) * 1000),
        status: "researching"
      } });
    }, { isolationLevel: "Serializable", timeout: 15000 }));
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

app.get("/api/registry", async (req: AuthenticatedRequest, res) => {
  if (!req.playerId) return res.status(401).json({ error: "Sesión no válida." });
  try {
    const [constructions, research, missions, discoveries, galacticEvents, fleetMovements] = await Promise.all([
      prisma.constructionJob.findMany({ where: { status: "completed", planet: { is: { OR: [{ ownerId: req.playerId }, { mainOwnerId: req.playerId }] } } }, include: { planet: { select: { name: true } } }, orderBy: { completesAt: "desc" }, take: 50 }),
      prisma.researchJob.findMany({ where: { playerId: req.playerId, status: "completed" }, include: { planet: { select: { name: true } } }, orderBy: { completesAt: "desc" }, take: 50 }),
      prisma.fleetMission.findMany({ where: { playerId: req.playerId, status: "completed" }, include: { targetSystem: { select: { name: true } }, originPlanet: { select: { name: true } } }, orderBy: { returnsAt: "desc" }, take: 50 }),
      prisma.systemDiscovery.findMany({ where: { playerId: req.playerId }, include: { system: { select: { name: true } } }, orderBy: { discoveredAt: "desc" }, take: 50 }),
      prisma.galacticEvent.findMany({ where: { status: "completed" }, orderBy: { endsAt: "desc" }, take: 50 }),
      prisma.fleetMovement.findMany({ where: { playerId: req.playerId, status: { in: ["completed", "failed"] } }, include: { originPlanet: { select: { name: true } }, targetPlanet: { select: { name: true } } }, orderBy: { departedAt: "desc" }, take: 50 })
    ]);
    const registryRouteIds = [...new Set(fleetMovements.flatMap(m => Array.isArray(m.routeSystems) ? m.routeSystems.map(String) : []))];
    const registryRouteRecords = registryRouteIds.length ? await prisma.starSystem.findMany({ where: { id: { in: registryRouteIds } }, select: { id: true, name: true } }) : [];
    const registryRouteNames = new Map(registryRouteRecords.map(system => [system.id, system.name]));
    const enrichedFleetMovements = fleetMovements.map(m => ({ ...m, routeSystemNames: Array.isArray(m.routeSystems) ? m.routeSystems.map(id => registryRouteNames.get(String(id)) ?? "Sistema desconocido") : [] }));
    const entries = [
      ...constructions.map(x => ({ type: "construction", title: "Construcción completada", description: x.planet.name + " · " + x.buildingType + " nivel " + x.targetLevel, date: x.completesAt })),
      ...research.map(x => ({ type: "research", title: "Investigación completada", description: x.planet.name + " · " + x.technologyId + " nivel " + x.targetLevel, date: x.completesAt })),
      ...missions.map(x => ({ type: "exploration", title: "Expedición completada", description: x.originPlanet.name + " · Exploración de " + x.targetSystem.name + " · " + x.quantity + " exploradoras", date: x.returnsAt ?? x.discoveredAt ?? x.departedAt })),
      ...discoveries.map(x => ({ type: "discovery", title: "Nuevo sistema descubierto", description: x.system.name, date: x.discoveredAt })),
      ...galacticEvents.map(x => ({ type: "event", title: "Acontecimiento galáctico", description: x.title + " · " + x.description, date: x.endsAt }))
    ].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()).slice(0, 100);
    return res.json(serialize({ entries, fleetMovements: enrichedFleetMovements }));
  } catch (error) {
    console.error("No se pudo cargar el registro imperial:", error);
    return res.status(503).json({ error: "No se pudo consultar el registro imperial." });
  }
});

app.get("/api/season", async (req: AuthenticatedRequest, res) => {
  if (!req.playerId) return res.status(401).json({ error: "Sesión no válida." });
  try {
    const overview = await getSeasonOverview(prisma, req.playerId);
    return res.json(serialize(overview));
  } catch (error) {
    console.error("No se pudo cargar la temporada:", error);
    return res.status(503).json({ error: "No se pudo consultar la temporada galáctica." });
  }
});

app.get("/api/buildings", (_req, res) => {
  res.json(Object.entries(buildingDefinitions).map(([type, definition]) => ({
    type, baseCost: serialize(definition.cost), baseDurationSeconds: definition.durationSeconds,
    hourlyProduction: definition.production
  })));
});

async function applyAetheriusarTestGrantOnce() {
  const playerId = "cmwzjtp0t0000p81oqoxowe1g";
  const planetId = "cmwzjtp0v0001p81ogvyq7oau";
  const grantId = "aetheriusar-exploration-colonization-20261129";
  const player = await prisma.player.findUnique({ where: { id: playerId }, select: { id: true, commanderName: true } });
  if (!player || player.commanderName.toLowerCase() !== "aetheriusar") {
    console.warn("Paquete de pruebas omitido: no se encontró el comandante Aetheriusar esperado.");
    return;
  }
  const applied = await prisma.$transaction(async (tx) => {
    const grant = await tx.testGrant.createMany({
      data: [{ id: grantId, playerId }],
      skipDuplicates: true
    });
    if (grant.count === 0) return false;

    const capital = await tx.planet.findFirst({ where: { id: planetId, mainOwnerId: playerId } });
    if (!capital) throw new Error("No se encontró la capital original de Aetheriusar; se cancela el paquete.");
    await tx.planet.update({
      where: { id: planetId },
      data: {
        iron: { increment: 100000n }, titanium: { increment: 50000n },
        crystal: { increment: 30000n }, uranium: { increment: 20000n },
        fuel: { increment: 50000n }, food: { increment: 50000n },
        credits: { increment: 100000n }, energy: { increment: 20000n }
      }
    });
    const fleet = [
      ["scout", 20], ["transport", 10], ["fighter", 10],
      ["corvette", 5], ["colonizer", 5]
    ] as const;
    for (const [shipType, quantity] of fleet) {
      await tx.ship.upsert({
        where: { playerId_planetId_shipType: { playerId, planetId, shipType } },
        create: { playerId, planetId, shipType, quantity },
        update: { quantity: { increment: quantity } }
      });
    }
    return true;
  });
  if (applied) {
    console.log("Paquete de pruebas de exploración y colonización aplicado una sola vez a Aetheriusar.");
  } else {
    console.log("El paquete de pruebas de Aetheriusar ya había sido aplicado; no se duplicó.");
  }
}

function serialize(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value, (_key, item) => typeof item === "bigint" ? item.toString() : item));
}

const port = Number(process.env.PORT ?? 3000);
app.listen(port, "0.0.0.0", () => {
  console.log(`Imperio Galáctico API escuchando en :${port}`);
  startRetentionCleanupScheduler();
  void registerTelegramWebhook();
  if (process.env.APP_ENV === "testing" && process.env.ENABLE_AETHERIUSAR_TEST_GRANT === "true") {
    void applyAetheriusarTestGrantOnce().catch(error => console.error("No se pudo aplicar el paquete de pruebas:", error));
  } else {
    console.info("Paquete de pruebas de Aetheriusar deshabilitado; requiere APP_ENV=testing y ENABLE_AETHERIUSAR_TEST_GRANT=true.");
  }
  void ensureActiveSeason(prisma).catch(error => console.error("No se pudo inicializar la temporada:", error));
  void ensureGalaxy(prisma).catch(error => console.error("No se pudo inicializar la galaxia:", error));
});
