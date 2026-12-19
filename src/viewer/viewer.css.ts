import {
  FADE_MS,
  IMAGE_FRAME_MAX_H_PX,
  IMAGE_FRAME_MAX_W_PX,
  STAGE_CENTER_X,
  STAGE_CENTER_Y,
} from "../constants";

import { sharedCss } from "./shared.css";

export const css = `${sharedCss}
:host { display:block; position:relative; overflow:hidden; background:
  var(--t-bg);
  color:var(--t-text); font-family: system-ui, -apple-system, "Hiragino Sans", sans-serif; }
.themeroot { position:absolute; inset:0; background:var(--t-bg); color:var(--t-text); }
:host(.tentacle-loading) .themeroot { background:transparent; }
:host(.tentacle-loading) .tip { display:none; }
.stage { position:absolute; inset:0; color:var(--t-text); transition:transform 2s linear;
  &::before { content:""; position:absolute; top:0; left:0; right:0; height:env(safe-area-inset-top);
    background:var(--t-statusbar-bg); z-index:25; pointer-events:none; } }
.empty { position:absolute; inset:0; display:flex; flex-direction:column; gap:var(--sp-12); pointer-events:none;
  align-items:center; justify-content:center; z-index:1; transition:opacity .6s ease;
  &.hidden { opacity:0; .hintlink { pointer-events:none; } }
  &.loading .hintlink { pointer-events:none; } }
.empty {
  .brand { font-size:var(--fs-19); font-weight:200; letter-spacing:.3em; margin-right:-.3em; opacity:.3;
    color:var(--t-brand); }
  .hint { font-size:var(--fs-13); letter-spacing:.06em; color:var(--t-hint); transition:opacity .3s ease;
    &.fading { opacity:0; }
    &[hidden] { display:none; } } }
.cards { position:absolute; inset:0; z-index:20; pointer-events:none;
  .card:not(.leaving) { pointer-events:auto; } }
svg.edges { position:absolute; inset:0; width:100%; height:100%; pointer-events:none; z-index:2;
  path { fill:none; stroke:var(--t-accent); stroke-width:1.2; opacity:.75;
    &.weak { stroke:var(--t-muted); stroke-width:.7; opacity:.5; }
    &.dotted { stroke-dasharray:0 5; stroke-linecap:round; animation:edgefade .7s ease-out; } } }
@keyframes edgefade { from { opacity:0; } to { opacity:.75; } }
.stage.egg svg.edges path.aboutlink { stroke:var(--t-muted); }
.node { pointer-events:auto; position:absolute; width:var(--sz-node); margin-left:calc(var(--sz-node) / -2); margin-top:calc(var(--sz-node-lift) * -1); z-index:10;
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
.reaction-custom { display:block; }
.packet { position:absolute; left:0; top:0; width:var(--sz-packet); height:var(--sz-packet); border-radius:50%; z-index:5;
  background:var(--t-accent); opacity:.85;
  pointer-events:none; will-change:transform;
  &.weak { width:var(--sz-packet-sm); height:var(--sz-packet-sm); background:var(--t-muted); box-shadow:none; opacity:.55; } }
.node {
  .db {
    &::before { content:""; position:absolute; inset:calc(var(--bw-1-5) * -1); border-radius:var(--r-12);
      border:var(--bw-1-5) solid var(--t-accent-clear); pointer-events:none; }
    &.pulse::before { animation:nodepulse .55s ease-out; } } }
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
  .bodyrow { display:flex; gap:var(--sp-12); align-items:flex-start;
    .body { flex:1 1 auto; min-width:0; }
    .imgwrap { flex:0 1 auto; min-width:0; margin:0; }
    @media (orientation: portrait) { flex-direction:column;
      .imgwrap { align-self:center; } } }
  .imgframe { display:block; width:${IMAGE_FRAME_MAX_W_PX}px; max-width:100%; aspect-ratio:${IMAGE_FRAME_MAX_W_PX}/${IMAGE_FRAME_MAX_H_PX}; border-radius:var(--r-8);
    background:var(--t-chip-bg); overflow:hidden; position:relative; }
  .imgthumb { display:block; width:100%; height:100%; object-fit:contain; opacity:0;
    transition:opacity .25s ease;
    &.ready { opacity:1; } }
  .imgbadge { position:absolute; right:var(--sp-6); bottom:var(--sp-6); padding:0 var(--sp-6); border-radius:var(--r-pill);
    background:var(--t-badge-bg); color:var(--t-badge-text); font-size:var(--fs-11); line-height:1.6; }
  footer { margin-top:var(--sp-8); font-size:var(--fs-11); color:var(--t-muted); display:flex; justify-content:space-between; } }
.aboutbar { pointer-events:auto; position:absolute; right:max(var(--sp-12), env(safe-area-inset-right)); bottom:max(var(--sp-8), env(safe-area-inset-bottom)); z-index:40; }
.aboutlayer { position:absolute; inset:0; z-index:30; pointer-events:none; }
.card {
  &.about { left:calc(${STAGE_CENTER_X} * 100%); top:calc(${STAGE_CENTER_Y} * 100%);
    footer { display:none; }
    .body a { color:var(--t-accent); } }
  &.about:not(.leaving) { pointer-events:auto; } }
@keyframes statuspulse { 50% { opacity:.35; } }
.node {
  &[data-status="closed"], &[data-status="error"] {
    .db { opacity:.45; filter:saturate(.35); }
    .db::after { content:"";
      position:absolute; left:calc(var(--sz-slash-out) * -1); right:calc(var(--sz-slash-out) * -1); top:50%; height:var(--bw-2); margin-top:calc(var(--bw-2) / -2);
      background:var(--t-slash); transform:rotate(-38deg); border-radius:var(--r-pill); }
    .label { opacity:.5; } } }
`;
