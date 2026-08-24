/* Smart Laundry — Rich Native Motion Engine
   Uses one requestAnimationFrame loop + WAAPI.
   Visual richness is kept on compositor-friendly transform/opacity properties.
*/
(() => {
  // Account markup predates the shared page head; load the redesign layer there too.
  if (document.body && document.body.classList.contains("account-page") && !document.querySelector('link[href="slws-redesign.css"]')) {
    const design = document.createElement("link");
    design.rel = "stylesheet";
    design.href = "slws-redesign.css";
    document.head.append(design);
  }
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  const active = new Set();
  let raf = 0;

  const tick = (time) => {
    raf = 0;
    active.forEach(fn => fn(time));
    if (active.size) raf = requestAnimationFrame(tick);
  };
  const schedule = (fn) => {
    active.add(fn);
    if (!raf) raf = requestAnimationFrame(tick);
    return () => active.delete(fn);
  };
  const wa = (el, keyframes, options = {}) => {
    if (!el || reduce) return null;
    return el.animate(keyframes, {
      duration: 430,
      easing: "cubic-bezier(.2,.8,.2,1)",
      fill: "both",
      ...options
    });
  };

  // First-visit opening screen: intentionally brief and omitted after the first page load.
  const splash = document.getElementById("openingSplash");
  if (splash) {
    const seen = sessionStorage.getItem("slwsOpeningSeen") === "1";
    const dismiss = () => {
      splash.classList.add("is-leaving");
      window.setTimeout(() => splash.remove(), reduce ? 0 : 440);
    };
    if (seen || reduce) {
      splash.remove();
    } else {
      sessionStorage.setItem("slwsOpeningSeen", "1");
      window.setTimeout(dismiss, 1950);
    }
  }

  if (!reduce) {
    const entrants = document.querySelectorAll(
      ".welcome-section,.maintenance-banner,.summary-card,.machine-card,.booking-box,.booking-card,.admin-card,.auth-shell,.auth-point,.field,.primary-button,#loginButton,#signupButton"
    );
    entrants.forEach((el, i) => {
      wa(el, [
        { opacity: 0, transform: "translate3d(0,12px,0) scale(.985)" },
        { opacity: 1, transform: "translate3d(0,0,0) scale(1)" }
      ], { duration: 480, delay: Math.min(i * 32, 260) });
    });
  }

  // Shared spatial sampler: one RAF loop for every interactive glass surface.
  if (!coarse && !reduce) {
    const selector = ".machine-card,.summary-card,.booking-box,.booking-card,.admin-card";
    const cards = document.querySelectorAll(selector);
    const states = new Map();

    cards.forEach((el) => {
      el.classList.add("motion-tilt");
      states.set(el, {rx:0,ry:0,tx:0,ty:0,trx:0,try:0,ttx:0,tty:0});
      el.addEventListener("pointerenter", () => el.classList.add("is-hovered"), {passive:true});
      el.addEventListener("pointerleave", () => {
        const s = states.get(el);
        if (!s) return;
        s.trx = s.try = s.ttx = s.tty = 0;
        el.classList.remove("is-hovered");
      }, {passive:true});
      el.addEventListener("pointermove", (e) => {
        const r = el.getBoundingClientRect();
        const x = (e.clientX-r.left)/r.width-.5;
        const y = (e.clientY-r.top)/r.height-.5;
        const s = states.get(el);
        s.try = x*5.2;
        s.trx = -y*4.8;
        s.ttx = x*2.5;
        s.tty = y*2.2;
      }, {passive:true});
    });

    schedule(() => {
      states.forEach((s, el) => {
        s.rx += (s.trx-s.rx)*.16;
        s.ry += (s.try-s.ry)*.16;
        s.tx += (s.ttx-s.tx)*.16;
        s.ty += (s.tty-s.ty)*.16;
        el.style.setProperty("--tilt-x", `${s.rx.toFixed(3)}deg`);
        el.style.setProperty("--tilt-y", `${s.ry.toFixed(3)}deg`);
        el.style.setProperty("--shift-x", `${s.tx.toFixed(3)}px`);
        el.style.setProperty("--shift-y", `${s.ty.toFixed(3)}px`);
      });
    });
  }

  // High-frequency press response with no layout work.
  document.addEventListener("pointerdown", (e) => {
    const target = e.target.closest("button,a,.book-button,.nav-link,.auth-point,.machine-card");
    if (!target || target.disabled || reduce) return;
    wa(target, [
      {transform:"translate3d(0,0,0) scale(1)"},
      {transform:"translate3d(0,1px,0) scale(.975)"},
      {transform:"translate3d(0,0,0) scale(1)"}
    ], {duration:170, easing:"cubic-bezier(.2,.9,.2,1)"});
  }, {passive:true});

  // Subtle magnetic hover for primary actions.
  if (!coarse && !reduce) {
    const actions = document.querySelectorAll(".primary-button,#loginButton,#signupButton,.confirm-button,.book-button");
    const states = new Map();
    actions.forEach((el) => {
      states.set(el,{x:0,y:0,tx:0,ty:0});
      el.addEventListener("pointermove",(e)=>{
        const r=el.getBoundingClientRect();
        const x=(e.clientX-r.left)/r.width-.5, y=(e.clientY-r.top)/r.height-.5;
        const s=states.get(el); s.tx=x*4; s.ty=y*3;
      },{passive:true});
      el.addEventListener("pointerleave",()=>{
        const s=states.get(el); s.tx=s.ty=0;
      },{passive:true});
    });
    schedule(()=>{
      states.forEach((s,el)=>{
        s.x+=(s.tx-s.x)*.2; s.y+=(s.ty-s.y)*.2;
        el.style.setProperty("--mag-x",`${s.x.toFixed(2)}px`);
        el.style.setProperty("--mag-y",`${s.y.toFixed(2)}px`);
      });
    });
  }

  // Blue liquid reveal on authentication screens. It intentionally uses a single
  // sampler and short-lived trail nodes so the effect remains smooth on laptops.
  if (!coarse && !reduce && document.body.classList.contains("auth-page")) {
    const page = document.body;
    const trailHost = document.getElementById("authCursorTrails");
    let targetX = window.innerWidth * .5;
    let targetY = window.innerHeight * .46;
    let x = targetX;
    let y = targetY;
    let lastTrail = 0;
    let lastX = x;
    let lastY = y;

    page.addEventListener("pointermove", (event) => {
      targetX = event.clientX;
      targetY = event.clientY;
      const distance = Math.hypot(targetX - lastX, targetY - lastY);
      const now = performance.now();
      if (trailHost && distance > 36 && now - lastTrail > 80) {
        const trail = document.createElement("span");
        const size = Math.min(54, Math.max(18, distance * .42));
        trail.className = "auth-cursor-trail";
        trail.style.left = `${targetX}px`;
        trail.style.top = `${targetY}px`;
        trail.style.width = `${size}px`;
        trail.style.height = `${size}px`;
        trailHost.appendChild(trail);
        window.setTimeout(() => trail.remove(), 760);
        lastTrail = now;
      }
      lastX = targetX;
      lastY = targetY;
    }, { passive: true });

    schedule(() => {
      x += (targetX - x) * .14;
      y += (targetY - y) * .14;
      page.style.setProperty("--auth-x", `${x.toFixed(1)}px`);
      page.style.setProperty("--auth-y", `${y.toFixed(1)}px`);
    });
  }

  // Pointer-led edge luminance for machines, booking surfaces and information cards.
  if (!coarse && !reduce) {
    const reactive = document.querySelectorAll(".machine-card,.summary-card,.booking-card,.booking-box,.booking-section,.admin-card");
    reactive.forEach((element) => {
      element.classList.add("edge-reactive");
      element.addEventListener("pointermove", (event) => {
        const rect = element.getBoundingClientRect();
        const px = Math.min(100, Math.max(0, ((event.clientX - rect.left) / rect.width) * 100));
        const py = Math.min(100, Math.max(0, ((event.clientY - rect.top) / rect.height) * 100));
        const edge = Math.min(px, py, 100 - px, 100 - py);
        const intensity = Math.max(0, 1 - edge / 28) * .72;
        element.style.setProperty("--edge-x", `${px.toFixed(1)}%`);
        element.style.setProperty("--edge-y", `${py.toFixed(1)}%`);
        element.style.setProperty("--edge-alpha", intensity.toFixed(3));
      }, { passive: true });
      element.addEventListener("pointerleave", () => element.style.setProperty("--edge-alpha", "0"), { passive: true });
    });
  }

  // Shared green loader, theme switch and cursor-led depth field.
  if (!document.getElementById('openingSplash')) {
    document.body.insertAdjacentHTML('afterbegin','<div class="page-loader" aria-hidden="true"><span></span></div>');
    window.setTimeout(() => document.querySelector('.page-loader')?.classList.add('is-done'), 380);
  }
  if (!coarse && !reduce) document.addEventListener('pointermove',event=>{document.body.style.setProperty('--wallpaper-x',event.clientX+'px');document.body.style.setProperty('--wallpaper-y',event.clientY+'px');},{passive:true});
  window.SmartMotion = {animate:wa,schedule,reduced:reduce};
})();
