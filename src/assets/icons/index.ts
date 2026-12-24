import aboutIcon from "./about.svg?raw";
import avatarIcon from "./avatar.svg?raw";
import bombIcon from "./bomb.svg?raw";
import burstIcon from "./burst.svg?raw";
import buzzIcon from "./buzz.svg?raw";
import checkIcon from "./check.svg?raw";
import copyIcon from "./copy.svg?raw";
import dropletIcon from "./droplet.svg?raw";
import easyAddIcon from "./easy-add.svg?raw";
import globeIcon from "./globe.svg?raw";
import keyIcon from "./key.svg?raw";
import layers1Icon from "./layers-1.svg?raw";
import layers2Icon from "./layers-2.svg?raw";
import layers3Icon from "./layers-3.svg?raw";
import leafIcon from "./leaf.svg?raw";
import loginConnectIcon from "./login-connect.svg?raw";
import loginExtensionIcon from "./login-extension.svg?raw";
import loginNosskeyIcon from "./login-nosskey.svg?raw";
import monitorIcon from "./monitor.svg?raw";
import moonIcon from "./moon.svg?raw";
import paletteIcon from "./palette.svg?raw";
import peopleIcon from "./people.svg?raw";
import quoteIcon from "./quote.svg?raw";
import relayIcon from "./relay.svg?raw";
import splatIcon from "./splat.svg?raw";
import sunIcon from "./sun.svg?raw";

export {
  aboutIcon,
  avatarIcon,
  bombIcon,
  burstIcon,
  buzzIcon,
  checkIcon,
  copyIcon,
  dropletIcon,
  easyAddIcon,
  globeIcon,
  keyIcon,
  layers1Icon,
  layers2Icon,
  layers3Icon,
  leafIcon,
  loginConnectIcon,
  loginExtensionIcon,
  loginNosskeyIcon,
  monitorIcon,
  moonIcon,
  paletteIcon,
  peopleIcon,
  quoteIcon,
  relayIcon,
  splatIcon,
  sunIcon,
};

export function iconElement(svg: string, size = 17): SVGElement {
  const wrap = document.createElement("span");
  wrap.innerHTML = svg;
  const el = wrap.firstElementChild as SVGElement;
  el.setAttribute("width", String(size));
  el.setAttribute("height", String(size));
  return el;
}
