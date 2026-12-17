import { landscape, skyMode, weatherSymbol } from "./sky.mjs";
import { exposure, scenarios } from "./scoring.mjs";
import { estimate } from "./engine.mjs";

const storms = [
  ["Light snow", 35, 0.4, false, "Wet roads", "Above-freezing air reduces the snow contribution. Pavement temperature is unknown."],
  ["Winter storm", 24, 2.6, false, "Snow on rural links", "Snowfall near pickup raises exposure. Toggle rural routes to compare the estimate."],
  ["Freezing rain", 29, 0, true, "Ice potential", "Freezing rain raises exposure even with no snow. Treatment and traction are unknown."],
];
const el = id => document.getElementById(id);
const buttons = [...document.querySelectorAll("button")];
let selected = 1;
function render() {
  const [name,low,inches,ice,route,note] = storms[selected];
  buttons.forEach((button,i) => button.setAttribute("aria-pressed", i === selected));
  const rows = scenarios(exposure({ low, inches, ice, rural: el("rural").checked, winter: true }));
  el("sky").innerHTML = landscape(false, skyMode(name));
  el("weather").innerHTML = weatherSymbol(name,false) + low + "°F";
  el("conditions").textContent = name + "  ·  " + inches + " in snow";
  el("estimate").textContent = estimate(rows) + "%";
  el("route").textContent = route;
  el("note").textContent = note;
  el("weights").replaceChildren(...rows.map(({name,weight}) => {
    const row = document.createElement("div");
    row.innerHTML = '<span>'+name+'</span><progress aria-label="'+name+'" max="100" value="'+weight+'"></progress><strong>'+weight+'%</strong>';
    return row;
  }));
}
buttons.forEach((button,i) => button.onclick = () => { selected=i; render(); });
el("rural").onchange = render;
render();
