import {
  FADE_MS,
  IMAGE_FRAME_MAX_H_PX,
  IMAGE_FRAME_MAX_W_PX,
  STAGE_CENTER_X,
  STAGE_CENTER_Y,
} from "../constants";

export const css = `
:host {
  --t-bg:radial-gradient(1200px 700px at 50% 42%, #101827 0%, #07090f 60%);
  --t-text:#e6edf3;
  --t-panel-bg:#0b101d;
  --t-border:#26314a;
  --t-border-strong:#33507f;
  --t-toolbtn-bg:#0f1521;
  --t-chip-bg:#111724;
  --t-chip-text:#dbe7fa;
  --t-card-bg:#0e1525;
  --t-btn-bg:#22345a;
  --t-btn-text:#dbe7fa;
  --t-btn2-bg:#1b2740;
  --t-btn2-border:#2f3d5e;
  --t-accent:#57a7ff;
  --t-accent-bg:#1f6fd6;
  --t-accent-fade:#57a7ff77;
  --t-accent-clear:#57a7ff00;
  --t-accent-text:#a9c6f5;
  --t-muted:#6f87ad;
  --t-badge-bg:rgba(0,0,0,.55);
  --t-badge-text:#fff;
  --t-faint:#7d8aa0;
  --t-chip-btn:#8b98ad;
  --t-dot-off:#666;
  --t-dot-dead:#41506a;
  --t-input-bg:#0d1320;
  --t-node-bg:#12203a;
  --t-node-border:#386ec0;
  --t-node-icon:#7db4ff;
  --t-cw:#c9a35f;
  --t-slash:#62738c;
  --t-brand:#3d5a85;
  --t-hint:#6a82a6;
  --t-shadow:#000a;
  --t-shadow-sm:#0009;
  --t-label-shadow:#000;
  --t-on-accent:#ffffff;
  --t-avatar-fallback:#7d94b8;
  --t-avatar-bg:#22345a;
  --t-statusbar-bg:transparent;
}
:host([data-theme="light"]) {
  --t-bg:radial-gradient(1200px 700px at 50% 42%, #e9eff2 0%, #dae3e6 60%);
  --t-text:#14171a;
  --t-panel-bg:#e8eff1;
  --t-border:#b9cbd4;
  --t-border-strong:#8fa9b8;
  --t-toolbtn-bg:#e8eef0;
  --t-chip-bg:#ebf1f2;
  --t-chip-text:#14171a;
  --t-card-bg:#dae3e6;
  --t-btn-bg:#0d6fc4;
  --t-btn-text:#ffffff;
  --t-btn2-bg:#eef3f5;
  --t-btn2-border:#b9cbd4;
  --t-accent:#0d6fc4;
  --t-accent-bg:#0d6fc4;
  --t-accent-fade:#0d6fc455;
  --t-accent-clear:#0d6fc400;
  --t-accent-text:#2f6b8a;
  --t-muted:#536471;
  --t-badge-bg:rgba(0,0,0,.55);
  --t-badge-text:#fff;
  --t-faint:#52667a;
  --t-chip-btn:#536471;
  --t-dot-off:#a8bec9;
  --t-dot-dead:#b7c9d2;
  --t-input-bg:#e7edef;
  --t-node-bg:#dae3e6;
  --t-node-border:#0d6fc4;
  --t-node-icon:#0d6fc4;
  --t-cw:#855a0a;
  --t-slash:#7e97a3;
  --t-brand:#7e97a3;
  --t-hint:#52667a;
  --t-shadow:#33505f26;
  --t-shadow-sm:#33505f1f;
  --t-label-shadow:#ffffffcc;
  --t-on-accent:#ffffff;
  --t-avatar-fallback:#7d94b8;
  --t-avatar-bg:#22345a;
  --t-statusbar-bg:#07090f;
}
:host {
  --sp-2:2px;
  --sp-4:4px;
  --sp-6:6px;
  --sp-8:8px;
  --sp-12:12px;
  --sp-16:16px;
  --fs-11:11px;
  --fs-12:12px;
  --fs-13:13px;
  --fs-14:14px;
  --fs-16:16px;
  --fs-19:19px;
  --r-4:4px;
  --r-8:8px;
  --r-12:12px;
  --r-16:16px;
  --r-pill:999px;
  --ctl:34px;
  --bw-1:1px;
  --bw-1-5:1.5px;
  --bw-2:2px;
  --ctl-sm:22px;
  --sz-card:430px;
  --sz-panel-w:560px;
  --sz-panel-h:640px;
  --sz-node:104px;
  --sz-node-box:56px;
  --sz-input:210px;
  --sz-boot:84px;
  --sz-switch:38px;
  --sz-knob:16px;
  --sz-packet:3.5px;
  --sz-packet-sm:2.2px;
  --sz-color-input:36px;
  --sz-spinner:11px;
  --sz-loader:28px;
  --sz-node-lift:34px;
  --sz-slash-out:7px;
  --sz-note-line:14px;
  --sz-boot-msg:20px;
  --sz-rise:5px;
  --sz-sr:1px;
}
:is(button, a, input, select, textarea, label, summary, [data-slot]) { touch-action:manipulation; -webkit-tap-highlight-color:transparent; }
:is(a, button, input, select, summary, textarea, [data-slot]):focus-visible { outline:var(--bw-2) solid var(--t-accent); outline-offset:var(--sp-2); }
:is(input, textarea, select):focus-visible { border-color:var(--t-accent); }
::selection { background:var(--t-accent-bg); color:var(--t-on-accent); }
.themepanel, .feedpanel, .bombpanel { display:none; background:var(--t-panel-bg); border:var(--bw-1) solid var(--t-border);
  border-radius:var(--r-12); padding:var(--sp-8); box-shadow:0 10px 30px var(--t-shadow); pointer-events:auto;
  &[data-open] { display:block; } }
.tip { background:var(--t-panel-bg); color:var(--t-text); border:var(--bw-1) solid var(--t-border); border-radius:var(--r-8); padding:var(--sp-4) var(--sp-8); font-size:var(--fs-12); box-shadow:0 8px 24px var(--t-shadow);
  &[hidden] { display:none; } }
.themepanel, .feedpanel {
  ui-segmented-control { display:inline-flex; gap:var(--sp-2); background:var(--t-input-bg);
    border:var(--bw-1) solid var(--t-border); border-radius:var(--r-pill); padding:var(--sp-2);
    --ui-border:var(--t-border); --ui-muted:var(--t-input-bg); --ui-muted-foreground:var(--t-muted);
    --ui-foreground:var(--t-text); --ui-background:var(--t-card-bg); --ui-input:var(--t-border);
    --ui-radius:var(--r-pill); --ui-font-size:var(--fs-13); }
  ui-segmented-control-item { padding:var(--sp-4) var(--sp-12); font-size:var(--fs-13); color:var(--t-muted);
    border-radius:var(--r-pill); cursor:pointer; user-select:none; white-space:nowrap;
    svg { display:block; }
    &[data-checked], &[aria-checked="true"] { background:var(--t-accent-bg); color:var(--t-on-accent); } } }
.customtheme { margin-top:var(--sp-8); display:grid; gap:var(--sp-6);
  &[hidden] { display:none; } }
.customrow { display:flex; align-items:center; justify-content:space-between; gap:var(--sp-12);
  font-size:var(--fs-13); color:var(--t-muted);
  span { display:flex; align-items:center; }
  input[type="color"] { width:var(--sz-color-input); height:var(--ctl-sm); padding:0; cursor:pointer;
    border:var(--bw-1) solid var(--t-muted); border-radius:var(--r-4); background:none; } }
:host { display:block; position:relative; overflow:hidden; background:
  var(--t-bg);
  color:var(--t-text); font-family: system-ui, -apple-system, "Hiragino Sans", sans-serif; }
.stage { position:absolute; inset:0; transition:transform 2s linear;
  &::before { content:""; position:absolute; top:0; left:0; right:0; height:env(safe-area-inset-top);
    background:var(--t-statusbar-bg); z-index:25; pointer-events:none; } }
.cards { position:absolute; inset:0; z-index:20; pointer-events:none;
  .card { pointer-events:auto; } }
svg.edges { position:absolute; inset:0; width:100%; height:100%; pointer-events:none; z-index:2;
  path { fill:none; stroke:var(--t-accent); stroke-width:1.2; opacity:.75;
    &.weak { stroke:var(--t-muted); stroke-width:.7; opacity:.5; }
    &.dotted { stroke-dasharray:0 5; stroke-linecap:round; animation:edgefade .7s ease-out; } } }
@keyframes edgefade { from { opacity:0; } to { opacity:.75; } }
.stage.egg svg.edges path.aboutlink { stroke:var(--t-muted); }
.toolbar { position:absolute; top:max(var(--sp-8), env(safe-area-inset-top)); right:max(calc(var(--ctl) + var(--sp-8) + var(--sp-12)), env(safe-area-inset-right)); display:flex; gap:var(--sp-8); z-index:40; }
.themebar[hidden] { display:none; }
.themebar { position:absolute; top:max(var(--sp-8), env(safe-area-inset-top)); right:max(var(--sp-12), env(safe-area-inset-right)); display:flex; gap:var(--sp-8); z-index:40; }
.feedbar { position:absolute; top:max(var(--sp-8), env(safe-area-inset-top)); left:max(var(--sp-12), env(safe-area-inset-left)); z-index:40;
  ui-popover[hidden] { display:none; } }
.toolbtn { width:var(--ctl); height:var(--ctl); border-radius:50%; background:var(--t-toolbtn-bg);
  border:var(--bw-1) solid var(--t-border); color:var(--t-accent-text); font-size:var(--fs-16); cursor:pointer; opacity:.55;
  display:flex; align-items:center; justify-content:center; padding:0;
  &:hover { opacity:1; }
  &.attention { border-color:var(--t-accent); opacity:1; position:relative;
    &::after { content:""; position:absolute; inset:calc(var(--sp-2) * -1); border-radius:50%;
      border:var(--bw-1-5) solid var(--t-accent-clear); pointer-events:none; animation:nodepulse 2.4s ease-out infinite; } } }
.portal-anchor { position:absolute; inset:0; z-index:39; pointer-events:none; }
.bar { max-width:min(92vw, var(--sz-panel-w)); max-height:min(75vh, var(--sz-panel-h)); display:none; gap:var(--sp-8); align-items:center; flex-wrap:wrap;
  color:var(--t-text); background:var(--t-panel-bg); border:var(--bw-1) solid var(--t-border); border-radius:var(--r-12); padding:var(--sp-12);
  box-shadow:0 10px 30px var(--t-shadow); pointer-events:auto; overflow-y:auto; scrollbar-gutter:stable;
  scrollbar-width:thin; scrollbar-color:var(--t-border-strong) transparent;
  &[data-open] { display:flex; }
  &::-webkit-scrollbar { width:var(--sp-8); }
  &::-webkit-scrollbar-thumb { background:var(--t-border-strong); border-radius:var(--r-4); }
  &::-webkit-scrollbar-track { background:transparent; } }
.bombpanel { padding:var(--sp-8) var(--sp-12); }
.armbtn { position:relative; overflow:hidden; display:inline-flex; align-items:center; gap:var(--sp-6);
  background:none; color:var(--t-muted); border:none; border-radius:var(--r-4);
  padding:var(--sp-4); font:inherit; font-size:var(--fs-12); cursor:pointer; opacity:.55;
  .armlabel { text-decoration:underline; }
  &.armed { opacity:1; }
  .armlabel { position:relative; }
  svg { display:block; position:relative; } }
.chips { display:contents; }
.import { flex-basis:100%; border-top:var(--bw-1) solid var(--t-border); padding-top:var(--sp-8);
  display:flex; flex-direction:column; gap:var(--sp-6);
  &[hidden] { display:none; }
  .row { display:flex; gap:var(--sp-6); align-items:center; }
  .note { font-size:var(--fs-11); color:var(--t-muted); min-height:var(--sz-note-line); } }
.hintlink { pointer-events:auto; background:none; border:none; padding:0; font:inherit; color:var(--t-accent-text); text-decoration:underline; cursor:pointer; }
.feedaccount-name { display:inline-flex; &[hidden] { display:none; } gap:var(--sp-4); align-items:center; }
.feedaccount { display:flex; flex-direction:column; gap:var(--sp-4); align-items:flex-start; margin-top:var(--sp-6); font-size:var(--fs-11); color:var(--t-muted); &[hidden] { display:none; } }
.loginbtn { background:var(--t-btn-bg); color:var(--t-btn-text); border:var(--bw-1) solid var(--t-border-strong); border-radius:var(--r-8);
  padding:var(--sp-4) var(--sp-8); font-size:var(--fs-13); cursor:pointer;
  &.loading { opacity:.75; pointer-events:none;
    &::after { content:""; display:inline-block; width:var(--sz-spinner); height:var(--sz-spinner);
      margin-left:var(--sp-8); vertical-align:-1px; border:var(--bw-2) solid var(--t-border-strong); border-top-color:var(--t-btn-text);
      border-radius:50%; animation:spin .7s linear infinite; } } }
.saverbox { flex-basis:100%; border-top:var(--bw-1) solid var(--t-border); padding-top:var(--sp-8);
  display:flex; flex-direction:column; gap:var(--sp-6);
  .note { font-size:var(--fs-11); color:var(--t-muted); } }
.saverrow { display:flex; align-items:center; gap:var(--sp-8); }
.saverlabel, .loginlabel { display:inline-flex; align-items:center; gap:var(--sp-6); font-size:var(--fs-13); color:var(--t-text);
  svg { color:var(--t-accent-text); } }
.saverbtn { display:inline-block; box-sizing:border-box; position:relative; width:var(--sz-switch); height:var(--ctl-sm); padding:0; border-radius:var(--r-pill);
  background:var(--t-chip-bg); border:var(--bw-1) solid var(--t-border-strong); cursor:pointer;
  .knob { position:absolute; top:50%; transform:translateY(-50%); left:var(--sp-2); width:var(--sz-knob); height:var(--sz-knob); border-radius:50%;
    background:var(--t-muted); transition:left .15s ease, background .15s ease; }
  &[data-checked] { background:var(--t-accent-bg); border-color:transparent;
    .knob { left:calc(var(--sz-switch) - var(--bw-1) * 2 - var(--sz-knob) - var(--sp-2)); background:var(--t-on-accent); } } }
@keyframes spin { to { transform:rotate(360deg); } }
.chip { display:inline-flex; gap:var(--sp-6); align-items:center; background:var(--t-chip-bg); color:var(--t-chip-text);
  border:var(--bw-1) solid var(--t-border); border-radius:var(--r-pill); padding:var(--sp-4) var(--sp-8); font-size:var(--fs-12);
  .dot { width:var(--sp-8); height:var(--sp-8); border-radius:50%; background:var(--t-dot-off);
    &.open { background:var(--t-accent); }
    &.connecting { background:var(--t-faint); }
    &.error, &.closed { background:var(--t-dot-dead); } }
  button { background:none; border:none; color:var(--t-chip-btn); cursor:pointer; font-size:var(--fs-13); padding:0; } }
.addbox { display:inline-flex; align-items:center; flex-basis:100%;
  ui-input-group { display:inline-flex; }
  input { background:var(--t-input-bg); border:var(--bw-1) solid var(--t-border); color:var(--t-text);
    border-radius:var(--r-8) 0 0 var(--r-8); padding:var(--sp-4) var(--sp-8); font-size:var(--fs-12); width:var(--sz-input); }
  button { background:var(--t-btn2-bg); border:var(--bw-1) solid var(--t-btn2-border); color:var(--t-text);
    border-radius:0 var(--r-8) var(--r-8) 0; border-left:none; padding:var(--sp-4) var(--sp-8); font-size:var(--fs-12); cursor:pointer; }
  input:focus-visible { position:relative; z-index:1; } }
.node { position:absolute; width:var(--sz-node); margin-left:calc(var(--sz-node) / -2); margin-top:calc(var(--sz-node-lift) * -1); z-index:10;
  text-align:center; cursor:grab; user-select:none; touch-action:none;
  &:active { cursor:grabbing; }
  .db { position:relative; width:var(--sz-node-box); height:var(--sz-node-box); margin:0 auto; border-radius:var(--r-12);
    background:var(--t-node-bg); border:var(--bw-1-5) solid var(--t-node-border); display:flex; align-items:center; justify-content:center;
    box-shadow:0 4px 18px var(--t-shadow-sm);
    svg { width:var(--ctl); height:var(--ctl); stroke:var(--t-node-icon); fill:none; stroke-width:1.2; } }
  .label { margin-top:var(--sp-4); font-size:var(--fs-11); color:var(--t-accent-text); word-break:break-all;
    text-shadow:0 1px 4px var(--t-label-shadow); line-height:1.25; }
  &.marked .label { text-decoration:underline; text-decoration-color:var(--t-accent);
    text-decoration-thickness:var(--bw-2); text-underline-offset:3px; } }
.chip.down { opacity:.55; }
.card { position:absolute; width:min(var(--sz-card), 42vw); z-index:20;
  background:var(--t-card-bg); border:var(--bw-1) solid var(--t-border-strong); border-radius:var(--r-12);
  padding:var(--sp-12) var(--sp-16); box-shadow:0 6px 18px var(--t-shadow); opacity:0;
  transform:translate(-50%,-50%) scale(.96); transition:opacity ${FADE_MS}ms ease, transform ${FADE_MS}ms ease, border-color .6s ease;
  &.extended { border-color:var(--t-accent); transition:opacity ${FADE_MS}ms ease, transform ${FADE_MS}ms ease, border-color 0s; }
  &.in { opacity:1; transform:translate(-50%,-50%) scale(1); }
  &.leaving .inner { opacity:0; transition:opacity .22s ease; }
  &.shrink { transform:translate(-50%,-50%) scale(.07); opacity:.18;
    transition:transform .32s cubic-bezier(.55,0,.2,1), opacity .32s ease; }
  &.gone { opacity:0; transition:opacity .18s ease; }
  &.about ui-avatar { cursor:pointer; } }
.boot { position:absolute; inset:0; z-index:61; display:flex; flex-direction:column; align-items:center;
  justify-content:center; gap:var(--sp-16); background:var(--t-bg); transition:opacity .35s ease;
  &.done { opacity:0; pointer-events:none; }
  img { width:var(--sz-boot); height:var(--sz-boot); border-radius:var(--r-16); } }
.loader { position:absolute; inset:0; z-index:60; display:flex; flex-direction:column; align-items:center;
  justify-content:center; gap:var(--sp-16); backdrop-filter:blur(var(--sp-4)); animation:loader-in .18s ease;
  &[hidden] { display:none; }
  .spin { width:var(--sz-loader); height:var(--sz-loader); border:var(--bw-2) solid var(--t-border-strong);
    border-top-color:var(--t-accent); border-radius:50%; animation:spin .7s linear infinite; } }
@keyframes loader-in { from { opacity:0; } }
.loadermsg { color:var(--t-hint); font-size:var(--fs-13); letter-spacing:.08em; }
.loaderstatus { position:absolute; width:var(--sz-sr); height:var(--sz-sr); overflow:hidden;
  clip-path:inset(50%); white-space:nowrap; }
.bootmsg { color:var(--t-hint); font-size:var(--fs-13); letter-spacing:.08em; height:var(--sz-boot-msg); opacity:0;
  transition:opacity .45s ease;
  &.on { opacity:1; } }
.stage.hosted .chip .dot { display:none; }
.stage.hosted .chip ui-button { display:none; }
.stage.hosted .chip.down { opacity:1; }
.stage.hosted .addbox { display:none; }
.stage.hosted .import { display:none; }
.stage.hosted:not(.stored) .bombbar { display:none; }
.card.about .licrow { cursor:pointer; text-decoration:underline; margin-top:var(--sp-2);
  background:none; border:none; padding:0; color:inherit; font:inherit; }
.licpanel { position:absolute; left:50%; top:50%; transform:translate(-50%,-50%); z-index:30;
  width:min(var(--sz-card), 92vw); max-height:62vh; overflow-y:auto; scrollbar-gutter:stable;
  scrollbar-width:thin; scrollbar-color:var(--t-border-strong) transparent;
  color:var(--t-text); background:var(--t-panel-bg); border:var(--bw-1) solid var(--t-border); border-radius:var(--r-12);
  padding:var(--sp-12) var(--sp-16); box-shadow:0 10px 30px var(--t-shadow); pointer-events:auto;
  &[hidden] { display:none; }
  .lictitle { font-size:var(--fs-14); font-weight:700; margin-bottom:var(--sp-8); }
  ui-accordion-item { border-top:var(--bw-1) solid var(--t-border); }
  ui-accordion-trigger button { background:none; border:none; width:100%; text-align:left;
    padding:var(--sp-8) 0; color:var(--t-text); font:inherit; font-size:var(--fs-12); cursor:pointer; }
  pre { white-space:pre-wrap; font-size:var(--fs-11); line-height:1.5; margin:var(--sp-4) 0 var(--sp-8); } }
.reaction-particle { position:absolute; z-index:25; pointer-events:none; will-change:transform,opacity; }
.reaction-glyph { display:block; line-height:1; background-size:contain; background-position:center; background-repeat:no-repeat; }
.reaction-custom { display:block; background:var(--t-muted);
  -webkit-mask-size:contain; mask-size:contain;
  -webkit-mask-repeat:no-repeat; mask-repeat:no-repeat;
  -webkit-mask-position:center; mask-position:center; }
.packet { position:absolute; left:0; top:0; width:var(--sz-packet); height:var(--sz-packet); border-radius:50%; z-index:5;
  background:var(--t-accent); opacity:.85;
  pointer-events:none; will-change:transform;
  &.weak { width:var(--sz-packet-sm); height:var(--sz-packet-sm); background:var(--t-muted); box-shadow:none; opacity:.55; } }
.node {
  .db {
    &::before { content:""; position:absolute; inset:calc(var(--bw-1-5) * -1); border-radius:var(--r-12);
      border:var(--bw-1-5) solid var(--t-accent-clear); pointer-events:none; }
    &.pulse::before { animation:nodepulse .55s ease-out; } } }
@keyframes nodepulse { 0% { border-color:var(--t-accent-fade); transform:scale(1); }
  100% { border-color:var(--t-accent-clear); transform:scale(1.6); } }
.card {
  .inner { opacity:0; transform:translateY(var(--sz-rise));
    transition:opacity .45s ease, transform .45s ease; }
  &.reveal .inner { opacity:1; transform:none; }
  header { display:flex; gap:var(--sp-8); align-items:center; margin-bottom:var(--sp-8); }
  .avatar { width:var(--ctl); height:var(--ctl); border-radius:50%; background:var(--t-avatar-bg);
    flex:none; display:flex; align-items:center; justify-content:center; font-size:var(--fs-16); overflow:hidden;
    img { width:100%; height:100%; object-fit:cover; }
    svg { fill:var(--t-avatar-fallback); } }
  .npubkey { display:inline-flex; flex:none; }
  .name { font-weight:600; font-size:var(--fs-14); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .npub { display:flex; align-items:center; gap:var(--sp-4); font-size:var(--fs-11); color:var(--t-faint); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .body { font-size:var(--fs-14); line-height:1.55; white-space:pre-wrap; word-break:break-word;
    display:-webkit-box; -webkit-line-clamp:6; -webkit-box-orient:vertical; overflow:hidden;
    &.cw { color:var(--t-cw); font-size:var(--fs-13); letter-spacing:.02em; }
    &.splat { display:flex; align-items:center; gap:var(--sp-6); color:var(--t-muted); }
    .mention { color:var(--t-accent); }
    img.emoji { height:1.3em; max-width:4em; object-fit:contain; vertical-align:-0.28em; } }
  .splaticon { display:inline-flex; flex:none;
    svg { fill:var(--t-muted); } }
  .quotebadge { display:inline-flex; align-items:center; gap:var(--sp-4); height:var(--ctl-sm); margin:0 var(--sp-2); padding:0 var(--sp-6); border:var(--bw-1) solid var(--t-border); border-radius:var(--r-4); background:var(--t-chip-bg); color:var(--t-muted); font-size:var(--fs-12); line-height:1; white-space:nowrap; vertical-align:1px;
    svg { fill:var(--t-muted); flex:none; } }
  .imgwrap { display:block; max-width:100%; margin:var(--sp-4) 0; }
  .bodyrow { display:flex; @media (orientation: portrait) { flex-direction:column; } gap:var(--sp-12); align-items:flex-start;
    .body { flex:1 1 auto; min-width:0; }
    .imgwrap { flex:0 1 auto; min-width:0; margin:0; } }
  .imgframe { display:block; width:${IMAGE_FRAME_MAX_W_PX}px; max-width:100%; aspect-ratio:${IMAGE_FRAME_MAX_W_PX}/${IMAGE_FRAME_MAX_H_PX}; border-radius:var(--r-8);
    background:var(--t-chip-bg); overflow:hidden; position:relative; }
  .imgthumb { display:block; width:100%; height:100%; object-fit:contain; opacity:0;
    transition:opacity .25s ease;
    &.ready { opacity:1; } }
  .imgbadge { position:absolute; right:var(--sp-6); bottom:var(--sp-6); padding:0 var(--sp-6); border-radius:var(--r-pill);
    background:var(--t-badge-bg); color:var(--t-badge-text); font-size:var(--fs-11); line-height:1.6; }
  footer { margin-top:var(--sp-8); font-size:var(--fs-11); color:var(--t-muted); display:flex; justify-content:space-between; } }
.aboutbar { position:absolute; right:max(var(--sp-12), env(safe-area-inset-right)); bottom:max(var(--sp-8), env(safe-area-inset-bottom)); z-index:40; }
.bombbar { position:absolute; left:max(var(--sp-12), env(safe-area-inset-left)); bottom:max(var(--sp-8), env(safe-area-inset-bottom)); z-index:40; }
.aboutlayer { position:absolute; inset:0; z-index:30; pointer-events:none; }
.card {
  &.about { left:calc(${STAGE_CENTER_X} * 100%); top:calc(${STAGE_CENTER_Y} * 100%);
    pointer-events:auto;
    footer { display:none; }
    .body a { color:var(--t-accent); } } }
.empty { position:absolute; inset:0; display:flex; flex-direction:column; gap:var(--sp-12); pointer-events:none;
  align-items:center; justify-content:center; z-index:1; transition:opacity .6s ease;
  &.hidden { opacity:0; } }
@keyframes statuspulse { 50% { opacity:.35; } }
.node {
  &[data-status="closed"], &[data-status="error"] {
    .db { opacity:.45; filter:saturate(.35); }
    .db::after { content:"";
      position:absolute; left:calc(var(--sz-slash-out) * -1); right:calc(var(--sz-slash-out) * -1); top:50%; height:var(--bw-2); margin-top:calc(var(--bw-2) / -2);
      background:var(--t-slash); transform:rotate(-38deg); border-radius:var(--r-pill); }
    .label { opacity:.5; } } }
.empty {
  .brand { font-size:var(--fs-19); font-weight:200; letter-spacing:.3em; margin-right:-.3em; opacity:.3;
    color:var(--t-brand); }
  .hint { font-size:var(--fs-13); letter-spacing:.06em; color:var(--t-hint); transition:opacity .3s ease;
    &.fading { opacity:0; }
    &[hidden] { display:none; } } }
`;
