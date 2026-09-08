/* Mount only after the admin page has obtained a server-validated admin state. */
(() => {
  let bridge;
  const detail = document.getElementById('hardwareDetail');
  const controls = document.createElement('div'); controls.className = 'admin-inline-actions';
  controls.innerHTML = '<button type="button" class="small-action" id="autoSyncToggle">Pause auto sync</button><span id="autoSyncStatus" role="status" aria-live="polite">Sign in as admin to start auto sync.</span>';
  detail.parentElement.after(controls);
  const toggle = controls.querySelector('button'), status = controls.querySelector('span');
  const hint = document.createElement('p'); hint.className='admin-note';
  hint.textContent='Keep this admin tab open and the laptop awake, online, and near the ESP32. Checks run about every 15 seconds; background tabs may be delayed. Closing this page pauses sync.';
  controls.after(hint); toggle.disabled=true;
  function mount() {
    if(bridge)return;
    bridge=createLaundryAutoSync({ble:SLWSBluetooth,api:SLWSApi,onState:state=>{
      status.textContent=state.message+(state.lastSuccess?' Last confirmed: '+new Date(state.lastSuccess).toLocaleTimeString()+'.':'');
      status.dataset.state=state.status; toggle.textContent=state.enabled?'Pause auto sync':'Resume auto sync';
      document.getElementById('hardwareSync').disabled=state.status==='syncing';
    }});
    window.SLWSAutoSync=bridge; toggle.disabled=false;
    toggle.onclick=()=>bridge.enabled?bridge.stop():bridge.start();
    document.getElementById('hardwareSync').onclick=()=>bridge.start();
    window.addEventListener('slws:ble:connected',()=>bridge.connectionChanged());
    window.addEventListener('slws:ble:disconnected',()=>bridge.connectionChanged());
    window.addEventListener('slws:ble:events-pending',()=>bridge.request());
    window.addEventListener('online',()=>bridge.request());
    window.addEventListener('offline',()=>bridge.connectionChanged());
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)bridge.request();});
    window.addEventListener('pagehide',()=>bridge.stop('Page closed. Sync paused.'));
    for(const id of ['adminLogout','adminSwitchUser'])document.getElementById(id).addEventListener('click',()=>bridge.stop('Signed out.'),true);
    bridge.start();
  }
  window.addEventListener('slws:admin-ready',mount,{once:true});
})();
