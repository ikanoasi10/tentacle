export const sharedCss = `
:host, .themeroot, .hoststage {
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
:host([data-theme="light"]), .themeroot[data-theme="light"], .hoststage[data-theme="light"] {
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
.tip { background:var(--t-panel-bg); color:var(--t-text); border:var(--bw-1) solid var(--t-border); border-radius:var(--r-8); padding:var(--sp-4) var(--sp-8); font-size:var(--fs-12); box-shadow:0 8px 24px var(--t-shadow);
  &[hidden] { display:none; } }
.toolbtn { width:var(--ctl); height:var(--ctl); border-radius:50%; background:var(--t-toolbtn-bg);
  border:var(--bw-1) solid var(--t-border); color:var(--t-accent-text); font-size:var(--fs-16); cursor:pointer; opacity:.55;
  display:flex; align-items:center; justify-content:center; padding:0;
  &:hover { opacity:1; }
  &.attention { border-color:var(--t-accent); opacity:1; position:relative;
    &::after { content:""; position:absolute; inset:calc(var(--sp-2) * -1); border-radius:50%;
      border:var(--bw-1-5) solid var(--t-accent-clear); pointer-events:none; animation:nodepulse 2.4s ease-out infinite; } } }
.hintlink { pointer-events:auto; background:none; border:none; padding:0; font:inherit; color:var(--t-accent-text); text-decoration:underline; cursor:pointer; }
.portal-anchor { position:absolute; inset:0; z-index:39; pointer-events:none; }
@keyframes spin { to { transform:rotate(360deg); } }
@keyframes nodepulse { 0% { border-color:var(--t-accent-fade); transform:scale(1); } 100% { border-color:var(--t-accent-clear); transform:scale(1.6); } }
`;
