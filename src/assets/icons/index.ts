import aboutIcon from "./about.svg?raw";
import bombIcon from "./bomb.svg?raw";
import burstIcon from "./burst.svg?raw";
import easyAddIcon from "./easy-add.svg?raw";
import globeIcon from "./globe.svg?raw";
import keyIcon from "./key.svg?raw";
import leafIcon from "./leaf.svg?raw";
import peopleIcon from "./people.svg?raw";
import relayIcon from "./relay.svg?raw";

export {
  aboutIcon,
  bombIcon,
  burstIcon,
  easyAddIcon,
  globeIcon,
  keyIcon,
  leafIcon,
  peopleIcon,
  relayIcon,
};

export function iconElement(svg: string, size = 17): SVGElement {
  const wrap = document.createElement("span");
  wrap.innerHTML = svg;
  const el = wrap.firstElementChild as SVGElement;
  el.setAttribute("width", String(size));
  el.setAttribute("height", String(size));
  return el;
}
