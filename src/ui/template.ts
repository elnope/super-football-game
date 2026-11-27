export const GAME_TEMPLATE = `<div id="game-container">
  <canvas id="game-canvas"></canvas>
</div>

<!-- IN-MATCH BROADCAST HUD -->
<div id="hud">
  <div class="hud-top">
    <div class="scoreboard">
      <div class="sb-badge">WEB 26</div>
      <div class="sb-team"><span class="sb-swatch" id="sb-home-color"></span><span id="sb-home-name">RVL</span></div>
      <div class="sb-score"><span id="sb-home-score">0</span><span style="opacity:0.4">-</span><span id="sb-away-score">0</span></div>
      <div class="sb-team"><span id="sb-away-name">BHC</span><span class="sb-swatch" id="sb-away-color"></span></div>
      <div class="sb-clock"><span id="sb-clock">00:00</span><span class="sb-half" id="sb-half">1ST</span></div>
    </div>
    <div class="hud-top-right">
      <button class="hud-pill tactic-active" id="hud-tactic-pill" title="F1-F4 Tactical Presets">Tactic: Balanced</button>
      <button class="hud-pill" id="hud-cam-btn" title="Switch Camera (V)">Cam: Broadcast</button>
      <button class="hud-pill" id="hud-mute-btn" title="Toggle Audio">Sound: ON</button>
      <button class="hud-pill" id="hud-fs-btn" title="Fullscreen">Fullscreen</button>
      <button class="hud-pill" id="hud-pause-btn" title="Pause (Esc)">Pause</button>
      <div class="hud-pill fps-pill" id="hud-fps">60 FPS</div>
    </div>
  </div>

  <div class="hud-bottom">
    <div class="player-plate">
      <div class="pp-header">
        <span class="pp-name" id="pp-name">K. Mbappier</span>
        <span class="pp-meta" id="pp-meta">#9 ST</span>
      </div>
      <div class="bar-label"><span>Stamina</span><span id="stamina-val">100%</span></div>
      <div class="bar-track"><div class="bar-fill" id="stamina-fill"></div></div>
      <div class="bar-label"><span id="power-label">Power</span><span id="power-val">0%</span></div>
      <div class="bar-track"><div class="bar-fill" id="power-fill"></div></div>
    </div>

    <div class="minimap-wrap">
      <canvas id="minimap" width="210" height="136"></canvas>
    </div>

    <div class="controls-hint-mini" id="controls-hint-mini">
      <b>Arrows</b> Move/Aim · <b>E</b> Sprint · <b>C</b> Shield/Jockey · <b>C+E</b> Cancel/Fast Jockey<br/>
      <b>Attack:</b> <b>S</b> Pass · <b>W</b> Through · <b>A</b> Cross · <b>D</b> Shot · <b>D→S / A→S</b> Fake Shot/Cross<br/>
      <b>Defend:</b> <b>S/Tab</b> Switch · <b>Shift+Arrows</b> Dir Switch · <b>D</b> Contain/Mark · <b>Space</b> Standing Tackle (Hold: Contest) · <b>A</b> Slide · <b>Q</b> 2nd Press · <b>W</b> GK Rush<br/>
      <b>Shots:</b> <b>Z/Q/C+D</b> Finesse/Chip/Trivela · <b>Shift+D/Z/Q/C+D</b> Power/Knuckle/Dip/Rise · <b>F1-F4</b> Tactics · <b>F9</b> Debug
    </div>
  </div>
</div>

<div id="event-banner">
  <div class="eb-title" id="eb-title">GOAL!</div>
  <div class="eb-sub" id="eb-sub">K. Mbappier 24'</div>
</div>

<div id="replay-bar">
  <span>● INSTANT REPLAY (SLOW MOTION)</span>
  <button id="replay-skip-btn">Skip Replay (Space / Esc)</button>
</div>

<div id="touch-bar">
  <button class="touch-btn" data-touch="S">PASS</button>
  <button class="touch-btn" data-touch="W">THRU</button>
  <button class="touch-btn" data-touch="A">LOB</button>
  <button class="touch-btn" data-touch="D">SHOT</button>
</div>


<!-- DEVELOPER GAMEPLAY DEBUG OVERLAY (F9) -->
<div id="debug-overlay">
  <div class="dbg-h">Player Switching &amp; Input Latency</div>
  <div id="dbg-control"></div>
  <div class="dbg-h">Passing, Charge Pipeline &amp; Loose-Ball Recovery</div>
  <div id="dbg-pass"></div>
  <div class="dbg-h">Ball Physics, Aerodynamics &amp; Dribbling</div>
  <div id="dbg-phys"></div>
  <div class="dbg-h">Goalkeeper State Machine, Defense &amp; Restarts</div>
  <div id="dbg-gk"></div>
  <div class="dbg-h">Performance, Frame Pacing &amp; Anomaly Guard</div>
  <div id="dbg-gfx"></div>
  <div class="dbg-h">Recent Gameplay Events</div>
  <div id="dbg-events"></div>
</div>

<!-- REPEATABLE TRAINING SCENARIOS (Training Mode Only) -->
<div id="training-bar">
  <div class="tb-title">Training &amp; Ball Physics Lab</div>
  <button class="tb-btn" data-drill="ball_roll_lab">Lab A: Ball Roll (6-24 m/s)</button>
  <button class="tb-btn" data-drill="dribble_lab">Lab B: Dribble &amp; Shielding</button>
  <button class="tb-btn" data-drill="throw_in_lab">Lab D: Throw-In (IFAB Law 15)</button>
  <button class="tb-btn" data-drill="short_pass">1. Short Pass (5-30m)</button>
  <button class="tb-btn" data-drill="through_ball">2. Through Ball Into Space</button>
  <button class="tb-btn" data-drill="auto_receive">3. Auto-Receive &amp; 1st Touch</button>
  <button class="tb-btn" data-drill="first_touch_lab">Lab C: Aerial/Fast 1st Touch</button>
  <button class="tb-btn" data-drill="gk_low">4a. GK Drill: Low Corner Shot</button>
  <button class="tb-btn" data-drill="gk_high">4b. GK Drill: High Curve Shot</button>
  <button class="tb-btn" data-drill="gk_chip">4c. GK Drill: 1v1 Chip Shot</button>
  <button class="tb-btn" data-drill="tackle_phys">5. Physical Tackle &amp; Curve</button>
  <button class="tb-btn" data-drill="shot_lab">6. Shot Lab (All 9 Shot Types)</button>
</div>

<!-- MAIN MENU OVERLAY -->
<div class="overlay active" id="main-menu">
  <div class="menu-shell">
    <div class="menu-header">
      <div>
        <div class="brand-title">NEXT GEN WEB FOOTBALL 2026</div>
        <div class="brand-sub">11v11 3D Match Engine · FC Online Classic Controls · 60 Hz Physics</div>
      </div>
      <div class="menu-tabs">
        <button class="tab-btn active" data-tab="play">Quick Match</button>
        <button class="tab-btn" data-tab="teams">Teams &amp; Tactics</button>
        <button class="tab-btn" data-tab="controls">Controls</button>
        <button class="tab-btn" data-tab="settings">Settings</button>
      </div>
    </div>

    <!-- TAB: QUICK MATCH -->
    <div class="tab-pane active" id="tab-play">
      <div class="hero-grid">
        <div class="card">
          <h3>Matchday Setup</h3>
          <div class="form-row">
            <label>Home Team (You)</label>
            <select id="sel-home-team"></select>
          </div>
          <div class="form-row">
            <label>Away Team (AI)</label>
            <select id="sel-away-team"></select>
          </div>
          <div class="form-row">
            <label>Your Formation</label>
            <select id="sel-home-form">
              <option value="4-3-3">4-3-3 Wing Attack</option>
              <option value="4-2-3-1">4-2-3-1 Modern Press</option>
              <option value="4-4-2">4-4-2 Classic Balance</option>
              <option value="3-5-2">3-5-2 Wingback Overload</option>
            </select>
          </div>
          <div class="form-row">
            <label>AI Difficulty</label>
            <select id="sel-difficulty">
              <option value="amateur">Amateur</option>
              <option value="professional" selected>Professional</option>
              <option value="legend">Legend</option>
            </select>
          </div>
          <div class="form-row">
            <label>Half Length (Real Mins)</label>
            <select id="sel-half-mins">
              <option value="2">2 Minutes (Fast)</option>
              <option value="3" selected>3 Minutes (Standard)</option>
              <option value="5">5 Minutes (Full)</option>
            </select>
          </div>
          <div style="display:grid; grid-template-columns: 1.3fr 1fr; gap: 10px; margin-top: 16px;">
            <button class="btn-primary" id="btn-start-match" data-start="true">Kick Off 11v11</button>
            <button class="btn-secondary" id="btn-start-training">Free Training</button>
          </div>
        </div>

        <div class="card">
          <h3>FC Online Classic Controls</h3>
          <div style="font-size: 12px; line-height: 1.72; color: #cbd5e1;">
            <div><b style="color:var(--accent)">Movement:</b> Arrow Keys · <b>E</b> Sprint · <b>C</b> Close Control / Shield · <b>C+E</b> Cancel Action</div>
            <div><b style="color:var(--accent)">Passing:</b> <b>S</b> Short Pass · <b>W</b> Through Ball · <b>A</b> Lofted / Cross · <b>Q+S</b> One-Two · <b>Q+W</b> Lofted Through</div>
            <div><b style="color:var(--accent)">Feints:</b> <b>D → S</b> Fake Shot · <b>A → S</b> Fake Cross · <b>Shift + Arrows</b> Skill Moves · <b>Q</b> Trigger Run</div>
            <div><b style="color:var(--accent)">Shooting:</b> <b>D</b> Shot · <b>DD</b> Low Driven · <b>Z+D</b> Finesse · <b>Q+D</b> Chip · <b>C+D</b> Trivela</div>
            <div><b style="color:var(--accent)">Power Shots:</b> <b>Shift+D</b> Power · <b>Shift+Z+D</b> Knuckle · <b>Shift+Q+D</b> Dip · <b>Shift+C+D</b> Rising</div>
            <div><b style="color:var(--accent-blue)">Defending:</b> <b>S / Tab</b> Instant Switch · <b>Shift+Arrows</b> Dir Switch · <b>D</b> Assisted Contain/Mark · <b>C+D</b> Controlled Contain</div>
            <div><b style="color:var(--accent-blue)">Tackling:</b> <b>Space</b> Standing Tackle (Hold: Shoulder Contest) · <b>A</b> Slide Tackle · <b>Q</b> 2nd-Man Press · <b>W</b> GK Rush · <b>C/C+E</b> Jockey</div>
            <div><b style="color:var(--accent-gold)">Throw-In (Law 15):</b> <b>Arrows</b> Aim/Target · <b>S</b> Short · <b>W</b> Leading · <b>A</b> Long (Hold = Power)</div>
            <div><b style="color:var(--accent-gold)">Match:</b> <b>F1–F4</b> Tactics · <b>V</b> Camera · <b>F9</b> Telemetry · <b>Esc</b> Pause</div>
          </div>
        </div>
      </div>
    </div>

    <!-- TAB: TEAMS & TACTICS -->
    <div class="tab-pane" id="tab-teams">
      <div class="hero-grid">
        <div class="card">
          <h3>Select Your Club</h3>
          <div class="team-grid" id="home-team-cards"></div>
        </div>
        <div class="card">
          <h3>Select Opponent Club</h3>
          <div class="team-grid" id="away-team-cards"></div>
        </div>
      </div>
    </div>

    <!-- TAB: CONTROLS REBINDING -->
    <div class="tab-pane" id="tab-controls">
      <div class="card">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
          <h3 style="margin:0;">Rebindable FC Online Keyboard Layout</h3>
          <button class="hud-pill" id="btn-reset-binds">Reset to FC Online Default</button>
        </div>
        <div class="controls-grid" id="controls-bind-list"></div>
      </div>
    </div>

    <!-- TAB: SETTINGS -->
    <div class="tab-pane" id="tab-settings">
      <div class="card">
        <h3>Graphics, Camera &amp; Audio</h3>
        <div class="form-row">
          <label>Graphics Preset</label>
          <select id="sel-graphics">
            <option value="low">Low (75% Scale / No Shadows)</option>
            <option value="medium">Medium (100% Scale / Balanced)</option>
            <option value="high" selected>High (Native 100% / PBR &amp; Shadows)</option>
            <option value="ultra">Ultra (125% Supersampling / Max Detail)</option>
          </select>
        </div>
        <div class="form-row">
          <label>Render Scale (<span id="lbl-renderscale">100%</span>)</label>
          <input type="range" id="rng-renderscale" min="60" max="150" step="5" value="100" />
        </div>
        <div class="form-row">
          <label>Dynamic Resolution</label>
          <select id="sel-dynres">
            <option value="off" selected>Off (Fixed Native Sharpness)</option>
            <option value="on">On (Auto-Scale if &lt;45 FPS)</option>
          </select>
        </div>
        <div class="form-row">
          <label>Frame-Rate Limit</label>
          <select id="sel-fpscap">
            <option value="0" selected>Unlimited (Monitor Native / 120Hz+)</option>
            <option value="144">144 FPS</option>
            <option value="120">120 FPS</option>
            <option value="60">60 FPS</option>
            <option value="30">30 FPS</option>
          </select>
        </div>
        <div class="form-row">
          <label>Camera Angle</label>
          <select id="sel-camera">
            <option value="broadcast" selected>Standard Broadcast</option>
            <option value="dynamic">Dynamic Broadcast</option>
            <option value="tele">Tele Broadcast</option>
            <option value="tactical">Wide Tactical</option>
            <option value="player">Close Player</option>
          </select>
        </div>
        <div class="form-row">
          <label>Camera Zoom (<span id="lbl-camzoom">100%</span>)</label>
          <input type="range" id="rng-camzoom" min="70" max="135" step="5" value="100" />
        </div>
        <div class="form-row">
          <label>Camera Height (<span id="lbl-camheight">100%</span>)</label>
          <input type="range" id="rng-camheight" min="75" max="135" step="5" value="100" />
        </div>
        <div class="form-row">
          <label>Master Audio Volume</label>
          <input type="range" id="rng-volume" min="0" max="100" value="70" />
        </div>
        <div class="form-row">
          <label>Defending Style (FC Online)</label>
          <select id="sel-defending-style">
            <option value="tactical" selected>Tactical Defending (D Contain · Space Tackle)</option>
            <option value="legacy">Legacy Assisted Defending (D Auto-Challenge)</option>
          </select>
        </div>
        <div class="form-row">
          <label>Turf Pitch Surface</label>
          <select id="sel-turf">
            <option value="standard_grass" selected>Standard Natural Grass (Default)</option>
            <option value="fast_firm">Fast Firm Pitch (Short Cut)</option>
            <option value="slow_soft">Slow Soft Pitch (Heavy Grass)</option>
          </select>
        </div>
        <div class="form-row">
          <label>Developer Gameplay Debug (F9)</label>
          <select id="sel-debug">
            <option value="off" selected>Off (Normal Gameplay)</option>
            <option value="on">On (3D Vectors &amp; Telemetry)</option>
          </select>
        </div>
        <div class="form-row">
          <label>On-Screen Action Buttons</label>
          <select id="sel-touch">
            <option value="off" selected>Off (Keyboard)</option>
            <option value="on">On (Touch / Mouse Assist)</option>
          </select>
        </div>
      </div>
    </div>
  </div>
</div>

<!-- PAUSE / HALFTIME / FULLTIME MODAL -->
<div class="overlay" id="match-modal">
  <div class="menu-shell" style="max-width: 560px;">
    <div class="menu-header" style="margin-bottom: 12px;">
      <div>
        <div class="brand-title" id="modal-title" style="font-size:22px;">MATCH PAUSED</div>
        <div class="brand-sub" id="modal-sub">Royal Valoria FC 0 - 0 Blue Harbor City</div>
      </div>
    </div>
    <table class="stats-table" id="modal-stats"></table>
    <div style="display:grid; grid-template-columns: repeat(2, 1fr); gap: 10px; margin-top: 16px;">
      <button class="btn-primary" id="btn-modal-primary">Resume Match</button>
      <button class="btn-secondary" id="btn-modal-restart">Restart / Rematch</button>
      <button class="btn-secondary" id="btn-modal-menu" style="grid-column: span 2;">Return to Main Menu</button>
    </div>
  </div>
</div>`;
