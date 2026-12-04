import { elevatorFigures } from "./core/elevator.js";
import { hangingFigures } from "./core/hanging-skyhook.js";
const e = elevatorFigures();
for (const com of [1500e3,2000e3,2500e3]) { const g = hangingFigures({sunSync:false, tilt:0, comAlt:com, topAlt:5795e3, relAlt:5795e3}, null, e); console.log(com/1e3, JSON.stringify(g.diagnostic||{ok:g.ok,se:g.shareElevator})); }
