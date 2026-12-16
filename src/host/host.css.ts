import { sharedCss } from "../viewer/shared.css";

export const hostCss = `${sharedCss}
:host { display:block; position:relative; overflow:hidden; background:var(--t-bg); color:var(--t-text); font-family: system-ui, -apple-system, "Hiragino Sans", sans-serif; }
tentacle-viewer { position:absolute; inset:0; display:block; background:transparent; pointer-events:none; }
.emptystage { position:absolute; inset:0; pointer-events:none; transition:transform 2s linear; }
.hoststage { position:absolute; inset:0; pointer-events:none; transition:transform 2s linear, opacity .35s ease, visibility .35s; }
.hoststage.booting { opacity:0; visibility:hidden; }
.hoststage.booting :is(.toolbtn, .bar, .themepanel, .feedpanel, .bombpanel), .hoststage.loading :is(.toolbtn, .bar, .themepanel, .feedpanel, .bombpanel), .emptystage.loading .hintlink { pointer-events:none; }
.hoststage.relay-list-only .chip .dot { display:none; }
.hoststage.relay-list-only .chip.down { opacity:1; }
.hoststage .toolbtn, .hoststage .bar, .hoststage .themepanel, .hoststage .feedpanel, .hoststage .bombpanel { pointer-events:auto; }
.themepanel, .feedpanel, .bombpanel { display:none; background:var(--t-panel-bg); border:var(--bw-1) solid var(--t-border);
  border-radius:var(--r-12); padding:var(--sp-8); box-shadow:0 10px 30px var(--t-shadow); pointer-events:auto;
  &[data-open] { display:block; } }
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
.toolbar { position:absolute; top:max(var(--sp-8), env(safe-area-inset-top)); right:max(calc(var(--ctl) + var(--sp-8) + var(--sp-12)), env(safe-area-inset-right)); display:flex; gap:var(--sp-8); z-index:40; }
.themebar[hidden] { display:none; }
.themebar { position:absolute; top:max(var(--sp-8), env(safe-area-inset-top)); right:max(var(--sp-12), env(safe-area-inset-right)); display:flex; gap:var(--sp-8); z-index:40; }
.feedbar { position:absolute; top:max(var(--sp-8), env(safe-area-inset-top)); left:max(var(--sp-12), env(safe-area-inset-left)); z-index:40;
  ui-popover[hidden] { display:none; } }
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
.chip.down { opacity:.55; }
.bombbar { position:absolute; left:max(var(--sp-12), env(safe-area-inset-left)); bottom:max(var(--sp-8), env(safe-area-inset-bottom)); z-index:40; }
.empty { position:absolute; inset:0; display:flex; flex-direction:column; gap:var(--sp-12); pointer-events:none;
  align-items:center; justify-content:center; z-index:1; transition:opacity .6s ease;
  &.hidden { opacity:0; .hintlink { pointer-events:none; } } }
.empty {
  .brand { font-size:var(--fs-19); font-weight:200; letter-spacing:.3em; margin-right:-.3em; opacity:.3;
    color:var(--t-brand); }
  .hint { font-size:var(--fs-13); letter-spacing:.06em; color:var(--t-hint); transition:opacity .3s ease;
    &.fading { opacity:0; }
    &[hidden] { display:none; } } }
`;
