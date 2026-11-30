import type { PrismaClient } from "@prisma/client";

export const planetCatalog: Record<string, { name: string; icon: string; color: string; habitability: number; description: string; bonuses: Record<string, number> }> = {
 terrestre:{name:"Terrestre",icon:"🌍",color:"#54b88b",habitability:95,description:"Mundo equilibrado, ideal para grandes colonias.",bonuses:{food:.20}},
 desertico:{name:"Desértico",icon:"🏜️",color:"#d8a45c",habitability:55,description:"Desiertos ricos en titanio y combustibles.",bonuses:{titanium:.20,fuel:.10}},
 oceanico:{name:"Oceánico",icon:"🌊",color:"#4c9ee8",habitability:85,description:"Océanos extensos que favorecen alimentos y cristal.",bonuses:{food:.30,crystal:.10}},
 helado:{name:"Helado",icon:"❄️",color:"#9ed8ed",habitability:35,description:"Bajo el hielo se esconden reservas de combustible y uranio.",bonuses:{fuel:.20,uranium:.10}},
 volcanico:{name:"Volcánico",icon:"🌋",color:"#e87548",habitability:25,description:"Actividad geológica extrema, rica en hierro y uranio.",bonuses:{iron:.25,uranium:.20}},
 gaseoso:{name:"Gigante gaseoso",icon:"🪐",color:"#c49bdb",habitability:0,description:"No admite colonias de superficie; sus atmósferas son valiosas para recolectar gases.",bonuses:{fuel:.35,uranium:.15}},
 cristalino:{name:"Cristalino",icon:"💎",color:"#6edbd2",habitability:45,description:"Formaciones cristalinas naturales de gran valor industrial.",bonuses:{crystal:.40}},
 toxico:{name:"Tóxico",icon:"☣️",color:"#a9c45c",habitability:15,description:"Atmósfera hostil, con vetas concentradas de uranio.",bonuses:{uranium:.30,iron:.10}}
};
export const shipCatalog: Record<string, {name:string;icon:string;role:string;description:string;shipyard:number;cost:{iron:bigint;titanium:bigint;crystal:bigint;fuel:bigint};speed:number;cargo:number;attack:number;defense:number}> = {
 scout:{name:"Exploradora",icon:"🛰️",role:"Exploración",description:"Reconoce sistemas y analiza mundos.",shipyard:1,cost:{iron:900n,titanium:350n,crystal:120n,fuel:80n},speed:150,cargo:50,attack:5,defense:8},
 colonizer:{name:"Colonizadora",icon:"🚀",role:"Colonización",description:"Transporta módulos y población para fundar colonias. Vulnerable sin escolta.",shipyard:2,cost:{iron:3000n,titanium:1800n,crystal:900n,fuel:500n},speed:65,cargo:1200,attack:0,defense:20},
 transport:{name:"Transporte",icon:"📦",role:"Logística",description:"Traslada recursos entre planetas aliados.",shipyard:1,cost:{iron:1400n,titanium:500n,crystal:180n,fuel:150n},speed:85,cargo:5000,attack:0,defense:12},
 fighter:{name:"Caza interceptor",icon:"✦",role:"Combate",description:"Unidad veloz para escoltas e intercepciones.",shipyard:1,cost:{iron:1200n,titanium:700n,crystal:250n,fuel:180n},speed:180,cargo:20,attack:35,defense:18},
 corvette:{name:"Corbeta",icon:"🛸",role:"Escolta",description:"Buque versátil para proteger convoyes y colonizadoras.",shipyard:2,cost:{iron:3200n,titanium:1600n,crystal:650n,fuel:350n},speed:110,cargo:150,attack:95,defense:100},
 frigate:{name:"Fragata",icon:"🚢",role:"Combate",description:"Buque de línea ligero con potencia y blindaje superiores.",shipyard:3,cost:{iron:6500n,titanium:3800n,crystal:1500n,fuel:700n},speed:75,cargo:300,attack:220,defense:260},
 cruiser:{name:"Crucero",icon:"⚓",role:"Combate pesado",description:"Nave capital para dominar enfrentamientos estratégicos.",shipyard:5,cost:{iron:18000n,titanium:12000n,crystal:6000n,fuel:1800n},speed:45,cargo:800,attack:650,defense:800}
};
export function planetBonus(type:string,resource:string){return planetCatalog[type]?.bonuses[resource]??0}
export async function ensureGalaxy(prisma:PrismaClient){
 const names=["Núcleo de Orión","Frontera de Cygnus","Nebulosa de Eos","Borde de Andrómeda"];
 const regions=["nucleo","frontera","nebulosa","desconocida"];
 const types=["terrestre","desertico","oceanico","helado","volcanico","gaseoso","cristalino","toxico"];
 const stars=["amarilla","azul","roja","binaria","neutron"];
 for(let s=1;s<=4;s++){
  const sector=await prisma.sector.upsert({where:{number:s},update:{},create:{number:s,name:names[s-1],x:(s-1)%2*100,y:Math.floor((s-1)/2)*100,regionType:regions[s-1]}});
  for(let n=1;n<=4;n++){
   const system=await prisma.starSystem.upsert({where:{sectorId_number:{sectorId:sector.id,number:n}},update:{},create:{sectorId:sector.id,number:n,name:["Aster","Vega","Némesis","Helios"][n-1],x:Math.cos((n-1)*Math.PI/2)*42,y:Math.sin((n-1)*Math.PI/2)*42,starType:stars[(s+n)%stars.length]}});
   for(let p=1;p<=5;p++){
    const id=`world-${s}-${n}-${p}`,type=types[(s+n+p-3)%types.length];
    await prisma.planet.upsert({where:{id},update:{systemId:system.id},create:{id,name:`${["Aurelia","Kharon","Nereida","Vesper","Eldora"][p-1]} ${s}-${n}`,planetType:type,size:["pequeño","mediano","grande"][(s+n+p)%3],systemId:system.id,orbit:p,habitability:planetCatalog[type].habitability}});
   }
  }
 }
 // Vincula los planetas capitales ya existentes al mapa, sin duplicarlos ni modificar sus recursos.
 const home=await prisma.starSystem.findFirst({where:{sector:{number:1},number:1}});
 if(home) await prisma.planet.updateMany({where:{isMainPlanet:true,systemId:null},data:{systemId:home.id}});
}
